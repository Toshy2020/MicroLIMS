using MicroLIMS.Domain.Entities.Reports;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;

namespace MicroLIMS.Application.Services.Reports;

public static class ReportScheduleCalendar
{
    public const int MinDayOfMonth = 1;
    public const int MaxDayOfMonth = 28;

    public static DateTime NextRun(ReportSchedule schedule, DateTime afterUtc, TimeZoneInfo zone)
    {
        ArgumentNullException.ThrowIfNull(schedule);
        ArgumentNullException.ThrowIfNull(zone);
        return NextRun(schedule.Frequency, schedule.Weekday, schedule.DayOfMonth, schedule.LocalTime, afterUtc, zone);
    }

    public static DateTime NextRun(
        ReportScheduleFrequency frequency,
        DayOfWeek? weekday,
        int? dayOfMonth,
        TimeOnly localTime,
        DateTime afterUtc,
        TimeZoneInfo zone)
    {
        ArgumentNullException.ThrowIfNull(zone);
        ValidateSchedule(frequency, weekday, dayOfMonth);

        var utcAnchor = DateTime.SpecifyKind(afterUtc, DateTimeKind.Utc);
        var localAnchor = TimeZoneInfo.ConvertTimeFromUtc(utcAnchor, zone);
        // Start one local day earlier so even an overlap crossing midnight cannot skip a valid candidate.
        var startDate = DateOnly.FromDateTime(localAnchor).AddDays(-1);

        return frequency switch
        {
            ReportScheduleFrequency.Daily => FindNextDaily(startDate, localTime, utcAnchor, zone),
            ReportScheduleFrequency.Weekly => FindNextWeekly(startDate, weekday!.Value, localTime, utcAnchor, zone),
            ReportScheduleFrequency.Monthly => FindNextMonthly(startDate, dayOfMonth!.Value, localTime, utcAnchor, zone),
            _ => throw Refuse(MessageCodes.Reports.ScheduleInvalidFrequency,
                "Choose daily, weekly or monthly for the schedule frequency.")
        };
    }

    public static void ValidateSchedule(ReportScheduleFrequency frequency, DayOfWeek? weekday, int? dayOfMonth)
    {
        switch (frequency)
        {
            case ReportScheduleFrequency.Daily:
                break;
            case ReportScheduleFrequency.Weekly:
                if (weekday is null || !Enum.IsDefined(weekday.Value))
                    throw Refuse(MessageCodes.Reports.ScheduleWeekdayRequired,
                        "Choose a day of the week for a weekly schedule.");
                break;
            case ReportScheduleFrequency.Monthly:
                if (dayOfMonth is null || dayOfMonth < MinDayOfMonth || dayOfMonth > MaxDayOfMonth)
                    throw Refuse(MessageCodes.Reports.ScheduleDayOfMonthInvalid,
                        "Choose a day of the month between 1 and 28 for a monthly schedule.");
                break;
            default:
                throw Refuse(MessageCodes.Reports.ScheduleInvalidFrequency,
                    "Choose daily, weekly or monthly for the schedule frequency.");
        }
    }

    private static DateTime FindNextDaily(DateOnly startDate, TimeOnly localTime, DateTime afterUtc, TimeZoneInfo zone)
    {
        for (var date = startDate; ; date = date.AddDays(1))
        {
            var candidate = ResolveLocalToUtc(date, localTime, zone);
            if (candidate > afterUtc)
                return candidate;
        }
    }

    private static DateTime FindNextWeekly(
        DateOnly startDate, DayOfWeek weekday, TimeOnly localTime, DateTime afterUtc, TimeZoneInfo zone)
    {
        var offset = ((int)weekday - (int)startDate.DayOfWeek + 7) % 7;
        for (var date = startDate.AddDays(offset); ; date = date.AddDays(7))
        {
            var candidate = ResolveLocalToUtc(date, localTime, zone);
            if (candidate > afterUtc)
                return candidate;
        }
    }

    private static DateTime FindNextMonthly(
        DateOnly startDate, int dayOfMonth, TimeOnly localTime, DateTime afterUtc, TimeZoneInfo zone)
    {
        var year = startDate.Year;
        var month = startDate.Month;
        while (true)
        {
            var date = new DateOnly(year, month, dayOfMonth);
            var candidate = ResolveLocalToUtc(date, localTime, zone);
            if (candidate > afterUtc)
                return candidate;

            if (month == 12)
            {
                year++;
                month = 1;
            }
            else
            {
                month++;
            }
        }
    }

    internal static DateTime ResolveLocalToUtc(DateOnly date, TimeOnly localTime, TimeZoneInfo zone)
    {
        var local = date.ToDateTime(localTime, DateTimeKind.Unspecified);

        if (zone.IsInvalidTime(local))
        {
            // DST spring-forward gap: run at the first valid instant after the gap.
            var before = local;
            while (zone.IsInvalidTime(before))
                before = before.AddHours(-1);

            var after = local;
            while (zone.IsInvalidTime(after))
                after = after.AddHours(1);

            var lo = ConvertValidLocalToFirstUtc(before, zone).Ticks;
            var hi = ConvertValidLocalToFirstUtc(after, zone).Ticks;
            while (lo < hi)
            {
                var mid = lo + ((hi - lo) >> 1);
                var midLocal = TimeZoneInfo.ConvertTimeFromUtc(new DateTime(mid, DateTimeKind.Utc), zone);
                if (midLocal < local)
                    lo = mid + 1;
                else
                    hi = mid;
            }

            return new DateTime(lo, DateTimeKind.Utc);
        }

        return ConvertValidLocalToFirstUtc(local, zone);
    }

    private static DateTime ConvertValidLocalToFirstUtc(DateTime local, TimeZoneInfo zone)
    {
        if (zone.IsAmbiguousTime(local))
        {
            // DST fall-back overlap: larger UTC offset corresponds to the first occurrence.
            var firstOffset = zone.GetAmbiguousTimeOffsets(local).Max();
            return DateTime.SpecifyKind(local - firstOffset, DateTimeKind.Utc);
        }

        return TimeZoneInfo.ConvertTimeToUtc(local, zone);
    }

    private static BusinessRuleException Refuse(string code, string message) => new(code, message);
}
