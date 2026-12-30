using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.Helpers;

// The limit a chemistry result of one location is judged against.
public sealed record LocationLimit(
    LimitType? LimitType, decimal? LowerLimit, decimal? UpperLimit, bool LowerInclusive, bool UpperInclusive,
    string? ExpectedResultText, string? Unit, bool OfFirstResult);

// The one place that decides it, for the recorder and for the result window. A retest is judged
// against the limit kept with the FIRST result of its chain; a first test, a chain without any
// result yet, and a first result recorded before limits were kept take the limit in force.
public static class LocationLimits
{
    // The configurations of the locations must already be loaded.
    public static async Task<IReadOnlyDictionary<int, LocationLimit>> ForAsync(
        IMicroLimsDbContext db, IReadOnlyList<SampleLocation> locations, CancellationToken cancellationToken = default)
    {
        var limits = new Dictionary<int, LocationLimit>();
        foreach (var location in locations)
        {
            var first = await FirstResultAsync(db, location, cancellationToken);
            limits[location.Id] = first?.JudgedLimitType is { } kept
                ? new LocationLimit(kept, first.JudgedLowerLimit, first.JudgedUpperLimit,
                    first.JudgedLowerInclusive ?? true, first.JudgedUpperInclusive ?? true,
                    first.JudgedExpectedResultText, first.JudgedUnit, OfFirstResult: true)
                : InForce(location);
        }
        return limits;
    }

    private static LocationLimit InForce(SampleLocation l) => new(
        l.SamplingConfiguration?.LimitType ?? l.MachinePartConfiguration?.LimitType,
        l.SamplingConfiguration?.LowerLimit ?? l.MachinePartConfiguration?.LowerLimit,
        l.SamplingConfiguration?.UpperLimit ?? l.MachinePartConfiguration?.UpperLimit,
        l.SamplingConfiguration?.LowerInclusive ?? l.MachinePartConfiguration?.LowerInclusive ?? true,
        l.SamplingConfiguration?.UpperInclusive ?? l.MachinePartConfiguration?.UpperInclusive ?? true,
        l.SamplingConfiguration?.ExpectedResultText ?? l.MachinePartConfiguration?.ExpectedResultText,
        l.SamplingConfiguration?.Unit ?? l.MachinePartConfiguration?.Unit,
        OfFirstResult: false);

    // The oldest location behind a retest that has a result; null for a first test.
    private static async Task<SampleLocation?> FirstResultAsync(IMicroLimsDbContext db, SampleLocation location, CancellationToken cancellationToken)
    {
        SampleLocation? first = null;
        var seen = new HashSet<int>();
        var originId = location.OriginLocationId;
        while (originId is { } id && seen.Add(id))
        {
            var origin = await db.SampleLocations.AsNoTracking().FirstOrDefaultAsync(l => l.Id == id, cancellationToken);
            if (origin is null) break;
            if (origin.EnteredAt is not null) first = origin;
            originId = origin.OriginLocationId;
        }
        return first;
    }
}
