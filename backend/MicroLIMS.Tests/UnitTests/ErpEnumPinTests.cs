using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Enums;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

// Integration and ERP enums are persisted as integer column values in PostgreSQL.
// Never renumber, rename, or reuse members; append new values and update this pin.
public class ErpEnumPinTests
{
    private static void AssertPinned<TEnum>(params (string Name, int Value)[] expected)
        where TEnum : struct, Enum
    {
        var actual = Enum.GetValues<TEnum>()
            .Select(v => (v.ToString(), Convert.ToInt32(v)))
            .ToArray();
        Assert.Equal(expected, actual);
    }

    [Fact]
    public void IntegrationClientKind_keeps_names_and_numbers() =>
        AssertPinned<IntegrationClientKind>(
            ("Erp", 1),
            ("ServiceAccount", 2));

    [Fact]
    public void IntegrationTransport_keeps_names_and_numbers() =>
        AssertPinned<IntegrationTransport>(
            ("Rest", 1),
            ("File", 2));

    [Fact]
    public void IntegrationInboxStatus_keeps_names_and_numbers() =>
        AssertPinned<IntegrationInboxStatus>(
            ("Received", 1),
            ("Processed", 2),
            ("Refused", 3));

    [Fact]
    public void IntegrationOutboxChannel_keeps_names_and_numbers() =>
        AssertPinned<IntegrationOutboxChannel>(
            ("Erp", 1),
            ("Webhook", 2));

    [Fact]
    public void IntegrationOutboxStatus_keeps_names_and_numbers() =>
        AssertPinned<IntegrationOutboxStatus>(
            ("Pending", 1),
            ("Sending", 2),
            ("Delivered", 3),
            ("Failed", 4),
            ("Held", 5));

    [Fact]
    public void ExpectedSampleStatus_keeps_names_and_numbers() =>
        AssertPinned<ExpectedSampleStatus>(
            ("Expected", 1),
            ("Received", 2),
            ("Cancelled", 3));

    [Fact]
    public void IntegrationClientKey_IsValidAt_respects_revocation_expiry_and_overlap()
    {
        var t0 = new DateTime(2026, 11, 28, 12, 0, 0, DateTimeKind.Utc);
        var key = new IntegrationClientKey
        {
            CreatedAtUtc = t0,
            ExpiresAtUtc = t0.AddHours(2),
            ValidUntilUtc = t0.AddMinutes(30)
        };

        Assert.True(key.IsValidAt(t0));
        Assert.True(key.IsValidAt(t0.AddMinutes(29)));
        Assert.False(key.IsValidAt(t0.AddMinutes(30))); // overlap boundary is exclusive

        key.ValidUntilUtc = null;
        Assert.True(key.IsValidAt(t0.AddHours(1)));
        Assert.False(key.IsValidAt(t0.AddHours(2))); // expiry boundary is exclusive

        key.ExpiresAtUtc = null;
        key.RevokedAtUtc = t0.AddMinutes(5);
        Assert.False(key.IsValidAt(t0.AddMinutes(6)));
    }
}
