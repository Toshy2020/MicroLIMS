using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.DTOs.Erp;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Erp;

/// <summary>
/// Serves queued ERP outbound messages to the on-site edge agent when <c>Erp:Outbound:Transport</c> is <c>File</c> / <c>AgentFile</c>,
/// binding each picked-up row to the picking agent and confirming delivery once written.
/// </summary>
public sealed class ErpOutboundAgentService
{
    private const int DefaultAgentPickupTimeoutMinutes = 15;

    private readonly IMicroLimsDbContext _db;
    private readonly IntegrationOutboxDispatcher _dispatcher;
    private readonly IFileStorageService _storage;
    private readonly IAuditEventService _audit;
    private readonly IConfiguration _configuration;
    private readonly ILabClock _clock;
    private readonly ILogger<ErpOutboundAgentService>? _logger;

    public ErpOutboundAgentService(
        IMicroLimsDbContext db,
        IntegrationOutboxDispatcher dispatcher,
        IFileStorageService storage,
        IAuditEventService audit,
        IConfiguration configuration,
        ILabClock? clock = null,
        ILogger<ErpOutboundAgentService>? logger = null)
    {
        _db = db ?? throw new ArgumentNullException(nameof(db));
        _dispatcher = dispatcher ?? throw new ArgumentNullException(nameof(dispatcher));
        _storage = storage ?? throw new ArgumentNullException(nameof(storage));
        _audit = audit ?? throw new ArgumentNullException(nameof(audit));
        _configuration = configuration ?? throw new ArgumentNullException(nameof(configuration));
        _clock = clock ?? LabClock.Default;
        _logger = logger;
    }

    public async Task<ErpOutboundAgentMessageDto?> GetNextAsync(string? agentCode, CancellationToken ct = default)
    {
        // Never hand REST in-flight rows to an edge agent.
        if (!IsFileTransportActive() || string.IsNullOrWhiteSpace(agentCode))
            return null;

        var normalizedAgentCode = agentCode.Trim();
        var now = _clock.UtcNow.UtcDateTime;
        var pickupTimeout = TimeSpan.FromMinutes(Math.Max(1, GetIntConfig("Erp:Outbound:AgentPickupTimeoutMinutes", DefaultAgentPickupTimeoutMinutes)));

        var claimed = await ClaimNextForAgentAsync(normalizedAgentCode, now, now + pickupTimeout, ct);

        if (claimed is null)
        {
            await _dispatcher.DispatchOnceAsync(ct);
            claimed = await ClaimNextForAgentAsync(normalizedAgentCode, _clock.UtcNow.UtcDateTime, _clock.UtcNow.UtcDateTime + pickupTimeout, ct);
        }

        if (claimed is null)
            return null;

        string? attachmentBase64 = null;
        string? attachmentFileName = null;
        if (!string.IsNullOrWhiteSpace(claimed.AttachmentStorageKey))
        {
            var bytes = await _storage.ReadAsync(claimed.AttachmentStorageKey);
            if (!string.IsNullOrWhiteSpace(claimed.AttachmentSha256))
            {
                var actualSha = IntegrationOutboxDispatcher.ComputeSha256Hex(bytes);
                if (!string.Equals(actualSha, claimed.AttachmentSha256.Trim(), StringComparison.OrdinalIgnoreCase))
                {
                    await FailOnAttachmentHashMismatchAsync(claimed, ct);
                    return null;
                }
            }

            attachmentBase64 = Convert.ToBase64String(bytes);
            var fileName = Path.GetFileName(claimed.AttachmentStorageKey);
            attachmentFileName = string.IsNullOrWhiteSpace(fileName)
                ? $"{claimed.MessageGuid:D}.pdf"
                : fileName;
        }

        return new ErpOutboundAgentMessageDto(
            claimed.Id,
            claimed.MessageGuid,
            claimed.Type,
            claimed.InspectionLotNumber,
            claimed.SampleId,
            claimed.PayloadJson,
            claimed.CreatedAtUtc,
            attachmentFileName,
            claimed.AttachmentSha256,
            attachmentBase64);
    }

    public async Task<ErpOutboundConfirmDto> ConfirmWrittenAsync(
        Guid messageGuid,
        string? agentCode,
        CancellationToken ct = default)
    {
        var normalizedAgentCode = agentCode?.Trim();
        var now = _clock.UtcNow.UtcDateTime;

        return await UnitOfWork.RunAsync(_db, async () =>
        {
            if (_db.CurrentUserId is null && string.IsNullOrEmpty(_db.CurrentAgentCode) && !string.IsNullOrWhiteSpace(normalizedAgentCode))
                _db.CurrentAgentCode = normalizedAgentCode;

            var tracked = await _db.IntegrationOutboxMessages.AsNoTracking()
                .FirstOrDefaultAsync(m => m.MessageGuid == messageGuid, ct)
                ?? throw new NotFoundException(
                    MessageCodes.ErpOutboxMessageNotFound,
                    $"Outbox message {messageGuid:D} was not found.",
                    new Dictionary<string, string> { ["messageId"] = messageGuid.ToString("D", CultureInfo.InvariantCulture) });

            if (tracked.Status == IntegrationOutboxStatus.Delivered)
            {
                if (!string.IsNullOrEmpty(tracked.PickedUpByAgentCode)
                    && !string.Equals(tracked.PickedUpByAgentCode, normalizedAgentCode, StringComparison.Ordinal))
                {
                    throw new BusinessRuleException(
                        MessageCodes.ErpOutboxAgentMismatch,
                        "This outbox message was picked up by a different agent.");
                }

                return new ErpOutboundConfirmDto(
                    tracked.MessageGuid,
                    tracked.Status,
                    tracked.DeliveredAtUtc ?? now);
            }

            if (tracked.Status != IntegrationOutboxStatus.Sending)
            {
                throw new BusinessRuleException(
                    MessageCodes.ErpOutboxNotAwaitingAgent,
                    "Only outbox messages awaiting agent pickup can be confirmed as written.");
            }

            if (string.IsNullOrWhiteSpace(normalizedAgentCode)
                || string.IsNullOrWhiteSpace(tracked.PickedUpByAgentCode)
                || !string.Equals(tracked.PickedUpByAgentCode, normalizedAgentCode, StringComparison.Ordinal))
            {
                throw new BusinessRuleException(
                    MessageCodes.ErpOutboxAgentMismatch,
                    "This outbox message was picked up by a different agent.");
            }

            var changed = await _db.IntegrationOutboxMessages
                .Where(m => m.Id == tracked.Id && m.Channel == IntegrationOutboxChannel.Erp
                    && m.Status == IntegrationOutboxStatus.Sending && m.Attempts == tracked.Attempts
                    && m.PickedUpByAgentCode == normalizedAgentCode && m.PickedUpAtUtc == tracked.PickedUpAtUtc)
                .ExecuteUpdateAsync(setters => setters
                    .SetProperty(m => m.Status, IntegrationOutboxStatus.Delivered)
                    .SetProperty(m => m.DeliveredAtUtc, now)
                    .SetProperty(m => m.LastError, (string?)null), ct);
            if (changed == 0)
            {
                var current = await _db.IntegrationOutboxMessages.AsNoTracking().SingleAsync(m => m.Id == tracked.Id, ct);
                if (current.Status == IntegrationOutboxStatus.Delivered
                    && current.PickedUpByAgentCode == normalizedAgentCode)
                    return new ErpOutboundConfirmDto(current.MessageGuid, current.Status, current.DeliveredAtUtc ?? now);

                throw new BusinessRuleException(
                    MessageCodes.ErpOutboxNotAwaitingAgent,
                    "Only outbox messages awaiting agent pickup can be confirmed as written.");
            }

            await _audit.RecordSystemEventAsync(
                systemProcessName: $"InstrumentAgent:{normalizedAgentCode}",
                actionCode: "ERP_OUTBOX_AGENT_CONFIRMED",
                actionCategory: AuditActionCategory.ImportExport,
                recordType: nameof(IntegrationOutboxMessage),
                reason: "Agent confirmed outbound file written",
                entityId: tracked.Id.ToString(CultureInfo.InvariantCulture),
                sourceContext: $"{tracked.Channel}:{tracked.Type} ({tracked.MessageGuid:D})",
                changes:
                [
                    new AuditFieldChange("Status", IntegrationOutboxStatus.Sending.ToString(), IntegrationOutboxStatus.Delivered.ToString()),
                    new AuditFieldChange("PickedUpByAgentCode", normalizedAgentCode, normalizedAgentCode)
                ],
                cancellationToken: ct);

            return new ErpOutboundConfirmDto(
                tracked.MessageGuid,
                IntegrationOutboxStatus.Delivered,
                now);
        }, ct);
    }

    private async Task<IntegrationOutboxMessage?> ClaimNextForAgentAsync(
        string agentCode,
        DateTime now,
        DateTime pickupLeaseUntil,
        CancellationToken ct)
    {
        if (!_db.Database.IsRelational())
        {
            var candidate = await _db.IntegrationOutboxMessages
                .Where(m => m.Channel == IntegrationOutboxChannel.Erp
                    && m.Status == IntegrationOutboxStatus.Sending
                    && m.PickedUpByAgentCode == null
                    && m.NextAttemptAtUtc > now
                    && (m.SampleId == null || !_db.SignatureRequests.Any(sr =>
                        sr.SampleId == m.SampleId && sr.Status == SignatureRequestStatus.Waiting))
                    && !_db.IntegrationOutboxMessages.Any(prior =>
                        prior.OrderingKey == m.OrderingKey
                        && prior.Id < m.Id
                        && prior.Status != IntegrationOutboxStatus.Delivered))
                .OrderBy(m => m.Id)
                .FirstOrDefaultAsync(ct);

            if (candidate is null)
                return null;

            candidate.PickedUpByAgentCode = agentCode;
            candidate.PickedUpAtUtc = now;
            candidate.NextAttemptAtUtc = pickupLeaseUntil;
            await _db.SaveChangesAsync(ct);
            _db.Entry(candidate).State = EntityState.Detached;
            return candidate;
        }

        var ownsTx = _db.Database.CurrentTransaction is null;
        await using var tx = ownsTx ? await _db.Database.BeginTransactionAsync(ct) : null;
        var candidateIds = await _db.Database.SqlQueryRaw<long>(
            """
            SELECT candidate."Id" AS "Value"
            FROM "IntegrationOutboxMessages" AS candidate
            WHERE candidate."Channel" = {0}
              AND candidate."Status" = {1}
              AND candidate."PickedUpByAgentCode" IS NULL
              AND candidate."NextAttemptAtUtc" > {2}
              AND NOT EXISTS (
                  SELECT 1 FROM "SignatureRequests" AS sr
                  WHERE sr."SampleId" = candidate."SampleId" AND sr."Status" = {4}
              )
              AND (candidate."SampleId" IS NULL OR pg_try_advisory_xact_lock_shared({5}, candidate."SampleId"))
              AND NOT EXISTS (
                  SELECT 1
                  FROM "IntegrationOutboxMessages" AS prior
                  WHERE prior."OrderingKey" = candidate."OrderingKey"
                    AND prior."Id" < candidate."Id"
                    AND prior."Status" <> {3}
              )
            ORDER BY candidate."Id"
            LIMIT 1
            FOR UPDATE OF candidate SKIP LOCKED
            """,
            (int)IntegrationOutboxChannel.Erp,
            (int)IntegrationOutboxStatus.Sending,
            now,
            (int)IntegrationOutboxStatus.Delivered,
            (int)SignatureRequestStatus.Waiting,
            AdvisoryLockKeys.SignatureRequestOutboxClass)
            .ToListAsync(ct);

        if (candidateIds.Count == 0)
        {
            if (tx is not null)
                await tx.CommitAsync(ct);
            return null;
        }

        var candidateId = candidateIds[0];
        var updated = await _db.IntegrationOutboxMessages
            .Where(m => m.Id == candidateId
                && m.Status == IntegrationOutboxStatus.Sending
                && m.PickedUpByAgentCode == null)
            .ExecuteUpdateAsync(s => s
                .SetProperty(m => m.PickedUpByAgentCode, agentCode)
                .SetProperty(m => m.PickedUpAtUtc, now)
                .SetProperty(m => m.NextAttemptAtUtc, pickupLeaseUntil), ct);

        if (updated == 0)
        {
            if (tx is not null)
                await tx.CommitAsync(ct);
            return null;
        }

        var claimed = await _db.IntegrationOutboxMessages.AsNoTracking()
            .SingleAsync(m => m.Id == candidateId, ct);

        if (tx is not null)
            await tx.CommitAsync(ct);
        return claimed;
    }

    private async Task FailOnAttachmentHashMismatchAsync(IntegrationOutboxMessage claimed, CancellationToken ct)
    {
        const string reason = $"{MessageCodes.ErpOutboxAttachmentHashMismatch}: Certificate attachment integrity check failed (SHA-256 mismatch).";
        _logger?.LogError(
            "Outbox message {MessageId} ({MessageGuid}) failed attachment SHA-256 verification during agent pickup and will not be served.",
            claimed.Id, claimed.MessageGuid);

        var failed = await UnitOfWork.RunAsync(_db, async () =>
        {
            _db.ChangeTracker.Clear();
            var updated = await _db.IntegrationOutboxMessages
                .Where(m => m.Id == claimed.Id && m.Status == IntegrationOutboxStatus.Sending)
                .ExecuteUpdateAsync(s => s
                    .SetProperty(m => m.Status, IntegrationOutboxStatus.Failed)
                    .SetProperty(m => m.LastError, reason)
                    .SetProperty(m => m.PickedUpByAgentCode, (string?)null)
                    .SetProperty(m => m.PickedUpAtUtc, (DateTime?)null), ct);

            if (updated == 0)
                return false;

            claimed.Status = IntegrationOutboxStatus.Failed;
            claimed.LastError = reason;
            await _dispatcher.RecordDeliveryFailedAuditAsync(claimed, reason, ct);
            return true;
        }, ct);

        if (failed)
            await _dispatcher.NotifyDeliveryFailedSafeAsync(claimed, ct);
    }

    private bool IsFileTransportActive()
    {
        var mode = _configuration["Erp:Outbound:Transport"]?.Trim();
        return string.Equals(mode, "File", StringComparison.OrdinalIgnoreCase)
            || string.Equals(mode, "AgentFile", StringComparison.OrdinalIgnoreCase);
    }

    private int GetIntConfig(string key, int defaultValue) =>
        int.TryParse(_configuration[key], NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed)
            ? parsed
            : defaultValue;
}
