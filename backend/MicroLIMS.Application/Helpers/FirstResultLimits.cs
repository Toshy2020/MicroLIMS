using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Helpers;

// The limit a result of one location is judged against: LimitType and the bounds for a chemistry
// result, the alert, action and specification texts for a plate count.
public sealed record LocationLimit(
    LimitType? LimitType, decimal? LowerLimit, decimal? UpperLimit, bool LowerInclusive, bool UpperInclusive,
    string? ExpectedResultText, string? AlertLimit, string? ActionLimit, string? SpecText, string? Unit, bool OfFirstResult);

// The one place that decides which limit judges a result. A retest is judged against the complete
// limit kept with the FIRST result of its chain; a first test, a chain without any kept result and a
// first result recorded before limits were kept take the limit in force. What only prepares the test
// (dilution factor, method, medium, incubation) is never taken from here.
public static class FirstResultLimits
{
    // ---- Per location (water, environmental, after cleaning): the chain is SampleLocation.OriginLocationId ----

    // The configurations of the locations must already be loaded.
    public static async Task<IReadOnlyDictionary<int, LocationLimit>> ForLocationsAsync(
        IMicroLimsDbContext db, IReadOnlyList<SampleLocation> locations, CancellationToken cancellationToken = default)
    {
        var limits = new Dictionary<int, LocationLimit>();
        foreach (var location in locations)
        {
            var inForce = InForce(location);
            var first = await FirstResultAsync(db, location, cancellationToken);
            limits[location.Id] = first is null ? inForce : Kept(first, inForce) ?? inForce;
        }
        return limits;
    }

    private static LocationLimit? Kept(SampleLocation first, LocationLimit inForce)
    {
        // A chemistry location keeps the judged bounds; a count location keeps the texts it was compared with.
        if (first.JudgedLimitType is { } type)
            return new LocationLimit(type, first.JudgedLowerLimit, first.JudgedUpperLimit,
                first.JudgedLowerInclusive ?? true, first.JudgedUpperInclusive ?? true,
                first.JudgedExpectedResultText, null, null,
                SpecificationService.BuildCanonicalSpecLimit(new Specification
                {
                    LimitType = type, LowerLimit = first.JudgedLowerLimit, UpperLimit = first.JudgedUpperLimit,
                    LowerInclusive = first.JudgedLowerInclusive ?? true, UpperInclusive = first.JudgedUpperInclusive ?? true,
                    ExpectedResultText = first.JudgedExpectedResultText
                }), first.JudgedUnit, OfFirstResult: true);

        // Only a count has a CFU value: a chemistry record made before limits were kept takes the limit in force.
        if (first.CFUResult is null || (first.AlertLimit ?? first.ActionLimit ?? first.SpecLimit) is null)
            return null;

        return inForce with
        {
            AlertLimit = first.AlertLimit, ActionLimit = first.ActionLimit, SpecText = first.SpecLimit,
            Unit = first.Unit, OfFirstResult = true
        };
    }

    private static LocationLimit InForce(SampleLocation l) => new(
        l.SamplingConfiguration?.LimitType ?? l.MachinePartConfiguration?.LimitType,
        l.SamplingConfiguration?.LowerLimit ?? l.MachinePartConfiguration?.LowerLimit,
        l.SamplingConfiguration?.UpperLimit ?? l.MachinePartConfiguration?.UpperLimit,
        l.SamplingConfiguration?.LowerInclusive ?? l.MachinePartConfiguration?.LowerInclusive ?? true,
        l.SamplingConfiguration?.UpperInclusive ?? l.MachinePartConfiguration?.UpperInclusive ?? true,
        l.SamplingConfiguration?.ExpectedResultText ?? l.MachinePartConfiguration?.ExpectedResultText,
        l.RoomTestConfiguration?.AlertLimit ?? l.MachinePartConfiguration?.AlertLimit ?? l.SamplingConfiguration?.AlertLimit,
        l.RoomTestConfiguration?.ActionLimit ?? l.MachinePartConfiguration?.ActionLimit ?? l.SamplingConfiguration?.ActionLimit,
        l.RoomTestConfiguration?.SpecLimit ?? l.MachinePartConfiguration?.SpecLimit ?? l.SamplingConfiguration?.SpecLimit,
        l.RoomTestConfiguration?.Unit ?? l.SamplingConfiguration?.Unit ?? l.MachinePartConfiguration?.Unit,
        OfFirstResult: false);

    // The oldest location behind a retest that has a result; null for a first test.
    private static async Task<SampleLocation?> FirstResultAsync(IMicroLimsDbContext db, SampleLocation location, CancellationToken cancellationToken)
    {
        SampleLocation? first = null;
        var seen = new HashSet<int>();
        var originId = location.OriginLocationId;
        while (originId is { } id && seen.Add(id))
        {
            var origin = await db.SampleLocations.IgnoreQueryFilters().AsNoTracking().FirstOrDefaultAsync(l => l.Id == id, cancellationToken);
            if (origin is null) break;
            if (origin.EnteredAt is not null) first = origin;
            originId = origin.OriginLocationId;
        }
        return first;
    }

    // ---- Per test order (tests judged against item specification rows): the chain is Sample.OriginSampleId ----

    // Records on the order the rows its result is judged against. Saved, and audited, with the result.
    public static void Keep(TestOrder order, IEnumerable<Specification> rows)
    {
        var list = rows.ToList();
        if (list.Count > 0) order.JudgedLimitsJson = JsonSerializer.Serialize(list);
    }

    public static List<Specification>? Read(string? json) =>
        string.IsNullOrWhiteSpace(json) ? null : JsonSerializer.Deserialize<List<Specification>>(json);

    // Records on the order the settings outside the rows that decide pass or fail.
    public static void KeepSettings(TestOrder order, AcceptanceSettings settings) =>
        order.JudgedSettingsJson = JsonSerializer.Serialize(settings);

    public static AcceptanceSettings? ReadSettings(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        var settings = JsonSerializer.Deserialize<AcceptanceSettings>(json)!;
        var stored = JsonNode.Parse(json)!.AsObject();
        var method = settings.Method;
        if (method is not null)
            method = method with
            {
                Analytes = method.Analytes ?? [],
                Impurities = method.Impurities ?? [],
                NamesDisregardLimit = stored[nameof(AcceptanceSettings.Method)]!.AsObject()
                    .ContainsKey(nameof(MethodAcceptance.DisregardLimitPercent))
            };
        return settings with
        {
            Method = method,
            Stored = stored[nameof(AcceptanceSettings.Definition)]?.AsObject() ?? new JsonObject()
        };
    }

    // The analytes and impurities that failed in that first result and that this method version no longer
    // has. A retest cannot be recorded without testing them again.
    public static async Task<List<string>> FailedNotInVersionAsync(
        IMicroLimsDbContext db, int sampleId, string testCode, HplcMethodResponse version,
        CancellationToken cancellationToken = default)
    {
        var first = await FirstKeptAsync(db, sampleId, testCode, cancellationToken);
        var kept = ReadSettings(first.Settings)?.Method;
        if (first.OrderId is not { } orderId || kept is null) return [];

        var failed = await db.ParameterResults.IgnoreQueryFilters().AsNoTracking()
            .Where(r => r.TestOrderId == orderId && r.IsActive && r.ComparisonStatus == ResultStatus.OutOfSpecification)
            .OrderBy(r => r.Id)
            .Select(r => r.CalculationJson)
            .ToListAsync(cancellationToken);

        var missing = new List<string>();
        foreach (var json in failed.OfType<string>())
        {
            using var document = JsonDocument.Parse(json);
            var root = document.RootElement;
            // A named related-substances row failed for its impurity; every other row for its analyte.
            var impurityId = root.TryGetProperty("impurityId", out var id) && id.ValueKind == JsonValueKind.Number
                ? id.GetInt32() : (int?)null;
            var name = impurityId is { } wanted
                ? kept.Impurities.FirstOrDefault(i => i.Id == wanted)?.Name
                : root.GetProperty("analyte").GetString();
            if (name is null) continue;
            var present = impurityId is null
                ? version.Analytes.Any(a => SameName(a.Name, name))
                : version.Impurities.Any(i => SameName(i.Name, name));
            if (!present && !missing.Contains(name)) missing.Add(name);
        }
        return missing;
    }

    // A result returned to the analyst no longer counts: what was kept with it goes, so it is no longer
    // the first result of a chain and its correction is judged with what is in force then.
    public static void Forget(TestOrder order)
    {
        order.JudgedLimitsJson = null;
        order.JudgedSettingsJson = null;
    }

    // The rows kept with the first result of this test on the samples this one retests; null when there are none.
    public static async Task<List<Specification>?> ForSampleTestAsync(
        IMicroLimsDbContext db, int sampleId, string testCode, CancellationToken cancellationToken = default) =>
        Read((await FirstKeptAsync(db, sampleId, testCode, cancellationToken)).Limits);

    // The acceptance settings kept with that first result; null when there are none.
    public static async Task<AcceptanceSettings?> SettingsForSampleTestAsync(
        IMicroLimsDbContext db, int sampleId, string testCode, CancellationToken cancellationToken = default) =>
        ReadSettings((await FirstKeptAsync(db, sampleId, testCode, cancellationToken)).Settings);

    // The later method version judged with the kept MACO, unit, swabbed area and disregard limit. An
    // analyte is matched by its name; one the first result did not have keeps this version's limit and area.
    public static HplcMethodResponse ForMethod(HplcMethodResponse version, MethodAcceptance kept) => version with
    {
        DisregardLimitPercent = kept.NamesDisregardLimit ? kept.DisregardLimitPercent : version.DisregardLimitPercent,
        Analytes = version.Analytes
            .Select(a => Find(kept.Analytes, a.Name) is { MacoLimit: not null } first
                ? a with { MacoLimit = first.MacoLimit, MacoUnit = first.MacoUnit, SwabAreaCm2 = first.SwabAreaCm2 }
                : a)
            .ToList()
    };

    private static KeptAnalyte? Find(IEnumerable<KeptAnalyte> kept, string name) =>
        kept.FirstOrDefault(a => SameName(a.Name, name));

    public static bool SameName(string left, string right) =>
        string.Equals(left.Trim(), right.Trim(), StringComparison.OrdinalIgnoreCase);

    // Kept specification rows point at the analytes and impurities of the first result's method version.
    // Re-points them, by name, at this version's and drops a row whose impurity or analyte this version no
    // longer has. A named impurity row follows its impurity even when the principal analyte was renamed.
    // Adds the rows in force for whatever of this version no kept row covers.
    public static List<Specification> ForMethodRows(
        IEnumerable<Specification> keptRows, IEnumerable<Specification> inForce, HplcMethodResponse version, MethodAcceptance kept)
    {
        // Validation keeps analyte names, and impurity names, unique within a method.
        var analytes = kept.Analytes
            .Select(k => new { From = k.Id, To = version.Analytes.FirstOrDefault(a => SameName(a.Name, k.Name))?.Id })
            .ToDictionary(x => x.From, x => x.To);
        var impurities = kept.Impurities
            .Select(k => new { From = k.Id, To = version.Impurities.FirstOrDefault(i => SameName(i.Name, k.Name))?.Id })
            .ToDictionary(x => x.From, x => x.To);

        var rows = new List<Specification>();
        foreach (var row in keptRows)
        {
            if (row.HplcMethodImpurityId is { } impurityId && impurities.TryGetValue(impurityId, out var newImpurityId))
            {
                if (newImpurityId is null) continue;
                row.HplcMethodImpurityId = newImpurityId;
            }
            if (row.HplcMethodAnalyteId is { } analyteId && analytes.TryGetValue(analyteId, out var newAnalyteId))
            {
                // Related substances have one analyte, so a surviving impurity moves to it.
                if (newAnalyteId is null && row.HplcMethodImpurityId is null) continue;
                row.HplcMethodAnalyteId = newAnalyteId ?? version.Analytes[0].Id;
            }
            rows.Add(row);
        }

        var coveredAnalytes = rows.Where(r => r.HplcMethodImpurityId is null).Select(r => r.HplcMethodAnalyteId).ToHashSet();
        var coveredImpurities = rows.Select(r => r.HplcMethodImpurityId).ToHashSet();
        var newImpurities = version.Impurities
            .Where(i => !kept.Impurities.Any(k => SameName(k.Name, i.Name))).Select(i => (int?)i.Id).ToHashSet();
        var current = inForce.ToList();
        rows.AddRange(current.Where(s => s.HplcMethodImpurityId is null && !coveredAnalytes.Contains(s.HplcMethodAnalyteId)).ToList());
        // An impurity the first result knew without a row of its own was judged with the unspecified rows.
        var pooled = rows.Any(r => r.RelatedSubstanceRow is RelatedSubstanceRow.UnspecifiedEach
            or RelatedSubstanceRow.TotalOthers or RelatedSubstanceRow.Total);
        rows.AddRange(current.Where(s => s.HplcMethodImpurityId is not null && !coveredImpurities.Contains(s.HplcMethodImpurityId)
            && (newImpurities.Contains(s.HplcMethodImpurityId) || !pooled)).ToList());
        return rows;
    }

    // The limits and settings of the oldest order in the chain with a recorded result, both from that one
    // order (a returned result keeps nothing, see Forget).
    private static async Task<(int? OrderId, string? Limits, string? Settings)> FirstKeptAsync(
        IMicroLimsDbContext db, int sampleId, string testCode, CancellationToken cancellationToken)
    {
        (int?, string?, string?) kept = default;
        var seen = new HashSet<int> { sampleId };
        var originId = await OriginOfAsync(db, sampleId, cancellationToken);
        while (originId is { } id && seen.Add(id))
        {
            var found = await db.TestOrders.IgnoreQueryFilters().AsNoTracking()
                .Where(o => o.SampleId == id && o.TestCode == testCode && (o.JudgedLimitsJson != null || o.JudgedSettingsJson != null))
                .OrderBy(o => o.Id)
                .Select(o => new { o.Id, o.JudgedLimitsJson, o.JudgedSettingsJson })
                .FirstOrDefaultAsync(cancellationToken);
            if (found != null) kept = (found.Id, found.JudgedLimitsJson, found.JudgedSettingsJson);
            originId = await OriginOfAsync(db, id, cancellationToken);
        }
        return kept;
    }

    private static Task<int?> OriginOfAsync(IMicroLimsDbContext db, int sampleId, CancellationToken cancellationToken) =>
        db.Samples.IgnoreQueryFilters().AsNoTracking()
            .Where(s => s.Id == sampleId).Select(s => s.OriginSampleId).FirstOrDefaultAsync(cancellationToken);
}
