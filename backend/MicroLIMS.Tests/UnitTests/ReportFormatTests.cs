using System.Text;
using ClosedXML.Excel;
using MicroLIMS.API.Controllers;
using MicroLIMS.Application.Services.Reports;
using MicroLIMS.Application.Services.Reports.Datasets;
using MicroLIMS.Application.Services.Reports.Export;
using MicroLIMS.Infrastructure.Pdf;
using MicroLIMS.Infrastructure.Reports;
using UglyToad.PdfPig;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class ReportFormatTests
{
    private static TimeZoneInfo Zone { get; } = TimeZoneInfo.CreateCustomTimeZone(
        "Lab +02", TimeSpan.FromHours(2), "Laboratory", "Laboratory");
    private static DateTimeOffset Now { get; } = new(2026, 12, 8, 10, 0, 0, TimeSpan.Zero);
    private static ReportHeader Header { get; } = new("Results report", "results", "Test equals A",
        "Jordan Reader", Now, Zone, 1);

    private static ReportRunResult Run { get; } = new(new ReportSpec { Dataset = "results", IncludeHistory = true },
    [
        new("test", "Test", ReportFieldType.Text), new("value", "Value", ReportFieldType.Number),
        new("time", "Entered at", ReportFieldType.DateTime), new("historyState", "History state", ReportFieldType.Enum)
    ],
    [
        ["A", 12.5m, Now.UtcDateTime, ResultHistoryState.Invalidated]
    ], Zone.Id);

    [Fact]
    [Trait("Requirement", "FS-RPT-015")]
    public async Task Csv_has_bom_headers_labels_and_safe_cells()
    {
        var run = Run with { Rows = [["\u200e=1+1", 12.5m, Now.UtcDateTime, ResultHistoryState.Invalidated]] };
        var file = await new CsvReportExporter().ExportAsync(run, Header);
        Assert.True(file.Content.AsSpan().StartsWith(Encoding.UTF8.GetPreamble()));
        var text = Encoding.UTF8.GetString(file.Content);
        Assert.Contains("# Report name: Results report", text);
        Assert.Contains("# Dataset: results", text);
        Assert.Contains("# Filters: Test equals A", text);
        Assert.Contains("# Run by: Jordan Reader", text);
        Assert.Contains("# Run time: 2026-12-08 12:00:00 +02:00 (Lab +02)", text);
        Assert.Contains("# Row count: 1", text);
        Assert.Contains("'=1+1,12.5,2026-12-08 12:00:00,Invalidated", text);
        Assert.DoesNotContain('\u200e', text);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-015")]
    [Trait("Requirement", "FS-RPT-016")]
    public async Task Csv_writer_neutralises_formula_prefixes_quotes_special_chars_and_emits_bom()
    {
        var header = new ReportHeader("Name", "results", "=SUM(A1,A2)", "User", Now, Zone, 1);
        var bytes = await ReportCsvWriter.WriteAsync(header,
            ["Col,1", "Quote\"Col", "Plain"],
            [["=1+1", "+2", "-3"], ["@cmd", "\ttab", "\rcr"], ["a,b", "c\"d", "line1\nline2"]]);
        Assert.True(bytes.AsSpan().StartsWith(Encoding.UTF8.GetPreamble()));
        var text = Encoding.UTF8.GetString(bytes.AsSpan(Encoding.UTF8.GetPreamble().Length));
        Assert.Contains("# Filters:,\"'=SUM(A1,A2)\"", text);
        Assert.Contains("\"Col,1\",\"Quote\"\"Col\",Plain\r\n", text);
        Assert.Contains("'=1+1,'+2,-3\r\n", text);
        Assert.Contains("'@cmd,'\ttab,\"'\rcr\"\r\n", text);
        Assert.Contains("\"a,b\",\"c\"\"d\",\"line1\nline2\"\r\n", text);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-015")]
    [Trait("Requirement", "FS-RPT-016")]
    public async Task Csv_writer_keeps_plain_negative_numbers_and_neutralises_formulas_in_cells_and_headers()
    {
        Assert.Equal("-5", ReportCsvWriter.Cell("-5"));
        Assert.Equal("-0.5", ReportCsvWriter.Cell("-0.5"));
        Assert.Equal("-1E-3", ReportCsvWriter.Cell("-1E-3"));
        Assert.Equal("'-cmd|' /C calc'!A0", ReportCsvWriter.Cell("-cmd|' /C calc'!A0"));
        Assert.Equal("'=SUM(A1)", ReportCsvWriter.Cell("=SUM(A1)"));
        Assert.Equal("'+1+1", ReportCsvWriter.Cell("+1+1"));
        Assert.Equal("'@x", ReportCsvWriter.Cell("@x"));
        Assert.Equal("# Filters: -5", ReportCsvWriter.HeaderLine("Filters", "-5"));
        Assert.Equal("# Filters:,\"'-cmd|' /C calc'!A0, x\"", ReportCsvWriter.HeaderLine("Filters", "-cmd|' /C calc'!A0, x"));
        Assert.Equal("# Filters:,\"'=SUM(A1), x\"", ReportCsvWriter.HeaderLine("Filters", "=SUM(A1), x"));
        Assert.Equal("# Filters:,\"'+1+1, x\"", ReportCsvWriter.HeaderLine("Filters", "+1+1, x"));
        Assert.Equal("# Filters:,\"'@x, x\"", ReportCsvWriter.HeaderLine("Filters", "@x, x"));

        var header = new ReportHeader("Name", "results", "=SUM(A1), -5", "User", Now, Zone, 1);
        var bytes = await ReportCsvWriter.WriteAsync(header,
            ["-5", "-0.5", "-1E-3", "-cmd|' /C calc'!A0", "=SUM(A1)", "+1+1", "@x"],
            [["-5", "-0.5", "-1E-3", "-cmd|' /C calc'!A0", "=SUM(A1)", "+1+1", "@x"]]);
        var text = Encoding.UTF8.GetString(bytes.AsSpan(Encoding.UTF8.GetPreamble().Length));
        Assert.Contains("# Filters:,\"'=SUM(A1), -5\"\r\n", text);
        const string expectedRow = "-5,-0.5,-1E-3,'-cmd|' /C calc'!A0,'=SUM(A1),'+1+1,'@x\r\n";
        Assert.Contains(expectedRow + expectedRow, text);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-015")]
    public async Task Excel_has_typed_values_and_about_header()
    {
        var file = await new ExcelReportExporter().ExportAsync(Run, Header);
        using var workbook = new XLWorkbook(new MemoryStream(file.Content));
        var report = workbook.Worksheet("Report");
        Assert.Equal(XLDataType.Number, report.Cell("B2").DataType);
        Assert.Equal(12.5, report.Cell("B2").GetDouble());
        Assert.Equal(XLDataType.DateTime, report.Cell("C2").DataType);
        Assert.Equal(new DateTime(2026, 12, 8, 12, 0, 0), report.Cell("C2").GetDateTime());
        Assert.Equal("Entered at (Lab +02)", report.Cell("C1").GetText());
        Assert.Equal("Invalidated", report.Cell("D2").GetText());
        var about = workbook.Worksheet("About");
        Assert.Equal(Header.Entries.Select(e => e.Value),
            Enumerable.Range(1, Header.Entries.Count).Select(i => about.Cell(i, 2).GetText()));
    }

    [Theory]
    [InlineData(ReportChartType.Bar)]
    [InlineData(ReportChartType.Line)]
    [InlineData(ReportChartType.Pie)]
    [Trait("Requirement", "FS-RPT-015")]
    public async Task Pdf_contains_header_table_and_labelled_png_chart(ReportChartType type)
    {
        var run = Run with { Spec = Run.Spec with { Chart = new(type, "test", "value") } };
        var file = await new PdfReportExporter(new PdfGenerator()).ExportAsync(run, Header);
        Assert.True(file.Content.AsSpan().StartsWith("%PDF"u8));
        using var pdf = PdfDocument.Open(file.Content);
        var text = string.Join(" ", pdf.GetPages().Select(p => p.Text));
        Assert.Contains("Results report", text);
        Assert.Contains("Jordan Reader", text);
        Assert.Contains("Lab +02", text);
        Assert.Contains("Invalidated", text);
        Assert.Contains("CHART VALUES", text);
        Assert.Contains("12.5", text);
        Assert.NotEmpty(pdf.GetPages().SelectMany(p => p.GetImages()));
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-015")]
    public async Task Builder_pdf_is_landscape_keeps_long_cells_and_uses_header_run_time()
    {
        var fixedRunAt = new DateTimeOffset(2025, 6, 15, 14, 35, 0, TimeSpan.Zero);
        var header = new ReportHeader("Results report", "results", "None", "Jordan Reader", fixedRunAt, Zone, 1);
        var longText = string.Join(" ", Enumerable.Range(1, 25).Select(i => $"Token{i:00}")) + " FINALTAIL";
        var columns = Enumerable.Range(1, 7).Select(i => new FieldDef($"c{i}", $"Col {i}", ReportFieldType.Text)).ToArray();
        var run = new ReportRunResult(new ReportSpec { Dataset = "results" }, columns,
            [[longText, "v2", "v3", "v4", "v5", "v6", new string('Z', 60) + "UNBROKENEND"]], Zone.Id);

        var file = await new PdfReportExporter(new PdfGenerator()).ExportAsync(run, header);
        using var pdf = PdfDocument.Open(file.Content);
        Assert.All(pdf.GetPages(), page => Assert.True(page.Width > page.Height));
        var text = string.Concat(pdf.GetPages().Select(p => p.Text));
        Assert.Contains("FINALTAIL", text);
        Assert.Contains("UNBROKENEND", text);
        Assert.DoesNotContain("...", text);
        Assert.Contains("Generated: 15-Jun-2025 14:35 UTC", text);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-016")]
    public void Kpi_pdf_request_does_not_accept_client_workload_error() =>
        Assert.Null(typeof(KpiPdfRequest).GetProperty("WorkloadError"));
}
