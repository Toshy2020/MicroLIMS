using MicroLIMS.Application.Helpers;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class CleaningTechniquesTests
{
    private static bool Waits(string? expected, string specLimit, CleaningGroup group = CleaningGroup.OtherTest) =>
        CleaningTechniques.StillExpectsUvScanResult(
            new MachinePartConfiguration { LimitType = LimitType.Qualitative, ExpectedResultText = expected, SpecLimit = specLimit },
            WorkflowType.Qualitative, group);

    [Theory]
    [Trait("Requirement", "FS-ACL-003")]
    [InlineData("No peaks")]
    [InlineData("  no PEAKS  ")]
    [InlineData("No   peaks")]
    [InlineData("No\tpeaks")]
    [InlineData("No peaks.")]
    [InlineData("No peaks .")]
    public void TheOldUvLimit_IsRecognisedHoweverItWasTyped(string text)
    {
        Assert.True(Waits(text, "anything"));
        Assert.True(Waits(null, text));
        Assert.True(Waits("   ", text));
    }

    [Fact]
    [Trait("Requirement", "FS-ACL-003")]
    public void TheSpecificationText_CountsOnlyWhenTheExpectedTextIsEmpty()
    {
        // The result is judged against the expected text.
        Assert.False(Waits("Clear", "No peaks"));
        Assert.False(Waits("No peaks detected", ""));
        Assert.False(Waits("Nopeaks", ""));
        Assert.False(Waits("No peaks", "", CleaningGroup.UvScan));
    }
}
