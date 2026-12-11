using System.Text;
using System.Text.RegularExpressions;

namespace MicroLIMS.Application.Services.Reports.Export;

/// <summary>
/// Shared RFC-4180 CSV encoder with UTF-8 BOM, bidi-mark stripping, and spreadsheet formula neutralisation.
/// </summary>
public static class ReportCsvWriter
{
    private static readonly Regex PlainNumber = new(
        @"\A-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?\z",
        RegexOptions.CultureInvariant | RegexOptions.Compiled);

    public static string Cell(string? value)
    {
        var text = ReportExportText.StripDirectionMarks(value ?? string.Empty);
        if (!PlainNumber.IsMatch(text)
            && (text.FirstOrDefault() is '=' or '+' or '-' or '@' or '\t' or '\r'
                || text.TrimStart().FirstOrDefault() is '=' or '+' or '-' or '@'))
            text = "'" + text;
        return text.IndexOfAny([',', '"', '\r', '\n']) < 0 ? text : "\"" + text.Replace("\"", "\"\"") + "\"";
    }

    public static string HeaderLine(string label, string value)
    {
        var text = ReportExportText.StripDirectionMarks(value).Replace('\r', ' ').Replace('\n', ' ');
        return text.AsSpan().IndexOfAny(',', '"') >= 0
            ? $"# {label}:,{Cell(text)}"
            : $"# {label}: {text}";
    }

    public static async Task<byte[]> WriteAsync(
        ReportHeader? header, IEnumerable<string> columns, IEnumerable<IEnumerable<string?>> rows, CancellationToken ct = default)
    {
        using var stream = new MemoryStream();
        await using var writer = CreateWriter(stream);
        if (header is not null)
        {
            foreach (var (label, value) in header.Entries)
                await writer.WriteLineAsync(HeaderLine(label, value).AsMemory(), ct);
        }

        await WriteRowAsync(writer, columns, ct);
        foreach (var row in rows)
            await WriteRowAsync(writer, row, ct);

        await writer.FlushAsync(ct);
        return stream.ToArray();
    }

    public static async Task<byte[]> WriteTableAsync(IEnumerable<IEnumerable<string?>> rows, CancellationToken ct = default)
    {
        using var stream = new MemoryStream();
        await using var writer = CreateWriter(stream);
        foreach (var row in rows)
            await WriteRowAsync(writer, row, ct);

        await writer.FlushAsync(ct);
        return stream.ToArray();
    }

    private static StreamWriter CreateWriter(MemoryStream stream) =>
        new(stream, new UTF8Encoding(encoderShouldEmitUTF8Identifier: true)) { NewLine = "\r\n" };

    private static Task WriteRowAsync(StreamWriter writer, IEnumerable<string?> cells, CancellationToken ct) =>
        writer.WriteLineAsync(string.Join(",", cells.Select(Cell)).AsMemory(), ct);
}
