using System.Data.Common;
using System.Globalization;
using System.Net.Sockets;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Erp;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Erp;

// Receives and idempotently processes inbound SAP QM messages (MaterialMaster,
// InspectionLot, InspectionLotCancelled), persists every message in the inbox
// before business execution, and dispatches Section Head notifications only after commit.
public class ErpInboxService
{
    public const int MaxMessageIdLength = 200;
    public const int MaxMessageTypeLength = 50;
    public const int MaxReasonLength = 2000;

    public const string TypeMaterialMaster = "MaterialMaster";
    public const string TypeInspectionLot = "InspectionLot";
    public const string TypeInspectionLotCancelled = "InspectionLotCancelled";

    public const int DefaultStaleReceivedSeconds = 120;
    public const string StaleReceivedSecondsConfigKey = "Erp:Inbound:StaleReceivedSeconds";
    public const string StandardProcessingFailedReason =
        $"{MessageCodes.ErpInboundProcessingFailed}: Inbound message processing failed due to an internal error and can be reprocessed.";
    public const string StandardTransientFailureMessage =
        "Inbound message processing encountered a temporary error; please retry.";

    private static readonly HashSet<string> RetryableHandlerUniqueIndexes = new(StringComparer.Ordinal)
    {
        UniqueIndexNames.ExpectedSampleInspectionLotNumber,
        UniqueIndexNames.ItemCode,
        UniqueIndexNames.ItemExternalCode
    };

    private readonly IMicroLimsDbContext _db;
    private readonly IAuditEventService _audit;
    private readonly ILabClock _clock;
    private readonly INotificationPublisher? _notifications;
    private readonly NotificationRecipients? _recipients;
    private readonly ILogger<ErpInboxService>? _logger;
    private readonly TimeSpan _staleReceivedThreshold;

    internal IErpInboundRaceHook? RaceHook { get; set; }

    public ErpInboxService(
        IMicroLimsDbContext db,
        IAuditEventService audit,
        ILabClock? clock = null,
        INotificationPublisher? notifications = null,
        NotificationRecipients? recipients = null,
        ILogger<ErpInboxService>? logger = null,
        IConfiguration? configuration = null)
    {
        _db = db;
        _audit = audit;
        _clock = clock ?? LabClock.Default;
        _notifications = notifications;
        _recipients = recipients;
        _logger = logger;

        var staleSeconds = DefaultStaleReceivedSeconds;
        if (configuration is not null
            && int.TryParse(configuration[StaleReceivedSecondsConfigKey], NumberStyles.Integer, CultureInfo.InvariantCulture, out var configured)
            && configured > 0)
        {
            staleSeconds = configured;
        }
        _staleReceivedThreshold = TimeSpan.FromSeconds(staleSeconds);
    }

    public async Task<ErpReceipt> ReceiveAsync(
        int clientId,
        ErpInboundEnvelope envelope,
        IntegrationTransport transport,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(envelope);

        var externalMessageId = ValidateEnvelopeText(
            envelope.ExternalMessageId, MaxMessageIdLength, MessageCodes.ErpMessageIdRequired,
            "External message id is required.", MessageCodes.ErpMessageIdTooLong, "External message id");
        var messageType = ValidateEnvelopeText(
            envelope.Type, MaxMessageTypeLength, MessageCodes.ErpMessageTypeRequired,
            "Message type is required.", MessageCodes.ErpMessageTypeTooLong, "Message type");

        // 1. Idempotency fast path: return the stored receipt without re-running handlers,
        //    unless the existing row is stuck in Received past the stale threshold (self-healing).
        var nowUtc = _clock.UtcNow.UtcDateTime;
        IntegrationInboxMessage? inbox = null;
        var existing = await _db.IntegrationInboxMessages.AsNoTracking()
            .FirstOrDefaultAsync(m => m.ClientId == clientId && m.ExternalMessageId == externalMessageId, ct);
        if (existing is not null)
        {
            if (existing.Status == IntegrationInboxStatus.Received && IsStaleReceived(existing, nowUtc))
            {
                if (!await TryClaimStaleReceivedAsync(existing.Id, existing.LastProcessingAttemptAtUtc, nowUtc, ct))
                {
                    var refreshed = await _db.IntegrationInboxMessages.AsNoTracking()
                        .FirstOrDefaultAsync(m => m.Id == existing.Id, ct);
                    return BuildReceipt(refreshed ?? existing);
                }

                existing.LastProcessingAttemptAtUtc = nowUtc;
                inbox = existing;
            }
            else
            {
                return BuildReceipt(existing);
            }
        }

        if (inbox is null)
        {
            var payloadJson = envelope.Payload.ValueKind == JsonValueKind.Undefined
                ? "{}"
                : envelope.Payload.GetRawText();

            inbox = new IntegrationInboxMessage
            {
                ClientId = clientId,
                Transport = transport,
                ExternalMessageId = externalMessageId,
                Type = messageType,
                PayloadJson = payloadJson,
                ReceivedAtUtc = nowUtc,
                LastProcessingAttemptAtUtc = nowUtc,
                Status = IntegrationInboxStatus.Received
            };

            // 2. Persist the inbox row first; handle concurrent duplicate delivery via unique constraint.
            _db.IntegrationInboxMessages.Add(inbox);
            try
            {
                await _db.SaveChangesAsync(ct);
            }
            catch (DbUpdateException ex) when (IsInboxUniqueViolation(ex))
            {
                _db.Entry(inbox).State = EntityState.Detached;
                var winner = await _db.IntegrationInboxMessages.AsNoTracking()
                    .FirstOrDefaultAsync(m => m.ClientId == clientId && m.ExternalMessageId == externalMessageId, ct);
                if (winner is not null)
                    return BuildReceipt(winner);
                throw;
            }
        }

        // 3. Execute handler inside a transaction; refused messages persist Refused status without domain side effects.
        var clientCode = await ResolveClientCodeAsync(clientId, ct);
        IReadOnlyList<PostCommitErpNotification> notificationsToDispatch;
        try
        {
            (inbox, notificationsToDispatch) = await RunInboxHandlerTransactionAsync(inbox.Id, clientId, clientCode, ct);
        }
        catch (DbUpdateException ex) when (IsRetryableHandlerUniqueViolation(ex))
        {
            // Concurrent delivery of the same business key (InspectionLotNumber or Item Code/ExternalCode):
            // UnitOfWork has rolled back; clear the tracker and re-run once so the idempotent branch
            // resolves the existing row.
            _db.ChangeTracker.Clear();
            try
            {
                (inbox, notificationsToDispatch) = await RunInboxHandlerTransactionAsync(inbox.Id, clientId, clientCode, ct);
            }
            catch (Exception retryEx) when (retryEx is not OperationCanceledException)
            {
                if (IsTransientFailure(retryEx))
                {
                    _logger?.LogWarning(
                        retryEx,
                        "ERP inbox message {InboxMessageId} ({MessageType}, {ExternalMessageId}) hit a transient failure after unique-violation retry; leaving Received for retry.",
                        inbox.Id, inbox.Type, inbox.ExternalMessageId);
                    throw new ServiceUnavailableException(MessageCodes.ErpInboundTransientFailure, StandardTransientFailureMessage);
                }

                _logger?.LogError(
                    retryEx,
                    "ERP inbox message {InboxMessageId} ({MessageType}, {ExternalMessageId}) failed after unique-violation retry.",
                    inbox.Id, inbox.Type, inbox.ExternalMessageId);
                inbox = await MarkHandlerFailureRefusedAsync(inbox.Id, clientCode, retryEx, ct);
                return BuildReceipt(inbox);
            }
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            if (IsTransientFailure(ex))
            {
                _logger?.LogWarning(
                    ex,
                    "ERP inbox message {InboxMessageId} ({MessageType}, {ExternalMessageId}) hit a transient failure; leaving Received for retry.",
                    inbox.Id, inbox.Type, inbox.ExternalMessageId);
                throw new ServiceUnavailableException(MessageCodes.ErpInboundTransientFailure, StandardTransientFailureMessage);
            }

            _logger?.LogError(
                ex,
                "ERP inbox message {InboxMessageId} ({MessageType}, {ExternalMessageId}) failed during handler execution.",
                inbox.Id, inbox.Type, inbox.ExternalMessageId);
            inbox = await MarkHandlerFailureRefusedAsync(inbox.Id, clientCode, ex, ct);
            return BuildReceipt(inbox);
        }

        // 4. Post-commit notifications only after the transaction has committed.
        await DispatchPostCommitNotificationsAsync(inbox, clientCode, notificationsToDispatch, ct);

        return BuildReceipt(inbox);
    }

    private Task<(IntegrationInboxMessage Inbox, IReadOnlyList<PostCommitErpNotification> Notifications)> RunInboxHandlerTransactionAsync(
        long inboxId,
        int clientId,
        string? clientCode,
        CancellationToken ct) =>
        UnitOfWork.RunAsync(_db, async () =>
        {
            if (_db.CurrentUserId is null && string.IsNullOrEmpty(_db.CurrentAgentCode) && string.IsNullOrEmpty(_db.CurrentSystemProcessName))
            {
                _db.CurrentSystemProcessName = string.IsNullOrEmpty(clientCode)
                    ? $"IntegrationClient:{clientId}"
                    : $"IntegrationClient:{clientCode}";
            }

            var trackedInbox = await _db.IntegrationInboxMessages.FirstAsync(m => m.Id == inboxId, ct);
            var outcome = await DispatchHandlerAsync(trackedInbox.Type, trackedInbox.PayloadJson, ct);

            trackedInbox.Status = outcome.Accepted ? IntegrationInboxStatus.Processed : IntegrationInboxStatus.Refused;
            trackedInbox.Reason = FormatReason(outcome.Reasons);
            trackedInbox.ProcessedAtUtc = _clock.UtcNow.UtcDateTime;
            trackedInbox.ResultEntity = outcome.ResultEntity;
            trackedInbox.ResultId = outcome.ResultId;

            await _db.SaveChangesAsync(ct);
            return (trackedInbox, outcome.Notifications);
        }, ct);

    private async Task<IntegrationInboxMessage> MarkHandlerFailureRefusedAsync(
        long inboxId, string? clientCode, Exception ex, CancellationToken ct)
    {
        _db.ChangeTracker.Clear();
        var trackedInbox = await _db.IntegrationInboxMessages.FirstAsync(m => m.Id == inboxId, ct);
        if (trackedInbox.Status == IntegrationInboxStatus.Received)
        {
            trackedInbox.Status = IntegrationInboxStatus.Refused;
            trackedInbox.ProcessedAtUtc = _clock.UtcNow.UtcDateTime;
            // Store ONLY the coded reason so SQL/constraint/host details never leak to ERP callers.
            trackedInbox.Reason = StandardProcessingFailedReason;
            await _db.SaveChangesAsync(ct);

            var processName = !string.IsNullOrEmpty(clientCode)
                ? $"IntegrationClient:{clientCode}"
                : (trackedInbox.ClientId.HasValue ? $"IntegrationClient:{trackedInbox.ClientId.Value}" : "ErpInboxService");

            await _audit.RecordSystemEventAsync(
                systemProcessName: processName,
                actionCode: "ERP_INBOX_HANDLER_FAILED",
                actionCategory: AuditActionCategory.ImportExport,
                recordType: nameof(IntegrationInboxMessage),
                reason: $"{MessageCodes.ErpInboundProcessingFailed} ({ex.GetType().Name}, inbox #{trackedInbox.Id})",
                sourceContext: $"{trackedInbox.Type} ({trackedInbox.ExternalMessageId})",
                changes:
                [
                    new AuditFieldChange("Status", IntegrationInboxStatus.Received.ToString(), IntegrationInboxStatus.Refused.ToString())
                ],
                entityId: trackedInbox.Id.ToString(CultureInfo.InvariantCulture),
                cancellationToken: ct);
        }

        return trackedInbox;
    }

    private bool IsStaleReceived(IntegrationInboxMessage msg, DateTime nowUtc) =>
        nowUtc - (msg.LastProcessingAttemptAtUtc ?? msg.ReceivedAtUtc) >= _staleReceivedThreshold;

    private bool CanReprocess(IntegrationInboxMessage msg, DateTime nowUtc) =>
        msg.Status == IntegrationInboxStatus.Refused
        || (msg.Status == IntegrationInboxStatus.Received && IsStaleReceived(msg, nowUtc));

    private async Task<bool> TryClaimStaleReceivedAsync(
        long inboxId, DateTime? previousAttemptAtUtc, DateTime nowUtc, CancellationToken ct)
    {
        var query = _db.IntegrationInboxMessages
            .Where(m => m.Id == inboxId && m.Status == IntegrationInboxStatus.Received);

        query = previousAttemptAtUtc.HasValue
            ? query.Where(m => m.LastProcessingAttemptAtUtc == previousAttemptAtUtc.Value)
            : query.Where(m => m.LastProcessingAttemptAtUtc == null);

        var affected = await query.ExecuteUpdateAsync(
            s => s.SetProperty(m => m.LastProcessingAttemptAtUtc, nowUtc), ct);
        return affected == 1;
    }

    public async Task<ErpReceipt> ReprocessAsync(
        long inboxMessageId,
        int userId,
        CancellationToken ct = default)
    {
        var existing = await _db.IntegrationInboxMessages.AsNoTracking()
            .FirstOrDefaultAsync(m => m.Id == inboxMessageId, ct)
            ?? throw new NotFoundException(
                MessageCodes.ErpInboxMessageNotFound,
                $"Inbox message {inboxMessageId} was not found.",
                new Dictionary<string, string> { ["inboxMessageId"] = inboxMessageId.ToString(CultureInfo.InvariantCulture) });

        var nowUtc = _clock.UtcNow.UtcDateTime;
        if (!CanReprocess(existing, nowUtc))
            throw new BusinessRuleException(MessageCodes.ErpInboxNotRefused, "Only refused inbox messages can be reprocessed.");

        IntegrationInboxMessage updated = existing;
        var notificationsToDispatch = await UnitOfWork.RunAsync(_db, async () =>
        {
            _db.CurrentUserId = userId;
            var previousStatus = existing.Status;
            var claimAt = existing.LastProcessingAttemptAtUtc is { } previous && nowUtc < previous.AddTicks(TimeSpan.TicksPerMicrosecond)
                ? previous.AddTicks(TimeSpan.TicksPerMicrosecond)
                : nowUtc;
            var claimed = await _db.IntegrationInboxMessages
                .Where(m => m.Id == inboxMessageId && m.Status == previousStatus
                    && m.LastProcessingAttemptAtUtc == existing.LastProcessingAttemptAtUtc)
                .ExecuteUpdateAsync(setters => setters.SetProperty(m => m.LastProcessingAttemptAtUtc, claimAt), ct);
            if (claimed != 1)
                throw new BusinessRuleException(MessageCodes.ErpInboxReprocessChanged, "The inbox message changed. Refresh before reprocessing.");

            var trackedInbox = await _db.IntegrationInboxMessages.FirstAsync(m => m.Id == inboxMessageId, ct);
            trackedInbox.LastProcessingAttemptAtUtc = claimAt;
            var outcome = await DispatchHandlerAsync(trackedInbox.Type, trackedInbox.PayloadJson, ct);

            trackedInbox.Status = outcome.Accepted ? IntegrationInboxStatus.Processed : IntegrationInboxStatus.Refused;
            trackedInbox.Reason = FormatReason(outcome.Reasons);
            trackedInbox.ProcessedAtUtc = _clock.UtcNow.UtcDateTime;
            trackedInbox.ResultEntity = outcome.ResultEntity;
            trackedInbox.ResultId = outcome.ResultId;

            await _db.SaveChangesAsync(ct);

            await _audit.RecordUserEventAsync(
                "ERP_INBOX_REPROCESSED",
                AuditActionCategory.ImportExport,
                nameof(IntegrationInboxMessage),
                reason: trackedInbox.Reason ?? "Reprocessed successfully",
                entityId: trackedInbox.Id.ToString(CultureInfo.InvariantCulture),
                sourceContext: $"{trackedInbox.Type} ({trackedInbox.ExternalMessageId}) -> {trackedInbox.Status}",
                changes:
                [
                    new AuditFieldChange("Status", previousStatus.ToString(), trackedInbox.Status.ToString()),
                    new AuditFieldChange("ResultEntity", existing.ResultEntity, trackedInbox.ResultEntity),
                    new AuditFieldChange("ResultId", existing.ResultId?.ToString(CultureInfo.InvariantCulture), trackedInbox.ResultId?.ToString(CultureInfo.InvariantCulture))
                ],
                cancellationToken: ct);

            updated = trackedInbox;
            return outcome.Notifications;
        }, ct);

        var clientCode = updated.ClientId.HasValue
            ? await ResolveClientCodeAsync(updated.ClientId.Value, ct)
            : null;
        await DispatchPostCommitNotificationsAsync(updated, clientCode, notificationsToDispatch, ct);

        return BuildReceipt(updated);
    }

    private async Task<ErpInboundOutcome> DispatchHandlerAsync(string messageType, string payloadJson, CancellationToken ct)
    {
        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(payloadJson);
        }
        catch (JsonException ex)
        {
            return ErpInboundPayloadHelper.Refused($"Malformed JSON payload: {ex.Message}");
        }

        using (doc)
        {
            return messageType switch
            {
                TypeMaterialMaster => await new MaterialMasterHandler(_db, RaceHook).HandleAsync(doc.RootElement, ct),
                TypeInspectionLot => await new InspectionLotHandler(_db, _clock, RaceHook).HandleAsync(doc.RootElement, ct),
                TypeInspectionLotCancelled => await new InspectionLotCancelledHandler(_db, _clock).HandleAsync(doc.RootElement, ct),
                _ => ErpInboundPayloadHelper.Refused($"Unsupported ERP inbound message type '{messageType}'.")
            };
        }
    }

    private async Task DispatchPostCommitNotificationsAsync(
        IntegrationInboxMessage inbox,
        string? clientCode,
        IReadOnlyList<PostCommitErpNotification> notifications,
        CancellationToken ct)
    {
        if (notifications.Count == 0 || _notifications is null)
            return;

        try
        {
            var publishedAny = false;
            foreach (var item in notifications)
            {
                var headIds = _recipients is not null
                    ? await _recipients.RoleInSectionAsync(RoleType.SectionHead, item.SectionId, ct)
                    : await ResolveSectionHeadIdsAsync(item.SectionId, ct);

                if (headIds.Count == 0)
                    continue;

                await _notifications.PublishAsync(new NotificationRequest(
                    Type: item.Type,
                    UserIds: headIds,
                    Message: item.Message,
                    TargetType: item.TargetType,
                    TargetId: item.TargetId,
                    SectionId: item.SectionId,
                    DedupeKey: item.DedupeKey,
                    SampleId: item.SampleId), ct);
                publishedAny = true;
            }

            if (publishedAny)
                await _db.SaveChangesAsync(ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger?.LogError(
                ex,
                "Post-commit notification dispatch failed for ERP inbox message {InboxMessageId} ({MessageType}, {ExternalMessageId}).",
                inbox.Id, inbox.Type, inbox.ExternalMessageId);

            await RecordNotificationFailureAuditAsync(inbox, clientCode, notifications, ex, ct);
        }
    }

    private async Task RecordNotificationFailureAuditAsync(
        IntegrationInboxMessage inbox,
        string? clientCode,
        IReadOnlyList<PostCommitErpNotification> notifications,
        Exception ex,
        CancellationToken ct)
    {
        try
        {
            _db.ChangeTracker.Clear();
            var processName = !string.IsNullOrEmpty(clientCode)
                ? $"IntegrationClient:{clientCode}"
                : (inbox.ClientId.HasValue ? $"IntegrationClient:{inbox.ClientId.Value}" : "ErpInboxService");
            var types = string.Join(", ", notifications.Select(n => n.Type).Distinct());
            var reason = FormatReason([$"{MessageCodes.ErpPostCommitNotificationFailed} ({ex.GetType().Name}, inbox #{inbox.Id})"]);

            await _audit.RecordSystemEventAsync(
                systemProcessName: processName,
                actionCode: "ERP_POST_COMMIT_NOTIFICATION_FAILED",
                actionCategory: AuditActionCategory.ImportExport,
                recordType: nameof(IntegrationInboxMessage),
                reason: reason,
                sourceContext: $"{inbox.Type} ({inbox.ExternalMessageId}) -> {types}",
                entityId: inbox.Id.ToString(CultureInfo.InvariantCulture),
                cancellationToken: ct);
        }
        catch (Exception auditEx) when (auditEx is not OperationCanceledException)
        {
            _logger?.LogError(
                auditEx,
                "Failed to record post-commit notification failure audit event for ERP inbox message {InboxMessageId}.",
                inbox.Id);
        }
    }

    private async Task<IReadOnlyCollection<int>> ResolveSectionHeadIdsAsync(int sectionId, CancellationToken ct)
    {
        var section = await _db.DocumentSections.AsNoTracking()
            .Where(s => s.Id == sectionId && s.IsActive)
            .Select(s => new { s.Id, s.DepartmentId, DepartmentActive = s.Department.IsActive })
            .FirstOrDefaultAsync(ct);

        if (section is null)
            return Array.Empty<int>();

        return await _db.Users.AsNoTracking()
            .Where(u => u.IsActive
                && u.Role != null
                && u.Role.IsActive
                && u.Role.Type == RoleType.SectionHead
                && _db.UserOrgMemberships.Any(m =>
                    m.UserId == u.Id
                    && (m.SectionId == section.Id
                        || (m.SectionId == null && m.DepartmentId == section.DepartmentId && section.DepartmentActive))))
            .Select(u => u.Id)
            .Distinct()
            .ToListAsync(ct);
    }

    private async Task<string?> ResolveClientCodeAsync(int clientId, CancellationToken ct) =>
        await _db.IntegrationClients.AsNoTracking()
            .Where(c => c.Id == clientId)
            .Select(c => c.Code)
            .FirstOrDefaultAsync(ct);

    private static string ValidateEnvelopeText(
        string? raw, int maxLength, string requiredCode, string requiredMsg, string tooLongCode, string label)
    {
        if (string.IsNullOrWhiteSpace(raw))
            throw RuleError(requiredCode, requiredMsg);

        var trimmed = raw.Trim();
        if (trimmed.Length > maxLength)
        {
            throw RuleError(
                tooLongCode,
                $"{label} cannot exceed {maxLength} characters.",
                new Dictionary<string, string> { ["maxLength"] = maxLength.ToString(CultureInfo.InvariantCulture) });
        }

        return trimmed;
    }

    private static BusinessRuleException RuleError(string code, string message, Dictionary<string, string>? parameters = null) =>
        parameters is null ? new BusinessRuleException(code, message) : new BusinessRuleException(code, message, parameters);

    private static bool IsInboxUniqueViolation(DbUpdateException ex) =>
        string.Equals(GetUniqueConstraintName(ex), UniqueIndexNames.IntegrationInboxClientMessage, StringComparison.Ordinal);

    private static bool IsRetryableHandlerUniqueViolation(DbUpdateException ex) =>
        GetUniqueConstraintName(ex) is string constraintName && RetryableHandlerUniqueIndexes.Contains(constraintName);

    private static string? GetUniqueConstraintName(DbUpdateException ex)
    {
        if (ex.InnerException is not DbException { SqlState: "23505" } dbEx)
            return null;

        return dbEx.GetType().GetProperty("ConstraintName")?.GetValue(dbEx) as string;
    }

    private static bool IsTransientFailure(Exception ex)
    {
        for (var current = ex; current is not null; current = current.InnerException)
        {
            if (current is TimeoutException or IOException or SocketException)
                return true;

            if (current is DbException dbEx)
            {
                if (dbEx.IsTransient)
                    return true;

                var sqlState = dbEx.SqlState;
                if (!string.IsNullOrEmpty(sqlState)
                    && (sqlState is "40001" or "40P01" or "57014" or "57P03" or "53300"
                        || sqlState.StartsWith("08", StringComparison.Ordinal)))
                {
                    return true;
                }
            }
        }

        return false;
    }

    private static string? FormatReason(IReadOnlyList<string> reasons)
    {
        if (reasons.Count == 0)
            return null;

        var combined = string.Join("; ", reasons);
        return combined.Length > MaxReasonLength ? combined[..MaxReasonLength] : combined;
    }

    private static ErpReceipt BuildReceipt(IntegrationInboxMessage msg)
    {
        var reasons = string.IsNullOrWhiteSpace(msg.Reason)
            ? Array.Empty<string>()
            : msg.Reason.Split("; ", StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

        return new ErpReceipt(
            Accepted: msg.Status == IntegrationInboxStatus.Processed,
            Status: msg.Status,
            Reasons: reasons,
            InboxMessageId: msg.Id,
            ResultEntity: msg.ResultEntity,
            ResultId: msg.ResultId);
    }
}
