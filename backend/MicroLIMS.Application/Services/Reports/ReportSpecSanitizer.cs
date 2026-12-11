using System.Text.Json;
using System.Text.Json.Serialization;

namespace MicroLIMS.Application.Services.Reports;

public sealed record SanitizedReportSpec(ReportSpec Spec, IReadOnlyList<string> RemovedFields);

/// <summary>
/// Strips field keys that are no longer defined on a dataset so previously saved
/// reports can still be inspected and run without failing validation.
/// </summary>
public static class ReportSpecSanitizer
{
    private static readonly JsonSerializerOptions SpecJsonOptions = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() }
    };

    public static bool TryDeserializeSpec(string specJson, string datasetKey, out ReportSpec spec)
    {
        try
        {
            var parsed = JsonSerializer.Deserialize<ReportSpec>(specJson, SpecJsonOptions);
            if (parsed is null)
            {
                spec = new ReportSpec { Dataset = datasetKey };
                return false;
            }

            spec = string.IsNullOrEmpty(parsed.Dataset) ? parsed with { Dataset = datasetKey } : parsed;
            return true;
        }
        catch (JsonException)
        {
            spec = new ReportSpec { Dataset = datasetKey };
            return false;
        }
    }

    public static SanitizedReportSpec StripRemovedFields(ReportSpec spec, IReportDataset dataset)
    {
        var fieldsByKey = dataset.Fields.ToDictionary(f => f.Key, StringComparer.Ordinal);
        var removed = new List<string>();
        var seenRemoved = new HashSet<string>(StringComparer.Ordinal);

        void MarkRemoved(string? key)
        {
            if (!string.IsNullOrEmpty(key) && !fieldsByKey.ContainsKey(key) && seenRemoved.Add(key))
                removed.Add(key);
        }

        var columns = (spec.Columns ?? []).Where(key =>
        {
            if (fieldsByKey.ContainsKey(key)) return true;
            MarkRemoved(key);
            return false;
        }).ToArray();

        var filters = (spec.Filters ?? []).Where(filter =>
        {
            if (filter is null) return false;
            if (fieldsByKey.ContainsKey(filter.Field)) return true;
            MarkRemoved(filter.Field);
            return false;
        }).ToArray();

        var groupBy = (spec.GroupBy ?? []).Where(key =>
        {
            if (fieldsByKey.ContainsKey(key)) return true;
            MarkRemoved(key);
            return false;
        }).ToArray();

        var aggregates = groupBy.Length == 0
            ? []
            : (spec.Aggregates ?? []).Where(aggregate =>
            {
                if (aggregate is null) return false;
                if (!fieldsByKey.TryGetValue(aggregate.Field, out var field))
                {
                    MarkRemoved(aggregate.Field);
                    return false;
                }

                if (aggregate.Fn != ReportFunction.Count && field.UnitKey is { } unit &&
                    ((seenRemoved.Contains(unit) && !groupBy.Contains(unit)) ||
                     (dataset.TestFieldKey is { } testKey && seenRemoved.Contains(testKey) && !groupBy.Contains(testKey))))
                {
                    return false;
                }

                return true;
            }).ToArray();

        var aggregateKeys = aggregates.Select(a => a.Key).ToHashSet(StringComparer.Ordinal);
        var sort = (spec.Sort ?? []).Where(item =>
        {
            if (item is null) return false;
            if (TryParseAggregateKey(item.Field, out var aggField))
            {
                if (!fieldsByKey.ContainsKey(aggField))
                {
                    MarkRemoved(aggField);
                    return false;
                }
                return groupBy.Length > 0 && aggregateKeys.Contains(item.Field);
            }

            if (!fieldsByKey.ContainsKey(item.Field))
            {
                MarkRemoved(item.Field);
                return false;
            }

            return groupBy.Length == 0 || groupBy.Contains(item.Field);
        }).ToArray();

        ReportChart? chart = null;
        if (spec.Chart is { } candidate)
        {
            if (!fieldsByKey.ContainsKey(candidate.X))
                MarkRemoved(candidate.X);

            if (TryParseAggregateKey(candidate.Y, out var yAggField))
            {
                if (!fieldsByKey.ContainsKey(yAggField))
                    MarkRemoved(yAggField);
            }
            else if (!fieldsByKey.ContainsKey(candidate.Y))
            {
                MarkRemoved(candidate.Y);
            }

            var xValid = groupBy.Contains(candidate.X);
            var yValid = aggregateKeys.Contains(candidate.Y) || groupBy.Contains(candidate.Y);
            if (xValid && yValid)
                chart = candidate;
        }

        if (removed.Count > 0 && groupBy.Length == 0 && columns.Length == 0 && dataset.Fields.Count > 0)
        {
            var fallback = fieldsByKey.ContainsKey(dataset.StableSortKey)
                ? dataset.StableSortKey
                : dataset.Fields[0].Key;
            columns = [fallback];
        }

        var sanitized = spec with
        {
            Columns = columns,
            Filters = filters,
            GroupBy = groupBy,
            Aggregates = aggregates,
            Sort = sort,
            Chart = chart
        };

        return new SanitizedReportSpec(sanitized, removed);
    }

    private static bool TryParseAggregateKey(string value, out string fieldKey)
    {
        var colon = value.IndexOf(':');
        if (colon > 0 && Enum.TryParse<ReportFunction>(value[..colon], ignoreCase: false, out _))
        {
            fieldKey = value[(colon + 1)..];
            return true;
        }

        fieldKey = string.Empty;
        return false;
    }
}
