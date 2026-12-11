using System.Linq.Expressions;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Services.Kpi;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Reports.Datasets;

public enum SampleTurnaroundHistoryState { Current = 0, Superseded = 1, Voided = 2 }

public sealed class SamplesTurnaroundReportRow
{
    public int SampleId { get; init; }
    public string ReferenceNumber { get; init; } = string.Empty;
    public string ControlNumber { get; init; } = string.Empty;
    public SampleCategory Category { get; init; }
    public string? Item { get; init; }
    public string? BatchNumber { get; init; }
    public string Cause { get; init; } = string.Empty;
    public DateTime ReceivedAt { get; init; }
    public DateTime? TestingStartedAt { get; init; }
    public DateTime? SubmittedForReviewAt { get; init; }
    public DateTime? ReviewedAt { get; init; }
    public DateTime? ApprovedAt { get; init; }
    public ApprovalDecision? Decision { get; init; }
    public int SectionId { get; init; }
    public string Laboratory { get; init; } = string.Empty;
    public decimal? SampleTatDays { get; init; }
    public decimal? TestingDays { get; init; }
    public decimal? IncubationDays { get; init; }
    public decimal? ReviewDays { get; init; }
    public decimal? ApprovalDays { get; init; }
    public bool? OnTime { get; init; }
    public SampleTurnaroundHistoryState HistoryState { get; init; }
}

public sealed class SamplesTurnaroundDataset(IMicroLimsDbContext db) : IReportDataset<SamplesTurnaroundReportRow>
{
    public string Key => "samples";
    public string StableSortKey => "sampleId";
    public string[] StableSortKeys => ["sampleId", "sectionId"];
    public string? TestFieldKey => null;
    public string HistoryFieldKey => "historyState";

    public IReadOnlyList<FieldDef> Fields { get; } = Array.AsReadOnly<FieldDef>(
    [
        new("sampleId", "Sample identifier", ReportFieldType.Number),
        new("referenceNumber", "Reference number", ReportFieldType.Text),
        new("controlNumber", "Control number", ReportFieldType.Text),
        new("category", "Category", ReportFieldType.Enum),
        new("item", "Item", ReportFieldType.Text),
        new("batchNumber", "Batch", ReportFieldType.Text),
        new("cause", "Cause of testing", ReportFieldType.Text),
        new("receivedAt", "Received at", ReportFieldType.DateTime),
        new("testingStartedAt", "Testing started at", ReportFieldType.DateTime),
        new("submittedForReviewAt", "Submitted for review at", ReportFieldType.DateTime),
        new("reviewedAt", "Reviewed at", ReportFieldType.DateTime),
        new("approvedAt", "Approved at", ReportFieldType.DateTime),
        new("decision", "Decision", ReportFieldType.Enum),
        new("sectionId", "Laboratory identifier", ReportFieldType.Number),
        new("laboratory", "Laboratory", ReportFieldType.Text),
        new("sampleTatDays", "Sample turnaround (days)", ReportFieldType.Number, Summable: true),
        new("testingDays", "Testing (days)", ReportFieldType.Number, Summable: true),
        new("incubationDays", "Incubation (days)", ReportFieldType.Number, Summable: true),
        new("reviewDays", "Review (days)", ReportFieldType.Number, Summable: true),
        new("approvalDays", "Approval (days)", ReportFieldType.Number, Summable: true),
        new("onTime", "On time", ReportFieldType.Bool),
        new("historyState", "History state", ReportFieldType.Enum),
    ]);

    private sealed class SampleSectionRowSource
    {
        public required Sample Sample { get; init; }
        public required DocumentSection Section { get; init; }
        public SamplePreparation? Preparation { get; init; }
        public SampleSectionSignoff? Signoff { get; init; }
    }

    public IQueryable<SamplesTurnaroundReportRow> Query(ReportPrincipal principal, bool includeHistory)
    {
        var orderSections = db.TestOrders.AsNoTracking().Select(t => new { t.SampleId, t.SectionId });
        var signoffSections = db.SampleSectionSignoffs.AsNoTracking().Select(so => new { so.SampleId, so.SectionId });
        if (principal.ReadableSectionIds is { } sectionIds)
        {
            orderSections = orderSections.Where(x => sectionIds.Contains(x.SectionId));
            signoffSections = signoffSections.Where(x => sectionIds.Contains(x.SectionId));
        }

        var sampleSections = orderSections.Union(signoffSections);

        var joined =
            from ss in sampleSections
            join s in db.Samples.AsNoTracking() on ss.SampleId equals s.Id
            join sec in db.DocumentSections.AsNoTracking() on ss.SectionId equals sec.Id
            from prep in db.SamplePreparations.AsNoTracking()
                .Where(p => p.SampleId == ss.SampleId)
                .OrderBy(p => p.Id)
                .Take(1)
                .DefaultIfEmpty()
            from so in db.SampleSectionSignoffs.AsNoTracking()
                .Where(x => x.SampleId == ss.SampleId && x.SectionId == ss.SectionId)
                .DefaultIfEmpty()
            select new SampleSectionRowSource
            {
                Sample = s,
                Section = sec,
                Preparation = prep,
                Signoff = so
            };

        Expression<Func<SampleSectionRowSource, SamplesTurnaroundReportRow>> select = x => new SamplesTurnaroundReportRow
        {
            SampleId = x.Sample.Id,
            ReferenceNumber = x.Sample.ReferenceNumber,
            ControlNumber = x.Sample.ControlNumber,
            Category = x.Sample.Category,
            Item = x.Sample.Category == SampleCategory.AfterCleaning
                ? (x.Sample.Machine != null ? x.Sample.Machine.Name : null)
                : x.Sample.Category == SampleCategory.Water
                    ? (x.Sample.WaterSamplingPoint != null
                        ? x.Sample.WaterSamplingPoint.Code
                        : (x.Sample.WaterDepartment != null ? x.Sample.WaterDepartment.Name : null))
                    : x.Sample.Category == SampleCategory.EnvironmentalMonitoring
                        ? (x.Sample.Department != null ? x.Sample.Department.Name : null)
                        : (x.Sample.Item != null ? x.Sample.Item.Name : null),
            BatchNumber = x.Sample.BatchNumber,
            Cause = x.Sample.CauseOfTesting != null ? x.Sample.CauseOfTesting.Name : string.Empty,
            ReceivedAt = x.Sample.ReceivedAt,
            TestingStartedAt = x.Preparation != null ? x.Preparation.PreparedAt : null,
            SubmittedForReviewAt = x.Signoff != null ? x.Signoff.SubmittedForReviewAt : null,
            ReviewedAt = x.Signoff != null ? x.Signoff.ReviewedAt : null,
            ApprovedAt = x.Signoff != null ? x.Signoff.ApprovedAt : null,
            Decision = x.Signoff != null ? x.Signoff.ApprovalDecision : null,
            SectionId = x.Section.Id,
            Laboratory = x.Section.Name,
            SampleTatDays = x.Sample.OriginSampleId == null
                && x.Sample.ApprovalDecision == ApprovalDecision.Approve
                && x.Sample.ApprovedAt != null
                ? TurnaroundClockRules.SampleTatDays(x.Sample.ReceivedAt, x.Sample.ApprovedAt.Value)
                : null,
            TestingDays = x.Preparation != null && x.Signoff != null && x.Signoff.SubmittedForReviewAt != null
                ? TurnaroundClockRules.TestingDays(x.Preparation.PreparedAt, x.Signoff.SubmittedForReviewAt.Value)
                : null,
            IncubationDays = db.Incubations
                .Where(i => i.TestOrder != null
                    && i.TestOrder.SampleId == x.Sample.Id
                    && i.TestOrder.SectionId == x.Section.Id
                    && i.CompletedAt != null)
                .OrderByDescending(i => i.CompletedAt!.Value - i.StartedAt)
                .Select(i => (decimal?)TurnaroundClockRules.IncubationDays(i.StartedAt, i.CompletedAt!.Value))
                .FirstOrDefault(),
            ReviewDays = x.Signoff != null && x.Signoff.SubmittedForReviewAt != null && x.Signoff.ReviewedAt != null
                ? TurnaroundClockRules.ReviewDays(x.Signoff.SubmittedForReviewAt.Value, x.Signoff.ReviewedAt.Value)
                : null,
            ApprovalDays = x.Signoff != null && x.Signoff.ReviewedAt != null && x.Signoff.ApprovedAt != null
                ? TurnaroundClockRules.ApprovalDays(x.Signoff.ReviewedAt.Value, x.Signoff.ApprovedAt.Value)
                : null,
            OnTime = x.Sample.ApprovalDecision == ApprovalDecision.Approve
                && x.Sample.ApprovedAt != null
                && x.Preparation != null
                && x.Signoff != null
                && x.Signoff.SubmittedForReviewAt != null
                    ? (bool?)TurnaroundClockRules.IsSectionOnTime(
                        x.Preparation.PreparedAt,
                        x.Signoff.SubmittedForReviewAt.Value,
                        x.Signoff.ReviewedAt,
                        x.Signoff.ApprovedAt,
                        TurnaroundClockRules.TargetAnalystDaysForSection(
                            db, x.Sample.Id, x.Section.Id, x.Sample.ApprovedAt.Value))
                    : null,
            HistoryState = x.Sample.Status == SampleStatus.Voided
                || (x.Signoff != null && x.Signoff.Status == SectionSignoffStatus.Voided)
                    ? SampleTurnaroundHistoryState.Voided
                    : db.TestOrders.Any(t => t.SampleId == x.Sample.Id && t.SectionId == x.Section.Id && t.IsSuperseded)
                        && !db.TestOrders.Any(t => t.SampleId == x.Sample.Id && t.SectionId == x.Section.Id && !t.IsSuperseded)
                        ? SampleTurnaroundHistoryState.Superseded
                        : SampleTurnaroundHistoryState.Current,
        };

        var projection = TurnaroundClockRules.InlineSqlExpressions(select);
        var query = joined.Select(projection);
        return includeHistory ? query : query.Where(r => r.HistoryState == SampleTurnaroundHistoryState.Current);
    }
}
