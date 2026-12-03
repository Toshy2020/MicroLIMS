using System.Globalization;
using System.Text;

namespace MicroLIMS.Application.Helpers;

public static class CsvExport
{
    public const int MaxRows = 10_000;

    public static byte[] Encode(string[] headers, IEnumerable<object?[]> rows)
    {
        var csv = new StringBuilder();
        AppendRow(csv, headers);
        foreach (var row in rows)
            AppendRow(csv, row);
        return Encoding.UTF8.GetBytes(csv.ToString());
    }

    private static void AppendRow(StringBuilder csv, IEnumerable<object?> row) =>
        csv.AppendJoin(',', row.Select(value => value switch
        {
            DateTime date => Escape(date.ToString("O", CultureInfo.InvariantCulture)),
            IFormattable number => number.ToString(null, CultureInfo.InvariantCulture),
            string text when text.Length > 0 && text[0] is '\t' or '\r' => Escape("'" + text),
            _ => Escape(value?.ToString())
        })).Append("\r\n");

    public static string Escape(string? value)
    {
        var text = value ?? string.Empty;
        if (text.Length > 0 && text[0] is '=' or '+' or '-' or '@')
            text = "'" + text;
        return text.IndexOfAny([',', '"', '\n', '\r']) >= 0
            ? $"\"{text.Replace("\"", "\"\"")}\""
            : text;
    }
}
