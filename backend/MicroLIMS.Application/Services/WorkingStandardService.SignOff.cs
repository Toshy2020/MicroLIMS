using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services;

// Sign-off flow (spec 2026-10-03): review, return, reject, approve.
// Every signing method validates state first (a refused action leaves no
// signature), signs, then mutates.
public partial class WorkingStandardService
{
    private const string EntityType = "WorkingStandardQualification";

    public async Task<WorkingStandardQualificationDto> ReviewAsync(int id, WorkingStandardSignRequest r, int userId, string? ip, CancellationToken ct = default)
    {
        var q = await LoadAsync(id, userId, ct);
        if (q.Status != WorkingStandardQualificationStatus.Assayed)
            throw new BusinessRuleException(MessageCodes.StandardOnlyAssayedCanReview, "Only an assayed qualification can be reviewed.");
        RequireRecordedSubmitter(q);
        if (!q.Passed) throw new BusinessRuleException(MessageCodes.StandardFailedOnlyCanReject, "A failed qualification can only be rejected.");
        if (userId == q.PreparedByUserId)
            throw new BusinessRuleException(MessageCodes.StandardSubmitterCannotReview, "The analyst who submitted the qualification cannot review it.");
        await RequireRunNotAbandonedAsync(q.Id, ct);

        var sig = await _signatures.SignAsync(userId, r.Password, SignatureMeaning.Reviewed, EntityType, q.Id, r.Comment, ip);
        q.Status = WorkingStandardQualificationStatus.Reviewed;
        q.ReviewedByUserId = userId;
        q.ReviewedAt = _clock.UtcNow.UtcDateTime;
        q.ReviewedSignature = sig;
        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync(ct);
        return await GetAsync(id, userId, ct);
    }

    // No signature: the reason and the audit trail record the return.
    public async Task<WorkingStandardQualificationDto> ReturnAsync(int id, WorkingStandardReturnRequest r, int userId, CancellationToken ct = default)
    {
        var q = await LoadAsync(id, userId, ct);
        if (q.Status != WorkingStandardQualificationStatus.Assayed)
            throw new BusinessRuleException(MessageCodes.StandardOnlyAssayedCanReturn, "Only an assayed qualification can be returned.");
        RequireRecordedSubmitter(q);
        if (userId == q.PreparedByUserId)
            throw new BusinessRuleException(MessageCodes.StandardSubmitterCannotReturn, "The analyst who submitted the qualification cannot return it.");
        var reason = RequireReason(r.Reason);

        q.Status = WorkingStandardQualificationStatus.Draft;
        q.ReturnReason = reason;
        q.MeanAssayPercent = null;
        q.RsdPercent = null;
        q.PotencyPercent = null;
        q.ReplicateAssaysJson = null;
        q.FailureReasons = null;
        q.Passed = false;
        q.PreparedByUserId = null;
        q.PreparedAt = null;
        q.PreparedSignature = null;
        q.PreparedSignatureId = null;
        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync(ct);
        return await GetAsync(id, userId, ct);
    }

    public async Task<WorkingStandardQualificationDto> RejectAtReviewAsync(int id, WorkingStandardReasonRequest r, int userId, string? ip, CancellationToken ct = default)
    {
        var q = await LoadAsync(id, userId, ct);
        if (q.Status != WorkingStandardQualificationStatus.Assayed)
            throw new BusinessRuleException(MessageCodes.StandardOnlyAssayedCanRejectAtReview, "Only an assayed qualification can be rejected at review.");
        RequireRecordedSubmitter(q);
        if (userId == q.PreparedByUserId)
            throw new BusinessRuleException(MessageCodes.StandardSubmitterCannotRejectAtReview, "The analyst who submitted the qualification cannot reject it at review.");
        return await RejectAsync(q, r, userId, ip, ct);
    }

    public async Task<WorkingStandardQualificationDto> RejectAtApprovalAsync(int id, WorkingStandardReasonRequest r, int userId, string? ip, CancellationToken ct = default)
    {
        var q = await LoadAsync(id, userId, ct);
        if (q.Status != WorkingStandardQualificationStatus.Reviewed)
            throw new BusinessRuleException(MessageCodes.StandardOnlyReviewedCanRejectAtApproval, "Only a reviewed qualification can be rejected at approval.");
        if (userId == q.PreparedByUserId)
            throw new BusinessRuleException(MessageCodes.StandardSubmitterCannotRejectAtApproval, "The analyst who submitted the qualification cannot reject it at approval.");
        if (userId == q.ReviewedByUserId)
            throw new BusinessRuleException(MessageCodes.StandardReviewerCannotRejectAtApproval, "The reviewer cannot also reject the qualification at approval.");
        return await RejectAsync(q, r, userId, ip, ct);
    }

    public async Task<WorkingStandardQualificationDto> ApproveAsync(int id, WorkingStandardSignRequest r, int userId, string? ip, CancellationToken ct = default)
    {
        var q = await LoadAsync(id, userId, ct);
        if (q.Status != WorkingStandardQualificationStatus.Reviewed)
            throw new BusinessRuleException(MessageCodes.StandardOnlyReviewedCanApprove, "Only a reviewed qualification can be approved.");
        if (!q.Passed) throw new BusinessRuleException(MessageCodes.StandardFailedOnlyCanReject, "A failed qualification can only be rejected.");
        if (userId == q.PreparedByUserId)
            throw new BusinessRuleException(MessageCodes.StandardSubmitterCannotApprove, "The analyst who submitted the qualification cannot approve it.");
        if (userId == q.ReviewedByUserId)
            throw new BusinessRuleException(MessageCodes.StandardReviewerCannotApprove, "The reviewer cannot also approve the qualification.");
        await RequireRunNotAbandonedAsync(q.Id, ct);

        var sig = await _signatures.SignAsync(userId, r.Password, SignatureMeaning.Approved, EntityType, q.Id, r.Comment, ip);

        var nowUtc = _clock.UtcNow.UtcDateTime;
        var expiry = _clock.LabToday.AddMonths(WorkingStandardRules.ValidityMonths).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        if (q.Kind == WorkingStandardQualificationKind.Initial)
        {
            var code = await SolutionPreparationCode.NextAsync(
                _db.Materials.Where(m => m.MaterialType == MaterialType.WorkingStandard && m.Code != null).Select(m => m.Code!),
                "WS-", _clock.ToLabLocal(nowUtc), ct);
            q.WorkingStandardMaterial = new Material
            {
                SectionId = q.SectionId, MaterialType = MaterialType.WorkingStandard,
                StockId = await StockIdGenerator.NextAsync(_sequences, _clock, nowUtc, ct),
                MaterialMasterEntryId = q.MaterialMasterEntryId, MaterialName = q.MaterialMasterEntry!.Name,
                ManufacturerName = "In-house", BatchNumber = q.SourceBatchNumber,
                ReceivingDate = nowUtc, ExpiryDate = expiry, Code = code, Location = q.Location!,
                QuantityReceived = q.QuantityGrams!.Value, QuantityRemaining = q.QuantityGrams.Value, Unit = MaterialUnit.Gram,
                Purity = q.PotencyPercent, MoisturePercent = q.MoisturePercent,
                CreatedByUserId = userId, CreatedAt = nowUtc, LastModifiedByUserId = userId, LastModifiedAt = nowUtc,
            };
            _db.Materials.Add(q.WorkingStandardMaterial);
        }
        else
        {
            var lot = q.WorkingStandardMaterial!;
            lot.Purity = q.PotencyPercent;
            lot.MoisturePercent = q.MoisturePercent;
            lot.ExpiryDate = expiry;
            lot.LastModifiedByUserId = userId;
            lot.LastModifiedAt = nowUtc;
        }

        q.Status = WorkingStandardQualificationStatus.Approved;
        q.ApprovedByUserId = userId;
        q.ApprovedAt = nowUtc;
        q.ApprovedSignature = sig;
        _db.CurrentUserId = userId;
        if (!await _db.TrySaveChangesAsync(UniqueIndexNames.WorkingStandardCode))
            throw new BusinessRuleException(MessageCodes.StandardApprovalCodeClash, "Another approval took that working standard code at the same moment - sign again.");
        return await GetAsync(id, userId, ct);
    }

    private async Task<WorkingStandardQualificationDto> RejectAsync(WorkingStandardQualification q, WorkingStandardReasonRequest r, int userId, string? ip, CancellationToken ct)
    {
        var reason = RequireReason(r.Reason);
        var sig = await _signatures.SignAsync(userId, r.Password, SignatureMeaning.Rejected, EntityType, q.Id, reason, ip);
        q.Status = WorkingStandardQualificationStatus.Rejected;
        q.RejectedByUserId = userId;
        q.RejectedAt = _clock.UtcNow.UtcDateTime;
        q.RejectedSignature = sig;
        q.RejectReason = reason;
        _db.CurrentUserId = userId;
        await _db.SaveChangesAsync(ct);
        return await GetAsync(q.Id, userId, ct);
    }

    private async Task RequireRunNotAbandonedAsync(int qualificationId, CancellationToken ct)
    {
        if (await _db.HplcRunSamples.AnyAsync(s => s.WorkingStandardQualificationId == qualificationId
                && s.Status == HplcRunSampleStatus.Assigned && s.HplcRun!.Status == HplcRunStatus.Abandoned, ct))
            throw new BusinessRuleException(MessageCodes.StandardAssayRunAbandoned, "The run that carried this assay was abandoned - reject the qualification.");
    }

    private static void RequireRecordedSubmitter(WorkingStandardQualification qualification)
    {
        if (qualification.PreparedByUserId is null)
            throw new BusinessRuleException(MessageCodes.StandardSubmitterNotRecorded, "The qualification has no recorded assay submitter.");
    }

    private static string RequireReason(string? reason)
    {
        var t = reason?.Trim();
        if (string.IsNullOrEmpty(t)) throw new BusinessRuleException(MessageCodes.StandardReasonRequired, "Enter a reason.");
        if (t.Length > 500) throw new BusinessRuleException(MessageCodes.StandardReasonTooLong, "The reason must be 500 characters or fewer.");
        return t;
    }
}
