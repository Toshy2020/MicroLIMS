using System.Globalization;
using System.Reflection;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Reports;

public static class ReportSpecValidator
{
    public static void Validate(ReportSpec spec, IReportDataset dataset, TimeZoneInfo? labTimeZone = null)
    {
        if (spec.Columns is null || spec.Filters is null || spec.GroupBy is null || spec.Aggregates is null || spec.Sort is null
            || spec.Filters.Any(f => f is null) || spec.Aggregates.Any(a => a is null) || spec.Sort.Any(s => s is null)
            || spec.Columns.Length > 50 || spec.Filters.Length > 50 || spec.Aggregates.Length > 10 || spec.Sort.Length > 5)
            throw Refuse(MessageCodes.Reports.InvalidShape, "Provide valid report columns, filters, groups, aggregates and sorts.");

        if (spec.GroupBy.Length > 2)
            throw Refuse(MessageCodes.Reports.GroupLimit, "Choose no more than two grouping fields.");

        foreach (var field in spec.Columns.Concat(spec.GroupBy))
            Field(dataset, field);

        if (spec.Columns.Distinct().Count() != spec.Columns.Length || spec.GroupBy.Distinct().Count() != spec.GroupBy.Length
            || spec.Aggregates.Select(a => a.Key).Distinct().Count() != spec.Aggregates.Length
            || (spec.GroupBy.Length == 0 && spec.Columns.Length == 0))
            throw Refuse(MessageCodes.Reports.InvalidShape, "Provide valid report columns, filters, groups, aggregates and sorts.");

        foreach (var filter in spec.Filters)
        {
            var field = Field(dataset, filter.Field);
            if (!Supports(field.Type, filter.Op))
                throw Refuse(MessageCodes.Reports.InvalidOperator, "The filter operator is unavailable for this field type.");

            var property = Property(dataset, field);
            var values = filter.Values;
            var validCount = values is not null && filter.Op switch
            {
                ReportOperator.IsEmpty => values.Length == 0,
                ReportOperator.In => values.Length is > 0 and <= 1000,
                ReportOperator.Between => values.Length == 2,
                _ => values.Length == 1
            };
            if (!validCount || values is null || values.Any(v => v is null || (filter.Op == ReportOperator.RelativeDays
                ? !int.TryParse(v, NumberStyles.None, CultureInfo.InvariantCulture, out var days) || days is < 1 or > 3660
                : Parse(v, property.PropertyType, labTimeZone) is null)))
                throw Refuse(MessageCodes.Reports.InvalidValues, "Provide valid values for the filter.");
        }

        foreach (var aggregate in spec.Aggregates)
        {
            var field = Field(dataset, aggregate.Field);
            if (!Enum.IsDefined(aggregate.Fn) || spec.GroupBy.Length == 0 ||
                (aggregate.Fn is ReportFunction.Min or ReportFunction.Max && field.Type == ReportFieldType.Bool))
                throw Refuse(MessageCodes.Reports.InvalidAggregate, "Choose an aggregate supported by the report grouping and field type.");

            if (aggregate.Fn is ReportFunction.Sum or ReportFunction.Avg && (!field.Summable || field.Type != ReportFieldType.Number))
                throw Refuse(MessageCodes.Reports.NotSummable, "Sums and averages require a summable numeric field.");

            if (aggregate.Fn != ReportFunction.Count && field.UnitKey is { } unit
                && (!spec.GroupBy.Contains(unit) || !spec.GroupBy.Contains(dataset.TestFieldKey)))
                throw Refuse(MessageCodes.Reports.MixedUnits, "Group by both the test and unit before aggregating this field.");
        }

        foreach (var sort in spec.Sort)
        {
            if (spec.GroupBy.Length != 0 && (spec.GroupBy.Contains(sort.Field) || spec.Aggregates.Any(a => a.Key == sort.Field)))
                continue;
            Field(dataset, sort.Field);
            if (spec.GroupBy.Length != 0)
                throw Refuse(MessageCodes.Reports.InvalidShape, "Provide valid report columns, filters, groups, aggregates and sorts.");
        }

        if (spec.Chart is { } chart)
        {
            var aggregateY = spec.Aggregates.FirstOrDefault(a => a.Key == chart.Y);
            var yIsNumeric = aggregateY is not null
                ? aggregateY.Fn == ReportFunction.Count || Field(dataset, aggregateY.Field).Type == ReportFieldType.Number
                : spec.GroupBy.Contains(chart.Y) && Field(dataset, chart.Y).Type == ReportFieldType.Number;
            if (!Enum.IsDefined(chart.Type) || !spec.GroupBy.Contains(chart.X) || !yIsNumeric)
                throw Refuse(MessageCodes.Reports.InvalidChart, "Choose grouped chart axes and a numeric field for the vertical axis.");
        }
    }

    internal static FieldDef Field(IReportDataset dataset, string key) =>
        dataset.Fields.FirstOrDefault(f => f.Key == key)
        ?? throw Refuse(MessageCodes.Reports.UnknownField, "Choose a field defined by the report dataset.");

    internal static PropertyInfo Property(IReportDataset dataset, FieldDef field) =>
        dataset.RowType.GetProperty(field.Key, BindingFlags.Public | BindingFlags.Instance | BindingFlags.IgnoreCase)
        ?? throw new ArgumentException($"Dataset {dataset.Key} has no property for field {field.Key}.", nameof(dataset));

    public static BusinessRuleException Refuse(string code, string message) => new(code, message);

    private static bool Supports(ReportFieldType type, ReportOperator op) => op switch
    {
        ReportOperator.Eq or ReportOperator.Neq or ReportOperator.In or ReportOperator.IsEmpty => true,
        ReportOperator.Contains => type == ReportFieldType.Text,
        ReportOperator.Gt or ReportOperator.Gte or ReportOperator.Lt or ReportOperator.Lte or ReportOperator.Between =>
            type is ReportFieldType.Number or ReportFieldType.Date or ReportFieldType.DateTime,
        ReportOperator.RelativeDays => type is ReportFieldType.Date or ReportFieldType.DateTime,
        _ => false
    };

    internal static bool TryLabMidnightUtc(DateOnly date, TimeZoneInfo zone, out DateTime utc)
    {
        var midnight = date.ToDateTime(TimeOnly.MinValue);
        while (zone.IsInvalidTime(midnight))
            midnight = midnight.AddMinutes(1);
        var offset = zone.GetUtcOffset(midnight);
        if (midnight.Ticks < offset.Ticks || midnight.Ticks - offset.Ticks > DateTime.MaxValue.Ticks)
        {
            utc = default;
            return false;
        }
        try
        {
            utc = TimeZoneInfo.ConvertTimeToUtc(midnight, zone);
            return true;
        }
        catch (ArgumentOutOfRangeException)
        {
            utc = default;
            return false;
        }
    }

    internal static DateTime LabMidnightUtc(DateOnly date, TimeZoneInfo zone) =>
        TryLabMidnightUtc(date, zone, out var utc)
            ? utc
            : throw Refuse(MessageCodes.Reports.InvalidValues, "Provide valid values for the filter.");

    private static readonly string[] TimestampFormats =
        ["yyyy-MM-dd", "yyyy-MM-dd'T'HH:mmK", "yyyy-MM-dd'T'HH:mm:ssK", "yyyy-MM-dd'T'HH:mm:ss.FFFFFFFK"];

    internal static object? Parse(string value, Type propertyType, TimeZoneInfo? labTimeZone = null)
    {
        var type = Nullable.GetUnderlyingType(propertyType) ?? propertyType;
        if (type == typeof(string)) return value;
        if (type == typeof(bool)) return bool.TryParse(value, out var flag) ? flag : null;
        if (type == typeof(DateOnly)) return DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture,
            DateTimeStyles.None, out var date) ? date : null;
        if (type == typeof(DateTime) || type == typeof(DateTimeOffset))
        {
            if (DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var dateOnly))
            {
                if (!TryLabMidnightUtc(dateOnly, labTimeZone ?? TimeZoneInfo.Utc, out var utc))
                    return null;
                if (type == typeof(DateTime)) return utc;
                return new DateTimeOffset(utc);
            }
            if (!DateTimeOffset.TryParseExact(value, TimestampFormats, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var time))
                return null;
            if (type == typeof(DateTime)) return time.UtcDateTime;
            return time.ToUniversalTime();
        }

        if (type.IsEnum)
            return Enum.TryParse(type, value, true, out var item) && item is not null && Enum.IsDefined(type, item) ? item : null;

        if (!decimal.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out var number))
            return null;
        if (type == typeof(int)) return number == decimal.Truncate(number) && number is >= int.MinValue and <= int.MaxValue ? (int)number : null;
        if (type == typeof(long)) return number == decimal.Truncate(number) && number is >= long.MinValue and <= long.MaxValue ? (long)number : null;
        if (type == typeof(double)) return (double)number;
        return type == typeof(decimal) ? number : null;
    }
}
