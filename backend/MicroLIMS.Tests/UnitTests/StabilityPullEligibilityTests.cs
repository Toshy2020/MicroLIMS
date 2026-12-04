using MicroLIMS.Application.Services.Stability;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Messages;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public sealed class StabilityPullEligibilityTests
{
    [Theory]
    [InlineData(-1, MessageCodes.StabilityPullNotOpen)]
    [InlineData(0, null)]
    [InlineData(2, null)]
    [InlineData(3, MessageCodes.StabilityPullWindowClosed)]
    [Trait("Requirement", "FS-STB-007")]
    public void Window_boundaries_are_inclusive_in_read_response(int offset, string? reason)
    {
        var start = new DateOnly(2036, 9, 8);
        var row = new StabilityPull { WindowStart = start, WindowEnd = start.AddDays(2), Status = StabilityPullStatus.Scheduled };
        var response = StabilityPullResponse.From(row, StabilityProtocolStatus.Approved, start.AddDays(offset));
        Assert.Equal(start, response.WindowStart);
        Assert.Equal(start.AddDays(2), response.WindowEnd);
        Assert.Equal(reason, response.PullBlockedReason);
        Assert.Equal(reason is null, response.CanPullNow);
    }
}
