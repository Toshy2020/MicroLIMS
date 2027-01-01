using MicroLIMS.Application.DTOs.Responses;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

// MediaResponse.IsExpired is the server's answer for the media screens: the same rule the testing screens use
// (expired from the expiry instant on), or a lot already marked Expired.
public class MediaResponseIsExpiredTests
{
    private static readonly DateTime Expiry = new(2026, 12, 20, 8, 30, 0, DateTimeKind.Utc);

    private static Media Lot(MediaStatus status = MediaStatus.Active) =>
        new() { LotNumber = "M-1", ExpiryDate = Expiry, Status = status };

    [Theory]
    [InlineData(-1, false)]
    [InlineData(0, true)]
    [InlineData(1, true)]
    public void IsExpired_FollowsTheServerClock_BeforeAtAndAfterExpiry(int secondsFromExpiry, bool expected)
    {
        var clock = new FixedTimeProvider(new DateTimeOffset(Expiry.AddSeconds(secondsFromExpiry)));

        var response = MediaResponse.From(Lot(), clock.GetUtcNow().UtcDateTime);

        Assert.Equal(expected, response.IsExpired);
    }

    [Fact]
    public void IsExpired_IsTrueForALotMarkedExpired_EvenBeforeItsExpiryDate()
    {
        var response = MediaResponse.From(Lot(MediaStatus.Expired), Expiry.AddDays(-10));

        Assert.True(response.IsExpired);
    }
}
