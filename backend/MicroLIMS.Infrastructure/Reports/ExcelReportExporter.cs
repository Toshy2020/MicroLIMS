using ClosedXML.Excel;
using MicroLIMS.Application.Services.Reports;
using MicroLIMS.Application.Services.Reports.Export;

namespace MicroLIMS.Infrastructure.Reports;

public sealed class ExcelReportExporter : IReportExporter
{
    public string Format => "xlsx";

    public Task<(byte[] Content, string FileName, string ContentType)> ExportAsync(
        ReportRunResult run, ReportHeader header, CancellationToken ct = default)
    {
        using var workbook = new XLWorkbook();
        var report = workbook.AddWorksheet("Report");
        for (var c = 0; c < run.Columns.Count; c++)
        {
            var field = run.Columns[c];
            report.Cell(1, c + 1).Value = ReportExportText.FieldLabel(field, header.LabTimeZone);
            if (field.Type is ReportFieldType.Date or ReportFieldType.DateTime)
            {
                report.Column(c + 1).Style.NumberFormat.Format =
                    field.Type == ReportFieldType.Date ? "yyyy-mm-dd" : "yyyy-mm-dd hh:mm:ss";
            }
            report.Column(c + 1).Width = 24;
        }
        report.Row(1).Style.Font.Bold = true;
        report.SheetView.FreezeRows(1);
        for (var r = 0; r < run.Rows.Count; r++)
        {
            ct.ThrowIfCancellationRequested();
            var row = run.Rows[r];
            for (var c = 0; c < row.Length; c++)
            {
                if (row[c] is null) continue;
                report.Cell(r + 2, c + 1).Value = CellValue(row[c], header.LabTimeZone);
            }
        }

        var about = workbook.AddWorksheet("About");
        var entries = header.Entries;
        for (var r = 0; r < entries.Count; r++)
        {
            about.Cell(r + 1, 1).Value = entries[r].Label;
            about.Cell(r + 1, 2).Value = entries[r].Value;
        }
        about.Column(1).Width = 20;
        about.Column(2).Width = 70;
        about.Column(2).Style.Alignment.WrapText = true;

        using var stream = new MemoryStream();
        workbook.SaveAs(stream);
        ct.ThrowIfCancellationRequested();
        return Task.FromResult((stream.ToArray(), $"{header.Dataset}-report.xlsx",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"));
    }

    private static XLCellValue CellValue(object? value, TimeZoneInfo zone) => value switch
    {
        decimal number => (double)number,
        double number => number,
        float number => number,
        long number => (double)number,
        int number => number,
        bool flag => flag,
        DateOnly date => date.ToDateTime(TimeOnly.MinValue),
        DateTime time => TimeZoneInfo.ConvertTimeFromUtc(time, zone),
        DateTimeOffset time => TimeZoneInfo.ConvertTime(time, zone).DateTime,
        _ => ReportExportText.Format(value, zone)
    };
}
