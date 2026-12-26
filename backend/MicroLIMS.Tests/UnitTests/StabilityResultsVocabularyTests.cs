using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services.Stability;
using MicroLIMS.Domain.Enums;
using Xunit;

namespace MicroLIMS.Tests.UnitTests;

public sealed class StabilityResultsVocabularyTests
{
    private static readonly string[] DisallowedConformanceNames = ["Conforms", "DoesNotConform", "NoResult"];

    [Fact]
    [Trait("Requirement", "FS-STB-009")]
    public void Single_value_cell_uses_result_status_vocabulary_for_analysis_count_result_and_pathogen()
    {
        var analysisOrder = new TestOrderSummaryDetailDto
        {
            Analysis = new AnalysisDetailDto
            {
                ParameterResults =
                [
                    new ParameterResultDetailDto
                    {
                        ParameterName = "Assay",
                        ReportedDisplay = "98.5 %",
                        Unit = "%",
                        SpecLimit = "NLT 95 %",
                        ComparisonStatus = ResultStatus.AlertLimitExceeded
                    }
                ]
            }
        };
        var analysisValues = StabilityResultsService.Values(analysisOrder);
        Assert.Equal(nameof(ResultStatus.AlertLimitExceeded), Assert.Single(analysisValues).ResultStatus);
        Assert.Equal(nameof(ResultStatus.AlertLimitExceeded), StabilityResultsService.CellResultStatus(analysisOrder, analysisValues, null));

        var countOrder = new TestOrderSummaryDetailDto
        {
            CountTestReadings = [new CountTestReadingDetailDto { ReportedResult = "12", Status = ResultStatus.WithinLimits }]
        };
        var countValues = StabilityResultsService.Values(countOrder);
        Assert.Equal(nameof(ResultStatus.WithinLimits), Assert.Single(countValues).ResultStatus);
        Assert.Equal(nameof(ResultStatus.WithinLimits), StabilityResultsService.CellResultStatus(countOrder, countValues, null));

        var bareResultOrder = new TestOrderSummaryDetailDto
        {
            Results = [new ResultDetailDto { RawValue = "6.25" }]
        };
        var bareValues = StabilityResultsService.Values(bareResultOrder);
        Assert.Equal(nameof(ResultStatus.WithinLimits), Assert.Single(bareValues).ResultStatus);
        Assert.Equal(nameof(ResultStatus.WithinLimits), StabilityResultsService.CellResultStatus(bareResultOrder, bareValues, null));

        var pathogenOrder = new TestOrderSummaryDetailDto
        {
            PathogenObservations = [new PathogenObservationDetailDto { Observation = "NoGrowth" }]
        };
        var pathogenValues = StabilityResultsService.Values(pathogenOrder);
        Assert.Equal(nameof(ResultStatus.Absent), Assert.Single(pathogenValues).ResultStatus);
        Assert.Equal(nameof(ResultStatus.Absent), StabilityResultsService.CellResultStatus(pathogenOrder, pathogenValues, null));
    }

    [Fact]
    [Trait("Requirement", "FS-STB-009")]
    public void Multi_value_cell_keeps_per_value_status_and_maps_overall_conformance_to_result_status_vocabulary()
    {
        var allPass = new TestOrderSummaryDetailDto
        {
            Analysis = new AnalysisDetailDto
            {
                ParameterResults =
                [
                    new ParameterResultDetailDto { ParameterName = "Assay", ReportedDisplay = "99.1 %", ComparisonStatus = ResultStatus.WithinLimits },
                    new ParameterResultDetailDto { ParameterName = "Water", ReportedDisplay = "1.2 %", ComparisonStatus = ResultStatus.WithinLimits }
                ]
            }
        };
        var passValues = StabilityResultsService.Values(allPass);
        Assert.All(passValues, v => Assert.Equal(nameof(ResultStatus.WithinLimits), v.ResultStatus));
        Assert.Equal(nameof(ResultStatus.WithinLimits), StabilityResultsService.CellResultStatus(allPass, passValues, null));

        var mixedFailure = new TestOrderSummaryDetailDto
        {
            Analysis = new AnalysisDetailDto
            {
                ParameterResults =
                [
                    new ParameterResultDetailDto { ParameterName = "Assay", ReportedDisplay = "99.0 %", ComparisonStatus = ResultStatus.WithinLimits },
                    new ParameterResultDetailDto { ParameterName = "Impurity", ReportedDisplay = "0.45 %", ComparisonStatus = ResultStatus.AlertLimitExceeded }
                ]
            }
        };
        var failValues = StabilityResultsService.Values(mixedFailure);
        Assert.Equal([nameof(ResultStatus.WithinLimits), nameof(ResultStatus.AlertLimitExceeded)],
            failValues.Select(v => v.ResultStatus));
        Assert.Equal(nameof(ResultStatus.OutOfSpecification), StabilityResultsService.CellResultStatus(mixedFailure, failValues, null));

        var unconfigured = new TestOrderSummaryDetailDto
        {
            Analysis = new AnalysisDetailDto
            {
                ParameterResults =
                [
                    new ParameterResultDetailDto { ParameterName = "Assay", ReportedDisplay = "99.0 %", ComparisonStatus = ResultStatus.WithinLimits },
                    new ParameterResultDetailDto { ParameterName = "Related", ReportedDisplay = "0.2 %", ComparisonStatus = ResultStatus.LimitsNotConfigured }
                ]
            }
        };
        var unconfiguredValues = StabilityResultsService.Values(unconfigured);
        Assert.Equal(nameof(ResultStatus.LimitsNotConfigured), StabilityResultsService.CellResultStatus(unconfigured, unconfiguredValues, null));

        var nullLocation = new TestOrderSummaryDetailDto
        {
            Locations =
            [
                new SampleLocationDetailDto { LocationName = "Room A", ReportedResult = "10", Status = ResultStatus.WithinLimits },
                new SampleLocationDetailDto { LocationName = "Room B", ReportedResult = "OK", Status = null }
            ]
        };
        var nullLocationValues = StabilityResultsService.Values(nullLocation);
        Assert.Equal([nameof(ResultStatus.WithinLimits), null], nullLocationValues.Select(v => v.ResultStatus));
        Assert.Null(StabilityResultsService.CellResultStatus(nullLocation, nullLocationValues, null));
    }

    [Fact]
    [Trait("Requirement", "FS-STB-009")]
    public void Oos_cell_uses_unified_vocabulary_and_never_emits_conformance_enum_names()
    {
        var oosOrder = new TestOrderSummaryDetailDto
        {
            Analysis = new AnalysisDetailDto
            {
                ParameterResults =
                [
                    new ParameterResultDetailDto { ParameterName = "Assay", ReportedDisplay = "82.0 %", ComparisonStatus = ResultStatus.OutOfSpecification }
                ]
            }
        };
        var values = StabilityResultsService.Values(oosOrder);
        var openStatus = StabilityResultsService.CellResultStatus(oosOrder, values, StabilityResultsService.UnderInvestigation);
        var confirmedStatus = StabilityResultsService.CellResultStatus(oosOrder, values, nameof(ResultStatus.OutOfSpecification));
        var pendingStatus = StabilityResultsService.CellResultStatus(null, [], StabilityResultsService.RetestPending);

        Assert.Equal(nameof(ResultStatus.OutOfSpecification), Assert.Single(values).ResultStatus);
        Assert.Equal(StabilityResultsService.UnderInvestigation, openStatus);
        Assert.Equal(nameof(ResultStatus.OutOfSpecification), confirmedStatus);
        Assert.Equal(StabilityResultsService.RetestPending, pendingStatus);

        foreach (var status in new[] { Assert.Single(values).ResultStatus, openStatus, confirmedStatus, pendingStatus })
            Assert.DoesNotContain(status, DisallowedConformanceNames);
    }

    [Fact]
    public void TrendPoints_and_frozen_report_snapshot_pass_through_result_status()
    {
        var grid = new StabilityResultGrid(
            BatchId: 1,
            Batch: "B-001",
            StudyConditionId: 2,
            Condition: "25C/60%RH",
            Columns:
            [
                new StabilityResultColumn(10, 0, 1, StabilityPullStatus.Pulled),
                new StabilityResultColumn(11, 3, 2, StabilityPullStatus.Pulled),
                new StabilityResultColumn(12, 6, 3, StabilityPullStatus.Pulled)
            ],
            Rows:
            [
                new StabilityResultRow("ASSAY", "Assay",
                [
                    new StabilityResultCell(10, 1, StabilityPullStatus.Pulled, 101, 7, nameof(ResultStatus.WithinLimits), null, false,
                        [new StabilityReportedValue("Assay", "99.0", "%", "95-105", nameof(ResultStatus.WithinLimits), 99.0m)], null),
                    new StabilityResultCell(11, 2, StabilityPullStatus.Pulled, 102, 7, nameof(ResultStatus.OutOfSpecification), "OOS-1", false,
                        [new StabilityReportedValue("Assay", "92.0", "%", "95-105", nameof(ResultStatus.OutOfSpecification), 92.0m)], null),
                    new StabilityResultCell(12, 3, StabilityPullStatus.Pulled, 103, 7, null, null, false,
                        [new StabilityReportedValue("Assay", "98.0", "%", "95-105", null, 98.0m)], null)
                ])
            ]);

        var trendPoints = StabilityResultsService.TrendPoints([grid]).Select(x => x.Point).ToList();
        Assert.Equal([nameof(ResultStatus.WithinLimits), nameof(ResultStatus.OutOfSpecification), null],
            trendPoints.Select(p => p.ResultStatus));

        var protocol = new StabilityProtocolResponse(
            1, "STAB-1", "Study", 1, 1, StabilityStudyType.LongTerm, "Test", StabilityProtocolStatus.Completed,
            null, null, null, null, null, null, null, 1);
        var detail = new StabilityProtocolDetail(protocol, [], [], [], [], [], [], [], [], []);
        var snapshot = new StabilityReportSnapshot(detail, [grid], [], [], [], []);
        var json = System.Text.Json.JsonSerializer.Serialize(snapshot);
        var frozen = System.Text.Json.JsonSerializer.Deserialize<StabilityReportSnapshot>(json)!;
        var frozenPoints = frozen.Trends["ASSAY"].Points;

        Assert.Equal([nameof(ResultStatus.WithinLimits), nameof(ResultStatus.OutOfSpecification), null],
            frozenPoints.Select(p => p.ResultStatus));
    }
}
