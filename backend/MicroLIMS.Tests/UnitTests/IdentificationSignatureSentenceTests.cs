using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services.Identification;
using MicroLIMS.Domain.Enums;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

// FS-IDN-004: the sentence shown for a recorded identification signature follows the decision in its comment.
[Trait("Requirement", "FS-IDN-004")]
public sealed class IdentificationSignatureSentenceTests
{
    private const string Confirm = "I confirm this identification decision.";

    [Theory]
    [InlineData("[Confirm] (v7) ok", Confirm)]
    [InlineData("[Reject] (v7) ok", "I reject this identification decision.")]
    [InlineData("[Replace final identity] (v7) ok", "I approve replacing the final identity of this isolate.")]
    [InlineData("free text the server did not write", Confirm)]
    [InlineData(null, Confirm)]
    public void The_trail_sentence_follows_the_recorded_decision(string? comment, string expected) =>
        Assert.Equal(expected, new SignatureDto("Printed Name", "user", "SectionHead",
            nameof(SignatureMeaning.IdentificationConfirmed), default, comment, "IdentificationAttempt").MeaningText);

    [Theory]
    [InlineData(IdentificationDecision.Confirm, Confirm)]
    [InlineData(IdentificationDecision.Reject, "I reject this identification decision.")]
    [InlineData(IdentificationDecision.ReplaceFinalIdentity, "I approve replacing the final identity of this isolate.")]
    public void The_manifestation_sentence_follows_its_decision(IdentificationDecision decision, string expected) =>
        Assert.Equal(expected, new IdentificationManifestation("Printed Name", default,
            SignatureMeaning.IdentificationConfirmed, 1, decision).MeaningText);

    [Fact]
    public void Another_meaning_ignores_a_look_alike_comment() =>
        Assert.Equal("I have reviewed the test data and confirm it is complete and accurate.",
            new SignatureDto("Printed Name", "user", "SectionHead", nameof(SignatureMeaning.Reviewed), default,
                "[Reject] (v7) ok", "Sample").MeaningText);
}
