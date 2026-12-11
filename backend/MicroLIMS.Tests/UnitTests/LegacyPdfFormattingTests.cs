using MicroLIMS.Application.Abstractions.Pdf;
using MicroLIMS.Infrastructure.Pdf;
using UglyToad.PdfPig;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public sealed class LegacyPdfFormattingTests
{
    [Fact]
    [Trait("Requirement", "FS-RPT-016")]
    public async Task Landscape_table_repeats_headers_and_preserves_long_cells_across_pages()
    {
        var entries = Enumerable.Range(1, 70).Select(n => $"Line-{n:000}").ToArray();
        var document = new ReportDocument
        {
            Landscape = true,
            DocumentId = "Wide report",
            Blocks = [new TableBlock
            {
                Label = "Results",
                Table = new ReportTable
                {
                    Columns = [new("Result text", 0.5), new("Record identifier", 0.5)],
                    Rows = [[string.Join("\n", entries), new string('X', 90) + "FINAL"]]
                }
            }]
        };
        using var pdf = PdfDocument.Open(await new PdfGenerator().GenerateReportAsync(document));
        Assert.True(pdf.NumberOfPages >= 2);
        Assert.All(pdf.GetPages(), page =>
        {
            Assert.True(page.Width > page.Height);
            Assert.Contains("RESULT TEXT", page.Text);
        });
        var text = string.Concat(pdf.GetPages().Select(page => page.Text));
        Assert.All(entries, entry => Assert.Contains(entry, text));
        Assert.Contains("FINAL", text);
    }
}
