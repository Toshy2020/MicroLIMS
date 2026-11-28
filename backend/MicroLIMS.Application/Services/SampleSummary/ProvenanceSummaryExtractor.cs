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

internal static class ProvenanceSummaryExtractor
{
    private static readonly JsonSerializerOptions JsonOptions = new() { PropertyNameCaseInsensitive = true };

    public static ProvenanceSummaryDto? Extract(AnalysisDetailDto? analysis)
    {
        if (analysis is null) return null;

        var entries = new Dictionary<string, ProvenanceFieldEntryDto>(StringComparer.Ordinal);

        if (!string.IsNullOrWhiteSpace(analysis.ConditionsJson))
        {
            TryReadDocument(analysis.ConditionsJson, entries, prefix: null);
        }

        for (var i = 0; i < analysis.ParameterResults.Count; i++)
        {
            var pr = analysis.ParameterResults[i];
            if (string.IsNullOrWhiteSpace(pr.CalculationJson)) continue;
            var prefix = analysis.AnalysisType == WorkflowType.UvSpectrophotometry && analysis.ParameterResults.Count > 1
                ? $"Param[{i + 1}]."
                : null;
            TryReadDocument(pr.CalculationJson, entries, prefix);
        }

        if (entries.Count == 0) return null;

        var list = entries.Values.ToList();
        return new ProvenanceSummaryDto(
            TotalCount: list.Count,
            InstrumentCount: list.Count(e => e.Source == ValueSource.Instrument),
            ManualCount: list.Count(e => e.Source == ValueSource.Manual),
            InstrumentOcrCount: list.Count(e => e.Source == ValueSource.InstrumentOcr),
            Entries: list);
    }

    private static void TryReadDocument(string json, Dictionary<string, ProvenanceFieldEntryDto> entries, string? prefix)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind != JsonValueKind.Object) return;
            var root = doc.RootElement;

            TryAddFromProperty(root, "standardWeightProvenance", "StandardWeightMg", entries);
            TryAddFromProperty(root, "actualWeightProvenance", "ActualWeightG", entries);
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
                TryAddFromProperty(std, "weightProvenance", "StandardWeight", entries);
                if (TryGetPropertyIgnoreCase(std, "entries", out var stdEntries) && stdEntries.ValueKind == JsonValueKind.Array)
                {
                    var idx = 0;
                    foreach (var item in stdEntries.EnumerateArray())
                    {
                        idx++;
                        TryAddFromProperty(item, "weightProvenance", $"Standard[{idx}].WeightMg", entries);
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
                    TryAddFromProperty(rep, "weightProvenance", $"{prefix}Replicate[{repNo}].Weight", entries);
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
                    TryAddFromProperty(rep, "weightProvenance", $"Replicate[{repNo}].Weight", entries);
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
                    TryAddFromProperty(unit, "weightProvenance", $"Stage{stage}.Unit[{unitIndex}].WeightMg", entries);
                    TryAddFromProperty(unit, "grossProvenance", $"Stage{stage}.Unit[{unitIndex}].GrossMg", entries);
                    TryAddFromProperty(unit, "shellProvenance", $"Stage{stage}.Unit[{unitIndex}].ShellMg", entries);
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
        Dictionary<string, ProvenanceFieldEntryDto> entries)
    {
        if (TryGetPropertyIgnoreCase(container, propertyName, out var prop))
            TryAddElement(prop, fieldKey, entries);
    }

    private static void TryAddElement(
        JsonElement element,
        string fieldKey,
        Dictionary<string, ProvenanceFieldEntryDto> entries)
    {
        if (element.ValueKind != JsonValueKind.Object) return;
        var dto = JsonSerializer.Deserialize<ValueProvenanceDto>(element.GetRawText(), JsonOptions);
        if (dto is null) return;
        entries.TryAdd(fieldKey, new ProvenanceFieldEntryDto(
            fieldKey, dto.Source, dto.ReadingId, dto.EquipmentId, dto.Route, dto.ManualReason));
    }

    private static bool TryGetPropertyIgnoreCase(JsonElement obj, string name, out JsonElement value)
    {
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
