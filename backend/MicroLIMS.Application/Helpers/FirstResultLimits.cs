using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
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

    // The rows kept with the first result of this test on the samples this one retests; null when there are none.
    public static async Task<List<Specification>?> ForSampleTestAsync(
        IMicroLimsDbContext db, int sampleId, string testCode, CancellationToken cancellationToken = default)
    {
        string? kept = null;
        var seen = new HashSet<int> { sampleId };
        var originId = await OriginOfAsync(db, sampleId, cancellationToken);
        while (originId is { } id && seen.Add(id))
        {
            var found = await db.TestOrders.IgnoreQueryFilters().AsNoTracking()
                .Where(o => o.SampleId == id && o.TestCode == testCode && o.JudgedLimitsJson != null)
                .OrderBy(o => o.Id)
                .Select(o => o.JudgedLimitsJson)
                .FirstOrDefaultAsync(cancellationToken);
            kept = found ?? kept;
            originId = await OriginOfAsync(db, id, cancellationToken);
        }
        return Read(kept);
    }

    private static Task<int?> OriginOfAsync(IMicroLimsDbContext db, int sampleId, CancellationToken cancellationToken) =>
        db.Samples.IgnoreQueryFilters().AsNoTracking()
            .Where(s => s.Id == sampleId).Select(s => s.OriginSampleId).FirstOrDefaultAsync(cancellationToken);
}
