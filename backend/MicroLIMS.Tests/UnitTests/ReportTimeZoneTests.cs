using MicroLIMS.Application.Abstractions.Pdf;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

[Trait("Requirement", "FS-RPT-006")]
public class ReportTimeZoneTests
{
    private static readonly TimeZoneInfo Cairo = TimeZoneInfo.FindSystemTimeZoneById("Africa/Cairo");
    private static readonly DateTime Winter = new(2026, 1, 15, 10, 5, 0, DateTimeKind.Utc);
    private static SignatureDto Signature(DateTime signedAt) => new("A Signer", "signer", "Analyst", "Reviewed", signedAt, null, "Sample");

    [Theory]
    [InlineData(1, true, "15-Jan-2026 12:05 +02:00")]
    [InlineData(7, true, "15-Jul-2026 13:05 +03:00")]
    [InlineData(1, false, "15-Jan-2026 10:05 +00:00")]
    public void SampleSignatureAndReceiptUseOffsetAtInstant(int month, bool configured, string expected)
    {
        var instant = Winter.AddMonths(month - 1);
        var summary = new SampleSummaryDto { ReceivedAt = instant, Signatures = { Signature(instant) } };
        var doc = ReportDocumentMapper.ForSample(summary, configured ? Cairo : null);

        Assert.Equal(expected, Assert.Single(Assert.Single(doc.Blocks.OfType<SignatureBlock>()).Signatures).SignedAt);
        Assert.Equal("Received " + expected, doc.HeaderNote);
    }

    [Fact]
    public void MediaTreatsUnspecifiedAsUtcAndPreservesExpiryDate()
    {
        var summary = new MediaSummaryDto
        {
            PreparedAt = DateTime.SpecifyKind(Winter, DateTimeKind.Unspecified),
            ExpiryDate = Winter.Date.AddHours(23)
        };
        var doc = ReportDocumentMapper.ForMedia(summary, Cairo);

        Assert.Equal("Prepared 15-Jan-2026 12:05 +02:00", doc.HeaderNote);
        Assert.Contains(("Expires", summary.ExpiryDate.ToString("dd-MMM-yyyy")), doc.Blocks.OfType<TwoColumnBlock>().SelectMany(b => b.Left));
    }

    [Fact]
    public void CryovialPreservesInstantOfLocalInput()
    {
        var doc = ReportDocumentMapper.ForCryovial(new CryovialSummaryDto { PreparedAt = Winter.ToLocalTime() }, Cairo);
        Assert.Equal("Prepared 15-Jan-2026 12:05 +02:00", doc.HeaderNote);
    }

    [Fact]
    public void CryovialWordPrintsSignatureAndTimelineWithOffset()
    {
        var summary = new CryovialSummaryDto
        {
            Signatures = { Signature(Winter) },
            Timeline = { new SampleWorkflowEventDto { EventType = "Prepared", PerformedByName = "Technician", Timestamp = Winter.AddHours(-1) } }
        };
        var lines = CryovialSummaryService.BuildReportLines(summary, Cairo);

        Assert.Contains("A Signer (@signer, Analyst) - I have reviewed the test data and confirm it is complete and accurate. - 15-Jan-2026 12:05 +02:00", lines);
        Assert.Contains("Prepared - Technician - 15-Jan-2026 11:05 +02:00", lines);
    }
}
