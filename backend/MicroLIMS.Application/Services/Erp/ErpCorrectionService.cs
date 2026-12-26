using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Erp;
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

// QA-only operations for held ERP outbox messages and manual SAP correction tasks.
public sealed class ErpCorrectionService(
    IMicroLimsDbContext db,
    IElectronicSignatureService signatures,
    PermissionService permissions,
    IAuditEventService audit,
    ErpDecisionPayloadBuilder payloadBuilder,
    TimeProvider? clock = null)
{
    public const string HoldReleasedActionCode = "ERP_OUTBOX_HOLD_RELEASED";
    public const string ManualTaskClosedActionCode = "ERP_MANUAL_CORRECTION_TASK_CLOSED";
    public const int MaxReleaseReasonLength = 1000;
    public const int MaxCloseCommentLength = 2000;

    private readonly TimeProvider _clock = clock ?? TimeProvider.System;

    public async Task<ErpOutboxReleaseDto> ReleaseHeldOutboxMessageAsync(
        long outboxMessageId,
        int actingUserId,
        string qaUsername,
        string qaPassword,
        string reason,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        var normalizedUsername = qaUsername?.Trim() ?? string.Empty;
        if (normalizedUsername.Length == 0)
            throw new BusinessRuleException(
                MessageCodes.ErpCorrectionQaUsernameRequired,
                "QA approver username is required.");

        if (string.IsNullOrWhiteSpace(qaPassword))
            throw new BusinessRuleException(
                MessageCodes.ErpCorrectionQaPasswordRequired,
                "QA approver password is required.");

        var trimmedReason = reason?.Trim() ?? string.Empty;
        if (trimmedReason.Length == 0)
            throw new BusinessRuleException(
                MessageCodes.ErpOutboxReleaseReasonRequired,
                "A reason is required to release a held ERP outbox message.");

        if (trimmedReason.Length > MaxReleaseReasonLength)
            throw new BusinessRuleException(
                MessageCodes.ErpOutboxReleaseReasonTooLong,
                $"Held message release reason cannot exceed {MaxReleaseReasonLength} characters.",
                new Dictionary<string, string> { ["maxLength"] = MaxReleaseReasonLength.ToString(CultureInfo.InvariantCulture) });

        var now = _clock.GetUtcNow().UtcDateTime;

        return await UnitOfWork.RunAsync(db, async () =>
        {
            var lowered = normalizedUsername.ToLowerInvariant();
            var qaUser = await db.Users.AsNoTracking()
                .FirstOrDefaultAsync(u => u.Username.ToLower() == lowered && u.IsActive, ct);

            if (qaUser is null
                || qaUser.Id != actingUserId
                || !await permissions.UserHasPermissionAsync(qaUser.Id, PermissionConstants.ErpApproveCorrection, ct))
            {
                throw new CodedAccessDeniedException(
                    MessageCodes.ErpCorrectionApproverUnauthorized,
                    "The specified user is not authorized to release held ERP outbox messages.");
            }

            var message = await db.IntegrationOutboxMessages.AsNoTracking()
                .FirstOrDefaultAsync(m => m.Id == outboxMessageId, ct)
                ?? throw new NotFoundException(
                    MessageCodes.ErpOutboxMessageNotFound,
                    $"Outbox message {outboxMessageId} was not found.",
                    new Dictionary<string, string> { ["messageId"] = outboxMessageId.ToString(CultureInfo.InvariantCulture) });

            if (message.Channel != IntegrationOutboxChannel.Erp || message.Status != IntegrationOutboxStatus.Held)
                throw new BusinessRuleException(
                    MessageCodes.ErpOutboxNotHeld,
                    "Only held ERP outbox messages can be released.");

            Sample? sample = null;
            if (message.SampleId is int sampleId)
            {
                await OosGate.LockSampleDecisionAsync(db, sampleId, ct);
                sample = await db.Samples.AsNoTracking().SingleOrDefaultAsync(s => s.Id == sampleId, ct);
            }

            if (sample is null || sample.Status is not (SampleStatus.Approved or SampleStatus.Rejected))
                throw new BusinessRuleException(
                    MessageCodes.ErpOutboxReleaseSampleNotDecided,
                    "The sample must be approved or rejected before a held ERP message can be released.");

            if (await db.SignatureRequests.AsNoTracking()
                .AnyAsync(r => r.SampleId == sample.Id && r.Status == SignatureRequestStatus.Waiting, ct))
                throw new BusinessRuleException(
                    MessageCodes.ErpOutboxReleaseWaitingRequestExists,
                    "Cannot release a held ERP message while a signature request is waiting for this sample.");

            if (await db.ErpManualCorrectionTasks.AsNoTracking()
                .AnyAsync(t => t.SampleId == sample.Id && t.ClosedAtUtc == null, ct))
                throw new BusinessRuleException(
                    MessageCodes.ErpOutboxReleaseOpenTaskExists,
                    "Cannot release a held ERP message while an open manual SAP correction task exists for this sample.");

            var payloadRebuilt = false;
            var payloadJson = message.PayloadJson;

            // Determine whether the message was originally held for configuration reasons
            // (directly by ErpFinalDecisionHook, or before a SignatureRequest took over the hold).
            var originallyHeldForConfig = message.HeldByUserId is null
                || await db.SignatureRequestOutboxHolds.AsNoTracking()
                    .AnyAsync(h => h.OutboxMessageId == message.Id
                        && h.RestoredAtUtc == null
                        && h.PriorStatus == IntegrationOutboxStatus.Held
                        && h.PriorHeldByUserId == null, ct);

            if (message.Type == "Certificate")
            {
                if (string.IsNullOrWhiteSpace(message.AttachmentStorageKey) || string.IsNullOrWhiteSpace(message.AttachmentSha256))
                    throw new BusinessRuleException(
                        MessageCodes.ErpOutboxReleaseCertificateIncomplete,
                        "Cannot release a held certificate message because the archived certificate attachment is missing.");
            }
            else if (originallyHeldForConfig)
            {
                // Row was held by ErpFinalDecisionHook for configuration reasons (missing/inactive mapping,
                // no mapped results, or duplicate characteristic). Rebuild from recorded data through the
                // current mapping; refuse with the same code if still unresolved.
                var lot = message.InspectionLotNumber ?? sample.InspectionLotNumber
                    ?? throw new BusinessRuleException(
                        MessageCodes.ErpLinkedSampleLotNumberRequired,
                        "An ERP-linked sample requires an inspection lot number.");

                if (message.Type == "UsageDecision")
                {
                    var built = await payloadBuilder.BuildUsageDecisionAsync(sample, lot, ct);
                    if (built.HoldCode is string code)
                        throw new BusinessRuleException(code, built.HoldReason!, built.HoldParameters);

                    payloadJson = built.PayloadJson;
                    payloadRebuilt = true;
                }
                else if (message.Type == "Results")
                {
                    var built = await payloadBuilder.BuildResultsAsync(sample.Id, lot, ct);
                    if (built.HoldCode is string code)
                        throw new BusinessRuleException(code, built.HoldReason!, built.HoldParameters);

                    payloadJson = built.PayloadJson;
                    payloadRebuilt = true;
                }
            }

            db.CurrentUserId = qaUser.Id;
            await signatures.SignAsync(
                qaUser.Id,
                qaPassword,
                SignatureMeaning.ErpHeldMessageReleased,
                nameof(IntegrationOutboxMessage),
                checked((int)message.Id),
                $"[ReleaseHold] ({message.Type}, {message.MessageGuid:D}) {trimmedReason}",
                ipAddress,
                ct);

            var updated = await db.IntegrationOutboxMessages
                .Where(m => m.Id == message.Id && m.Channel == IntegrationOutboxChannel.Erp
                    && m.Status == IntegrationOutboxStatus.Held
                    && m.HeldByUserId == message.HeldByUserId && m.HeldReason == message.HeldReason)
                .ExecuteUpdateAsync(setters => setters
                    .SetProperty(m => m.Status, IntegrationOutboxStatus.Pending)
                    .SetProperty(m => m.PayloadJson, payloadJson)
                    .SetProperty(m => m.Attempts, 0)
                    .SetProperty(m => m.NextAttemptAtUtc, now)
                    .SetProperty(m => m.LastError, (string?)null)
                    .SetProperty(m => m.HeldByUserId, (int?)null)
                    .SetProperty(m => m.HeldReason, (string?)null)
                    .SetProperty(m => m.PickedUpByAgentCode, (string?)null)
                    .SetProperty(m => m.PickedUpAtUtc, (DateTime?)null), ct);
            if (updated == 0)
                throw new BusinessRuleException(MessageCodes.ErpOutboxNotHeld, "Only held ERP outbox messages can be released.");

            await audit.RecordUserEventAsync(
                HoldReleasedActionCode,
                AuditActionCategory.ImportExport,
                nameof(IntegrationOutboxMessage),
                reason: trimmedReason,
                entityId: message.Id.ToString(CultureInfo.InvariantCulture),
                sourceContext: $"{message.Channel}:{message.Type} ({message.MessageGuid:D})",
                changes:
                [
                    new AuditFieldChange("Status", IntegrationOutboxStatus.Held.ToString(), IntegrationOutboxStatus.Pending.ToString()),
                    new AuditFieldChange("PreviousHeldReason", message.HeldReason, null),
                    new AuditFieldChange("PayloadRebuilt", null, payloadRebuilt.ToString())
                ],
                sampleId: message.SampleId,
                cancellationToken: ct);

            return new ErpOutboxReleaseDto(
                message.Id,
                message.MessageGuid,
                IntegrationOutboxStatus.Pending,
                0,
                now,
                payloadRebuilt);
        }, ct);
    }

    public async Task<ErpManualCorrectionTaskDto> CloseManualCorrectionTaskAsync(
        int taskId,
        int qaUserId,
        string comment,
        CancellationToken ct = default)
    {
        var trimmedComment = comment?.Trim() ?? string.Empty;
        if (trimmedComment.Length == 0)
            throw new BusinessRuleException(
                MessageCodes.ErpManualTaskCloseCommentRequired,
                "A closing comment is required to close a manual SAP correction task.");

        if (trimmedComment.Length > MaxCloseCommentLength)
            throw new BusinessRuleException(
                MessageCodes.ErpManualTaskCloseCommentTooLong,
                $"Manual correction task closing comment cannot exceed {MaxCloseCommentLength} characters.",
                new Dictionary<string, string> { ["maxLength"] = MaxCloseCommentLength.ToString(CultureInfo.InvariantCulture) });

        var now = _clock.GetUtcNow().UtcDateTime;

        return await UnitOfWork.RunAsync(db, async () =>
        {
            if (!await permissions.UserHasPermissionAsync(qaUserId, PermissionConstants.ErpApproveCorrection, ct))
                throw new CodedAccessDeniedException(
                    MessageCodes.ErpCorrectionApproverUnauthorized,
                    "The user is not authorized to close manual SAP correction tasks.");

            var task = await db.ErpManualCorrectionTasks
                .FirstOrDefaultAsync(t => t.Id == taskId, ct)
                ?? throw new NotFoundException(
                    MessageCodes.ErpManualTaskNotFound,
                    $"Manual SAP correction task {taskId} was not found.",
                    new Dictionary<string, string> { ["taskId"] = taskId.ToString(CultureInfo.InvariantCulture) });

            RecordVersion.EnsureCurrent(db, task);

            if (task.ClosedAtUtc is not null)
                throw new BusinessRuleException(
                    MessageCodes.ErpManualTaskAlreadyClosed,
                    "This manual SAP correction task is already closed.");

            db.CurrentUserId = qaUserId;
            task.ClosedByUserId = qaUserId;
            task.ClosedAtUtc = now;
            task.ClosedComment = trimmedComment;

            await db.SaveChangesAsync(ct);

            await audit.RecordUserEventAsync(
                ManualTaskClosedActionCode,
                AuditActionCategory.Other,
                nameof(ErpManualCorrectionTask),
                reason: trimmedComment,
                entityId: task.Id.ToString(CultureInfo.InvariantCulture),
                changes:
                [
                    new AuditFieldChange("InspectionLotNumber", null, task.InspectionLotNumber),
                    new AuditFieldChange("ClosedAtUtc", null, now.ToString("O", CultureInfo.InvariantCulture)),
                    new AuditFieldChange("ClosedComment", null, trimmedComment)
                ],
                sampleId: task.SampleId,
                cancellationToken: ct);

            return ToDto(task);
        }, ct);
    }

    public async Task<IReadOnlyList<ErpManualCorrectionTaskDto>> ListManualCorrectionTasksAsync(
        bool? openOnly = null,
        int page = 1,
        int pageSize = 50,
        CancellationToken ct = default,
        IQueryable<int>? readableSampleIds = null)
    {
        var (clampedPage, clampedSize) = Paging.Normalize(page, pageSize, 50);

        var query = db.ErpManualCorrectionTasks.AsNoTracking();
        if (readableSampleIds is not null)
            query = query.Where(t => readableSampleIds.Contains(t.SampleId));
        if (openOnly == true)
            query = query.Where(t => t.ClosedAtUtc == null);
        else if (openOnly == false)
            query = query.Where(t => t.ClosedAtUtc != null);

        return await query
            .OrderByDescending(t => t.CreatedAtUtc)
            .ThenByDescending(t => t.Id)
            .Skip((int)Math.Min((long)(clampedPage - 1) * clampedSize, int.MaxValue))
            .Take(clampedSize)
            .Select(t => new ErpManualCorrectionTaskDto(
                t.Id,
                t.Version,
                t.SampleId,
                t.InspectionLotNumber,
                t.CreatedAtUtc,
                t.CreatedByUserId,
                t.Reason,
                t.ClosedByUserId,
                t.ClosedAtUtc,
                t.ClosedComment))
            .ToListAsync(ct);
    }

    private static ErpManualCorrectionTaskDto ToDto(ErpManualCorrectionTask task) => new(
        task.Id,
        task.Version,
        task.SampleId,
        task.InspectionLotNumber,
        task.CreatedAtUtc,
        task.CreatedByUserId,
        task.Reason,
        task.ClosedByUserId,
        task.ClosedAtUtc,
        task.ClosedComment);
}
