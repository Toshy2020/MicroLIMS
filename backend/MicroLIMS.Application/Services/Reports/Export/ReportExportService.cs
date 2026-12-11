using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Reports.Export;

public sealed class ReportExportService(
    ReportRunner runner, ReportDatasetRegistry datasets, IEnumerable<IReportExporter> exporters,
    IMicroLimsDbContext db, ILabClock clock, DataExportAuditService audit, IOptions<ReportOptions> options)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() }
    };

    public Task<(byte[] Content, string FileName, string ContentType)> ExportAsync(
        ReportSpec spec, string format, int userId, CancellationToken ct = default) =>
        ExportAsync(spec, format, userId, reportName: null, ct);

    public async Task<(byte[] Content, string FileName, string ContentType)> ExportAsync(
        ReportSpec spec, string format, int userId, string? reportName, CancellationToken ct = default)
    {
        var exporter = exporters.SingleOrDefault(e => string.Equals(e.Format, format, StringComparison.OrdinalIgnoreCase))
            ?? throw ReportSpecValidator.Refuse(MessageCodes.Reports.UnknownFormat, "Choose CSV, Excel or PDF for export.");
        var run = await runner.RunAsync(spec, userId, options.Value.MaxExportRows, ct);
        var fullName = await db.Users.AsNoTracking().Where(u => u.Id == userId).Select(u => u.FullName).SingleOrDefaultAsync(ct)
            ?? throw ReportSpecValidator.Refuse(MessageCodes.Reports.UnknownUser, "The exporting user could not be found.");

        var dataset = datasets.Resolve(spec.Dataset);
        var effectiveName = string.IsNullOrWhiteSpace(reportName)
            ? char.ToUpperInvariant(dataset.Key[0]) + dataset.Key[1..] + " report"
            : reportName.Trim();
        var filters = spec.Filters.Length == 0 ? "None" : string.Join("; ", spec.Filters.Select(f => DescribeFilter(dataset, f)));
        if (spec.IncludeHistory) filters += "; Include history";
        var header = new ReportHeader(effectiveName, dataset.Key, filters, fullName, clock.UtcNow, clock.LabTimeZone, run.Rows.Count);
        var exported = await exporter.ExportAsync(run, header, ct);
        await audit.LogExportAsync(userId, JsonSerializer.Serialize(spec, Json), run.Rows.Count, $"Report:{exporter.Format}", ct);
        return exported;
    }

    private static string DescribeFilter(IReportDataset dataset, ReportFilter filter)
    {
        var label = ReportSpecValidator.Field(dataset, filter.Field).Label;
        var op = filter.Op switch
        {
            ReportOperator.Eq => "equals",
            ReportOperator.Neq => "does not equal",
            ReportOperator.In => "is one of",
            ReportOperator.Contains => "contains",
            ReportOperator.Gt => "is greater than",
            ReportOperator.Gte => "is at least",
            ReportOperator.Lt => "is less than",
            ReportOperator.Lte => "is at most",
            ReportOperator.Between => "is between",
            ReportOperator.IsEmpty => "is empty",
            ReportOperator.RelativeDays => "is within the last",
            _ => throw ReportSpecValidator.Refuse(MessageCodes.Reports.InvalidOperator, "The filter operator is unavailable for this field type.")
        };
        var values = filter.Op switch
        {
            ReportOperator.Between => string.Join(" and ", filter.Values),
            ReportOperator.RelativeDays => filter.Values[0] + " days",
            _ => string.Join(", ", filter.Values)
        };
        return $"{label} {op} {values}".TrimEnd();
    }
}
