using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Erp;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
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

            var tracked = await db.IntegrationOutboxMessages
                .FirstOrDefaultAsync(m => m.Id == outboxMessageId, ct)
                ?? throw new NotFoundException(
                    MessageCodes.ErpOutboxMessageNotFound,
                    $"Outbox message {outboxMessageId} was not found.",
                    new Dictionary<string, string> { ["messageId"] = outboxMessageId.ToString(CultureInfo.InvariantCulture) });

            if (tracked.Channel != IntegrationOutboxChannel.Erp || tracked.Status != IntegrationOutboxStatus.Held)
                throw new BusinessRuleException(
                    MessageCodes.ErpOutboxNotHeld,
                    "Only held ERP outbox messages can be released.");

            if (tracked.SampleId is int sampleId)
            {
                var hasOpenTask = await db.ErpManualCorrectionTasks.AsNoTracking()
                    .AnyAsync(t => t.SampleId == sampleId && t.ClosedAtUtc == null, ct);
                if (hasOpenTask)
                    throw new BusinessRuleException(
                        MessageCodes.ErpOutboxReleaseOpenTaskExists,
                        "Cannot release a held ERP message while an open manual SAP correction task exists for this sample.");
            }

            var payloadRebuilt = false;

            if (tracked.Type == "Certificate")
            {
                if (string.IsNullOrWhiteSpace(tracked.AttachmentStorageKey) || string.IsNullOrWhiteSpace(tracked.AttachmentSha256))
                    throw new BusinessRuleException(
                        MessageCodes.ErpOutboxReleaseCertificateIncomplete,
                        "Cannot release a held certificate message because the archived certificate attachment is missing.");
            }
            else if (tracked.HeldByUserId is null && tracked.SampleId is int sid)
            {
                // Row was held by ErpFinalDecisionHook for configuration reasons (missing/inactive mapping,
                // no mapped results, or duplicate characteristic). Rebuild from recorded data through the
                // current mapping; refuse with the same code if still unresolved.
                var sample = await db.Samples.AsNoTracking()
                    .FirstOrDefaultAsync(s => s.Id == sid, ct)
                    ?? throw new NotFoundException(
                        MessageCodes.SampleNotFound,
                        $"Sample {sid} not found.",
                        new Dictionary<string, string> { ["sampleId"] = sid.ToString(CultureInfo.InvariantCulture) });

                var lot = tracked.InspectionLotNumber ?? sample.InspectionLotNumber
                    ?? throw new BusinessRuleException(
                        MessageCodes.ErpLinkedSampleLotNumberRequired,
                        "An ERP-linked sample requires an inspection lot number.");

                if (tracked.Type == "UsageDecision")
                {
                    var built = await payloadBuilder.BuildUsageDecisionAsync(sample, lot, ct);
                    if (built.HoldCode is string code)
                        throw new BusinessRuleException(code, built.HoldReason!, built.HoldParameters);

                    tracked.PayloadJson = built.PayloadJson;
                    payloadRebuilt = true;
                }
                else if (tracked.Type == "Results")
                {
                    var built = await payloadBuilder.BuildResultsAsync(sid, lot, ct);
                    if (built.HoldCode is string code)
                        throw new BusinessRuleException(code, built.HoldReason!, built.HoldParameters);

                    tracked.PayloadJson = built.PayloadJson;
                    payloadRebuilt = true;
                }
            }

            db.CurrentUserId = qaUser.Id;
            await signatures.SignAsync(
                qaUser.Id,
                qaPassword,
                SignatureMeaning.ErpHeldMessageReleased,
                nameof(IntegrationOutboxMessage),
                checked((int)tracked.Id),
                $"[ReleaseHold] ({tracked.Type}, {tracked.MessageGuid:D}) {trimmedReason}",
                ipAddress,
                ct);

            var previousHeldReason = tracked.HeldReason;
            tracked.Status = IntegrationOutboxStatus.Pending;
            tracked.Attempts = 0;
            tracked.NextAttemptAtUtc = now;
            tracked.LastError = null;
            tracked.HeldByUserId = null;
            tracked.HeldReason = null;
            tracked.PickedUpByAgentCode = null;
            tracked.PickedUpAtUtc = null;

            await db.SaveChangesAsync(ct);

            await audit.RecordUserEventAsync(
                HoldReleasedActionCode,
                AuditActionCategory.ImportExport,
                nameof(IntegrationOutboxMessage),
                reason: trimmedReason,
                entityId: tracked.Id.ToString(CultureInfo.InvariantCulture),
                sourceContext: $"{tracked.Channel}:{tracked.Type} ({tracked.MessageGuid:D})",
                changes:
                [
                    new AuditFieldChange("Status", IntegrationOutboxStatus.Held.ToString(), IntegrationOutboxStatus.Pending.ToString()),
                    new AuditFieldChange("PreviousHeldReason", previousHeldReason, null),
                    new AuditFieldChange("PayloadRebuilt", null, payloadRebuilt.ToString())
                ],
                sampleId: tracked.SampleId,
                cancellationToken: ct);

            return new ErpOutboxReleaseDto(
                tracked.Id,
                tracked.MessageGuid,
                tracked.Status,
                tracked.Attempts,
                tracked.NextAttemptAtUtc,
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
        CancellationToken ct = default)
    {
        var (clampedPage, clampedSize) = Paging.Normalize(page, pageSize, 50);

        var query = db.ErpManualCorrectionTasks.AsNoTracking();
        if (openOnly == true)
            query = query.Where(t => t.ClosedAtUtc == null);
        else if (openOnly == false)
            query = query.Where(t => t.ClosedAtUtc != null);

        return await query
            .OrderByDescending(t => t.CreatedAtUtc)
            .ThenByDescending(t => t.Id)
            .Skip((clampedPage - 1) * clampedSize)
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
