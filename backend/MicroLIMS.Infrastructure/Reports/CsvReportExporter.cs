using MicroLIMS.Application.Services.Reports;
using MicroLIMS.Application.Services.Reports.Export;

namespace MicroLIMS.Infrastructure.Reports;

public sealed class CsvReportExporter : IReportExporter
{
    public string Format => "csv";

    public async Task<(byte[] Content, string FileName, string ContentType)> ExportAsync(
        ReportRunResult run, ReportHeader header, CancellationToken ct = default)
    {
        var columns = run.Columns.Select(c => ReportExportText.FieldLabel(c, header.LabTimeZone));
        var rows = run.Rows.Select(row => row.Select(value => ReportExportText.Format(value, header.LabTimeZone)));
        var bytes = await ReportCsvWriter.WriteAsync(header, columns, rows, ct);
        return (bytes, $"{header.Dataset}-report.csv", "text/csv; charset=utf-8");
    }
}
