using System.Data.Common;
using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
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

    private readonly IMicroLimsDbContext _db;
    private readonly IAuditEventService _audit;
    private readonly ILabClock _clock;
    private readonly INotificationPublisher? _notifications;
    private readonly NotificationRecipients? _recipients;

    public ErpInboxService(
        IMicroLimsDbContext db,
        IAuditEventService audit,
        ILabClock? clock = null,
        INotificationPublisher? notifications = null,
        NotificationRecipients? recipients = null)
    {
        _db = db;
        _audit = audit;
        _clock = clock ?? LabClock.Default;
        _notifications = notifications;
        _recipients = recipients;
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

        // 1. Idempotency fast path: return the stored receipt without re-running handlers.
        var existing = await _db.IntegrationInboxMessages.AsNoTracking()
            .FirstOrDefaultAsync(m => m.ClientId == clientId && m.ExternalMessageId == externalMessageId, ct);
        if (existing is not null)
            return BuildReceipt(existing);

        var payloadJson = envelope.Payload.ValueKind == JsonValueKind.Undefined
            ? "{}"
            : envelope.Payload.GetRawText();

        var inbox = new IntegrationInboxMessage
        {
            ClientId = clientId,
            Transport = transport,
            ExternalMessageId = externalMessageId,
            Type = messageType,
            PayloadJson = payloadJson,
            ReceivedAtUtc = _clock.UtcNow.UtcDateTime,
            Status = IntegrationInboxStatus.Received
        };

        // 2. Persist the inbox row first; handle concurrent duplicate delivery via unique constraint.
        _db.IntegrationInboxMessages.Add(inbox);
        try
        {
            await _db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException ex) when (IsUniqueViolation(ex))
        {
            _db.Entry(inbox).State = EntityState.Detached;
            var winner = await _db.IntegrationInboxMessages.AsNoTracking()
                .FirstOrDefaultAsync(m => m.ClientId == clientId && m.ExternalMessageId == externalMessageId, ct);
            if (winner is not null)
                return BuildReceipt(winner);
            throw;
        }

        // 3. Execute handler inside a transaction; refused messages persist Refused status without domain side effects.
        var clientCode = await ResolveClientCodeAsync(clientId, ct);
        var notificationsToDispatch = await UnitOfWork.RunAsync(_db, async () =>
        {
            if (_db.CurrentUserId is null && string.IsNullOrEmpty(_db.CurrentAgentCode) && string.IsNullOrEmpty(_db.CurrentSystemProcessName))
            {
                _db.CurrentSystemProcessName = string.IsNullOrEmpty(clientCode)
                    ? $"IntegrationClient:{clientId}"
                    : $"IntegrationClient:{clientCode}";
            }

            var trackedInbox = await _db.IntegrationInboxMessages.FirstAsync(m => m.Id == inbox.Id, ct);
            var outcome = await DispatchHandlerAsync(trackedInbox.Type, trackedInbox.PayloadJson, ct);

            trackedInbox.Status = outcome.Accepted ? IntegrationInboxStatus.Processed : IntegrationInboxStatus.Refused;
            trackedInbox.Reason = FormatReason(outcome.Reasons);
            trackedInbox.ProcessedAtUtc = _clock.UtcNow.UtcDateTime;
            trackedInbox.ResultEntity = outcome.ResultEntity;
            trackedInbox.ResultId = outcome.ResultId;

            await _db.SaveChangesAsync(ct);
            inbox = trackedInbox;
            return outcome.Notifications;
        }, ct);

        // 4. Post-commit notifications only after the transaction has committed.
        await DispatchPostCommitNotificationsAsync(notificationsToDispatch, ct);

        return BuildReceipt(inbox);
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

        if (existing.Status != IntegrationInboxStatus.Refused)
            throw new BusinessRuleException(MessageCodes.ErpInboxNotRefused, "Only refused inbox messages can be reprocessed.");

        IntegrationInboxMessage updated = existing;
        var notificationsToDispatch = await UnitOfWork.RunAsync(_db, async () =>
        {
            _db.CurrentUserId = userId;
            var trackedInbox = await _db.IntegrationInboxMessages.FirstAsync(m => m.Id == inboxMessageId, ct);
            if (trackedInbox.Status != IntegrationInboxStatus.Refused)
                throw new BusinessRuleException(MessageCodes.ErpInboxNotRefused, "Only refused inbox messages can be reprocessed.");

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
                    new AuditFieldChange("Status", IntegrationInboxStatus.Refused.ToString(), trackedInbox.Status.ToString()),
                    new AuditFieldChange("ResultEntity", null, trackedInbox.ResultEntity),
                    new AuditFieldChange("ResultId", null, trackedInbox.ResultId?.ToString(CultureInfo.InvariantCulture))
                ],
                cancellationToken: ct);

            updated = trackedInbox;
            return outcome.Notifications;
        }, ct);

        await DispatchPostCommitNotificationsAsync(notificationsToDispatch, ct);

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
                TypeMaterialMaster => await new MaterialMasterHandler(_db).HandleAsync(doc.RootElement, ct),
                TypeInspectionLot => await new InspectionLotHandler(_db, _clock).HandleAsync(doc.RootElement, ct),
                TypeInspectionLotCancelled => await new InspectionLotCancelledHandler(_db, _clock).HandleAsync(doc.RootElement, ct),
                _ => ErpInboundPayloadHelper.Refused($"Unsupported ERP inbound message type '{messageType}'.")
            };
        }
    }

    private async Task DispatchPostCommitNotificationsAsync(
        IReadOnlyList<PostCommitErpNotification> notifications, CancellationToken ct)
    {
        if (notifications.Count == 0 || _notifications is null)
            return;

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

    private static bool IsUniqueViolation(DbUpdateException ex) =>
        ex.InnerException is DbException { SqlState: "23505" };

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
