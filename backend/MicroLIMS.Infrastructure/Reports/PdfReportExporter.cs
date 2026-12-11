using MicroLIMS.Application.Abstractions.Pdf;
using MicroLIMS.Application.Services.Reports;
using MicroLIMS.Application.Services.Reports.Export;

namespace MicroLIMS.Infrastructure.Reports;

public sealed class PdfReportExporter(IPdfGenerator generator) : IReportExporter
{
    public string Format => "pdf";

    public async Task<(byte[] Content, string FileName, string ContentType)> ExportAsync(
        ReportRunResult run, ReportHeader header, CancellationToken ct = default)
    {
        var document = new ReportDocument
        {
            Landscape = true,
            GeneratedAtUtc = header.RunAt.UtcDateTime,
            Kind = "SELF-SERVICE REPORT",
            DocumentId = header.ReportName,
            Subtitle = header.ReportName,
            Blocks = header.Entries.Select(entry => (ReportBlock)new ParagraphBlock
            {
                Text = $"{entry.Label}: {entry.Value}"
            }).ToList()
        };

        const int columnsPerTable = 7;
        var split = run.Columns.Count > columnsPerTable;
        for (var start = 0; start < run.Columns.Count; start += columnsPerTable)
        {
            var fields = run.Columns.Skip(start).Take(columnsPerTable).ToArray();
            var width = 1d / (fields.Length + (split ? 1 : 0));
            var table = new ReportTable
            {
                Columns = fields.Select(c => new TableColumn(ReportExportText.FieldLabel(c, header.LabTimeZone), width)).ToList()
            };
            if (split) table.Columns.Insert(0, new TableColumn("Row", width));

            for (var row = 0; row < run.Rows.Count; row++)
            {
                ct.ThrowIfCancellationRequested();
                var cells = run.Rows[row].Skip(start).Take(fields.Length)
                    .Select(value => ReportExportText.Format(value, header.LabTimeZone)).ToList();
                if (split) cells.Insert(0, (row + 1).ToString(System.Globalization.CultureInfo.InvariantCulture));
                table.Rows.Add(cells);
            }
            document.Blocks.Add(new TableBlock { Label = "Results", Table = table });
        }

        if (run.Spec.Chart is { } chart)
            document.Blocks.AddRange(ReportChartRenderer.Render(run, chart, header.LabTimeZone, ct));

        ct.ThrowIfCancellationRequested();
        var bytes = await generator.GenerateReportAsync(document);
        ct.ThrowIfCancellationRequested();
        return (bytes, $"{header.Dataset}-report.pdf", "application/pdf");
    }
}
