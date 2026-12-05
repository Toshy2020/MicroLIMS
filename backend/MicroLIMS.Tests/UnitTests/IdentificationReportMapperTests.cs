using MicroLIMS.Application.Abstractions.Pdf;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Enums;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

[Trait("Requirement", "FS-IDN-006")]
public sealed class IdentificationReportMapperTests
{
    [Fact]
    public void Pathogen_organisms_are_present_in_sample_report_and_certificate()
    {
        var test = new TestOrderSummaryDetailDto
        {
            TestOrderId = 5, TestCode = "PTH", WorkflowType = WorkflowType.Observation,
            IdentifiedOrganisms = ["Controlled species", "Controlled genus"]
        };
        var sample = new SampleSummaryDto { TestOrders = [test] };
        var report = ReportDocumentMapper.ForSample(sample);
        Assert.Contains("  Identified organisms: Controlled species, Controlled genus", SampleSummaryService.BuildReportLines(sample));
        Assert.Contains(report.Blocks.OfType<CardBlock>().SelectMany(card => card.Rows),
            row => row == ("Identified organisms", "Controlled species, Controlled genus"));
        var rows = CertificateOfAnalysisBuilder.Build(sample).Sample.Simple?.Rows;
        Assert.NotNull(rows);
        var row = Assert.Single(rows);
        Assert.Equal(test.TestOrderId, row.TestOrderId);
        Assert.Equal(test.IdentifiedOrganisms, row.IdentifiedOrganisms);
    }

    [Theory]
    [InlineData("Room 7")]
    [InlineData("Water point 4")]
    public void Location_report_preserves_identity_and_void_evidence(string locationName)
    {
        var sample = new SampleSummaryDto
        {
            TestOrders = [new()
            {
                TestCode = "COUNT", WorkflowType = WorkflowType.CountTest,
                Locations = [new()
                {
                    LocationName = locationName,
                    Isolates = [new("ISO-00001", "Controlled genus", null), new("ISO-00002", null, "Wrong source")]
                }]
            }]
        };
        var rows = ReportDocumentMapper.ForSample(sample).Blocks.OfType<CardBlock>().SelectMany(card => card.Rows);
        Assert.Contains(rows, row => row == ($"{locationName} / ISO-00001", "Controlled genus"));
        Assert.Contains(rows, row => row == ($"{locationName} / ISO-00002", "No final identity (Voided: Wrong source)"));
    }
}
