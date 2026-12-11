using System.Linq.Expressions;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services.Reports.Datasets;

public enum ResultHistoryState { Current, Superseded, Voided, Invalidated }

public sealed class ResultsReportRow
{
    public int Id { get; init; }
    public string ReferenceNumber { get; init; } = string.Empty;
    public SampleCategory Category { get; init; }
    public string SubjectName { get; init; } = string.Empty;
    public string? SubjectDetail { get; init; }
    public string? BatchNumber { get; init; }
    public string? ControlNumber { get; init; }
    public string TestCode { get; init; } = string.Empty;
    public string TestDisplayName { get; init; } = string.Empty;
    public ResultKind ResultKind { get; init; }
    public string ReportedValue { get; init; } = string.Empty;
    public decimal? NumericValue { get; init; }
    public string? Unit { get; init; }
    public bool IsBelowDetectionLimit { get; init; }
    public decimal? DetectionLimit { get; init; }
    public string? AlertLimit { get; init; }
    public string? ActionLimit { get; init; }
    public string? SpecLimit { get; init; }
    public ResultLevel ResultLevel { get; init; }
    public DateTime ResultEnteredAt { get; init; }
    public string ResultEnteredByName { get; init; } = string.Empty;
    public SampleStatus SampleStatus { get; init; }
    public string ApprovalStatus { get; init; } = string.Empty;
    public DateTime? ApprovedAt { get; init; }
    public string? ApprovedByName { get; init; }
    public int Round { get; init; }
    public int SectionId { get; init; }
    public string Laboratory { get; init; } = string.Empty;
    public ResultHistoryState HistoryState { get; init; }
}

public sealed class ResultsDataset(IMicroLimsDbContext db) : IReportDataset<ResultsReportRow>
{
    public string Key => "results";
    public string StableSortKey => "id";
    public string TestFieldKey => "testCode";
    public string HistoryFieldKey => "historyState";

    public IReadOnlyList<FieldDef> Fields { get; } = Array.AsReadOnly<FieldDef>(
    [
        new("id", "Result identifier", ReportFieldType.Number),
        new("referenceNumber", "Reference number", ReportFieldType.Text),
        new("category", "Category", ReportFieldType.Enum),
        new("subjectName", "Subject", ReportFieldType.Text),
        new("subjectDetail", "Subject detail", ReportFieldType.Text),
        new("batchNumber", "Batch", ReportFieldType.Text),
        new("controlNumber", "Control number", ReportFieldType.Text),
        new("testCode", "Test code", ReportFieldType.Text),
        new("testDisplayName", "Test name", ReportFieldType.Text),
        new("resultKind", "Result kind", ReportFieldType.Enum),
        new("reportedValue", "Reported value", ReportFieldType.Text),
        new("numericValue", "Numeric value", ReportFieldType.Number, true, "unit"),
        new("unit", "Unit", ReportFieldType.Text),
        new("isBelowDetectionLimit", "Below detection limit", ReportFieldType.Bool),
        new("detectionLimit", "Detection limit", ReportFieldType.Number, false, "unit"),
        new("alertLimit", "Alert limit", ReportFieldType.Text),
        new("actionLimit", "Action limit", ReportFieldType.Text),
        new("specLimit", "Specification limit", ReportFieldType.Text),
        new("resultLevel", "Level", ReportFieldType.Enum),
        new("resultEnteredAt", "Entered at", ReportFieldType.DateTime),
        new("resultEnteredByName", "Entered by", ReportFieldType.Text),
        new("sampleStatus", "Sample status", ReportFieldType.Enum),
        new("approvalStatus", "Approval status", ReportFieldType.Text),
        new("approvedAt", "Approved at", ReportFieldType.DateTime),
        new("approvedByName", "Approved by", ReportFieldType.Text),
        new("round", "Round", ReportFieldType.Number),
        new("sectionId", "Laboratory identifier", ReportFieldType.Number),
        new("laboratory", "Laboratory", ReportFieldType.Text),
        new("historyState", "History state", ReportFieldType.Enum),
    ]);

    public IQueryable<ResultsReportRow> Query(ReportPrincipal principal, bool includeHistory)
    {
        var records = db.ResultRecords.AsNoTracking().Where(r => r.TestOrder != null);
        if (principal.ReadableSectionIds is { } sectionIds)
            records = records.Where(r => r.TestOrder != null && sectionIds.Contains(r.TestOrder.SectionId));

        var invalidated = db.OosInvestigationResults.AsNoTracking().Where(r => r.IsInvalidated);
        Expression<Func<ResultRecord, ResultsReportRow>> select = r => new ResultsReportRow
        {
            Id = r.Id,
            ReferenceNumber = r.ReferenceNumber,
            Category = r.Category,
            SubjectName = r.SubjectName,
            SubjectDetail = r.SubjectDetail,
            BatchNumber = r.BatchNumber,
            ControlNumber = r.ControlNumber,
            TestCode = r.TestCode,
            TestDisplayName = r.TestDisplayName,
            ResultKind = r.ResultKind,
            ReportedValue = r.ReportedValue,
            NumericValue = r.NumericValue,
            Unit = r.Unit,
            IsBelowDetectionLimit = r.IsBelowDetectionLimit,
            DetectionLimit = r.DetectionLimit,
            AlertLimit = r.AlertLimit,
            ActionLimit = r.ActionLimit,
            SpecLimit = r.SpecLimit,
            ResultLevel = r.ResultLevel,
            ResultEnteredAt = r.ResultEnteredAt,
            ResultEnteredByName = r.ResultEnteredByName,
            SampleStatus = r.SampleStatus,
            ApprovalStatus = ReportingQueryService.DeriveApprovalStatus(r.SampleStatus),
            ApprovedAt = r.ApprovedAt,
            ApprovedByName = r.ApprovedByName,
            Round = r.Round,
            SectionId = r.TestOrder == null ? 0 : r.TestOrder.SectionId,
            Laboratory = r.TestOrder == null || r.TestOrder.Section == null ? string.Empty : r.TestOrder.Section.Name,
            HistoryState = r.SampleStatus == SampleStatus.Voided ? ResultHistoryState.Voided
                : invalidated.Any(link => link.TestOrderId == r.TestOrderId) ? ResultHistoryState.Invalidated
                : r.TestOrder != null && r.TestOrder.IsSuperseded ? ResultHistoryState.Superseded
                : ResultHistoryState.Current,
        };

        var projection = ApprovalProjection.Inline(select);
        var query = records.Select(projection);
        return includeHistory ? query : query.Where(r => r.HistoryState == ResultHistoryState.Current);
    }

    private sealed class ApprovalProjection : ExpressionVisitor
    {
        public static Expression<Func<ResultRecord, ResultsReportRow>> Inline(Expression<Func<ResultRecord, ResultsReportRow>> projection) =>
            (Expression<Func<ResultRecord, ResultsReportRow>>)new ApprovalProjection().Visit(projection);

        protected override Expression VisitMethodCall(MethodCallExpression node) =>
            node.Method.DeclaringType == typeof(ReportingQueryService) && node.Method.Name == nameof(ReportingQueryService.DeriveApprovalStatus)
                ? Expression.Invoke(ReportingQueryService.ApprovalStatusExpression, node.Arguments)
                : base.VisitMethodCall(node);
    }
}
