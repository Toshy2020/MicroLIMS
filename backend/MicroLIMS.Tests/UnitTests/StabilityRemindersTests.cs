using MicroLIMS.Application.Services.Stability;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public sealed class StabilityRemindersTests
{
    private const int FriSatOff = 127 & ~(1 << 4) & ~(1 << 5);

    [Fact]
    [Trait("Requirement", "FS-STB-008")]
    public void Lead_one_before_friday_window_start_with_fri_sat_off_appears_thursday_not_wednesday()
    {
        var wednesday = new DateOnly(2026, 12, 9);
        var thursday = new DateOnly(2026, 12, 10);
        var friday = new DateOnly(2026, 12, 11);
        var holidays = new HashSet<DateOnly>();

        Assert.Equal(thursday, StabilityReminders.ReminderDate(friday, 1, FriSatOff, holidays));
        Assert.False(StabilityReminders.IsDueForReminder(wednesday, friday, 1, FriSatOff, holidays));
        Assert.True(StabilityReminders.IsDueForReminder(thursday, friday, 1, FriSatOff, holidays));
    }

    [Fact]
    [Trait("Requirement", "FS-STB-008")]
    public void Lead_zero_defaults_to_window_start_and_skips_non_working_days_and_holidays()
    {
        var wednesday = new DateOnly(2026, 12, 9);
        var thursday = new DateOnly(2026, 12, 10);
        var friday = new DateOnly(2026, 12, 11);
        var sunday = new DateOnly(2026, 12, 13);

        Assert.Equal(friday, StabilityReminders.ReminderDate(friday, 0, FriSatOff, new HashSet<DateOnly>()));
        Assert.Equal(thursday, StabilityReminders.ReminderDate(sunday, 1, FriSatOff, new HashSet<DateOnly>()));
        Assert.Equal(wednesday, StabilityReminders.ReminderDate(friday, 1, FriSatOff, new HashSet<DateOnly> { thursday }));
    }
}
