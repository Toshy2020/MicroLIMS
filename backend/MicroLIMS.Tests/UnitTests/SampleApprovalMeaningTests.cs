using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Enums;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public class SampleApprovalMeaningTests
{
    [Fact]
    [Trait("Requirement", "FS-REV-004")]
    public void Summary_serves_each_supported_decisions_signing_meaning()
    {
        var entries = new SampleSummaryDto().DecisionSignatures;
        var supported = Enum.GetValues<ApprovalDecision>()
            .Except([ApprovalDecision.Investigation, ApprovalDecision.OOSInvestigation]).ToArray();
        Assert.Equal(supported.Length, entries.Count);
        foreach (var decision in supported)
        {
            var entry = entries[decision.ToString()];
            var code = SampleApprovalService.MeaningFor(decision).ToString();
            Assert.Equal(code, entry.Meaning);
            Assert.Equal(ReportVocabulary.SignatureMeaning(code), entry.MeaningText);
        }
    }
}
