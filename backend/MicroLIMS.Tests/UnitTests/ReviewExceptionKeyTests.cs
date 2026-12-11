using System.Security.Cryptography;
using System.Text;
using MicroLIMS.Application.Services.ReviewExceptions;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

[Trait("URS", "URS-REV-014")]
[Trait("Requirement", "FS-REV-012")]
public class ReviewExceptionKeyTests
{
    private const string TimeFact = "2026-12-01T08:00:00.0000000Z";

    [Fact]
    public void Key_is_lowercase_hex_sha256_of_kind_order_and_sorted_facts()
    {
        var key = ReviewExceptionKey.For(ReviewExceptionKind.ReadOutsideWindow, 42, ["abc", "12", TimeFact]);

        // A vector computed outside the code under test (python hashlib over the text below).
        Assert.Equal("b7228da7dd454f69a0735a595e47fff161a0ee14c3d5bc20827c6bce876df741", key);

        // And the same rule spelled out here: kind name, order id, facts sorted ordinally, joined by "|".
        var expected = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"ReadOutsideWindow|42|12|{TimeFact}|abc"))).ToLowerInvariant();
        Assert.Equal(expected, key);
        Assert.Equal(64, key.Length);
        Assert.Equal(key.ToLowerInvariant(), key);
    }

    [Fact]
    public void Keys_stable_across_calls()
    {
        var first = ReviewExceptionKey.For(ReviewExceptionKind.ReadOutsideWindow, 42, ["abc", "12", TimeFact]);
        var second = ReviewExceptionKey.For(ReviewExceptionKind.ReadOutsideWindow, 42, [TimeFact, "12", "abc"]);
        var third = ReviewExceptionKey.For(ReviewExceptionKind.ReadOutsideWindow, 42, ["12", "abc", TimeFact]);

        Assert.Equal(first, second);
        Assert.Equal(first, third);
    }

    [Fact]
    public void Changed_fact_gives_new_key()
    {
        var original = ReviewExceptionKey.For(ReviewExceptionKind.ReadOutsideWindow, 42, ["12", TimeFact, "abc"]);

        Assert.Equal("08faaa560c8f3d5fb8a194cf2ac12933770b086f975983c0bf7bafc781bec896",
            ReviewExceptionKey.For(ReviewExceptionKind.ReadOutsideWindow, 42, ["12", TimeFact, "abd"]));
        Assert.NotEqual(original, ReviewExceptionKey.For(ReviewExceptionKind.ReadOutsideWindow, 42, ["12", TimeFact, "abd"]));
        Assert.NotEqual(original, ReviewExceptionKey.For(ReviewExceptionKind.ReadOutsideWindow, 43, ["12", TimeFact, "abc"]));
        Assert.NotEqual(original, ReviewExceptionKey.For(ReviewExceptionKind.MinimumDurationOverridden, 42, ["12", TimeFact, "abc"]));
    }

    [Fact]
    public void Time_facts_are_iso_utc_whatever_the_kind_of_the_value()
    {
        var utc = new DateTime(2026, 12, 1, 8, 0, 0, DateTimeKind.Utc);
        var unspecified = new DateTime(2026, 12, 1, 8, 0, 0, DateTimeKind.Unspecified);

        Assert.Equal(TimeFact, ReviewExceptionKey.Fact(utc));
        Assert.Equal(TimeFact, ReviewExceptionKey.Fact(unspecified));
    }
}
