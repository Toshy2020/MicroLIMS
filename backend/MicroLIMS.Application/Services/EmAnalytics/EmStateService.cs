using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services.Monitoring;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.EmAnalytics;

public enum EmMarkerState { NoData, Within, Overdue, Alert, Action, AdverseTrend, NeedsReview }

public sealed record EmStatusCount(ResultStatus Status, int Count);
public sealed record EmMarkerReadingState(EmMarkerDto Marker, EmMarkerState State, IReadOnlyList<EmStatusCount> Counts, DateTime? LastSampledAt);
public sealed record EmAreaState(EmAreaDto Area, IReadOnlyList<EmMarkerReadingState> Markers);
public sealed record EmRoomReading(int Id, string TestCode, DateTime SampledAt, ResultStatus? Status, string? ReportedResult)
{
    public EmMarkerState State => EmStateService.ReadingState(Status);
}
public sealed record EmRoomExcursion(int Id, string Number);
public sealed record EmRoomPanel(int RoomId, string Name, int? GradeId, IReadOnlyList<EmRoomReading> LatestResults,
    IReadOnlyList<EmRoomExcursion> OpenExcursions, IReadOnlyList<int> Deviations);

public sealed class EmStateService(IMicroLimsDbContext db, EmAreaService areas, IUserSectionScopeService scope,
    ILabClock clock, OccurrenceStatusService statusService)
{
    public async Task<EmAreaState> GetAreaStateAsync(int areaId, DateOnly fromDate, DateOnly toDate, int userId,
        CancellationToken ct = default)
    {
        var (start, end) = Bounds(fromDate, toDate);
        var area = await areas.GetAreaAsync(areaId, userId, ct);
        var readable = await scope.GetReadableSectionIdsAsync(userId, ct);
        var markers = await db.EmMarkers.AsNoTracking().Where(m => m.AreaId == areaId).OrderBy(m => m.Id)
            .Select(m => new EmMarkerDto(m.Id, m.RoomId, m.WaterSamplingPointId, m.X, m.Y, m.Version)).ToListAsync(ct);
        var rooms = markers.Select(m => m.RoomId).OfType<int>().ToArray();
        var points = markers.Select(m => m.WaterSamplingPointId).OfType<int>().ToArray();

        var emRoomIds = RoomSections(readable, area.SectionId);
        var visibleRooms = await emRoomIds.Where(id => rooms.Contains(id)).Distinct().ToListAsync(ct);
        var visiblePoints = await db.WaterPointLabFrequencies.AsNoTracking()
            .Where(f => points.Contains(f.WaterSamplingPointId) && (readable == null || readable.Contains(f.SectionId)) &&
                (area.SectionId == null || area.SectionId == f.SectionId))
            .Select(f => f.WaterSamplingPointId).Distinct().ToListAsync(ct);
        markers = markers.Where(m => m.RoomId is int room ? visibleRooms.Contains(room) :
            m.WaterSamplingPointId is int point && visiblePoints.Contains(point)).ToList();

        var grouped = await PeriodLocations(start, end, readable, area.SectionId)
            .Where(l => (l.RoomTestConfiguration != null && visibleRooms.Contains(l.RoomTestConfiguration.RoomId)) ||
                (l.WaterSamplingPointId != null && visiblePoints.Contains(l.WaterSamplingPointId.Value)))
            .GroupBy(l => new
            {
                Room = l.RoomTestConfiguration == null ? (int?)null : l.RoomTestConfiguration.RoomId,
                Point = l.WaterSamplingPointId,
                l.Status,
                Flagged = db.SampleLocationTrendFlags.Any(f => f.SampleLocationId == l.Id)
            })
            .Select(g => new
            {
                g.Key.Room, g.Key.Point, g.Key.Status, g.Key.Flagged, Count = g.Count(),
                Last = g.Max(l => l.Sample!.SampledAt ?? l.Sample.ReceivedAt)
            })
            .ToListAsync(ct);

        var occurrences = await db.MonitoringOccurrences.AsNoTracking()
            .Where(o => o.WindowEnd >= fromDate && o.WindowStart <= toDate && o.RetiredByRevisionId == null &&
                o.CreatedByRevision != null && o.CreatedByRevision.Status != PlanRevisionStatus.Draft &&
                (o.Category == MonitoringCategory.EnvironmentalMonitoring && o.RoomId != null && visibleRooms.Contains(o.RoomId.Value) ||
                 o.Category == MonitoringCategory.Water && o.WaterSamplingPointId != null &&
                 visiblePoints.Contains(o.WaterSamplingPointId.Value) && o.LabSectionId != null &&
                 (readable == null || readable.Contains(o.LabSectionId.Value)) &&
                 (area.SectionId == null || area.SectionId == o.LabSectionId)))
            .Select(o => new MonitoringOccurrence
            {
                Id = o.Id, RoomId = o.RoomId, WaterSamplingPointId = o.WaterSamplingPointId,
                TargetType = o.TargetType, TargetDate = o.TargetDate, WindowStart = o.WindowStart,
                WindowEnd = o.WindowEnd, ExceptionState = o.ExceptionState,
                Items = o.Items.Select(i => new MonitoringOccurrenceItem
                {
                    Id = i.Id, RoomTestConfigurationId = i.RoomTestConfigurationId,
                    MachinePartConfigurationId = i.MachinePartConfigurationId, TestCode = i.TestCode
                }).ToList()
            }).ToListAsync(ct);
        var statuses = await statusService.ComputeAsync(occurrences, ct);
        var overdue = occurrences.Where(o => statuses[o.Id].Result.Status is OccurrenceStatus.Overdue or OccurrenceStatus.Missed)
            .Select(o => (o.RoomId, o.WaterSamplingPointId)).ToHashSet();
        var byTarget = grouped.ToLookup(g => (g.Room, g.Point));

        return new EmAreaState(area, markers.Select(marker =>
        {
            var key = (marker.RoomId, marker.WaterSamplingPointId);
            var rows = byTarget[key];
            var counts = rows.GroupBy(r => r.Status.GetValueOrDefault())
                .Select(g => new EmStatusCount(g.Key, g.Sum(r => r.Count))).ToArray();
            return new EmMarkerReadingState(marker, DetermineState(counts, overdue.Contains(key), rows.Any(r => r.Flagged)), counts,
                rows.Select(r => (DateTime?)r.Last).Max());
        }).ToList());
    }

    public async Task<EmRoomPanel> GetRoomPanelAsync(int roomId, DateOnly from, DateOnly to, int userId,
        CancellationToken ct = default)
    {
        var (start, end) = Bounds(from, to);
        var readable = await scope.GetReadableSectionIdsAsync(userId, ct);
        if (readable is not null && !await RoomSections(readable, null).AnyAsync(id => id == roomId, ct))
            throw EmAreaService.AccessDenied();
        var room = await db.Rooms.AsNoTracking().Where(r => r.Id == roomId)
            .Select(r => new { r.Name, r.GradeId }).SingleOrDefaultAsync(ct)
            ?? throw new NotFoundException(MessageCodes.MonitoringRoomNotFound, "Room not found.");

        var latest = await PeriodLocations(start, end, readable, null)
            .Where(l => l.RoomTestConfiguration != null && l.RoomTestConfiguration.RoomId == roomId)
            .GroupBy(l => l.RoomTestConfiguration!.TestType)
            .Select(g => g.OrderByDescending(l => l.Sample!.SampledAt ?? l.Sample.ReceivedAt).ThenByDescending(l => l.Id)
                .Select(l => new EmRoomReading(l.Id, l.TestOrder!.TestCode, l.Sample!.SampledAt ?? l.Sample.ReceivedAt,
                    l.Status, l.ReportedResult)).First())
            .ToListAsync(ct);
        var excursions = await db.OosInvestigations.AsNoTracking()
            .Where(i => i.Kind == OosInvestigationKind.Excursion && i.Status != OosInvestigationStatus.Concluded &&
                (readable == null || readable.Contains(i.SectionId)) &&
                (i.RoomId == roomId || i.SourceRef == null && i.Results.Any(result =>
                    db.SampleLocations.Any(l => l.TestOrderId == result.TestOrderId &&
                        l.RoomTestConfiguration != null && l.RoomTestConfiguration.RoomId == roomId))))
            .OrderBy(i => i.Id).Select(i => new EmRoomExcursion(i.Id, i.Number)).ToListAsync(ct);
        var deviations = await db.MonitoringDeviations.AsNoTracking()
            .Where(d => db.MonitoringOccurrences.Any(o => o.Id == d.MonitoringOccurrenceId && o.RoomId == roomId &&
                o.Category == MonitoringCategory.EnvironmentalMonitoring && o.WindowStart <= to && o.WindowEnd >= from))
            .Select(d => d.Id).ToListAsync(ct);
        return new EmRoomPanel(roomId, room.Name, room.GradeId, latest, excursions, deviations);
    }

    private IQueryable<int> RoomSections(IReadOnlyList<int>? readable, int? sectionId) =>
        from config in db.RoomTestConfigurations.AsNoTracking()
        join test in db.TestDefinitions.AsNoTracking() on config.TestCode equals test.Code
        where (readable == null || readable.Contains(test.SectionId)) && (sectionId == null || sectionId == test.SectionId)
        select config.RoomId;

    private IQueryable<SampleLocation> PeriodLocations(DateTime start, DateTime end, IReadOnlyList<int>? sections, int? areaSection) =>
        db.SampleLocations.AsNoTracking().Where(l => (l.Status != null || l.EnteredAt != null) && l.Sample != null && l.TestOrder != null &&
            (l.Sample.Category == SampleCategory.EnvironmentalMonitoring || l.Sample.Category == SampleCategory.Water) &&
            (sections == null || sections.Contains(l.TestOrder.SectionId)) &&
            (areaSection == null || areaSection == l.TestOrder.SectionId) &&
            (l.Sample.SampledAt ?? l.Sample.ReceivedAt) >= start && (l.Sample.SampledAt ?? l.Sample.ReceivedAt) < end);

    internal (DateTime Start, DateTime End) Bounds(DateOnly from, DateOnly to)
    {
        if (from > to || to == DateOnly.MaxValue)
            throw new BusinessRuleException(MessageCodes.EmPeriodInvalid, "Choose a valid laboratory-date range.");
        return (StartOfLabDate(from, clock), StartOfLabDate(to.AddDays(1), clock));
    }

    internal static DateTime StartOfLabDate(DateOnly date, ILabClock clock)
    {
        var local = date.ToDateTime(TimeOnly.MinValue);
        while (clock.LabTimeZone.IsInvalidTime(local))
            local = local.AddMinutes(1);
        return TimeZoneInfo.ConvertTimeToUtc(local, clock.LabTimeZone);
    }

    internal static EmMarkerState DetermineState(IEnumerable<EmStatusCount> counts, bool overdue, bool flagged = false)
    {
        if (flagged) return EmMarkerState.AdverseTrend;
        var readingStates = counts.Select(c => ReadingState(c.Status)).ToHashSet();

        if (readingStates.Contains(EmMarkerState.Action)) return EmMarkerState.Action;
        if (readingStates.Contains(EmMarkerState.Alert)) return EmMarkerState.Alert;
        if (readingStates.Contains(EmMarkerState.NeedsReview)) return EmMarkerState.NeedsReview;
        if (overdue) return EmMarkerState.Overdue;
        return readingStates.Contains(EmMarkerState.Within) ? EmMarkerState.Within : EmMarkerState.NoData;
    }

    internal static EmMarkerState ReadingState(ResultStatus? status) => status switch
    {
        ResultStatus.WithinLimits or ResultStatus.Absent or ResultStatus.NotDetected => EmMarkerState.Within,
        ResultStatus.AlertLimitExceeded => EmMarkerState.Alert,
        ResultStatus.ActionLimitExceeded or ResultStatus.OutOfSpecification or ResultStatus.Detected => EmMarkerState.Action,
        _ => EmMarkerState.NeedsReview
    };
}
