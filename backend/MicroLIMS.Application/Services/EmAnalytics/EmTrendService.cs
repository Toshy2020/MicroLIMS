using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.EmAnalytics;

public enum EmTrendGroup { Room, Grade, TestType }
public sealed record EmTrendQuery(EmTrendGroup GroupBy, EmTrendPeriod Period, DateOnly From, DateOnly To, string? TestType = null);
public sealed record EmTrendBucket(string GroupKey, string Group, DateOnly PeriodStart, int? SeasonId, string? Season,
    int SampleCount, int AlertCount, int ActionCount, int GrowthCount)
{
    public decimal? RecoveryRatePercent => SampleCount == 0 ? null : GrowthCount * 100m / SampleCount;
}
internal sealed record EmScopeGroup(string Key, string Name);

internal sealed class EmVisibleConfiguration
{
    public required RoomTestConfiguration Configuration { get; init; }
    public int SectionId { get; init; }
}

internal static class EmReadingQueries
{
    public static IQueryable<SampleLocation> Recorded(IMicroLimsDbContext db) =>
        db.SampleLocations.AsNoTracking().Where(l => l.LocationType == LocationType.Room &&
            l.RoomTestConfiguration != null && l.RoomTestConfiguration.Room != null && l.TestOrder != null &&
            l.Sample != null && l.Sample.Category == SampleCategory.EnvironmentalMonitoring &&
            l.EnteredAt != null);

    public static IQueryable<EmVisibleConfiguration> VisibleConfigurations(IMicroLimsDbContext db, IReadOnlyList<int>? sections) =>
        from config in db.RoomTestConfigurations.AsNoTracking()
        join test in db.TestDefinitions.AsNoTracking() on config.TestCode equals test.Code
        where sections == null || sections.Contains(test.SectionId)
        select new EmVisibleConfiguration { Configuration = config, SectionId = test.SectionId };
}

public sealed class EmTrendService(IMicroLimsDbContext db, IUserSectionScopeService scope, ILabClock clock,
    EmStateService state, EmSeasonService seasons)
{
    public async Task<IReadOnlyList<EmTrendBucket>> GetTrendAsync(EmTrendQuery query, int userId, CancellationToken ct = default, bool forExport = false)
    {
        if (!Enum.IsDefined(query.GroupBy) || !Enum.IsDefined(query.Period) ||
            (query.TestType != null && !RoomTestTypes.IsKnown(query.TestType)))
            throw new BusinessRuleException(MessageCodes.EmTrendQueryInvalid, "Select a valid trend grouping, period, and test type.");

        var (start, end) = state.Bounds(query.From, query.To);
        var sections = await scope.GetReadableSectionIdsAsync(userId, ct);
        var configs = EmReadingQueries.VisibleConfigurations(db, sections);
        var visibleGroups = await (from scoped in configs
            let config = scoped.Configuration
            where config.Room != null && (query.TestType == null || config.TestType == query.TestType)
            select new
            {
                scoped.SectionId, config.RoomId, Room = config.Room!.Name, config.Room.GradeId,
                Grade = config.Room.Grade == null ? null : config.Room.Grade.Name, config.TestType
            }).Distinct().ToListAsync(ct);
        var readingQuery = EmReadingQueries.Recorded(db)
            .Where(l => (sections == null || sections.Contains(l.TestOrder!.SectionId)) &&
                (query.TestType == null || l.RoomTestConfiguration!.TestType == query.TestType) &&
                (l.Sample!.SampledAt ?? l.Sample.ReceivedAt) >= start && (l.Sample.SampledAt ?? l.Sample.ReceivedAt) < end)
            .Select(l => new
            {
                l.Id, l.TestOrder!.SectionId, l.Status, Count = l.CalculatedResult ?? l.CFUResult, Date = l.Sample!.SampledAt ?? l.Sample.ReceivedAt,
                l.RoomTestConfiguration!.RoomId, Room = l.RoomTestConfiguration.Room!.Name,
                l.RoomTestConfiguration.Room.GradeId,
                Grade = l.RoomTestConfiguration.Room.Grade == null ? null : l.RoomTestConfiguration.Room.Grade.Name,
                l.RoomTestConfiguration.TestType
            });

        EmScopeGroup Group(int roomId, string room, int? gradeId, string? grade, string testType) => query.GroupBy switch
        {
            EmTrendGroup.Room => new(roomId.ToString(System.Globalization.CultureInfo.InvariantCulture), room),
            EmTrendGroup.Grade => new(gradeId?.ToString(System.Globalization.CultureInfo.InvariantCulture) ?? "", grade ?? "Unmapped"),
            _ => new(testType, testType)
        };
        var observedGroups = await readingQuery.Select(r => new { r.SectionId, r.RoomId, r.Room, r.GradeId, r.Grade, r.TestType })
            .Distinct().ToListAsync(ct);
        var dimensions = visibleGroups.Concat(observedGroups)
            .GroupBy(r => Group(r.RoomId, r.Room, r.GradeId, r.Grade, r.TestType))
            .OrderBy(g => g.Key.Name).ThenBy(g => g.Key.Key);
        var configuredSeasons = query.Period == EmTrendPeriod.Season ? await seasons.Seasons(sections).ToListAsync(ct) : [];
        var seasonsBySection = configuredSeasons.ToLookup(s => s.SectionId);
        var bucketKeys = from dimension in dimensions
                         let groupSeasons = dimension.Select(r => r.SectionId).Distinct().SelectMany(id => seasonsBySection[id]).ToArray()
                         where query.Period != EmTrendPeriod.Season || groupSeasons.Length > 0
                         from period in Months(query.From, query.To).SelectMany(date => Periods(date, query.Period, groupSeasons)).Distinct()
                         select (Group: dimension.Key, Period: period);
        var keys = (forExport ? bucketKeys.Take(CsvExport.MaxRows + 1) : bucketKeys).ToArray();
        if (forExport) EnsureExportSize(keys.Length);
        if (keys.Length == 0) return [];

        var counts = keys.ToDictionary(key => key, _ => (Samples: 0, Alerts: 0, Actions: 0, Growth: 0));
        await foreach (var reading in readingQuery.AsAsyncEnumerable().WithCancellation(ct))
        {
            var date = DateOnly.FromDateTime(clock.ToLabLocal(reading.Date));
            var point = new EmTrendPoint(reading.Id, date, reading.Status, reading.Count, []);
            var group = Group(reading.RoomId, reading.Room, reading.GradeId, reading.Grade, reading.TestType);
            foreach (var period in Periods(date, query.Period, seasonsBySection[reading.SectionId]))
            {
                if (!counts.TryGetValue((group, period), out var bucket)) continue;
                bucket.Samples++;
                if (point.Alert) bucket.Alerts++;
                if (point.Status is ResultStatus.ActionLimitExceeded or ResultStatus.OutOfSpecification) bucket.Actions++;
                if (point.Growth) bucket.Growth++;
                counts[(group, period)] = bucket;
            }
        }

        return (from key in keys
                orderby key.Group.Name, key.Group.Key, key.Period.Start, key.Period.SeasonId
                let bucket = counts[key]
                select new EmTrendBucket(key.Group.Key, key.Group.Name, key.Period.Start, key.Period.SeasonId, key.Period.Name,
                    bucket.Samples, bucket.Alerts, bucket.Actions, bucket.Growth)).ToArray();
    }

    internal static void EnsureExportSize(int count)
    {
        if (count > CsvExport.MaxRows)
            throw new BusinessRuleException(MessageCodes.EmTrendExportTooLarge, "Narrow the filters to export at most 10,000 rows.");
    }

    private static IEnumerable<DateOnly> Months(DateOnly from, DateOnly to)
    {
        var last = EmTrendRuleEvaluator.PeriodStart(to, EmTrendPeriod.Month);
        for (var month = EmTrendRuleEvaluator.PeriodStart(from, EmTrendPeriod.Month); ; month = month.AddMonths(1))
        {
            yield return month;
            if (month == last) yield break;
        }
    }

    private static IEnumerable<(DateOnly Start, int? SeasonId, string? Name)> Periods(DateOnly date, EmTrendPeriod period,
        IEnumerable<EmSeasonDto> seasons)
    {
        if (period != EmTrendPeriod.Season)
        {
            yield return (EmTrendRuleEvaluator.PeriodStart(date, period), null, null);
            yield break;
        }

        foreach (var season in seasons)
        {
            var wraps = season.StartMonth > season.EndMonth;
            var included = wraps ? date.Month >= season.StartMonth || date.Month <= season.EndMonth :
                date.Month >= season.StartMonth && date.Month <= season.EndMonth;
            var year = wraps && date.Month <= season.EndMonth ? date.Year - 1 : date.Year;
            if (included && year > 0) yield return (new DateOnly(year, season.StartMonth, 1), season.Id, season.Name);
        }
    }
}
