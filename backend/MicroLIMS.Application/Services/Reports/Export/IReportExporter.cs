using System.Globalization;
using System.Text;

namespace MicroLIMS.Application.Services.Reports.Export;

public interface IReportExporter
{
    string Format { get; }
    Task<(byte[] Content, string FileName, string ContentType)> ExportAsync(
        ReportRunResult run, ReportHeader header, CancellationToken ct = default);
}

public sealed record ReportHeader(string ReportName, string Dataset, string Filters, string UserFullName,
    DateTimeOffset RunAt, TimeZoneInfo LabTimeZone, int RowCount)
{
    public IReadOnlyList<(string Label, string Value)> Entries =>
    [
        ("Report name", ReportName), ("Dataset", Dataset), ("Filters", Filters), ("Run by", UserFullName),
        ("Run time", $"{TimeZoneInfo.ConvertTime(RunAt, LabTimeZone).ToString("yyyy-MM-dd HH:mm:ss zzz", CultureInfo.InvariantCulture)} ({LabTimeZone.Id})"),
        ("Row count", RowCount.ToString(CultureInfo.InvariantCulture))
    ];
}

public static class ReportExportText
{
    public static string FieldLabel(FieldDef field, TimeZoneInfo zone) =>
        field.Type is ReportFieldType.Date or ReportFieldType.DateTime ? $"{field.Label} ({zone.Id})" : field.Label;

    public static string Format(object? value, TimeZoneInfo zone) => value switch
    {
        null => "",
        DateTime time => TimeZoneInfo.ConvertTimeFromUtc(time, zone).ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture),
        DateTimeOffset time => TimeZoneInfo.ConvertTime(time, zone).ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture),
        DateOnly date => date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
        IFormattable formatted => formatted.ToString(null, CultureInfo.InvariantCulture),
        _ => value.ToString() ?? ""
    };

    public static string StripDirectionMarks(string value)
    {
        var clean = new StringBuilder(value.Length);
        foreach (var ch in value)
            if (ch is not ('\u061c' or '\u200e' or '\u200f' or >= '\u202a' and <= '\u202e' or >= '\u2066' and <= '\u2069'))
                clean.Append(ch);
        return clean.ToString();
    }
}
