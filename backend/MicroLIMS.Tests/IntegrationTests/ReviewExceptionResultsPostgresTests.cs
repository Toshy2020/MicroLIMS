using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Application.Services.ReviewExceptions;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
[Trait("URS", "URS-REV-014")]
[Trait("Requirement", "FS-REV-012")]
public class ReviewExceptionResultsPostgresTests(PostgresTestFixture fixture)
{
    // The Results and history group only, unless the whole list is wanted.
    private async Task<IReadOnlyList<ReviewException>> ComputeAsync(ReviewExceptionScenario s, bool wholeList = false)
    {
        await using var actDb = fixture.CreateDbContext();
        var all = await ReviewExceptionScenario.CreateService(actDb).ComputeAsync(s.SampleId, s.SectionId);
        return wholeList ? all : all.Where(e => e.Group == ReviewExceptionGroup.ResultsHistory).ToList();
    }

    [PostgresFact]
    public async Task Each_status_gives_its_kind_and_passing_statuses_give_none()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var expected = new Dictionary<ResultStatus, ReviewExceptionKind?>
        {
            [ResultStatus.AlertLimitExceeded] = ReviewExceptionKind.AlertLimitExceeded,
            [ResultStatus.ActionLimitExceeded] = ReviewExceptionKind.ActionLimitExceeded,
            [ResultStatus.OutOfSpecification] = ReviewExceptionKind.OutOfSpecification,
            [ResultStatus.Detected] = ReviewExceptionKind.Detected,
            [ResultStatus.LimitsNotConfigured] = ReviewExceptionKind.NoSpecification,
            [ResultStatus.WithinLimits] = null,
            [ResultStatus.Absent] = null,
            [ResultStatus.NotDetected] = null
        };
        var orders = new Dictionary<ResultStatus, (int Order, int Reading)>();
        foreach (var status in expected.Keys)
        {
            var order = await s.AddOrderAsync();
            orders[status] = (order, await s.AddReadingAsync(order, status, alert: "10", action: "20", spec: "30"));
        }

        var exceptions = await ComputeAsync(s);

        foreach (var (status, kind) in expected)
        {
            var (order, reading) = orders[status];
            var forOrder = exceptions.Where(e => e.TestOrderId == order).ToList();
            if (kind is null)
            {
                Assert.Empty(forOrder);
                continue;
            }
            var e = Assert.Single(forOrder);
            Assert.Equal(kind, e.Kind);
            Assert.Equal(ReviewExceptionGroup.ResultsHistory, e.Group);
            Assert.Equal(status.ToString(), e.Details["status"]);
            Assert.Equal(status.ToString(), e.Details["level"]);
            Assert.Equal("CountTestReading", e.Details["table"]);
            Assert.Equal(reading.ToString(), e.Details["rowId"]);
            Assert.Equal("11", e.Details["value"]);
            Assert.Equal("10", e.Details["alertLimit"]);
            Assert.Equal("20", e.Details["actionLimit"]);
            Assert.Equal("30", e.Details["specLimit"]);
            Assert.Equal($"countTestReading:{reading}", e.EvidenceRef);
        }
    }

    [PostgresFact]
    public async Task Parameter_location_and_qualitative_rows_each_carry_their_own_id()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);

        var parameterOrder = await s.AddOrderAsync();
        var parameter = await s.AddAnalysisAsync(parameterOrder, ResultStatus.OutOfSpecification, display: "91.0");
        await s.AddAnalysisAsync(parameterOrder, ResultStatus.OutOfSpecification, display: "90.0", analysisActive: false, parameterActive: false);

        var locationOrder = await s.AddOrderAsync();
        var alertLocation = await s.AddLocationAsync(locationOrder, ResultStatus.AlertLimitExceeded, reported: "12", alert: "10", action: "50");
        await s.AddLocationAsync(locationOrder, ResultStatus.WithinLimits);

        var detectedResultOrder = await s.AddOrderAsync();
        var detectedResult = await s.AddResultAsync(detectedResultOrder, "Detected");
        var notDetectedOrder = await s.AddOrderAsync();
        await s.AddResultAsync(notDetectedOrder, "Not Detected");
        var interpretedOosOrder = await s.AddOrderAsync();
        var interpretedOos = await s.AddResultAsync(interpretedOosOrder, "x", interpreted: "OutOfSpecification");

        var growthOrder = await s.AddOrderAsync();
        await s.AddObservationAsync(growthOrder, GrowthObservation.NoGrowth);
        var conforming = await s.AddObservationAsync(growthOrder, GrowthObservation.GrowthConforming);
        var noGrowthOrder = await s.AddOrderAsync();
        await s.AddObservationAsync(noGrowthOrder, GrowthObservation.GrowthNonConforming);

        var biochemicalOrder = await s.AddOrderAsync();
        var biochemical = await s.AddBiochemicalAsync(biochemicalOrder, organismDetected: true);
        var biochemicalNegativeOrder = await s.AddOrderAsync();
        await s.AddBiochemicalAsync(biochemicalNegativeOrder, organismDetected: false);

        var exceptions = await ComputeAsync(s);

        var p = Assert.Single(exceptions, e => e.TestOrderId == parameterOrder);
        Assert.Equal(ReviewExceptionKind.OutOfSpecification, p.Kind);
        Assert.Equal($"parameterResult:{parameter.ParameterResultId}", p.EvidenceRef);
        Assert.Equal("91.0", p.Details["value"]);
        Assert.Equal("%", p.Details["unit"]);
        Assert.Equal("98-102", p.Details["specLimit"]);

        var l = Assert.Single(exceptions, e => e.TestOrderId == locationOrder);
        Assert.Equal(ReviewExceptionKind.AlertLimitExceeded, l.Kind);
        Assert.Equal($"sampleLocation:{alertLocation}", l.EvidenceRef);
        Assert.Equal("CFU", l.Details["unit"]);
        Assert.Equal("10", l.Details["alertLimit"]);

        Assert.Equal(($"result:{detectedResult}", ReviewExceptionKind.Detected),
            Pair(Assert.Single(exceptions, e => e.TestOrderId == detectedResultOrder)));
        Assert.Empty(exceptions.Where(e => e.TestOrderId == notDetectedOrder));
        Assert.Equal(($"result:{interpretedOos}", ReviewExceptionKind.OutOfSpecification),
            Pair(Assert.Single(exceptions, e => e.TestOrderId == interpretedOosOrder)));
        Assert.Equal(($"pathogenObservation:{conforming}", ReviewExceptionKind.Detected),
            Pair(Assert.Single(exceptions, e => e.TestOrderId == growthOrder)));
        Assert.Empty(exceptions.Where(e => e.TestOrderId == noGrowthOrder));
        Assert.Equal(($"workflowStepResult:{biochemical}", ReviewExceptionKind.Detected),
            Pair(Assert.Single(exceptions, e => e.TestOrderId == biochemicalOrder)));
        Assert.Empty(exceptions.Where(e => e.TestOrderId == biochemicalNegativeOrder));
    }

    private static (string? EvidenceRef, ReviewExceptionKind Kind) Pair(ReviewException e) => (e.EvidenceRef, e.Kind);

    [PostgresFact]
    public async Task Superseded_orders_excluded()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var current = await s.AddOrderAsync();
        await s.AddReadingAsync(current, ResultStatus.WithinLimits);
        var superseded = await s.AddOrderAsync(superseded: true);
        await s.AddReadingAsync(superseded, ResultStatus.OutOfSpecification);
        await s.AddReadingAsync(superseded, ResultStatus.WithinLimits, active: false);
        await s.AddAuditAsync(superseded, "Reason on a superseded order");
        var ret = await s.AddReturnAsync(superseded, "Recount the plates");

        var exceptions = await ComputeAsync(s, wholeList: true);

        var only = Assert.Single(exceptions);
        Assert.Equal(ReviewExceptionKind.ReturnedToAnalyst, only.Kind);
        Assert.Equal(superseded, only.TestOrderId);
        Assert.Equal($"testReturnEvent:{ret}", only.EvidenceRef);
    }

    [PostgresFact]
    public async Task Returned_to_analyst_lists_each_event_with_reviewer_analyst_time_and_reason()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        await s.AddReadingAsync(order, ResultStatus.WithinLimits);
        var first = await s.AddReturnAsync(order, "Recount the plates", ReviewExceptionScenario.Now.AddHours(-5));
        var second = await s.AddReturnAsync(order, null, ReviewExceptionScenario.Now.AddHours(-3));

        var exceptions = (await ComputeAsync(s)).Where(e => e.Kind == ReviewExceptionKind.ReturnedToAnalyst).ToList();

        Assert.Equal(2, exceptions.Count);
        var a = exceptions.Single(e => e.EvidenceRef == $"testReturnEvent:{first}");
        Assert.Equal(s.ReviewerName, a.Details["reviewer"]);
        Assert.Equal(s.AnalystName, a.Details["analyst"]);
        Assert.Equal("Recount the plates", a.Details["reason"]);
        Assert.Equal(ReviewExceptionScenario.Now.AddHours(-5).ToString("o"), a.Details["timeUtc"]);
        var b = exceptions.Single(e => e.EvidenceRef == $"testReturnEvent:{second}");
        Assert.False(b.Details.ContainsKey("reason"));
        Assert.NotEqual(a.Key, b.Key);
    }

    [PostgresFact]
    public async Task Investigation_number_is_shown_when_linked()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        var linkedLocation = await s.AddLocationAsync(order, ResultStatus.OutOfSpecification, reported: "99");
        var unlinkedLocation = await s.AddLocationAsync(order, ResultStatus.ActionLimitExceeded, reported: "60");
        var invalidatedLocation = await s.AddLocationAsync(order, ResultStatus.AlertLimitExceeded, reported: "30");
        var link = await s.AddInvestigationLinkAsync(order, linkedLocation);
        await s.AddInvestigationLinkAsync(order, invalidatedLocation, invalidated: true);

        var exceptions = await ComputeAsync(s);

        Assert.Equal(3, exceptions.Count);
        var linked = exceptions.Single(e => e.Details["rowId"] == linkedLocation.ToString());
        Assert.Equal(link.Number, linked.Details["oosInvestigation"]);
        Assert.Equal($"oosInvestigation:{link.Id}", linked.EvidenceRef);
        Assert.Contains(link.Number, linked.Summary);
        var unlinked = exceptions.Single(e => e.Details["rowId"] == unlinkedLocation.ToString());
        Assert.False(unlinked.Details.ContainsKey("oosInvestigation"));
        Assert.Equal($"sampleLocation:{unlinkedLocation}", unlinked.EvidenceRef);
        var invalidated = exceptions.Single(e => e.Details["rowId"] == invalidatedLocation.ToString());
        Assert.False(invalidated.Details.ContainsKey("oosInvestigation"));
    }

    [PostgresFact]
    public async Task Results_source_agrees_with_oos_opening_rule()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var oosReading = await s.AddOrderAsync();
        await s.AddReadingAsync(oosReading, ResultStatus.OutOfSpecification);
        var detectedReading = await s.AddOrderAsync();
        await s.AddReadingAsync(detectedReading, ResultStatus.Detected);
        var actionReading = await s.AddOrderAsync();
        await s.AddReadingAsync(actionReading, ResultStatus.ActionLimitExceeded);
        var alertReading = await s.AddOrderAsync();
        await s.AddReadingAsync(alertReading, ResultStatus.AlertLimitExceeded);
        var within = await s.AddOrderAsync();
        await s.AddReadingAsync(within, ResultStatus.WithinLimits);
        var noSpec = await s.AddOrderAsync();
        await s.AddReadingAsync(noSpec, ResultStatus.LimitsNotConfigured);
        var parameterOos = await s.AddOrderAsync();
        await s.AddAnalysisAsync(parameterOos, ResultStatus.OutOfSpecification);
        var mixedLocations = await s.AddOrderAsync();
        await s.AddLocationAsync(mixedLocations, ResultStatus.OutOfSpecification);
        await s.AddLocationAsync(mixedLocations, ResultStatus.AlertLimitExceeded);
        var alertLocations = await s.AddOrderAsync();
        await s.AddLocationAsync(alertLocations, ResultStatus.AlertLimitExceeded);
        await s.AddLocationAsync(alertLocations, ResultStatus.WithinLimits);
        var detectedResult = await s.AddOrderAsync();
        await s.AddResultAsync(detectedResult, "Detected");
        var interpretedOos = await s.AddOrderAsync();
        await s.AddResultAsync(interpretedOos, "x", interpreted: "OutOfSpecification");
        var growth = await s.AddOrderAsync();
        await s.AddObservationAsync(growth, GrowthObservation.GrowthConforming);
        var biochemical = await s.AddOrderAsync();
        await s.AddBiochemicalAsync(biochemical, organismDetected: true);
        var notDetected = await s.AddOrderAsync();
        await s.AddResultAsync(notDetected, "Not Detected");
        var all = new[]
        {
            oosReading, detectedReading, actionReading, alertReading, within, noSpec, parameterOos, mixedLocations,
            alertLocations, detectedResult, interpretedOos, growth, biochemical, notDetected
        };

        var exceptions = await ComputeAsync(s);
        await using var ruleDb = fixture.CreateDbContext();
        var (failing, excursions) = await new OosOpeningRule(ruleDb).ReadReviewOutcomesAsync(all);

        var failingKinds = new[] { ReviewExceptionKind.OutOfSpecification, ReviewExceptionKind.Detected };
        var excursionKinds = new[] { ReviewExceptionKind.AlertLimitExceeded, ReviewExceptionKind.ActionLimitExceeded };
        var failingOrders = exceptions.Where(e => failingKinds.Contains(e.Kind)).Select(e => e.TestOrderId).ToHashSet();
        var excursionOrders = exceptions.Where(e => excursionKinds.Contains(e.Kind)).Select(e => e.TestOrderId).ToHashSet();

        Assert.NotEmpty(failing);
        Assert.NotEmpty(excursions);
        Assert.Equal(failing.Keys.Order(), failingOrders.Order());
        // The rule lists an excursion only for an order that does not already fail; this list shows both.
        Assert.True(excursions.Keys.All(excursionOrders.Contains));
        Assert.Equal(excursions.Keys.Order(), excursionOrders.Except(failingOrders).Order());
        Assert.Contains(mixedLocations, failingOrders);
        Assert.Contains(mixedLocations, excursionOrders);
        Assert.DoesNotContain(mixedLocations, excursions.Keys);
    }
}
