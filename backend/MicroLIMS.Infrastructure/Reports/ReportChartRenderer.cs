using System.Globalization;
using MicroLIMS.Application.Abstractions.Pdf;
using MicroLIMS.Application.Services.Reports;
using MicroLIMS.Application.Services.Reports.Export;
using SkiaSharp;

namespace MicroLIMS.Infrastructure.Reports;

internal static class ReportChartRenderer
{
    private const int Width = 1000;
    private const int Height = 400;
    private static readonly SKColor[] Palette =
    [
        new(22, 74, 123), new(160, 73, 38), new(39, 105, 81), new(110, 67, 123), new(105, 91, 36)
    ];

    private sealed record Point(int Index, string Category, double? Value, string Label);

    public static IEnumerable<ReportBlock> Render(ReportRunResult run, ReportChart chart, TimeZoneInfo zone, CancellationToken ct)
    {
        var x = Column(run, chart.X);
        var y = Column(run, chart.Y);
        var title = $"{chart.Type} chart: {run.Columns[y].Label} by {run.Columns[x].Label}";
        var points = run.Rows.Select((row, i) => new Point(i + 1, ReportExportText.Format(row[x], zone),
            row[y] is { } value ? Convert.ToDouble(value, CultureInfo.InvariantCulture) : null,
            ReportExportText.Format(row[y], zone))).ToArray();

        if (chart.Type == ReportChartType.Pie)
        {
            ct.ThrowIfCancellationRequested();
            yield return new ImageBlock { Png = Draw(points, chart.Type, ct), Caption = title };
        }
        else
        {
            foreach (var page in points.Chunk(14).DefaultIfEmpty([]))
            {
                ct.ThrowIfCancellationRequested();
                yield return new ImageBlock { Png = Draw(page, chart.Type, ct), Caption = title };
            }
        }

        if (points.Length == 0) yield break;
        var legend = new ReportTable
        {
            Columns = [new("Point", 0.15), new(run.Columns[x].Label, 0.55), new(run.Columns[y].Label, 0.30)],
            Rows = points.Select(p => new List<string> { p.Index.ToString(CultureInfo.InvariantCulture), p.Category, p.Label }).ToList()
        };
        yield return new TableBlock { Label = "Chart values", Table = legend };
    }

    private static int Column(ReportRunResult run, string key) =>
        Enumerable.Range(0, run.Columns.Count).Single(i => run.Columns[i].Key == key);

    private static byte[] Draw(Point[] points, ReportChartType type, CancellationToken ct)
    {
        using var bitmap = new SKBitmap(Width, Height);
        using var canvas = new SKCanvas(bitmap);
        using var font = new SKFont(SKTypeface.Default, 17);
        using var paint = new SKPaint { IsAntialias = true, StrokeWidth = 3 };
        using var ink = new SKPaint { IsAntialias = true, Color = SKColors.Black };
        canvas.Clear(SKColors.White);

        if (type == ReportChartType.Pie && points.Any(p => p.Value < 0))
            canvas.DrawText("A pie chart requires nonnegative values. See the chart values table.",
                Width / 2f, Height / 2f, SKTextAlign.Center, font, ink);
        else if (points.All(p => p.Value is null) || (type == ReportChartType.Pie && points.All(p => p.Value.GetValueOrDefault() == 0)))
            canvas.DrawText("No plottable values", Width / 2f, Height / 2f, SKTextAlign.Center, font, ink);
        else if (type == ReportChartType.Pie)
            DrawPie(canvas, font, paint, ink, points, ct);
        else
            DrawSeries(canvas, font, paint, ink, points, type, ct);

        using var data = bitmap.Encode(SKEncodedImageFormat.Png, 100);
        return data.ToArray();
    }

    private static void DrawPie(SKCanvas canvas, SKFont font, SKPaint paint, SKPaint ink, Point[] points, CancellationToken ct)
    {
        var total = points.Sum(point => point.Value.GetValueOrDefault());
        var start = -90f;
        var circle = new SKRect(340, 40, 660, 360);
        foreach (var point in points)
        {
            ct.ThrowIfCancellationRequested();
            var sweep = (float)(point.Value.GetValueOrDefault() / total * 360);
            if (sweep <= 0) continue;
            paint.Color = Palette[(point.Index - 1) % Palette.Length];
            canvas.DrawArc(circle, start, sweep, true, paint);
            if (sweep >= 3)
            {
                var angle = (start + sweep / 2) * MathF.PI / 180;
                canvas.DrawText(point.Index.ToString(CultureInfo.InvariantCulture),
                    500 + 177 * MathF.Cos(angle), 206 + 177 * MathF.Sin(angle), SKTextAlign.Center, font, ink);
            }
            start += sweep;
        }
    }

    private static void DrawSeries(SKCanvas canvas, SKFont font, SKPaint paint, SKPaint ink,
        Point[] points, ReportChartType type, CancellationToken ct)
    {
        var minimum = Math.Min(0, points.Min(p => p.Value.GetValueOrDefault()));
        var maximum = Math.Max(0, points.Max(p => p.Value.GetValueOrDefault()));
        if (minimum == maximum) maximum = minimum + 1;
        const float left = 75;
        const float right = 970;
        const float bottom = 345;
        float Y(double value) => bottom - (float)((value - minimum) / (maximum - minimum)) * 295;
        var baseline = Y(0);
        var step = (right - left) / points.Length;
        canvas.DrawLine(left, baseline, right, baseline, ink);
        canvas.DrawText(minimum.ToString("G5", CultureInfo.InvariantCulture), left - 5, bottom, SKTextAlign.Right, font, ink);
        canvas.DrawText(maximum.ToString("G5", CultureInfo.InvariantCulture), left - 5, Y(maximum) + 6, SKTextAlign.Right, font, ink);

        SKPoint? previous = null;
        for (var i = 0; i < points.Length; i++)
        {
            ct.ThrowIfCancellationRequested();
            var point = points[i];
            var x = left + (i + 0.5f) * step;
            canvas.DrawText(point.Index.ToString(CultureInfo.InvariantCulture), x, 377, SKTextAlign.Center, font, ink);
            if (point.Value is not { } value)
            {
                previous = null;
                continue;
            }

            paint.Color = Palette[0];
            var y = Y(value);
            if (type == ReportChartType.Bar)
                canvas.DrawRect(new SKRect(x - step / 4, Math.Min(y, baseline), x + step / 4, Math.Max(y, baseline)), paint);
            else
            {
                if (previous is { } prior) canvas.DrawLine(prior, new SKPoint(x, y), paint);
                canvas.DrawCircle(x, y, 5, paint);
            }
            if (points.Length <= 8)
                canvas.DrawText(point.Label, x, y - 9, SKTextAlign.Center, font, ink);
            previous = new SKPoint(x, y);
        }
    }
}
