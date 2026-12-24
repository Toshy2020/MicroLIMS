using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Erp;

public enum PostDecisionChangeKind
{
    ResultCorrection,
    Reopen,
    Void,
    CustomerChange,
    IdentificationChange
}

public sealed record PostDecisionApproval(string QaUsername, string QaPassword, string Reason);

// Enforces QA electronic approval before any post-decision mutation of an SAP-linked sample.
// Must be invoked inside the caller's UnitOfWork transaction before any state mutation, with
// _db.CurrentUserId set to the acting user. Restores _db.CurrentUserId before returning.
public sealed class PostDecisionCorrectionGate(
    IMicroLimsDbContext db,
    IElectronicSignatureService signatures,
    PermissionService permissions,
    IAuditEventService audit,
    TimeProvider? clock = null)
{
    public const string ApprovedActionCode = "ERP_POST_DECISION_CORRECTION_APPROVED";
    public const int MaxReasonLength = 1000;

    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public Task EnsureAllowedAsync(
        int sampleId,
        PostDecisionChangeKind kind,
        PostDecisionApproval? approval,
        CancellationToken ct = default) =>
        EnsureAllowedAsync(sampleId, kind, approval, ipAddress: null, ct);

    public async Task EnsureAllowedAsync(
        int sampleId,
        PostDecisionChangeKind kind,
        PostDecisionApproval? approval,
        string? ipAddress,
        CancellationToken ct = default, int? identificationSectionId = null)
    {
        var sample = await db.Samples
            .Include(s => s.SectionSignoffs)
            .FirstOrDefaultAsync(s => s.Id == sampleId, ct);
        if (sample is null)
            return;

        // G88: before a password is asked for, a voided sample refuses every change but its own void.
        if (kind != PostDecisionChangeKind.Void)
            ClosedSampleGuard.EnsureNotVoided(sample.Status);

        // Non-SAP fast path: gate applies only to SAP-linked samples.
        if (sample.ExpectedSampleId is null)
            return;

        // Share the decision lock with release so a release cannot race a correction.
        await OosGate.LockSampleDecisionAsync(db, sample.Id, ct);

        // Pre-decision fast path: allow freely until the sample has reached Approved/Rejected
        // or an ERP UsageDecision outbox message exists (covers a second change after reopen).
        var hasUsageDecision = await db.IntegrationOutboxMessages.AsNoTracking()
            .AnyAsync(m => m.Channel == IntegrationOutboxChannel.Erp
                && m.SampleId == sample.Id
                && m.Type == "UsageDecision", ct);
        var signedIdentificationSection = kind == PostDecisionChangeKind.IdentificationChange
            && identificationSectionId is int sectionId
            && sample.SectionSignoffs.Any(s => s.SectionId == sectionId && s.ReviewSignatureId != null);
        if (sample.Status is not (SampleStatus.Approved or SampleStatus.Rejected)
            && !hasUsageDecision && !signedIdentificationSection)
            return;

        if (db.CurrentUserId is not int actingUserId || actingUserId <= 0)
            throw new BusinessRuleException(
                MessageCodes.ErpCorrectionActingUserRequired,
                "An authenticated acting user is required before evaluating the post-decision correction gate.");

        // Bind to exact record version before signing or mutating.
        RecordVersion.EnsureCurrent(db, sample);

        if (approval is null)
            throw new BusinessRuleException(
                MessageCodes.ErpCorrectionApprovalRequired,
                "QA approval is required to modify an ERP-linked sample after its final decision.");

        var normalizedUsername = approval.QaUsername?.Trim() ?? string.Empty;
        if (normalizedUsername.Length == 0)
            throw new BusinessRuleException(
                MessageCodes.ErpCorrectionQaUsernameRequired,
                "QA approver username is required.");

        if (string.IsNullOrWhiteSpace(approval.QaPassword))
            throw new BusinessRuleException(
                MessageCodes.ErpCorrectionQaPasswordRequired,
                "QA approver password is required.");

        var trimmedReason = approval.Reason?.Trim() ?? string.Empty;
        if (trimmedReason.Length == 0)
            throw new BusinessRuleException(
                MessageCodes.ErpCorrectionReasonRequired,
                "A reason for QA correction approval is required.");

        if (trimmedReason.Length > MaxReasonLength)
            throw new BusinessRuleException(
                MessageCodes.ErpCorrectionReasonTooLong,
                $"QA correction approval reason cannot exceed {MaxReasonLength} characters.",
                new Dictionary<string, string> { ["maxLength"] = MaxReasonLength.ToString(CultureInfo.InvariantCulture) });

        var lowered = normalizedUsername.ToLowerInvariant();
        var qaUser = await db.Users.AsNoTracking()
            .FirstOrDefaultAsync(u => u.Username.ToLower() == lowered && u.IsActive, ct);

        if (qaUser is null || !await permissions.UserHasPermissionAsync(qaUser.Id, PermissionConstants.ErpApproveCorrection, ct))
            throw new CodedAccessDeniedException(
                MessageCodes.ErpCorrectionApproverUnauthorized,
                "The specified user is not authorized to approve ERP post-decision corrections.");

        // Segregation of duties: QA signer != acting user and != original approver(s).
        if (qaUser.Id == actingUserId)
            throw new CodedAccessDeniedException(
                MessageCodes.ErpCorrectionSelfApprovalRefused,
                "Segregation of duties: the QA approver cannot be the same user performing the change.");

        if (sample.ApprovedByUserId == qaUser.Id
            || sample.SectionSignoffs.Any(s => s.ApprovedByUserId == qaUser.Id)
            || await db.ElectronicSignatures.AsNoTracking().AnyAsync(s =>
                s.EntityType == ReviewEntityTypes.Sample && s.EntityId == sample.Id && s.UserId == qaUser.Id
                && (s.MeaningOfSignature == SignatureMeaning.Approved || s.MeaningOfSignature == SignatureMeaning.Rejected), ct))
            throw new CodedAccessDeniedException(
                MessageCodes.ErpCorrectionOriginalApproverRefused,
                "Segregation of duties: the QA approver cannot be an original approver of this sample.");

        // Verify QA password and record electronic signature bound to Sample + Version.
        await signatures.SignAsync(
            qaUser.Id,
            approval.QaPassword,
            SignatureMeaning.ErpCorrectionApproved,
            ReviewEntityTypes.Sample,
            sample.Id,
            $"[{kind}] (v{sample.Version}) {trimmedReason}",
            ipAddress,
            ct);

        var now = _clock.GetUtcNow().UtcDateTime;
        var heldReason = $"{kind}: {trimmedReason}";
        if (heldReason.Length > MaxReasonLength)
            heldReason = heldReason[..MaxReasonLength];

        var takeOverConfigurationHolds = kind == PostDecisionChangeKind.Void;
        // Lock candidates in ID order so the snapshot records the actual status at the hold.
        // PostgreSQL rechecks this predicate when a concurrent delivery releases its row lock.
        var candidates = await db.IntegrationOutboxMessages.FromSqlInterpolated($"""
            SELECT *, xmin FROM "IntegrationOutboxMessages"
            WHERE "Channel" = {(int)IntegrationOutboxChannel.Erp} AND "SampleId" = {sample.Id}
              AND ("Status" IN ({(int)IntegrationOutboxStatus.Pending}, {(int)IntegrationOutboxStatus.Sending}, {(int)IntegrationOutboxStatus.Failed})
                OR ({takeOverConfigurationHolds} AND "Status" = {(int)IntegrationOutboxStatus.Held} AND "HeldByUserId" IS NULL))
            ORDER BY "Id" FOR UPDATE
            """).AsNoTracking().ToListAsync(ct);
        var candidateIds = candidates.Select(m => m.Id).ToArray();
        await db.IntegrationOutboxMessages
            .Where(m => candidateIds.Contains(m.Id)
                && m.Channel == IntegrationOutboxChannel.Erp && m.SampleId == sample.Id
                && (m.Status == IntegrationOutboxStatus.Pending || m.Status == IntegrationOutboxStatus.Sending
                    || m.Status == IntegrationOutboxStatus.Failed
                    || (takeOverConfigurationHolds && m.Status == IntegrationOutboxStatus.Held && m.HeldByUserId == null)))
            .ExecuteUpdateAsync(setters => setters
                .SetProperty(m => m.Status, IntegrationOutboxStatus.Held)
                .SetProperty(m => m.HeldByUserId, qaUser.Id)
                .SetProperty(m => m.HeldReason, heldReason)
                .SetProperty(m => m.PickedUpByAgentCode, (string?)null)
                .SetProperty(m => m.PickedUpAtUtc, (DateTime?)null), ct);

        var heldIds = await db.IntegrationOutboxMessages.AsNoTracking()
            .Where(m => candidateIds.Contains(m.Id) && m.Status == IntegrationOutboxStatus.Held && m.HeldByUserId == qaUser.Id)
            .OrderBy(m => m.Id)
            .Select(m => m.Id)
            .ToListAsync(ct);
        var possiblyDelivered = string.Join(", ", candidates
            .Where(m => m.Status == IntegrationOutboxStatus.Sending && heldIds.Contains(m.Id))
            .Select(m => FormattableString.Invariant($"{m.Id} ({m.Type})")));
        var deliveryWarning = possiblyDelivered.Length == 0
            ? null
            : $"Outbox messages {possiblyDelivered} may already have been delivered.";

        // Attribute the explicit approval audit event to the QA user, then restore actingUserId.
        db.CurrentUserId = qaUser.Id;
        try
        {
            await EnsureOpenTaskAsync(sample, qaUser.Id, now, trimmedReason, deliveryWarning, ct);
            var changes = new List<AuditFieldChange>
            {
                new("ChangeKind", null, kind.ToString()),
                new("ActingUserId", null, actingUserId.ToString(CultureInfo.InvariantCulture)),
                new("SampleVersion", null, sample.Version.ToString(CultureInfo.InvariantCulture)),
                new("InspectionLotNumber", null, sample.InspectionLotNumber),
                new("HeldMessageIds", null, heldIds.Count == 0 ? "none" : string.Join(",", heldIds)),
                new("PossibleDelivery", null, deliveryWarning)
            };

            await audit.RecordUserEventAsync(
                ApprovedActionCode,
                AuditActionCategory.Other,
                ReviewEntityTypes.Sample,
                reason: trimmedReason,
                changes: changes,
                entityId: sample.Id.ToString(CultureInfo.InvariantCulture),
                sampleId: sample.Id,
                cancellationToken: ct);
        }
        finally
        {
            db.CurrentUserId = actingUserId;
        }
    }

    private async Task EnsureOpenTaskAsync(
        Sample sample, int qaUserId, DateTime now, string reason, string? deliveryWarning, CancellationToken ct)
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
                CreatedAtUtc = now,
                CreatedByUserId = qaUserId,
                Reason = deliveryWarning is null ? reason : $"{reason}\n{deliveryWarning}"
            };
            db.ErpManualCorrectionTasks.Add(task);
            if (await db.TrySaveChangesAsync(ct, UniqueIndexNames.ErpManualCorrectionOpenSample))
                return;

            // Another writer won the unique index. Reuse its task if it is still open.
            db.Entry(task).State = EntityState.Detached;
        }
    }
}
