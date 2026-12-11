using MicroLIMS.Application.Services.Reports;
using MicroLIMS.Domain.Entities.Reports;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class ReportScheduleCalendarTests
{
    private static readonly TimeZoneInfo StandardEasternWithDst = CreateTestDstZone(
        "TestEastern",
        TimeSpan.FromHours(-5),
        springMonth: 3, springWeek: 2, springDay: DayOfWeek.Sunday, springTime: new TimeOnly(2, 0),
        fallMonth: 11, fallWeek: 1, fallDay: DayOfWeek.Sunday, fallTime: new TimeOnly(2, 0));

    private static readonly TimeZoneInfo MidnightSpringZone = CreateTestDstZone(
        "TestCairoMidnight",
        TimeSpan.FromHours(2),
        springMonth: 4, springWeek: 4, springDay: DayOfWeek.Friday, springTime: new TimeOnly(0, 0),
        fallMonth: 10, fallWeek: 4, fallDay: DayOfWeek.Thursday, fallTime: new TimeOnly(23, 59, 59, 999));

    [Fact]
    [Trait("Requirement", "FS-RPT-025")]
    public void Daily_schedule_returns_same_day_when_before_local_time_and_next_day_when_at_or_after()
    {
        var cairo = TimeZoneInfo.CreateCustomTimeZone("CairoPlus2", TimeSpan.FromHours(2), "Cairo+2", "Cairo+2");
        var schedule = new ReportSchedule
        {
            Frequency = ReportScheduleFrequency.Daily,
            LocalTime = new TimeOnly(9, 30)
        };

        // 07:00 UTC = 09:00 local (< 09:30) -> same local day 09:30 = 07:30 UTC
        var before = new DateTime(2026, 12, 8, 7, 0, 0, DateTimeKind.Utc);
        Assert.Equal(new DateTime(2026, 12, 8, 7, 30, 0, DateTimeKind.Utc),
            ReportScheduleCalendar.NextRun(schedule, before, cairo));

        // Exact match 07:30 UTC = 09:30 local -> must advance to next day (strictly > afterUtc)
        var exact = new DateTime(2026, 12, 8, 7, 30, 0, DateTimeKind.Utc);
        Assert.Equal(new DateTime(2026, 12, 9, 7, 30, 0, DateTimeKind.Utc),
            ReportScheduleCalendar.NextRun(schedule, exact, cairo));

        // 22:30 UTC on Dec 8 = 00:30 local on Dec 9 -> same local day (Dec 9) 09:30 = Dec 9 07:30 UTC
        var acrossUtcMidnight = new DateTime(2026, 12, 8, 22, 30, 0, DateTimeKind.Utc);
        Assert.Equal(new DateTime(2026, 12, 9, 7, 30, 0, DateTimeKind.Utc),
            ReportScheduleCalendar.NextRun(schedule, acrossUtcMidnight, cairo));
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-025")]
    public void Weekly_schedule_picks_target_weekday_and_advances_seven_days_when_passed()
    {
        var schedule = new ReportSchedule
        {
            Frequency = ReportScheduleFrequency.Weekly,
            Weekday = DayOfWeek.Wednesday,
            LocalTime = new TimeOnly(14, 0)
        };

        // Tuesday 2026-12-08 15:00 UTC -> Wednesday 2026-12-09 14:00 UTC
        var tuesday = new DateTime(2026, 12, 8, 15, 0, 0, DateTimeKind.Utc);
        Assert.Equal(new DateTime(2026, 12, 9, 14, 0, 0, DateTimeKind.Utc),
            ReportScheduleCalendar.NextRun(schedule, tuesday, TimeZoneInfo.Utc));

        // Wednesday 2026-12-09 14:00 UTC -> next Wednesday 2026-12-16 14:00 UTC
        var wednesdayExact = new DateTime(2026, 12, 9, 14, 0, 0, DateTimeKind.Utc);
        Assert.Equal(new DateTime(2026, 12, 16, 14, 0, 0, DateTimeKind.Utc),
            ReportScheduleCalendar.NextRun(schedule, wednesdayExact, TimeZoneInfo.Utc));
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-025")]
    public void Monthly_schedule_handles_month_ends_and_leap_years()
    {
        var day28 = new ReportSchedule
        {
            Frequency = ReportScheduleFrequency.Monthly,
            DayOfMonth = 28,
            LocalTime = new TimeOnly(8, 0)
        };

        // Jan 28 08:00 -> Feb 28 08:00 -> Mar 28 08:00
        Assert.Equal(new DateTime(2026, 2, 28, 8, 0, 0, DateTimeKind.Utc),
            ReportScheduleCalendar.NextRun(day28, new DateTime(2026, 1, 28, 8, 0, 0, DateTimeKind.Utc), TimeZoneInfo.Utc));
        Assert.Equal(new DateTime(2026, 3, 28, 8, 0, 0, DateTimeKind.Utc),
            ReportScheduleCalendar.NextRun(day28, new DateTime(2026, 2, 28, 8, 0, 0, DateTimeKind.Utc), TimeZoneInfo.Utc));

        // Leap year Feb 29 -> Mar 28
        Assert.Equal(new DateTime(2024, 3, 28, 8, 0, 0, DateTimeKind.Utc),
            ReportScheduleCalendar.NextRun(day28, new DateTime(2024, 2, 29, 8, 0, 0, DateTimeKind.Utc), TimeZoneInfo.Utc));

        // Day 1 across Jan 31 and Dec 31 year boundary
        var day1 = new ReportSchedule
        {
            Frequency = ReportScheduleFrequency.Monthly,
            DayOfMonth = 1,
            LocalTime = new TimeOnly(6, 0)
        };
        Assert.Equal(new DateTime(2026, 2, 1, 6, 0, 0, DateTimeKind.Utc),
            ReportScheduleCalendar.NextRun(day1, new DateTime(2026, 1, 31, 23, 59, 0, DateTimeKind.Utc), TimeZoneInfo.Utc));
        Assert.Equal(new DateTime(2027, 1, 1, 6, 0, 0, DateTimeKind.Utc),
            ReportScheduleCalendar.NextRun(day1, new DateTime(2026, 12, 31, 12, 0, 0, DateTimeKind.Utc), TimeZoneInfo.Utc));
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-025")]
    public void Dst_spring_forward_gap_runs_at_first_valid_instant_after_gap()
    {
        // 2026-03-08: 02:00 EST (-05:00) jumps to 03:00 EDT (-04:00) at 07:00 UTC.
        var schedule = new ReportSchedule
        {
            Frequency = ReportScheduleFrequency.Daily,
            LocalTime = new TimeOnly(2, 30)
        };

        // 06:59 UTC = 01:59 EST (before gap) -> runs at 07:00 UTC (03:00 EDT, first valid instant after gap).
        var beforeGap = new DateTime(2026, 3, 8, 6, 59, 0, DateTimeKind.Utc);
        var next = ReportScheduleCalendar.NextRun(schedule, beforeGap, StandardEasternWithDst);
        Assert.Equal(new DateTime(2026, 3, 8, 7, 0, 0, DateTimeKind.Utc), next);
        Assert.Equal(new DateTime(2026, 3, 8, 3, 0, 0), TimeZoneInfo.ConvertTimeFromUtc(next, StandardEasternWithDst));

        // After running at 07:00 UTC, next run is March 9 02:30 EDT = 06:30 UTC.
        var afterGap = ReportScheduleCalendar.NextRun(schedule, next, StandardEasternWithDst);
        Assert.Equal(new DateTime(2026, 3, 9, 6, 30, 0, DateTimeKind.Utc), afterGap);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-025")]
    public void Dst_spring_forward_at_midnight_runs_at_first_valid_instant_after_gap()
    {
        // 4th Friday of April 2026 is 2026-04-24; 00:00 (+02:00) jumps to 01:00 (+03:00) at 2026-04-23 22:00 UTC.
        var schedule = new ReportSchedule
        {
            Frequency = ReportScheduleFrequency.Daily,
            LocalTime = new TimeOnly(0, 30)
        };

        var beforeGap = new DateTime(2026, 4, 23, 21, 59, 0, DateTimeKind.Utc);
        var next = ReportScheduleCalendar.NextRun(schedule, beforeGap, MidnightSpringZone);
        Assert.Equal(new DateTime(2026, 4, 23, 22, 0, 0, DateTimeKind.Utc), next);
        Assert.Equal(new DateTime(2026, 4, 24, 1, 0, 0), TimeZoneInfo.ConvertTimeFromUtc(next, MidnightSpringZone));
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-025")]
    public void Dst_fall_back_overlap_runs_once_at_first_occurrence()
    {
        // 2026-11-01: 02:00 EDT (-04:00) falls back to 01:00 EST (-05:00) at 06:00 UTC.
        // 01:30 occurs at 05:30 UTC (EDT) and again at 06:30 UTC (EST).
        var schedule = new ReportSchedule
        {
            Frequency = ReportScheduleFrequency.Daily,
            LocalTime = new TimeOnly(1, 30)
        };

        // Before first occurrence (05:00 UTC = 01:00 EDT) -> 05:30 UTC (first occurrence).
        var first = ReportScheduleCalendar.NextRun(schedule, new DateTime(2026, 11, 1, 5, 0, 0, DateTimeKind.Utc), StandardEasternWithDst);
        Assert.Equal(new DateTime(2026, 11, 1, 5, 30, 0, DateTimeKind.Utc), first);

        // Immediately after first occurrence (05:30 UTC) -> skips 06:30 UTC and schedules Nov 2 01:30 EST (06:30 UTC).
        var afterFirst = ReportScheduleCalendar.NextRun(schedule, first, StandardEasternWithDst);
        Assert.Equal(new DateTime(2026, 11, 2, 6, 30, 0, DateTimeKind.Utc), afterFirst);

        // Between first and second occurrence (05:45 UTC) -> still advances to Nov 2.
        var between = ReportScheduleCalendar.NextRun(schedule, new DateTime(2026, 11, 1, 5, 45, 0, DateTimeKind.Utc), StandardEasternWithDst);
        Assert.Equal(new DateTime(2026, 11, 2, 6, 30, 0, DateTimeKind.Utc), between);
    }

    [Fact]
    [Trait("Requirement", "FS-RPT-025")]
    public void Invalid_schedule_configuration_is_refused_with_codes()
    {
        var now = new DateTime(2026, 12, 8, 12, 0, 0, DateTimeKind.Utc);

        Assert.Equal(MessageCodes.Reports.ScheduleWeekdayRequired,
            Assert.Throws<BusinessRuleException>(() =>
                ReportScheduleCalendar.NextRun(ReportScheduleFrequency.Weekly, null, null, new TimeOnly(8, 0), now, TimeZoneInfo.Utc)).Code);

        foreach (var badDay in new int?[] { null, 0, -1, 29, 31 })
        {
            Assert.Equal(MessageCodes.Reports.ScheduleDayOfMonthInvalid,
                Assert.Throws<BusinessRuleException>(() =>
                    ReportScheduleCalendar.NextRun(ReportScheduleFrequency.Monthly, null, badDay, new TimeOnly(8, 0), now, TimeZoneInfo.Utc)).Code);
        }

        Assert.Equal(MessageCodes.Reports.ScheduleInvalidFrequency,
            Assert.Throws<BusinessRuleException>(() =>
                ReportScheduleCalendar.NextRun((ReportScheduleFrequency)99, null, null, new TimeOnly(8, 0), now, TimeZoneInfo.Utc)).Code);
    }

    private static TimeZoneInfo CreateTestDstZone(
        string id,
        TimeSpan baseOffset,
        int springMonth, int springWeek, DayOfWeek springDay, TimeOnly springTime,
        int fallMonth, int fallWeek, DayOfWeek fallDay, TimeOnly fallTime)
    {
        var rule = TimeZoneInfo.AdjustmentRule.CreateAdjustmentRule(
            DateTime.MinValue.Date,
            DateTime.MaxValue.Date,
            TimeSpan.FromHours(1),
            TimeZoneInfo.TransitionTime.CreateFloatingDateRule(
                new DateTime(1, 1, 1).Add(springTime.ToTimeSpan()), springMonth, springWeek, springDay),
            TimeZoneInfo.TransitionTime.CreateFloatingDateRule(
                new DateTime(1, 1, 1).Add(fallTime.ToTimeSpan()), fallMonth, fallWeek, fallDay));

        return TimeZoneInfo.CreateCustomTimeZone(id, baseOffset, id, id, id, [rule]);
    }
}
