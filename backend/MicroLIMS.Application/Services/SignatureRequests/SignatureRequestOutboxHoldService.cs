using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.SignatureRequests;

// Manages ERP outbox holds created by SignatureRequests: snapshotting pre-hold state
// without secrets or payload copies (Decision K), restoring non-Sending rows on
// refuse/withdraw/outdated while keeping Sending-at-hold rows Held with a warning
// (Decision A), and handing ownership to the QA signer on Sign.
public sealed class SignatureRequestOutboxHoldService(IMicroLimsDbContext db)
{
    public const int MaxReasonLength = 1000;

    public static string HoldTag(int requestId) => $"Pending QA request #{requestId} (";

    // What a QA-signed correction of the sample must also act on, besides its own candidates:
    // - TakeOver: messages another request holds while it waits. They must stay held for the signed correction,
    //   so ending that request later must not release them.
    // - PossiblyDelivered: messages a request took over while they were being sent and that nobody released since.
    // ownRequestId: the request being signed, whose own warning was stored at submission.
    public static async Task<(long[] TakeOver, string[] PossiblyDelivered)> ReadHeldByRequestsAsync(
        IMicroLimsDbContext db, int sampleId, int? ownRequestId = null, CancellationToken ct = default)
    {
        var rows = await (
            from hold in db.SignatureRequestOutboxHolds.AsNoTracking()
            join request in db.SignatureRequests.AsNoTracking() on hold.SignatureRequestId equals request.Id
            join message in db.IntegrationOutboxMessages.AsNoTracking() on hold.OutboxMessageId equals message.Id
            where request.SampleId == sampleId && hold.RestoredAtUtc == null
                && message.Status == IntegrationOutboxStatus.Held
            orderby message.Id
            select new
            {
                message.Id, message.Type, message.HeldByUserId, message.HeldReason, hold.WasSendingAtHold,
                RequestId = request.Id, request.Status, request.RequestedByUserId
            }).ToListAsync(ct);

        var takeOver = rows
            .Where(r => r.Status == SignatureRequestStatus.Waiting && r.HeldByUserId == r.RequestedByUserId
                && r.HeldReason != null && r.HeldReason.StartsWith(HoldTag(r.RequestId), StringComparison.Ordinal))
            .Select(r => r.Id).Distinct().ToArray();
        var possiblyDelivered = rows
            .Where(r => r.WasSendingAtHold && r.RequestId != ownRequestId)
            .Select(r => FormattableString.Invariant($"{r.Id} ({r.Type})")).Distinct().ToArray();
        return (takeOver, possiblyDelivered);
    }

    public static string? DeliveryWarningOf(IReadOnlyCollection<string> messages) =>
        messages.Count == 0 ? null : $"Outbox messages {string.Join(", ", messages)} may already have been delivered.";

    public async Task AcquireSampleOutboxLockAsync(int sampleId, CancellationToken ct = default)
    {
        if (!db.Database.IsRelational())
            return;
        if (db.Database.CurrentTransaction is null)
            throw new BusinessRuleException(
                MessageCodes.SignatureRequestTransactionRequired,
                "Signature request outbox locking must run inside a transaction.");

        await db.Database.ExecuteSqlInterpolatedAsync(
            $"SELECT pg_advisory_xact_lock({AdvisoryLockKeys.SignatureRequestOutboxClass}, {sampleId})", ct);
    }

    public async Task<(IReadOnlyList<IntegrationOutboxMessage> LockedCandidates, string? DeliveryWarning)>
        LockCandidatesAndBuildWarningAsync(int sampleId, bool takeOverConfigurationHolds, CancellationToken ct = default)
    {
        List<IntegrationOutboxMessage> candidates;
        if (db.Database.IsRelational())
        {
            candidates = await db.IntegrationOutboxMessages.FromSqlInterpolated($"""
                SELECT *, xmin FROM "IntegrationOutboxMessages"
                WHERE "Channel" = {(int)IntegrationOutboxChannel.Erp} AND "SampleId" = {sampleId}
                  AND ("Status" IN ({(int)IntegrationOutboxStatus.Pending}, {(int)IntegrationOutboxStatus.Sending}, {(int)IntegrationOutboxStatus.Failed})
                    OR ({takeOverConfigurationHolds} AND "Status" = {(int)IntegrationOutboxStatus.Held} AND "HeldByUserId" IS NULL))
                ORDER BY "Id" FOR UPDATE
                """).AsNoTracking().ToListAsync(ct);
        }
        else
        {
            candidates = await db.IntegrationOutboxMessages.AsNoTracking()
                .Where(m => m.Channel == IntegrationOutboxChannel.Erp && m.SampleId == sampleId
                    && (m.Status == IntegrationOutboxStatus.Pending
                        || m.Status == IntegrationOutboxStatus.Sending
                        || m.Status == IntegrationOutboxStatus.Failed
                        || (takeOverConfigurationHolds && m.Status == IntegrationOutboxStatus.Held && m.HeldByUserId == null)))
                .OrderBy(m => m.Id)
                .ToListAsync(ct);
        }

        var warning = BuildDeliveryWarning(candidates.Where(m => m.Status == IntegrationOutboxStatus.Sending));
        return (candidates, warning);
    }

    public async Task HoldLockedAsync(
        SignatureRequest request,
        int requesterId,
        IReadOnlyList<IntegrationOutboxMessage> lockedCandidates,
        CancellationToken ct = default)
    {
        if (lockedCandidates.Count == 0)
            return;

        var heldReason = Truncate($"{HoldTag(request.Id)}{request.Kind}): {request.Reason}");
        foreach (var msg in lockedCandidates)
        {
            db.SignatureRequestOutboxHolds.Add(new SignatureRequestOutboxHold
            {
                SignatureRequestId = request.Id,
                OutboxMessageId = msg.Id,
                PriorStatus = msg.Status,
                PriorNextAttemptAtUtc = msg.NextAttemptAtUtc,
                PriorLastError = msg.LastError,
                PriorHeldByUserId = msg.HeldByUserId,
                PriorHeldReason = msg.HeldReason,
                PriorPickedUpByAgentCode = msg.PickedUpByAgentCode,
                PriorPickedUpAtUtc = msg.PickedUpAtUtc,
                WasSendingAtHold = msg.Status == IntegrationOutboxStatus.Sending,
                RestoredAtUtc = null
            });
        }

        await db.SaveChangesAsync(ct);

        var ids = lockedCandidates.Select(m => m.Id).ToArray();
        if (db.Database.IsRelational())
        {
            await db.IntegrationOutboxMessages
                .Where(m => ids.Contains(m.Id) && m.Channel == IntegrationOutboxChannel.Erp && m.SampleId == request.SampleId)
                .ExecuteUpdateAsync(setters => setters
                    .SetProperty(m => m.Status, IntegrationOutboxStatus.Held)
                    .SetProperty(m => m.HeldByUserId, requesterId)
                    .SetProperty(m => m.HeldReason, heldReason)
                    .SetProperty(m => m.PickedUpByAgentCode, (string?)null)
                    .SetProperty(m => m.PickedUpAtUtc, (DateTime?)null), ct);
        }
        else
        {
            var rows = await db.IntegrationOutboxMessages.Where(m => ids.Contains(m.Id)).ToListAsync(ct);
            foreach (var m in rows)
            {
                m.Status = IntegrationOutboxStatus.Held;
                m.HeldByUserId = requesterId;
                m.HeldReason = heldReason;
                m.PickedUpByAgentCode = null;
                m.PickedUpAtUtc = null;
            }
            await db.SaveChangesAsync(ct);
        }
    }

    public async Task<(int RestoredCount, int KeptSendingHeldCount)> ReleaseForEndedRequestAsync(
        SignatureRequest request,
        string outcomeLabel,
        DateTime nowUtc,
        CancellationToken ct = default)
    {
        var holds = await db.SignatureRequestOutboxHolds
            .Where(h => h.SignatureRequestId == request.Id && h.RestoredAtUtc == null)
            .OrderBy(h => h.OutboxMessageId)
            .ToListAsync(ct);
        if (holds.Count == 0)
            return (0, 0);

        var msgIds = holds.Select(h => h.OutboxMessageId).ToArray();
        var messages = db.Database.IsRelational()
            ? await db.IntegrationOutboxMessages.FromSqlInterpolated($"""
                SELECT *, xmin FROM "IntegrationOutboxMessages"
                WHERE "Id" = ANY({msgIds})
                ORDER BY "Id" FOR UPDATE
                """).AsNoTracking().ToDictionaryAsync(m => m.Id, ct)
            : await db.IntegrationOutboxMessages.AsNoTracking()
                .Where(m => msgIds.Contains(m.Id))
                .ToDictionaryAsync(m => m.Id, ct);

        var tag = HoldTag(request.Id);
        var restored = 0;
        var keptHeld = 0;

        foreach (var hold in holds)
        {
            if (!messages.TryGetValue(hold.OutboxMessageId, out var current))
                continue;
            // Never disturb a message held for another reason or already released.
            if (current.Status != IntegrationOutboxStatus.Held
                || current.HeldByUserId != request.RequestedByUserId
                || current.HeldReason is null
                || !current.HeldReason.StartsWith(tag, StringComparison.Ordinal))
                continue;

            if (hold.WasSendingAtHold)
            {
                // Decision A: Sending-at-hold stays Held with warning for QA verification and existing release flow.
                var heldNote = Truncate(
                    $"Request #{request.Id} ({request.Kind}) {outcomeLabel}. Outbox message {current.Id} ({current.Type}) may already have been delivered; verify in SAP before releasing.");
                await UpdateMessageAsync(current.Id, setters => setters
                    .SetProperty(m => m.HeldReason, heldNote), m => m.HeldReason = heldNote, ct);
                keptHeld++;
                continue;
            }

            await UpdateMessageAsync(
                current.Id,
                setters => setters
                    .SetProperty(m => m.Status, hold.PriorStatus)
                    .SetProperty(m => m.NextAttemptAtUtc, hold.PriorNextAttemptAtUtc)
                    .SetProperty(m => m.LastError, hold.PriorLastError)
                    .SetProperty(m => m.HeldByUserId, hold.PriorHeldByUserId)
                    .SetProperty(m => m.HeldReason, hold.PriorHeldReason)
                    .SetProperty(m => m.PickedUpByAgentCode, hold.PriorPickedUpByAgentCode)
                    .SetProperty(m => m.PickedUpAtUtc, hold.PriorPickedUpAtUtc),
                m =>
                {
                    m.Status = hold.PriorStatus;
                    m.NextAttemptAtUtc = hold.PriorNextAttemptAtUtc;
                    m.LastError = hold.PriorLastError;
                    m.HeldByUserId = hold.PriorHeldByUserId;
                    m.HeldReason = hold.PriorHeldReason;
                    m.PickedUpByAgentCode = hold.PriorPickedUpByAgentCode;
                    m.PickedUpAtUtc = hold.PriorPickedUpAtUtc;
                },
                ct);
            hold.RestoredAtUtc = nowUtc;
            restored++;
        }

        if (restored > 0)
            await db.SaveChangesAsync(ct);

        return (restored, keptHeld);
    }

    public async Task<(IReadOnlyList<long> HeldMessageIds, string? CombinedWarning, string? InspectionLotNumber)> TransferHoldsToSignedAsync(
        SignatureRequest request,
        int qaUserId,
        string reason,
        bool takeOverConfigurationHolds,
        DateTime nowUtc,
        CancellationToken ct = default)
    {
        if (request.SampleId is not int sampleId)
            return ([], null, null);

        var sample = await db.Samples.AsNoTracking().SingleOrDefaultAsync(s => s.Id == sampleId, ct);
        if (sample is null)
            return ([], null, null);

        var tag = HoldTag(request.Id);
        var signedHoldReason = Truncate($"{request.Kind}: {reason}");
        var warnings = new List<string>();
        if (!string.IsNullOrWhiteSpace(request.DeliveryWarning))
            warnings.Add(request.DeliveryWarning);

        // 1. Transfer ownership of rows currently held by this request to the QA signer.
        var existingHoldIds = await db.SignatureRequestOutboxHolds.AsNoTracking()
            .Where(h => h.SignatureRequestId == request.Id && h.RestoredAtUtc == null)
            .Select(h => h.OutboxMessageId)
            .ToArrayAsync(ct);

        if (existingHoldIds.Length > 0)
        {
            if (db.Database.IsRelational())
            {
                await db.IntegrationOutboxMessages
                    .Where(m => existingHoldIds.Contains(m.Id)
                        && m.Status == IntegrationOutboxStatus.Held
                        && m.HeldByUserId == request.RequestedByUserId
                        && m.HeldReason != null
                        && m.HeldReason.StartsWith(tag))
                    .ExecuteUpdateAsync(setters => setters
                        .SetProperty(m => m.HeldByUserId, qaUserId)
                        .SetProperty(m => m.HeldReason, signedHoldReason), ct);
            }
            else
            {
                var owned = await db.IntegrationOutboxMessages
                    .Where(m => existingHoldIds.Contains(m.Id)
                        && m.Status == IntegrationOutboxStatus.Held
                        && m.HeldByUserId == request.RequestedByUserId
                        && m.HeldReason != null
                        && m.HeldReason.StartsWith(tag))
                    .ToListAsync(ct);
                foreach (var m in owned)
                {
                    m.HeldByUserId = qaUserId;
                    m.HeldReason = signedHoldReason;
                }
                await db.SaveChangesAsync(ct);
            }
        }

        // Another request may be waiting on this sample: the signed change takes over what that one holds.
        var (takeOver, possiblyDelivered) = await ReadHeldByRequestsAsync(db, sampleId, request.Id, ct);
        if (takeOver.Length > 0)
        {
            foreach (var id in takeOver)
                await UpdateMessageAsync(id,
                    setters => setters.SetProperty(m => m.HeldByUserId, qaUserId).SetProperty(m => m.HeldReason, signedHoldReason),
                    m => { m.HeldByUserId = qaUserId; m.HeldReason = signedHoldReason; },
                    ct);
        }

        // 2. Also hold any candidate rows created while the request waited (blocked from pickup by NOT EXISTS).
        var (extraCandidates, extraWarning) = await LockCandidatesAndBuildWarningAsync(sampleId, takeOverConfigurationHolds, ct);
        if (extraCandidates.Count > 0)
        {
            var extraIds = extraCandidates.Select(m => m.Id).ToArray();
            if (db.Database.IsRelational())
            {
                await db.IntegrationOutboxMessages
                    .Where(m => extraIds.Contains(m.Id) && m.Channel == IntegrationOutboxChannel.Erp && m.SampleId == sampleId)
                    .ExecuteUpdateAsync(setters => setters
                        .SetProperty(m => m.Status, IntegrationOutboxStatus.Held)
                        .SetProperty(m => m.HeldByUserId, qaUserId)
                        .SetProperty(m => m.HeldReason, signedHoldReason)
                        .SetProperty(m => m.PickedUpByAgentCode, (string?)null)
                        .SetProperty(m => m.PickedUpAtUtc, (DateTime?)null), ct);
            }
            else
            {
                var rows = await db.IntegrationOutboxMessages.Where(m => extraIds.Contains(m.Id)).ToListAsync(ct);
                foreach (var m in rows)
                {
                    m.Status = IntegrationOutboxStatus.Held;
                    m.HeldByUserId = qaUserId;
                    m.HeldReason = signedHoldReason;
                    m.PickedUpByAgentCode = null;
                    m.PickedUpAtUtc = null;
                }
                await db.SaveChangesAsync(ct);
            }
        }
        if (!string.IsNullOrWhiteSpace(extraWarning))
            warnings.Add(extraWarning);

        // One warning naming every message that may have reached SAP, whichever request found it sending.
        if (DeliveryWarningOf(possiblyDelivered) is string earlierWarning)
            warnings.Add(earlierWarning);

        var allCandidateIds = existingHoldIds.Concat(takeOver).Concat(extraCandidates.Select(m => m.Id)).Distinct().ToArray();
        var heldIds = allCandidateIds.Length == 0
            ? []
            : await db.IntegrationOutboxMessages.AsNoTracking()
                .Where(m => allCandidateIds.Contains(m.Id) && m.Status == IntegrationOutboxStatus.Held && m.HeldByUserId == qaUserId)
                .OrderBy(m => m.Id)
                .Select(m => m.Id)
                .ToListAsync(ct);

        var combinedWarning = warnings.Count == 0 ? null : string.Join("\n", warnings.Distinct());
        await EnsureOpenManualTaskAsync(sample, qaUserId, nowUtc, reason, combinedWarning, ct);
        return (heldIds, combinedWarning, sample.InspectionLotNumber);
    }

    private async Task EnsureOpenManualTaskAsync(
        Sample sample, int qaUserId, DateTime nowUtc, string reason, string? deliveryWarning, CancellationToken ct)
    {
        var openTasks = db.ErpManualCorrectionTasks.Where(t => t.SampleId == sample.Id && t.ClosedAtUtc == null);
        while (true)
        {
            var existing = await openTasks.SingleOrDefaultAsync(ct);
            if (existing is not null)
            {
                if (deliveryWarning is not null)
                    existing.Reason += $"\n{deliveryWarning}";
                return;
            }

            var task = new ErpManualCorrectionTask
            {
                SampleId = sample.Id,
                InspectionLotNumber = sample.InspectionLotNumber ?? string.Empty,
                CreatedAtUtc = nowUtc,
                CreatedByUserId = qaUserId,
                Reason = deliveryWarning is null ? reason : $"{reason}\n{deliveryWarning}"
            };
            db.ErpManualCorrectionTasks.Add(task);
            if (await db.TrySaveChangesAsync(ct, UniqueIndexNames.ErpManualCorrectionOpenSample))
                return;

            db.Entry(task).State = EntityState.Detached;
        }
    }

    private async Task UpdateMessageAsync(
        long id,
        Action<Microsoft.EntityFrameworkCore.Query.UpdateSettersBuilder<IntegrationOutboxMessage>> sqlUpdate,
        Action<IntegrationOutboxMessage> inMemoryUpdate,
        CancellationToken ct)
    {
        if (db.Database.IsRelational())
        {
            await db.IntegrationOutboxMessages.Where(m => m.Id == id).ExecuteUpdateAsync(sqlUpdate, ct);
        }
        else
        {
            var row = await db.IntegrationOutboxMessages.SingleAsync(m => m.Id == id, ct);
            inMemoryUpdate(row);
            await db.SaveChangesAsync(ct);
        }
    }

    private static string? BuildDeliveryWarning(IEnumerable<IntegrationOutboxMessage> sendingMessages)
    {
        var items = sendingMessages
            .Select(m => FormattableString.Invariant($"{m.Id} ({m.Type})"))
            .ToArray();
        return DeliveryWarningOf(items);
    }

    private static string Truncate(string value) =>
        value.Length <= MaxReasonLength ? value : value[..MaxReasonLength];
}
