using System.Linq.Expressions;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;

namespace MicroLIMS.Application.Services.Reports.Datasets;

public enum QualityReportRecordType
{
    Oos = 0,
    Excursion = 1,
    Deviation = 2,
    Capa = 3,
    ChangeControl = 4,
    Complaint = 5,
    Unknown = 6
}

public enum QualityHistoryState
{
    Current = 0,
    Cancelled = 1
}

public sealed class QualityRecordReportRow
{
    public QualityReportRecordType Type { get; init; }
    public string Number { get; init; } = string.Empty;
    public string Status { get; init; } = string.Empty;
    public string? Classification { get; init; }
    public int? SectionId { get; init; }
    public string? Laboratory { get; init; }
    public DateTime RaisedAtUtc { get; init; }
    public DateOnly? DueDate { get; init; }
    public DateTime? ClosedAtUtc { get; init; }
    public string? CauseCategory { get; init; }
    public QualityHistoryState HistoryState { get; init; }
}

public sealed class QualityRecordsDataset(IMicroLimsDbContext db) : IReportDataset<QualityRecordReportRow>
{
    public string Key => "quality";
    public string StableSortKey => "number";
    public string[] StableSortKeys => ["number", "type"];
    public string[] ReaderGateKeyFields => ["type", "number"];
    public string? TestFieldKey => null;
    public string HistoryFieldKey => "historyState";

    public IReadOnlyList<FieldDef> Fields { get; } = Array.AsReadOnly<FieldDef>(
    [
        new("type", "Type", ReportFieldType.Enum),
        new("number", "Number", ReportFieldType.Text),
        new("status", "Status", ReportFieldType.Text),
        new("classification", "Classification", ReportFieldType.Text),
        new("sectionId", "Laboratory identifier", ReportFieldType.Number),
        new("laboratory", "Laboratory", ReportFieldType.Text),
        new("raisedAtUtc", "Raised at", ReportFieldType.DateTime),
        new("dueDate", "Due date", ReportFieldType.Date),
        new("closedAtUtc", "Closed at", ReportFieldType.DateTime),
        new("causeCategory", "Cause category", ReportFieldType.Text),
        new("historyState", "History state", ReportFieldType.Enum),
    ]);

    public IQueryable<QualityRecordReportRow> Query(ReportPrincipal principal, bool includeHistory)
    {
        var oosBase = db.OosInvestigations.AsNoTracking().Where(_ =>
            db.Users.Any(u => u.Id == principal.UserId && u.IsActive && u.Role != null && u.Role.IsActive
                && db.RolePermissions.Any(rp =>
                    rp.RoleId == u.RoleId && rp.Permission != null && rp.Permission.Code == PermissionConstants.OosView)));
        if (principal.ReadableSectionIds is { } oosSections)
            oosBase = oosBase.Where(i => oosSections.Contains(i.SectionId));

        Expression<Func<OosInvestigation, bool>> oosUnrestricted = _ => !db.Users.Any(u =>
            u.Id == principal.UserId && u.IsActive && u.Role != null && u.Role.IsActive && u.Role.Type == RoleType.Analyst
            && !db.RolePermissions.Any(rp =>
                rp.RoleId == u.RoleId && rp.Permission != null && rp.Permission.Code == PermissionConstants.OosManage));
        var oosOwned = OosInvestigationService.AnalystOwnedPredicate(db, principal.UserId);
        var oosScoped = oosBase.Where(CombineOr(oosUnrestricted, oosOwned));

        var oosRows = oosScoped.Select(i => new QualityRecordReportRow
        {
            Type = i.Kind == OosInvestigationKind.Oos ? QualityReportRecordType.Oos
                : i.Kind == OosInvestigationKind.Excursion ? QualityReportRecordType.Excursion
                : QualityReportRecordType.Unknown,
            Number = i.Number,
            Status = i.Status == OosInvestigationStatus.PhaseOne ? nameof(OosInvestigationStatus.PhaseOne)
                : i.Status == OosInvestigationStatus.AwaitingRetest ? nameof(OosInvestigationStatus.AwaitingRetest)
                : i.Status == OosInvestigationStatus.PhaseTwo ? nameof(OosInvestigationStatus.PhaseTwo)
                : i.Status == OosInvestigationStatus.Concluded ? nameof(OosInvestigationStatus.Concluded)
                : "Unknown",
            Classification = null,
            SectionId = i.SectionId,
            Laboratory = db.DocumentSections.Where(s => s.Id == i.SectionId).Select(s => s.Name).FirstOrDefault(),
            RaisedAtUtc = i.OpenedAtUtc,
            DueDate = i.DueDate,
            ClosedAtUtc = i.ConcludedAtUtc,
            CauseCategory = i.RootCauseCategoryId == null
                ? null
                : db.OosCauseCategories.Where(c => c.Id == i.RootCauseCategoryId).Select(c => c.Name).FirstOrDefault(),
            HistoryState = QualityHistoryState.Current,
        });

        var quality = db.QualityRecords.AsNoTracking().Where(_ =>
            db.Users.Any(u => u.Id == principal.UserId && u.IsActive && u.Role != null && u.Role.IsActive
                && db.RolePermissions.Any(rp =>
                    rp.RoleId == u.RoleId && rp.Permission != null && rp.Permission.Code == PermissionConstants.QualityView)));
        if (principal.ReadableSectionIds is { } qualitySections)
            quality = quality.Where(r => r.SectionId == null || qualitySections.Contains(r.SectionId.Value));

        quality = quality.Where(r =>
            !db.Users.Any(u =>
                u.Id == principal.UserId && u.IsActive && u.Role != null && u.Role.IsActive && u.Role.Type == RoleType.Analyst
                && !db.RolePermissions.Any(rp =>
                    rp.RoleId == u.RoleId && rp.Permission != null &&
                    (rp.Permission.Code == PermissionConstants.QualityInvestigate
                        || rp.Permission.Code == PermissionConstants.QualityLabConclude
                        || rp.Permission.Code == PermissionConstants.QualityApprove)))
            || r.RaisedByUserId == principal.UserId
            || r.OwnerUserId == principal.UserId
            || r.Actions.Any(a => a.ResponsibleUserId == principal.UserId));

        var qualityRows = quality.Select(r => new QualityRecordReportRow
        {
            Type = r.Type == QualityRecordType.Deviation ? QualityReportRecordType.Deviation
                : r.Type == QualityRecordType.Capa ? QualityReportRecordType.Capa
                : r.Type == QualityRecordType.ChangeControl ? QualityReportRecordType.ChangeControl
                : r.Type == QualityRecordType.Complaint ? QualityReportRecordType.Complaint
                : QualityReportRecordType.Unknown,
            Number = r.Number,
            Status = r.IsCancelled ? "Cancelled"
                : r.DeviationDetail != null ? (
                    r.DeviationDetail.Status == QualityDeviationStatus.Raised ? nameof(QualityDeviationStatus.Raised)
                    : r.DeviationDetail.Status == QualityDeviationStatus.Investigation ? nameof(QualityDeviationStatus.Investigation)
                    : r.DeviationDetail.Status == QualityDeviationStatus.LabConcluded ? nameof(QualityDeviationStatus.LabConcluded)
                    : r.DeviationDetail.Status == QualityDeviationStatus.Approved ? nameof(QualityDeviationStatus.Approved)
                    : r.DeviationDetail.Status == QualityDeviationStatus.Closed ? nameof(QualityDeviationStatus.Closed)
                    : r.DeviationDetail.Status == QualityDeviationStatus.Rejected ? nameof(QualityDeviationStatus.Rejected)
                    : r.DeviationDetail.Status == QualityDeviationStatus.Cancelled ? nameof(QualityDeviationStatus.Cancelled)
                    : "Unknown")
                : r.CapaDetail != null ? (
                    r.CapaDetail.Status == CapaStatus.Plan ? nameof(CapaStatus.Plan)
                    : r.CapaDetail.Status == CapaStatus.PlanApproved ? nameof(CapaStatus.PlanApproved)
                    : r.CapaDetail.Status == CapaStatus.CompletionVerified ? nameof(CapaStatus.CompletionVerified)
                    : r.CapaDetail.Status == CapaStatus.Closed ? nameof(CapaStatus.Closed)
                    : r.CapaDetail.Status == CapaStatus.Cancelled ? nameof(CapaStatus.Cancelled)
                    : "Unknown")
                : r.ChangeControlDetail != null ? (
                    r.ChangeControlDetail.Status == ChangeControlStatus.Proposed ? nameof(ChangeControlStatus.Proposed)
                    : r.ChangeControlDetail.Status == ChangeControlStatus.Assessed ? nameof(ChangeControlStatus.Assessed)
                    : r.ChangeControlDetail.Status == ChangeControlStatus.ApprovedForImplementation ? nameof(ChangeControlStatus.ApprovedForImplementation)
                    : r.ChangeControlDetail.Status == ChangeControlStatus.Closed ? nameof(ChangeControlStatus.Closed)
                    : r.ChangeControlDetail.Status == ChangeControlStatus.Rejected ? nameof(ChangeControlStatus.Rejected)
                    : r.ChangeControlDetail.Status == ChangeControlStatus.Cancelled ? nameof(ChangeControlStatus.Cancelled)
                    : "Unknown")
                : r.ComplaintDetail != null ? (
                    r.ComplaintDetail.Status == ComplaintStatus.Received ? nameof(ComplaintStatus.Received)
                    : r.ComplaintDetail.Status == ComplaintStatus.Investigation ? nameof(ComplaintStatus.Investigation)
                    : r.ComplaintDetail.Status == ComplaintStatus.LabReported ? nameof(ComplaintStatus.LabReported)
                    : r.ComplaintDetail.Status == ComplaintStatus.Concluded ? nameof(ComplaintStatus.Concluded)
                    : r.ComplaintDetail.Status == ComplaintStatus.Closed ? nameof(ComplaintStatus.Closed)
                    : r.ComplaintDetail.Status == ComplaintStatus.Cancelled ? nameof(ComplaintStatus.Cancelled)
                    : "Unknown")
                : "Unknown",
            Classification = r.ClassificationId == null
                ? null
                : db.QualityClassifications.Where(c => c.Id == r.ClassificationId).Select(c => c.Name).FirstOrDefault(),
            SectionId = r.SectionId,
            Laboratory = r.SectionId == null
                ? null
                : db.DocumentSections.Where(s => s.Id == r.SectionId).Select(s => s.Name).FirstOrDefault(),
            RaisedAtUtc = r.RaisedAtUtc,
            DueDate = r.DueDate,
            ClosedAtUtc = !r.IsCancelled
                ? r.Steps
                    .Where(s => s.Kind == QualityStepKind.DeviationClosed
                        || s.Kind == QualityStepKind.CapaEffectivenessChecked
                        || s.Kind == QualityStepKind.ChangeClosed
                        || s.Kind == QualityStepKind.ComplaintClosed)
                    .OrderByDescending(s => s.Id)
                    .Select(s => (DateTime?)s.SignedAtUtc)
                    .FirstOrDefault()
                : null,
            CauseCategory = r.DeviationDetail != null && r.DeviationDetail.RootCauseCategoryId != null
                ? db.OosCauseCategories.Where(c => c.Id == r.DeviationDetail.RootCauseCategoryId).Select(c => c.Name).FirstOrDefault()
                : null,
            HistoryState = r.IsCancelled ? QualityHistoryState.Cancelled : QualityHistoryState.Current,
        });

        var combined = oosRows.Concat(qualityRows);
        return includeHistory ? combined : combined.Where(r => r.HistoryState == QualityHistoryState.Current);
    }

    public async Task<HashSet<string>?> GetVisibleReaderRowKeysAsync(
        ReportPrincipal principal,
        bool includeHistory,
        ILabClock clock,
        IReadOnlyList<string?[]> storedKeys,
        CancellationToken ct)
    {
        var numbers = storedKeys
            .Select(k => k.Length > 1 ? k[1] : null)
            .Where(n => !string.IsNullOrEmpty(n))
            .Select(n => n!)
            .Distinct(StringComparer.Ordinal)
            .ToArray();

        if (numbers.Length == 0)
            return new HashSet<string>(StringComparer.Ordinal);

        var visible = new HashSet<string>(StringComparer.Ordinal);
        foreach (var chunk in numbers.Chunk(2000))
        {
            var matched = await Query(principal, includeHistory)
                .Where(r => chunk.Contains(r.Number))
                .Select(r => new { r.Type, r.Number })
                .ToListAsync(ct);

            foreach (var item in matched)
                visible.Add(JsonSerializer.Serialize(new[] { item.Type.ToString(), item.Number }));
        }

        return visible;
    }

    private static Expression<Func<OosInvestigation, bool>> CombineOr(
        Expression<Func<OosInvestigation, bool>> left,
        Expression<Func<OosInvestigation, bool>> right)
    {
        var param = left.Parameters[0];
        var replacedRight = new OosScopeParameterReplacer(right.Parameters[0], param).Visit(right.Body);
        return Expression.Lambda<Func<OosInvestigation, bool>>(Expression.OrElse(left.Body, replacedRight), param);
    }

    private sealed class OosScopeParameterReplacer(ParameterExpression source, ParameterExpression target) : ExpressionVisitor
    {
        protected override Expression VisitParameter(ParameterExpression node) =>
            node == source ? target : base.VisitParameter(node);
    }
}
