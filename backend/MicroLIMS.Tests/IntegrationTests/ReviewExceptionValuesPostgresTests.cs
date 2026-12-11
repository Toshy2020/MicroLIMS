using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services.ReviewExceptions;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
[Trait("URS", "URS-REV-014")]
[Trait("Requirement", "FS-REV-012")]
public class ReviewExceptionValuesPostgresTests(PostgresTestFixture fixture)
{
    private static async Task<IReadOnlyList<ReviewException>> ComputeAsync(PostgresTestFixture fixture, ReviewExceptionScenario s)
    {
        await using var actDb = fixture.CreateDbContext();
        return await ReviewExceptionScenario.CreateService(actDb).ComputeAsync(s.SampleId, s.SectionId);
    }

    [PostgresFact]
    public async Task Earlier_entry_replaced_comes_from_each_inactive_or_invalidated_row()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var readingOrder = await s.AddOrderAsync();
        var inactiveReading = await s.AddReadingAsync(readingOrder, ResultStatus.WithinLimits, active: false, reported: "5");
        await s.AddReadingAsync(readingOrder, ResultStatus.WithinLimits, active: true, reported: "7");

        var analysisOrder = await s.AddOrderAsync();
        var inactiveAnalysis = await s.AddAnalysisAsync(analysisOrder, ResultStatus.WithinLimits, display: "98.1", analysisActive: false, parameterActive: true, parameterName: "Assay");

        var parameterOrder = await s.AddOrderAsync();
        var inactiveParameter = await s.AddAnalysisAsync(parameterOrder, ResultStatus.WithinLimits, display: "1.2", analysisActive: true, parameterActive: false, parameterName: "Water");

        // A returned analysis test: the analysis and its parameter results are all inactive. One entry, the analysis.
        var returnedOrder = await s.AddOrderAsync();
        var returnedAnalysis = await s.AddAnalysisAsync(returnedOrder, ResultStatus.WithinLimits, display: "99.0", analysisActive: false, parameterActive: false, parameterName: "Assay");

        var resultOrder = await s.AddOrderAsync();
        var invalidated = await s.AddResultAsync(resultOrder, "Absent", invalidatedAt: ReviewExceptionScenario.Now.AddHours(-1), invalidationReason: "Session reset: wrong plate");
        await s.AddResultAsync(resultOrder, "Present");

        var exceptions = await ComputeAsync(fixture, s);

        Assert.All(exceptions, e => Assert.Equal(ReviewExceptionKind.EarlierEntryReplaced, e.Kind));
        Assert.All(exceptions, e => Assert.Equal(ReviewExceptionGroup.Values, e.Group));
        Assert.Equal(
            [$"countTestReading:{inactiveReading}", $"testAnalysis:{inactiveAnalysis.AnalysisId}",
             $"parameterResult:{inactiveParameter.ParameterResultId}", $"testAnalysis:{returnedAnalysis.AnalysisId}", $"result:{invalidated}"],
            exceptions.OrderBy(e => e.TestOrderId).Select(e => e.EvidenceRef));

        var reading = exceptions.Single(e => e.TestOrderId == readingOrder);
        Assert.Equal("5", reading.Details["earlierValue"]);
        Assert.Equal(s.AnalystName, reading.Details["enteredBy"]);
        Assert.Equal("CountTestReading", reading.Details["table"]);
        Assert.Equal(ReviewExceptionScenario.Now.AddHours(-2).ToString("o"), reading.Details["enteredAtUtc"]);
        Assert.False(reading.Details.ContainsKey("reason"));

        Assert.Contains("98.1", exceptions.Single(e => e.TestOrderId == analysisOrder).Details["earlierValue"]);
        var parameter = exceptions.Single(e => e.TestOrderId == parameterOrder);
        Assert.Equal("1.2 %", parameter.Details["earlierValue"]);
        Assert.Equal("Water", parameter.Details["parameter"]);

        var result = exceptions.Single(e => e.TestOrderId == resultOrder);
        Assert.Equal("Absent", result.Details["earlierValue"]);
        Assert.Equal("Session reset: wrong plate", result.Details["reason"]);
        Assert.Equal(s.ReviewerName, result.Details["replacedBy"]);
        Assert.Equal(ReviewExceptionScenario.Now.AddHours(-1).ToString("o"), result.Details["replacedAtUtc"]);
        Assert.Equal(await TestCodeAsync(readingOrder), reading.TestCode);
    }

    [PostgresFact]
    public async Task Active_entries_give_no_replaced_exception()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        await s.AddReadingAsync(order, ResultStatus.WithinLimits, active: true);
        await s.AddAnalysisAsync(order, ResultStatus.WithinLimits, analysisActive: true, parameterActive: true);
        await s.AddResultAsync(order, "Absent");

        Assert.Empty(await ComputeAsync(fixture, s));
    }

    [PostgresFact]
    public async Task Reasoned_audit_entry_comes_from_audit_rows_with_a_reason_on_the_order()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        var otherOrderOnSample = await s.AddOrderAsync();
        var anotherSampleOrder = await s.AddOrderOnAnotherSampleAsync();

        var reasoned = await s.AddAuditAsync(order, "Plate recounted after recheck", entity: "CountTestReading", action: "Update");
        await s.AddAuditAsync(order, "   ");
        await s.AddAuditAsync(order, null);
        await s.AddAuditAsync(anotherSampleOrder, "Reason on another sample's order");
        await s.AddAuditAsync(null, "Reason on no order at all");
        // Routine instrument provenance carries a reason on every adopted or typed value; a typed value
        // on a connected field is its own kind (lane 24), so these rows are not reasoned audit entries.
        await s.AddAuditAsync(order, "Entered manually", entity: "ParameterResult", action: "Insert",
            actionCode: MicroLIMS.Application.Services.Instruments.InstrumentResultProvenanceHelper.ActionCode);

        var exceptions = await ComputeAsync(fixture, s);

        var only = Assert.Single(exceptions);
        Assert.Equal(ReviewExceptionKind.ReasonedAuditEntry, only.Kind);
        Assert.Equal(order, only.TestOrderId);
        Assert.NotEqual(otherOrderOnSample, only.TestOrderId);
        Assert.Equal($"auditLog:{reasoned}", only.EvidenceRef);
        Assert.Equal("Plate recounted after recheck", only.Details["reason"]);
        Assert.Equal("CountTestReading", only.Details["entity"]);
        Assert.Equal("Update", only.Details["action"]);
        Assert.Equal(s.AnalystName, only.Details["user"]);
        Assert.Equal(ReviewExceptionScenario.Now.AddHours(-1).ToString("o"), only.Details["timeUtc"]);
        Assert.Contains("Plate recounted after recheck", only.Summary);
    }

    [PostgresFact]
    public async Task Earlier_entry_key_changes_when_the_row_changes_and_not_when_recomputed()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        var first = await s.AddReadingAsync(order, ResultStatus.WithinLimits, active: false, reported: "5");

        var before = Assert.Single(await ComputeAsync(fixture, s));
        var again = Assert.Single(await ComputeAsync(fixture, s));
        var second = await s.AddReadingAsync(order, ResultStatus.WithinLimits, active: false, reported: "6");
        var after = await ComputeAsync(fixture, s);

        Assert.Equal(before.Key, again.Key);
        Assert.Equal(2, after.Count);
        Assert.Contains(after, e => e.Key == before.Key);
        Assert.Contains(after, e => e.EvidenceRef == $"countTestReading:{second}" && e.Key != before.Key);
        Assert.Equal($"countTestReading:{first}", before.EvidenceRef);
    }

    private async Task<string> TestCodeAsync(int orderId)
    {
        await using var assertDb = fixture.CreateDbContext();
        return await assertDb.TestOrders.AsNoTracking().Where(o => o.Id == orderId).Select(o => o.TestCode).SingleAsync();
    }
}
