using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Domain.Entities.Reports;

namespace MicroLIMS.Application.Services.Reports;

internal static class ReportSnapshotPayload
{
    private const string SectionFieldKey = "sectionId";

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() }
    };

    public sealed record StoredRows(string[] Columns, object?[][] Rows);
    public sealed record DecodedRows(string[] Columns, JsonElement[][] Rows);

    public static ReportSpec BuildUngroupedSpec(ReportSpec effectiveSpec, IReportDataset dataset)
    {
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var columns = new List<string>();

        void AddField(string? key)
        {
            if (!string.IsNullOrWhiteSpace(key) && seen.Add(key))
                columns.Add(key);
        }

        foreach (var col in effectiveSpec.Columns)
            AddField(col);
        foreach (var group in effectiveSpec.GroupBy)
            AddField(group);
        foreach (var agg in effectiveSpec.Aggregates)
            AddField(agg.Field);
        if (effectiveSpec.GroupBy.Length == 0)
        {
            foreach (var sort in effectiveSpec.Sort)
                AddField(sort.Field);
        }
        if (effectiveSpec.IncludeHistory && dataset.HistoryFieldKey is { } historyKey)
            AddField(historyKey);
        foreach (var stableKey in dataset.StableSortKeys)
            AddField(stableKey);
        foreach (var gateKey in dataset.ReaderGateKeyFields)
            AddField(gateKey);
        AddField(SectionFieldKey);

        return new ReportSpec
        {
            Dataset = dataset.Key,
            Columns = columns.ToArray(),
            Filters = effectiveSpec.Filters,
            GroupBy = [],
            Aggregates = [],
            Sort = effectiveSpec.GroupBy.Length == 0 ? effectiveSpec.Sort : [],
            IncludeHistory = effectiveSpec.IncludeHistory,
            Chart = null
        };
    }

    public static (byte[] CompressedBytes, string Sha256Hex) Compress(
        IReadOnlyList<FieldDef> columns, IReadOnlyList<object?[]> rows)
    {
        var payload = new StoredRows(columns.Select(c => c.Key).ToArray(), rows.ToArray());
        var utf8 = JsonSerializer.SerializeToUtf8Bytes(payload, JsonOptions);

        using var ms = new MemoryStream();
        using (var gzip = new GZipStream(ms, CompressionLevel.Optimal, leaveOpen: true))
            gzip.Write(utf8, 0, utf8.Length);

        var compressed = ms.ToArray();
        var sha256 = Convert.ToHexString(SHA256.HashData(compressed)).ToLowerInvariant();
        return (compressed, sha256);
    }

    public static DecodedRows Decompress(byte[] compressed)
    {
        using var input = new MemoryStream(compressed);
        using var gzip = new GZipStream(input, CompressionMode.Decompress);
        var decoded = JsonSerializer.Deserialize<DecodedRows>(gzip, JsonOptions)
            ?? throw new InvalidDataException("Snapshot rows payload could not be read.");
        return decoded;
    }

    public static IReadOnlyList<string?[]> ExtractGateKeys(IReportDataset dataset, DecodedRows stored)
    {
        if (dataset.ReaderGateKeyFields.Length == 0 || stored.Rows.Length == 0)
            return [];

        var bindings = ResolveGateBindings(dataset, stored.Columns);
        if (bindings.Any(b => b.ColumnIndex < 0))
            return [];

        var keys = new List<string?[]>(stored.Rows.Length);
        foreach (var row in stored.Rows)
        {
            if (TryExtractGateKeyParts(bindings, row, out var parts))
                keys.Add(parts);
        }
        return keys;
    }

    public static (IReadOnlyList<FieldDef> Columns, object?[][] Rows) ProjectForReader(
        IReportDataset dataset,
        ReportSpec effectiveSpec,
        DecodedRows stored,
        IReadOnlyList<int>? readableSectionIds,
        ILabClock clock,
        IReadOnlySet<string>? visibleReaderKeys = null)
    {
        if (effectiveSpec.GroupBy.Length == 0 && effectiveSpec.Columns.Length == 0)
            return ([], []);

        var sectionIndex = Array.FindIndex(stored.Columns, c => string.Equals(c, SectionFieldKey, StringComparison.Ordinal));
        var allowedSet = readableSectionIds?.ToHashSet();
        var applyGateFilter = visibleReaderKeys is not null && dataset.ReaderGateKeyFields.Length > 0;
        var gateBindings = applyGateFilter ? ResolveGateBindings(dataset, stored.Columns) : [];
        var gateColumnsPresent = !applyGateFilter || gateBindings.All(b => b.ColumnIndex >= 0);

        var visibleRows = new List<JsonElement[]>();
        foreach (var row in stored.Rows)
        {
            if (allowedSet is not null)
            {
                int? rowSectionId = null;
                if (sectionIndex >= 0 && sectionIndex < row.Length &&
                    row[sectionIndex].ValueKind == JsonValueKind.Number &&
                    row[sectionIndex].TryGetInt32(out var parsedSection))
                {
                    rowSectionId = parsedSection;
                }

                var allowedSection = string.Equals(dataset.Key, "quality", StringComparison.Ordinal)
                    ? rowSectionId is null || allowedSet.Contains(rowSectionId.Value)
                    : rowSectionId is { } sid && allowedSet.Contains(sid);

                if (!allowedSection)
                    continue;
            }

            if (applyGateFilter)
            {
                if (!gateColumnsPresent ||
                    !TryExtractGateKeyParts(gateBindings, row, out var parts) ||
                    !visibleReaderKeys!.Contains(JsonSerializer.Serialize(parts)))
                {
                    continue;
                }
            }

            visibleRows.Add(row);
        }

        if (visibleRows.Count == 0)
        {
            var emptyCompiled = CompileRows(dataset, effectiveSpec with { Filters = [] }, stored.Columns, visibleRows, clock);
            return (emptyCompiled.Columns, []);
        }

        var compiled = CompileRows(dataset, effectiveSpec with { Filters = [] }, stored.Columns, visibleRows, clock);
        return (compiled.Columns, compiled.Query.ToArray());
    }

    public static string BuildAuditSummaryJson(ScheduledReportSnapshot snapshot) =>
        BuildAuditSummaryJson(
            snapshot.Id,
            snapshot.ReportId,
            snapshot.ReportName,
            snapshot.ScheduleId,
            snapshot.OwnerUserId,
            snapshot.RunAtUtc,
            snapshot.RowCount,
            snapshot.RecipientUserIds,
            snapshot.RecipientSectionIds,
            snapshot.RowsSha256);

    public static string BuildAuditSummaryJson(
        int id,
        int? reportId,
        string reportName,
        int? scheduleId,
        int ownerUserId,
        DateTime runAtUtc,
        int rowCount,
        int[] recipientUserIds,
        int[] recipientSectionIds,
        string rowsSha256) =>
        JsonSerializer.Serialize(new
        {
            Id = id,
            ReportId = reportId,
            ReportName = reportName,
            ScheduleId = scheduleId,
            OwnerUserId = ownerUserId,
            RunAtUtc = runAtUtc,
            RowCount = rowCount,
            RecipientUserIds = recipientUserIds,
            RecipientSectionIds = recipientSectionIds,
            RowsSha256 = rowsSha256
        });

    private static CompiledReport CompileRows(
        IReportDataset dataset,
        ReportSpec spec,
        string[] storedColumns,
        List<JsonElement[]> rows,
        ILabClock clock)
    {
        var method = typeof(ReportSnapshotPayload)
            .GetMethod(nameof(CompileTypedRows), BindingFlags.NonPublic | BindingFlags.Static)!
            .MakeGenericMethod(dataset.RowType);
        return (CompiledReport)method.Invoke(null, [dataset, spec, storedColumns, rows, clock])!;
    }

    private static CompiledReport CompileTypedRows<TRow>(
        IReportDataset dataset,
        ReportSpec spec,
        string[] storedColumns,
        List<JsonElement[]> rows,
        ILabClock clock) where TRow : new()
    {
        var bindings = new List<(int ColumnIndex, PropertyInfo Property)>(storedColumns.Length);
        for (var i = 0; i < storedColumns.Length; i++)
        {
            var prop = typeof(TRow).GetProperty(storedColumns[i], BindingFlags.Public | BindingFlags.Instance | BindingFlags.IgnoreCase);
            if (prop is not null && prop.CanWrite)
                bindings.Add((i, prop));
        }

        var typedRows = new List<TRow>(rows.Count);
        foreach (var rawRow in rows)
        {
            var instance = new TRow();
            foreach (var (colIdx, prop) in bindings)
            {
                if (colIdx >= rawRow.Length) continue;
                var value = DeserializeCell(rawRow[colIdx], prop.PropertyType);
                prop.SetValue(instance, value);
            }
            typedRows.Add(instance);
        }

        return new ReportQueryCompiler(dataset).Compile(typedRows.AsQueryable(), spec, clock);
    }

    private static (int ColumnIndex, Type PropertyType)[] ResolveGateBindings(IReportDataset dataset, string[] storedColumns)
    {
        var bindings = new (int ColumnIndex, Type PropertyType)[dataset.ReaderGateKeyFields.Length];
        for (var i = 0; i < dataset.ReaderGateKeyFields.Length; i++)
        {
            var fieldKey = dataset.ReaderGateKeyFields[i];
            var colIdx = Array.FindIndex(storedColumns, c => string.Equals(c, fieldKey, StringComparison.Ordinal));
            var prop = dataset.RowType.GetProperty(fieldKey, BindingFlags.Public | BindingFlags.Instance | BindingFlags.IgnoreCase);
            bindings[i] = (prop is null ? -1 : colIdx, prop?.PropertyType ?? typeof(string));
        }
        return bindings;
    }

    private static bool TryExtractGateKeyParts(
        (int ColumnIndex, Type PropertyType)[] bindings, JsonElement[] row, out string?[] parts)
    {
        parts = new string?[bindings.Length];
        for (var i = 0; i < bindings.Length; i++)
        {
            var (colIdx, propType) = bindings[i];
            if (colIdx < 0 || colIdx >= row.Length)
                return false;

            var value = DeserializeCell(row[colIdx], propType);
            parts[i] = value?.ToString();
        }
        return true;
    }

    private static object? DeserializeCell(JsonElement element, Type targetType)
    {
        if (element.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined)
            return null;

        var scalar = Nullable.GetUnderlyingType(targetType) ?? targetType;
        if (scalar == typeof(DateTime))
        {
            var dt = element.Deserialize<DateTime>(JsonOptions);
            return dt.Kind == DateTimeKind.Unspecified
                ? DateTime.SpecifyKind(dt, DateTimeKind.Utc)
                : dt.ToUniversalTime();
        }

        return element.Deserialize(targetType, JsonOptions);
    }
}
