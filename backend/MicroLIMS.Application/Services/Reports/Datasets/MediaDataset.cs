using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Reports.Datasets;

public enum MediaHistoryState { Current, Rejected, QuarantineFailed, Destroyed }

public sealed class MediaReportRow
{
    public int Id { get; init; }
    public string Medium { get; init; } = string.Empty;
    public string LotNumber { get; init; } = string.Empty;
    public DateTime PreparedAt { get; init; }
    public string PreparedByName { get; init; } = string.Empty;
    public DateTime ExpiryDate { get; init; }
    public MediaStatus Status { get; init; }
    public ApprovalGateStatus ApprovalStatus { get; init; }
    public bool IsReleasedForUse { get; init; }
    public EvaluationType EvaluationType { get; init; }
    public MediaEvaluationStatus? EvaluationStatus { get; init; }
    public EvaluationOutcome? EvaluationOutcome { get; init; }
    public DateTime? ReleasedAt { get; init; }
    public string? ReleasedByName { get; init; }
    public int? SectionId { get; init; }
    public string? Laboratory { get; init; }
    public MediaHistoryState HistoryState { get; init; }
}

public sealed class MediaDataset(IMicroLimsDbContext db) : IReportDataset<MediaReportRow>
{
    public string Key => "media";
    public string StableSortKey => "id";
    public string? TestFieldKey => null;
    public string HistoryFieldKey => "historyState";

    public IReadOnlyList<FieldDef> Fields { get; } = Array.AsReadOnly<FieldDef>(
    [
        new("id", "Media lot identifier", ReportFieldType.Number),
        new("medium", "Medium", ReportFieldType.Text),
        new("lotNumber", "Lot number", ReportFieldType.Text),
        new("preparedAt", "Prepared at", ReportFieldType.DateTime),
        new("preparedByName", "Prepared by", ReportFieldType.Text),
        new("expiryDate", "Expiry date", ReportFieldType.DateTime),
        new("status", "Status", ReportFieldType.Enum),
        new("approvalStatus", "Approval status", ReportFieldType.Enum),
        new("isReleasedForUse", "Released for use", ReportFieldType.Bool),
        new("evaluationType", "Evaluation type", ReportFieldType.Enum),
        new("evaluationStatus", "Evaluation status", ReportFieldType.Enum),
        new("evaluationOutcome", "Evaluation outcome", ReportFieldType.Enum),
        new("releasedAt", "Released at", ReportFieldType.DateTime),
        new("releasedByName", "Released by", ReportFieldType.Text),
        new("sectionId", "Laboratory identifier", ReportFieldType.Number),
        new("laboratory", "Laboratory", ReportFieldType.Text),
        new("historyState", "History state", ReportFieldType.Enum),
    ]);

    public IQueryable<MediaReportRow> Query(ReportPrincipal principal, bool includeHistory)
    {
        var media = db.Media.AsNoTracking();
        if (principal.ReadableSectionIds is { } sectionIds)
            media = media.Where(m => m.Material != null && sectionIds.Contains(m.Material.SectionId));

        var query = media.Select(m => new MediaReportRow
        {
            Id = m.Id,
            Medium = db.Materials
                .Where(mat => mat.Id == m.MaterialId)
                .Select(mat => mat.MediaProduct != null ? mat.MediaProduct.Name : mat.MaterialName)
                .FirstOrDefault() ?? string.Empty,
            LotNumber = m.LotNumber,
            PreparedAt = m.PreparedAt,
            PreparedByName = m.PreparedByUserId == 0
                ? "Not recorded"
                : (db.Users.Where(u => u.Id == m.PreparedByUserId).Select(u => u.FullName).FirstOrDefault() ?? "Unknown"),
            ExpiryDate = m.ExpiryDate,
            Status = m.Status,
            ApprovalStatus = m.ApprovalStatus,
            IsReleasedForUse = m.IsReleasedForUse,
            EvaluationType = db.MediaEvaluations
                .Where(e => e.MediaId == m.Id)
                .OrderBy(e => e.Id)
                .Select(e => (EvaluationType?)e.EvaluationType)
                .FirstOrDefault() ?? Domain.Enums.EvaluationType.GrowthPromotion,
            EvaluationStatus = db.MediaEvaluations
                .Where(e => e.MediaId == m.Id)
                .OrderBy(e => e.Id)
                .Select(e => (MediaEvaluationStatus?)e.Status)
                .FirstOrDefault(),
            EvaluationOutcome = db.MediaEvaluations
                .Where(e => e.MediaId == m.Id)
                .OrderBy(e => e.Id)
                .Select(e => e.Outcome)
                .FirstOrDefault(),
            ReleasedAt = m.IsReleasedForUse ? m.ApprovedAt : null,
            ReleasedByName = m.IsReleasedForUse && m.ApprovedByUserId != null
                ? (db.Users.Where(u => u.Id == m.ApprovedByUserId.Value).Select(u => u.FullName).FirstOrDefault() ?? "Unknown")
                : null,
            SectionId = db.Materials
                .Where(mat => mat.Id == m.MaterialId)
                .Select(mat => (int?)mat.SectionId)
                .FirstOrDefault(),
            Laboratory = db.Materials
                .Where(mat => mat.Id == m.MaterialId)
                .Select(mat => mat.Section != null ? mat.Section.Name : null)
                .FirstOrDefault(),
            HistoryState = m.Status == MediaStatus.Destroyed ? MediaHistoryState.Destroyed
                : m.ApprovalStatus == ApprovalGateStatus.Rejected ? MediaHistoryState.Rejected
                : m.Status == MediaStatus.QuarantineFailed ? MediaHistoryState.QuarantineFailed
                : MediaHistoryState.Current,
        });

        return includeHistory ? query : query.Where(r => r.HistoryState == MediaHistoryState.Current);
    }
}
