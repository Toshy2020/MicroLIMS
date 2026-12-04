using MicroLIMS.Application.Services.Monitoring;
using MicroLIMS.Application.Services.Stability;
using MicroLIMS.Domain.Entities.Stability;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public sealed class StabilityScheduleTests
{
    private const int FridayOff = 127 & ~(1 << 4);

    [Theory]
    [InlineData(2024, 29, 29)]
    [InlineData(2025, 28, 27)]
    [Trait("Requirement", "FS-STB-006")]
    public void Schedule_month_end_and_non_working_target(int year, int nominal, int target)
    {
        var schedule = Calculate(new DateOnly(year, 1, 31), 1, 1);
        Assert.Equal(new DateOnly(year, 2, target), schedule.TargetDate);
        Assert.Equal(new DateOnly(year, 2, nominal - 1), schedule.WindowStart);
        Assert.Equal(new DateOnly(year, 2, nominal).AddDays(2), schedule.WindowEnd);
    }

    [Fact]
    [Trait("Requirement", "FS-STB-006")]
    public void Previous_working_day_outside_window_keeps_nominal_target()
    {
        var schedule = Calculate(new DateOnly(2025, 1, 31), 1, 0);
        Assert.Equal(new DateOnly(2025, 2, 28), schedule.TargetDate);
        Assert.Equal(schedule.WindowStart, schedule.TargetDate);
        Assert.Equal(new DateOnly(2025, 3, 2), schedule.WindowEnd);
    }

    [Fact]
    [Trait("Requirement", "FS-STB-006")]
    public void Month_zero_is_placement_date()
    {
        var friday = new DateOnly(2025, 1, 31);
        var schedule = Calculate(friday, 0, 1);
        Assert.Equal(friday, schedule.TargetDate);
        Assert.Equal(friday.AddDays(-1), schedule.WindowStart);
        Assert.Equal(friday.AddDays(2), schedule.WindowEnd);
    }

    private static ScheduledPull Calculate(DateOnly placement, int months, int before) =>
        Assert.Single(StabilitySchedule.Calculate(placement,
            [new StabilityTimePoint { Id = 1, Months = months, WindowDaysBefore = before, WindowDaysAfter = 2 }],
            date => PlanWindowCalculator.IsWorkingDay(date, FridayOff, new HashSet<DateOnly>())));
}
