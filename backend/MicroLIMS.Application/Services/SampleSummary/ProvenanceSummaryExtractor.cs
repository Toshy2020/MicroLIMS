using System.Text.Json;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.DTOs.Instruments;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Services;

public sealed record ProvenanceFieldEntryDto(
    string FieldKey,
    ValueSource Source,
    int? ReadingId,
    int? EquipmentId,
    InstrumentRoute? Route,
    string? ManualReason);

public sealed record ProvenanceSummaryDto(
    int TotalCount,
    int InstrumentCount,
    int ManualCount,
    int InstrumentOcrCount,
    IReadOnlyList<ProvenanceFieldEntryDto> Entries);

internal sealed record ProvenanceValueEntry(ProvenanceFieldEntryDto Entry, string? Value, string? Unit);

internal static class ProvenanceSummaryExtractor
{
    // The UV and titration recorders write their snapshots with SnapshotJson.Options (enums as words); weight variation
    // writes numbers. The converter reads both, so neither shape is dropped.
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
        Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter() }
    };

    public static ProvenanceSummaryDto? Extract(AnalysisDetailDto? analysis)
    {
        if (analysis is null) return null;

        var found = ReadEntries(
            analysis.ConditionsJson,
            analysis.ParameterResults.Select(p => p.CalculationJson).ToList(),
            analysis.AnalysisType);
        if (found.Count == 0) return null;

        var list = found.Select(f => f.Entry).ToList();
        return new ProvenanceSummaryDto(
            TotalCount: list.Count,
            InstrumentCount: list.Count(e => e.Source == ValueSource.Instrument),
            ManualCount: list.Count(e => e.Source == ValueSource.Manual),
            InstrumentOcrCount: list.Count(e => e.Source == ValueSource.InstrumentOcr),
            Entries: list);
    }

    // The same entries, in the same order and with the same keys, read from raw snapshot JSON, each with the
    // value stored beside its provenance (the exact sibling property, read case-insensitively; null when the
    // snapshot stores none) and that value's unit from its name (Mg, G).
    internal static IReadOnlyList<ProvenanceValueEntry> ReadEntries(
        string? conditionsJson, IReadOnlyList<string?> calculationJsons, WorkflowType analysisType)
    {
        var entries = new Dictionary<string, ProvenanceValueEntry>(StringComparer.Ordinal);

        if (!string.IsNullOrWhiteSpace(conditionsJson))
        {
            TryReadDocument(conditionsJson, entries, prefix: null);
        }

        for (var i = 0; i < calculationJsons.Count; i++)
        {
            var calculationJson = calculationJsons[i];
            if (string.IsNullOrWhiteSpace(calculationJson)) continue;
            var prefix = analysisType == WorkflowType.UvSpectrophotometry && calculationJsons.Count > 1
                ? $"Param[{i + 1}]."
                : null;
            TryReadDocument(calculationJson, entries, prefix);
        }

        return entries.Values.ToList();
    }

    private static void TryReadDocument(string json, Dictionary<string, ProvenanceValueEntry> entries, string? prefix)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind != JsonValueKind.Object) return;
            var root = doc.RootElement;

            TryAddFromProperty(root, "standardWeightProvenance", "StandardWeightMg", entries, "standardWeightMg");
            TryAddFromProperty(root, "actualWeightProvenance", "ActualWeightG", entries, "actualWeightG");
            if (TryGetPropertyIgnoreCase(root, "resultProvenance", out var resultProv))
            {
                var subject = TryGetStringIgnoreCase(root, "element")
                              ?? TryGetStringIgnoreCase(root, "analyte");
                var repNo = TryGetIntIgnoreCase(root, "replicateNo");
                var key = (subject, repNo) switch
                {
                    (not null, not null) => $"{subject}.Rep[{repNo}].Result",
                    (not null, null) => $"{subject}.Result",
                    (null, not null) => $"Rep[{repNo}].Result",
                    _ => "Result"
                };
                TryAddElement(resultProv, $"{prefix}{key}", entries);
            }

            if (TryGetPropertyIgnoreCase(root, "standard", out var std) && std.ValueKind == JsonValueKind.Object)
            {
                TryAddFromProperty(std, "weightProvenance", "StandardWeight", entries, "weightG", "weightMg");
                if (TryGetPropertyIgnoreCase(std, "entries", out var stdEntries) && stdEntries.ValueKind == JsonValueKind.Array)
                {
                    var idx = 0;
                    foreach (var item in stdEntries.EnumerateArray())
                    {
                        idx++;
                        TryAddFromProperty(item, "weightProvenance", $"Standard[{idx}].WeightMg", entries, "weightMg");
                    }
                }
            }

            if (TryGetPropertyIgnoreCase(root, "replicates", out var reps) && reps.ValueKind == JsonValueKind.Array)
            {
                var idx = 0;
                foreach (var rep in reps.EnumerateArray())
                {
                    idx++;
                    var repNo = TryGetIntIgnoreCase(rep, "replicateNo") ?? idx;
                    TryAddFromProperty(rep, "weightProvenance", $"{prefix}Replicate[{repNo}].Weight", entries, "weightG", "weightMg", "sampleWeightMg");
                    TryAddFromProperty(rep, "responseProvenance", $"{prefix}Replicate[{repNo}].Response", entries);
                }
            }

            if (TryGetPropertyIgnoreCase(root, "replicateWeights", out var repWeights) && repWeights.ValueKind == JsonValueKind.Array)
            {
                var idx = 0;
                foreach (var rep in repWeights.EnumerateArray())
                {
                    idx++;
                    var repNo = TryGetIntIgnoreCase(rep, "replicateNo") ?? idx;
                    TryAddFromProperty(rep, "weightProvenance", $"Replicate[{repNo}].Weight", entries, "sampleWeightMg");
                }
            }

            if (TryGetPropertyIgnoreCase(root, "standardWeightProvenances", out var stdProvs) && stdProvs.ValueKind == JsonValueKind.Array)
            {
                var idx = 0;
                foreach (var item in stdProvs.EnumerateArray())
                {
                    idx++;
                    TryAddElement(item, $"Standard[{idx}].WeightMg", entries);
                }
            }

            if (TryGetPropertyIgnoreCase(root, "units", out var units) && units.ValueKind == JsonValueKind.Array)
            {
                var idx = 0;
                foreach (var unit in units.EnumerateArray())
                {
                    idx++;
                    var stage = TryGetIntIgnoreCase(unit, "stage") ?? 1;
                    var unitIndex = TryGetIntIgnoreCase(unit, "unitIndex") ?? idx;
                    TryAddFromProperty(unit, "weightProvenance", $"Stage{stage}.Unit[{unitIndex}].WeightMg", entries, "weightMg");
                    TryAddFromProperty(unit, "grossProvenance", $"Stage{stage}.Unit[{unitIndex}].GrossMg", entries, "grossMg");
                    TryAddFromProperty(unit, "shellProvenance", $"Stage{stage}.Unit[{unitIndex}].ShellMg", entries, "shellMg");
                }
            }
        }
        catch (JsonException)
        {
            // Ignore legacy or malformed non-provenance JSON payloads.
        }
    }

    private static void TryAddFromProperty(
        JsonElement container,
        string propertyName,
        string fieldKey,
        Dictionary<string, ProvenanceValueEntry> entries,
        params string[] valueNames)
    {
        if (TryGetPropertyIgnoreCase(container, propertyName, out var prop))
            TryAddElement(prop, fieldKey, entries, container, valueNames);
    }

    private static void TryAddElement(
        JsonElement element,
        string fieldKey,
        Dictionary<string, ProvenanceValueEntry> entries,
        JsonElement? owner = null,
        params string[] valueNames)
    {
        if (element.ValueKind != JsonValueKind.Object) return;
        var dto = JsonSerializer.Deserialize<ValueProvenanceDto>(element.GetRawText(), JsonOptions);
        if (dto is null) return;
        var (value, unit) = owner is { } o ? ReadValue(o, valueNames) : (null, null);
        entries.TryAdd(fieldKey, new ProvenanceValueEntry(new ProvenanceFieldEntryDto(
            fieldKey, dto.Source, dto.ReadingId, dto.EquipmentId, dto.Route, dto.ManualReason), value, unit));
    }

    // The first named sibling that holds a number, matched by its exact name; the unit is the name's suffix.
    private static (string? Value, string? Unit) ReadValue(JsonElement owner, string[] valueNames)
    {
        foreach (var name in valueNames)
        {
            if (!TryGetPropertyIgnoreCase(owner, name, out var el) || el.ValueKind != JsonValueKind.Number) continue;
            var unit = name.EndsWith("Mg", StringComparison.Ordinal) ? "mg" : name.EndsWith('G') ? "g" : null;
            return (el.GetRawText(), unit);
        }
        return (null, null);
    }

    private static bool TryGetPropertyIgnoreCase(JsonElement obj, string name, out JsonElement value)
    {
        // Stored snapshots are not all objects at every level (a replicate list may hold plain numbers): only an
        // object has properties, anything else has none.
        if (obj.ValueKind != JsonValueKind.Object)
        {
            value = default;
            return false;
        }
        if (obj.TryGetProperty(name, out value)) return true;
        foreach (var prop in obj.EnumerateObject())
        {
            if (string.Equals(prop.Name, name, StringComparison.OrdinalIgnoreCase))
            {
                value = prop.Value;
                return true;
            }
        }
        value = default;
        return false;
    }

    private static int? TryGetIntIgnoreCase(JsonElement obj, string name) =>
        TryGetPropertyIgnoreCase(obj, name, out var el) && el.ValueKind == JsonValueKind.Number && el.TryGetInt32(out var v)
            ? v
            : null;

    private static string? TryGetStringIgnoreCase(JsonElement obj, string name) =>
        TryGetPropertyIgnoreCase(obj, name, out var el) && el.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(el.GetString())
            ? el.GetString()
            : null;
}
