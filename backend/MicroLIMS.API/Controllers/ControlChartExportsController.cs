using System.Globalization;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Reports.Export;
using MicroLIMS.Application.Services.Spc;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.API.Controllers;

[ApiController]
[Authorize]
[Route("api/reporting/control-chart")]
public sealed class ControlChartExportsController(
    ControlChartService charts, IUserSectionScopeService scopes, DataExportAuditService audit, ILabClock clock) : ControllerBase
{
    private int UserId => int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "0", CultureInfo.InvariantCulture);

    [HttpPost("export/csv")]
    public async Task<IActionResult> ExportPoints(ControlChartQuery query, CancellationToken ct)
    {
        var result = await charts.GetChartAsync(query, await scopes.GetReadableSectionIdsAsync(UserId, ct), ct);
        var percentiles = result.Statistics.ReferencePercentiles;
        var basis = PercentileBasis(percentiles);
        var rows = result.Points.Select(p => new[]
        {
            p.Date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), p.ReferenceNumber, p.ReportedValue, Number(p.Value),
            p.MovingRange is { } range ? Number(range) : "", p.ResultLevel.ToString(),
            string.Join(" ", p.Rules), p.InCalculation ? "Yes" : "No",
            percentiles?.P95 is { } p95 ? Number(p95) : "", percentiles?.P99 is { } p99 ? Number(p99) : "", basis
        }).ToArray();
        var filters = DescribeFilters(query.TestCode, query.SubjectName, query.Category, query.FromDate, query.ToDate, query.ApprovedOnly);
        return await Export(query, "Control chart", "control-chart", filters,
            ["Date", "Reference", "Reported", "Plotted value", "Moving range", "Result level", "Failed tests", "In calculation", "P95", "P99", "Percentile basis"],
            rows, rows.Length, "ControlChartCsv", $"control_chart_{query.TestCode}_{query.SubjectName}.csv", ct);
    }

    [HttpPost("limit-review/export/csv")]
    public async Task<IActionResult> ExportReview(LimitReviewQuery query, CancellationToken ct)
    {
        var result = await charts.GetLimitReviewAsync(query, await scopes.GetReadableSectionIdsAsync(UserId, ct), ct);
        var rows = result.Rows.SelectMany(r => r.LimitTargets.Cast<LimitTarget?>().DefaultIfEmpty(), (r, t) => new[]
        {
            r.SubjectName, t?.TestType ?? "", r.Count.ToString(CultureInfo.InvariantCulture),
            Fixed(r.Mean), Fixed(r.StandardDeviation), Fixed(r.SigmaUsed), Fixed(r.ProposedAlert), Fixed(r.ProposedAction),
            t?.AlertLimit ?? Fixed(r.CurrentAlert), t?.ActionLimit ?? Fixed(r.CurrentAction), Fixed(r.Cpk),
            r.FlaggedPoints.ToString(CultureInfo.InvariantCulture)
        }).ToArray();
        var filters = DescribeFilters(query.TestCode, null, query.Category, query.FromDate, query.ToDate, query.ApprovedOnly);
        return await Export(query, "Control chart limit review", "control-chart-limit-review", filters,
            ["Location", "Configuration", "n", "Mean", "SD", "Sigma used", "Proposed alert", "Proposed action",
                "Current alert", "Current action", "Cpk", "Flagged points"],
            rows, rows.Length, "ControlChartLimitReviewCsv", $"limit_review_{query.TestCode}_{query.Category}.csv", ct);
    }

    private async Task<IActionResult> Export<T>(T query, string reportName, string dataset, string filters,
        string[] columns, string[][] rows, int count, string type, string name, CancellationToken ct)
    {
        var userName = await audit.GetExporterNameAsync(UserId, ct);
        var header = new ReportHeader(reportName, dataset, filters, userName, clock.UtcNow, clock.LabTimeZone, count);
        var bytes = await ReportCsvWriter.WriteAsync(header, columns, rows, ct);
        await audit.LogExportAsync(UserId, JsonSerializer.Serialize(query), count, type, ct);
        return File(bytes, "text/csv; charset=utf-8", string.Concat(name.Select(c => char.IsWhiteSpace(c) || char.IsControl(c) || c is '/' or '\\' ? '_' : c)));
    }

    private static string DescribeFilters(string testCode, string? subjectName, SampleCategory? category,
        DateTime? fromDate, DateTime? toDate, bool approvedOnly)
    {
        var parts = new List<string> { $"Test: {testCode}" };
        if (!string.IsNullOrEmpty(subjectName)) parts.Add($"Subject: {subjectName}");
        if (category is { } cat) parts.Add($"Category: {cat}");
        if (fromDate.HasValue || toDate.HasValue)
            parts.Add($"Date Range: {fromDate?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) ?? "Start"} - {toDate?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) ?? "Present"}");
        if (approvedOnly) parts.Add("Approved only");
        return string.Join(" | ", parts);
    }

    private static string PercentileBasis(ReferencePercentiles? p) => p is null ? "" :
        $"{p.ResultCount} result(s)" + (p.P95NearMaximum && p.P99NearMaximum ? "; P95 and P99 are close to the highest result"
            : p.P99NearMaximum ? "; P99 is close to the highest result" : "");

    private static string Number(double value) => value.ToString(CultureInfo.InvariantCulture);
    private static string Fixed(double? value) => value is { } number && !double.IsNaN(number)
        ? number.ToString("0.##", CultureInfo.InvariantCulture)
        : "\u2014";
}
