using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class SampleSummaryDecisionRowTests
{
    [Theory]
    [InlineData("Approved", "Approve", "Approve")]
    [InlineData("Rejected", "NewSampleRequest", "Rejected after retest")]
    [InlineData("RetestRequested", "RetestRetainedSample", "Retest retained sample")]
    public void VisibleSectionDecisionRows_NamesTheDecisionThatPersonMade(string status, string decision, string expected)
    {
        var dto = new SampleSummaryDto
        {
            Sections = [new SampleSectionSummaryDto { SectionName = "Lab", CanView = true, Status = status, ApprovalDecision = decision, ApprovedByName = "Head" }]
        };
        var row = Assert.Single(ReportDocumentMapper.VisibleSectionDecisionRows(dto, null), r => r.Label == "Decision (Lab)");
        Assert.Equal($"{expected} · Head", row.Value, ignoreCase: true);
    }
}
