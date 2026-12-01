using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Interfaces;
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
        CancellationToken ct = default)
    {
        var sample = await db.Samples
            .Include(s => s.SectionSignoffs)
            .FirstOrDefaultAsync(s => s.Id == sampleId, ct);
        if (sample is null)
            return;

        // Non-SAP fast path: gate applies only to SAP-linked samples.
        if (sample.ExpectedSampleId is null && string.IsNullOrWhiteSpace(sample.InspectionLotNumber))
            return;

        // Pre-decision fast path: allow freely until the sample has reached Approved/Rejected
        // or an ERP UsageDecision outbox message exists (covers a second change after reopen).
        var hasUsageDecision = await db.IntegrationOutboxMessages.AsNoTracking()
            .AnyAsync(m => m.Channel == IntegrationOutboxChannel.Erp
                && m.SampleId == sample.Id
                && m.Type == "UsageDecision", ct);
        if (sample.Status is not (SampleStatus.Approved or SampleStatus.Rejected) && !hasUsageDecision)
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

        var originalApprovers = new HashSet<int>();
        if (sample.ApprovedByUserId is int sampleApprover)
            originalApprovers.Add(sampleApprover);
        foreach (var signoff in sample.SectionSignoffs)
        {
            if (signoff.ApprovedByUserId is int sectionApprover)
                originalApprovers.Add(sectionApprover);
        }

        if (originalApprovers.Contains(qaUser.Id))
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

        // Put all undelivered ERP outbox rows for this sample on hold; Delivered rows stay immutable.
        var undelivered = await db.IntegrationOutboxMessages
            .Where(m => m.Channel == IntegrationOutboxChannel.Erp
                && m.SampleId == sample.Id
                && (m.Status == IntegrationOutboxStatus.Pending
                    || m.Status == IntegrationOutboxStatus.Sending
                    || m.Status == IntegrationOutboxStatus.Failed))
            .OrderBy(m => m.Id)
            .ToListAsync(ct);

        var heldIds = new List<long>(undelivered.Count);
        foreach (var message in undelivered)
        {
            message.Status = IntegrationOutboxStatus.Held;
            message.HeldByUserId = qaUser.Id;
            message.HeldReason = heldReason;
            message.PickedUpByAgentCode = null;
            message.PickedUpAtUtc = null;
            heldIds.Add(message.Id);
        }

        // Create one open manual SAP correction task per sample (do not duplicate if one is already open).
        var hasOpenTask = await db.ErpManualCorrectionTasks
            .AnyAsync(t => t.SampleId == sample.Id && t.ClosedAtUtc == null, ct);
        if (!hasOpenTask)
        {
            db.ErpManualCorrectionTasks.Add(new ErpManualCorrectionTask
            {
                SampleId = sample.Id,
                InspectionLotNumber = sample.InspectionLotNumber ?? string.Empty,
                CreatedAtUtc = now,
                CreatedByUserId = qaUser.Id,
                Reason = trimmedReason
            });
        }

        // Attribute the explicit approval audit event to the QA user, then restore actingUserId.
        db.CurrentUserId = qaUser.Id;
        try
        {
            var changes = new List<AuditFieldChange>
            {
                new("ChangeKind", null, kind.ToString()),
                new("ActingUserId", null, actingUserId.ToString(CultureInfo.InvariantCulture)),
                new("SampleVersion", null, sample.Version.ToString(CultureInfo.InvariantCulture)),
                new("InspectionLotNumber", null, sample.InspectionLotNumber),
                new("HeldMessageIds", null, heldIds.Count == 0 ? "none" : string.Join(",", heldIds))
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
}
