using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Services.Monitoring;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Stability;
using Microsoft.EntityFrameworkCore;

namespace MicroLIMS.Application.Services.Stability;

public sealed record ScheduledPull(int TimePointId, DateOnly TargetDate, DateOnly WindowStart, DateOnly WindowEnd);

public static class StabilitySchedule
{
    public static IReadOnlyList<ScheduledPull> Calculate(DateOnly placementDate, IReadOnlyList<StabilityTimePoint> points,
        Func<DateOnly, bool> isWorkingDay) =>
        points.Select(point =>
        {
            var nominal = placementDate.AddMonths(point.Months);
            var start = nominal.AddDays(-point.WindowDaysBefore);
            var end = nominal.AddDays(point.WindowDaysAfter);
            var target = point.Months == 0
                ? nominal
                : PlanWindowCalculator.PreviousWorkingDay(nominal, isWorkingDay);
            if (target < start || !isWorkingDay(target))
                target = nominal;
            return new ScheduledPull(point.Id, target, start, end);
        }).ToList();

    internal static async Task AddPullsAsync(IMicroLimsDbContext db, StabilityPlacement placement,
        IReadOnlyList<StabilityTimePoint> points, CancellationToken ct)
    {
        if (points.Count == 0) return;
        var settings = await db.MonitoringSettings.AsNoTracking().FirstOrDefaultAsync(ct) ?? new MonitoringSettings();
        var from = points.Min(p => placement.PlacementDate.AddMonths(p.Months).AddDays(-p.WindowDaysBefore));
        var through = points.Max(p => placement.PlacementDate.AddMonths(p.Months));
        var holidays = await db.LabCalendarDates.AsNoTracking()
            .Where(d => d.Date >= from && d.Date <= through).Select(d => d.Date).ToListAsync(ct);
        var nonWorkingDates = holidays.ToHashSet();
        db.StabilityPulls.AddRange(Calculate(placement.PlacementDate, points,
                date => PlanWindowCalculator.IsWorkingDay(date, settings.WorkingWeekdays, nonWorkingDates))
            .Select(p => new StabilityPull
            {
                PlacementId = placement.Id, TimePointId = p.TimePointId, TargetDate = p.TargetDate,
                WindowStart = p.WindowStart, WindowEnd = p.WindowEnd, Status = Domain.Enums.StabilityPullStatus.Scheduled
            }));
    }
}
