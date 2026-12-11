using System.Globalization;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MicroLIMS.Application.Abstractions.Pdf;
using MicroLIMS.Application.Services.Kpi;
using MicroLIMS.Shared.Constants;

namespace MicroLIMS.API.Controllers;

public sealed record KpiPdfRequest(DateOnly From, DateOnly To, string? Category, string? Location, string? TestCode,
    int? AnalystId, bool IncludeWorkload = true);

[ApiController]
[Authorize(Policy = PermissionConstants.KpiView)]
[Route("api/kpi")]
public sealed class KpiExportController(KpiDashboardService dashboard, AnalystWorkloadService workload, LegacyReportWriter writer) : ControllerBase
{
    [HttpPost("export/pdf")]
    public async Task<IActionResult> Export(KpiPdfRequest request, CancellationToken ct)
    {
        var userId = int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "0", CultureInfo.InvariantCulture);
        var canViewTeam = User.HasClaim("permission", PermissionConstants.KpiViewTeam);
        var dash = await dashboard.GetDashboardAsync(userId, canViewTeam, request.From, request.To, request.Category,
            request.Location, request.TestCode, request.AnalystId, ct);
        var ordered = dash.Kpis.OrderBy(k => k.Order).ToArray();
        var headline = ordered.Where(k => k.Group == KpiGroup.Headline).ToArray();
        var blocks = new List<ReportBlock>
        {
            new ParagraphBlock { Text = $"Calculated: {writer.Timestamp(dash.GeneratedAt)}" },
            writer.Table("Headline measures", ["Measure", "Value", "n", "Prior period", "Notes"],
                headline.Select(e => new[] { e.Name, ValueText(e), e.Result?.N.ToString(CultureInfo.InvariantCulture) ?? LegacyReportWriter.Blank,
                    e.Result?.Prior is { } prior ? $"Prior period: {Format(e.Unit, prior.Value)} (n={prior.N})" : "", Notes(e) }))
        };
        var count = headline.Length;
        foreach (var entry in ordered.Where(k => k.Group != KpiGroup.Headline))
        {
            if (entry.Result is not { Series.Count: > 0 } result) continue;
            var secondary = result.Series.Any(point => point.Secondary.HasValue);
            var stage = entry.Key == "stage-tat";
            string[] headers = secondary ? ["Item", stage ? "Median" : "Value", stage ? "P90" : "Secondary", "n"]
                : ["Item", stage ? "Median" : "Value", "n"];
            blocks.Add(writer.Table($"{entry.Name}: {ValueText(entry)}", headers, result.Series.Select(p =>
            {
                var item = string.IsNullOrEmpty(p.Group) ? p.Label : $"{p.Group} / {p.Label}";
                var value = Format(entry.Unit, p.Value);
                var n = p.N.ToString(CultureInfo.InvariantCulture);
                return secondary ? new[] { item, value, Format(entry.Unit, p.Secondary), n } : new[] { item, value, n };
            })));
            count += result.Series.Count;
        }

        if (request.IncludeWorkload)
        {
            var query = await workload.BuildQueryAsync(userId, canViewTeam, request.From, request.To, request.Category,
                request.Location, request.TestCode, request.AnalystId, ct);
            var work = await workload.GetAsync(query, ct);
            if (work.OnlyOwnRow) blocks.Add(new ParagraphBlock { Text = "Showing the viewer's own numbers only." });
            if (work.CapacityUsesDefaults) blocks.Add(new ParagraphBlock { Text = "Capacity assumes full availability and the default hours." });
            if (work.UnassignedOpenTests > 0) blocks.Add(new ParagraphBlock { Text = $"{work.UnassignedOpenTests} open tests have no analyst." });
            blocks.AddRange(work.Gaps.Select(gap => new ParagraphBlock { Text = gap.Message }));
            blocks.Add(writer.Table("Workload",
                ["Analyst", "Capacity (units)", "Delivered units", "Utilisation", "Open units", "Forward load", "Weighted on time", "Weighted right first time"],
                work.Rows.OrderBy(r => r.FullName, StringComparer.InvariantCultureIgnoreCase).Select(r => new[]
                {
                    r.FullName, Units(r.CapacityUnits), Units(r.DeliveredUnits),
                    Ratio(r.Utilisation) + (r.UtilisationCheckProfile ? " (check profile)" : ""), Units(r.OpenUnits),
                    Ratio(r.ForwardLoad) + (r.ForwardLoadOverCapacity ? " (over capacity)" : ""),
                    Ratio(r.WeightedOnTime), Ratio(r.WeightedRightFirstTime)
                })));
            blocks.Add(new ParagraphBlock { Text = "Listed alphabetically. Units are a planning estimate, not a performance score (1 unit = 1 standard analyst-hour)." });
            count += work.Rows.Count;
        }
        else
        {
            blocks.Add(new HeadingBlock { Text = "Workload" });
            blocks.Add(new ParagraphBlock { Text = "Workload is not included in this report." });
        }

        var summary = string.Join(" | ", new[] { $"Period: {request.From:yyyy-MM-dd} to {request.To:yyyy-MM-dd}",
            Dimension("Category", request.Category), Dimension("Location", request.Location), Dimension("Test", request.TestCode) }
            .Where(s => s.Length > 0));
        return File(await writer.WriteAsync(userId, "KPI & Performance Report", summary, blocks, count, "KpiPdf", request, ct),
            "application/pdf", "kpi-performance.pdf");
    }

    private static string Dimension(string label, string? value) => string.IsNullOrEmpty(value) ? "" : $"{label}: {value}";
    private static string Units(decimal value) => value.ToString("F1", CultureInfo.InvariantCulture);
    private static string Ratio(decimal? value) => value is { } ratio
        ? (ratio * 100).ToString("F0", CultureInfo.InvariantCulture) + "%" : LegacyReportWriter.Blank;

    private static string Format(string unit, decimal? value)
    {
        if (value is not { } number) return LegacyReportWriter.Blank;
        return unit switch
        {
            "%" => Units(number * 100) + "%",
            "tests" => Math.Floor(number + 0.5m).ToString(CultureInfo.InvariantCulture) + " tests",
            _ => $"{Units(number)} {unit}"
        };
    }

    private static string ValueText(KpiEntryDto entry) => entry.Error is not null || entry.Result is null
        ? "Could not be calculated"
        : entry.Result.Status == KpiStatus.NoData || (entry.Result.Value is null && entry.Result.Series.Count == 0)
            ? "No data"
            : entry.Result.Value is null ? "" : Format(entry.Unit, entry.Result.Value);

    private static string Notes(KpiEntryDto entry)
    {
        if (entry.Error is { } error) return error;
        if (entry.Result is not { } result) return "No result was returned for this measure.";
        var notes = new List<string>();
        if (result.TooFewRecords && ValueText(entry) != "No data") notes.Add("too few records to judge");
        foreach (var (key, label, unit) in new[] { ("p90", "P90", entry.Unit), ("alertRate", "Alert rate", "%"), ("actionRate", "Action rate", "%") })
            if (result.Extras.TryGetValue(key, out var value)) notes.Add($"{label} {Format(unit, value)}");
        notes.AddRange(result.Gaps.Select(g => g.Message));
        notes.AddRange(result.Flags.Select(f => f == "AdverseTrend" ? "Adverse trend" : f));
        return string.Join("; ", notes);
    }
}
