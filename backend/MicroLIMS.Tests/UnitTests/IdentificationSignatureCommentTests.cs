using MicroLIMS.Application.Services.Identification;
using MicroLIMS.Domain.Enums;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

[Trait("Requirement", "FS-IDN-004")]
public sealed class IdentificationSignatureCommentTests
{
    [Theory]
    [InlineData(IdentificationDecision.Confirm, "[Confirm] (v7) ok")]
    [InlineData(IdentificationDecision.Reject, "[Reject] (v7) ok")]
    [InlineData(IdentificationDecision.ReplaceFinalIdentity, "[Replace final identity] (v7) ok")]
    public void The_written_comment_reads_back_as_the_same_decision_and_version(IdentificationDecision decision, string written)
    {
        Assert.Equal(written, IdentificationSignatureComment.Format(decision, 7, "ok"));
        Assert.Equal((decision, 7u), IdentificationSignatureComment.Parse(written));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("[Approve] (v7) other")]
    [InlineData("[Confirm] (vx) bad version")]
    [InlineData("[Confirm] v7")]
    public void A_comment_the_server_did_not_write_is_not_read_as_a_decision(string? comment) =>
        Assert.Null(IdentificationSignatureComment.Parse(comment));

    [Theory]
    [InlineData(IdentificationChoice.GenusOnly, "Chosen", "Genus", "Mapped species", "Chosen")]
    [InlineData(IdentificationChoice.Accept, null, "Genus", "Mapped species", "Mapped species")]
    [InlineData(null, null, "Genus", null, "Genus")]
    [InlineData(IdentificationChoice.MorphologyOnly, null, "Genus", "Mapped species", null)]
    [InlineData(IdentificationChoice.NotIdentified, null, "Genus", "Mapped species", null)]
    public void The_organism_or_genus_follows_the_final_choice(IdentificationChoice? choice, string? chosen, string? genus,
        string? mapped, string? expected) =>
        Assert.Equal(expected, FinalIdentityText.OrganismOrGenus(choice, chosen, genus, mapped));

    [Fact]
    public void The_report_text_labels_choices_that_name_no_organism()
    {
        Assert.Equal("Gram/morphology only", FinalIdentityText.Display(IdentificationChoice.MorphologyOnly, null));
        Assert.Equal("Not identified", FinalIdentityText.Display(IdentificationChoice.NotIdentified, null));
        Assert.Equal("Genus", FinalIdentityText.Display(IdentificationChoice.GenusOnly, "Genus"));
        Assert.Null(FinalIdentityText.Display(null, null));
    }
}
