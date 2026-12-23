using MicroLIMS.Application.Services;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using MicroLIMS.Tests.UnitTests;
using MicroLIMS.Tests.WorkflowTests;
using Microsoft.EntityFrameworkCore;
using Xunit;
using static MicroLIMS.Tests.IntegrationTests.EvidencePhotoRequirementPostgresTests;
using static MicroLIMS.Tests.IntegrationTests.SopRevisionCapturePointsPostgresTests;

namespace MicroLIMS.Tests.IntegrationTests;

// G79 fix round 1: the batch record methods, the stage 2 start, closing a window, a non-final count result and the
// result matrix are refused on a closed test (Voided, Cancelled, Approved, Rejected). Each case first shows that the
// same step is accepted once the test is open again, so a refusal can only come from the status.
[Collection("PostgresDatabaseCollection")]
public sealed class ClosedTestBatchStepPostgresTests(PostgresTestFixture fixture, Xunit.Abstractions.ITestOutputHelper output)
{
    private static readonly ApprovalStatus[] Closed =
        [ApprovalStatus.Voided, ApprovalStatus.Cancelled, ApprovalStatus.Approved, ApprovalStatus.Rejected];
    private readonly EvidencePhotoRequirementPostgresTests _env = new(fixture);
    private readonly SopRevisionCapturePointsPostgresTests _seed = new(fixture);
    private readonly IncubationStartRacePostgresTests _race = new(fixture, output);

    private int User => fixture.SeededUserId;

    // ------------------------------------------------------------------ batch record methods

    [PostgresFact]
    [Trait("Requirement", "FS-MIC-008")]
    public async Task Recording_batch_results_of_an_environmental_count_is_refused()
    {
        var env = await EnvAsync();
        await ClosedThenOpenAsync(env.EmCountOrderId,
            () => _env.RunWorkflow(w => w.RecordBatchResultsAsync(env.EmCountOrderId, [new BatchLocationReadings(env.EmCountLocId, [5m])], env.ActorId)));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MIC-008")]
    public async Task Recording_water_batch_readings_is_refused()
    {
        var env = await EnvAsync();
        await ClosedThenOpenAsync(env.WaterBatchOrderId,
            () => _env.RunWorkflow(w => w.RecordWaterBatchReadingsAsync(env.WaterBatchOrderId, [new WaterBatchLocationReadings(env.WaterBatchLocId, [3m])], env.ActorId)));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MIC-010")]
    public async Task Recording_batch_pathogen_results_is_refused()
    {
        var env = await EnvAsync();
        await ClosedThenOpenAsync(env.BatchPathogenOrderId,
            () => _env.RunWorkflow(w => w.RecordBatchPathogenResultsAsync(env.BatchPathogenOrderId, [new BatchLocationObservation(env.BatchPathogenLocId, false)], env.ActorId)));
    }

    // ------------------------------------------------------------------ result matrix of the session

    // One closed test in the request refuses the whole request: the open test is left as it was.
    [PostgresFact]
    [Trait("Requirement", "FS-PAT-006")]
    public async Task A_matrix_request_that_includes_a_closed_test_is_refused_as_a_whole()
    {
        var env = await EnvAsync();
        await NoPhotoRequiredAsync(env.SessionPathogenOrderId);
        await NoPhotoRequiredAsync(env.SessionMatrixOrderId);
        Task Save() => _env.RunSession(s => s.SaveResultMatrixAsync(env.SessionSampleId, new([
            new(env.SessionMatrixLocId, env.SessionMatrixCode, "5", "5 CFU", 5m, "Quantitative"),
            new(env.SessionPathogenLocId, env.SessionPathogenCode, "NOT_DETECTED", "Not Detected (-)", null, "Qualitative")]), env.ActorId));

        foreach (var status in Closed)
        {
            await SetStatusAsync(env.SessionPathogenOrderId, status);
            var openBefore = await SnapshotAsync(env.SessionMatrixOrderId);
            var closedBefore = await SnapshotAsync(env.SessionPathogenOrderId);
            var error = await Assert.ThrowsAsync<BusinessRuleException>(Save);
            Assert.Equal(MessageCodes.TestWorkflowLockedByStatus, error.Code);
            Assert.Equal(openBefore, await SnapshotAsync(env.SessionMatrixOrderId));
            Assert.Equal(closedBefore, await SnapshotAsync(env.SessionPathogenOrderId));
        }

        await SetStatusAsync(env.SessionPathogenOrderId, ApprovalStatus.Pending);
        await Save();
        await using var check = fixture.CreateDbContext();
        Assert.NotNull((await check.SampleLocations.AsNoTracking().SingleAsync(l => l.Id == env.SessionMatrixLocId)).CFUResult);
    }

    // ------------------------------------------------------------------ count steps

    [PostgresFact]
    [Trait("Requirement", "FS-MIC-004")]
    public async Task Starting_stage_2_is_refused()
    {
        foreach (var status in Closed)
        {
            var (order, _, incubator) = await StartedTransferAsync();
            await SetStatusAsync(order, status);
            await RefusedAsync(order, status, async () =>
            {
                await using var act = Act();
                await TestServiceFactory.TestWorkflow(act).StartStage2IncubationAsync(order, "Transfer count", incubator, User);
            });
        }

        var (open, _, openIncubator) = await StartedTransferAsync();
        await using var db = Act();
        await TestServiceFactory.TestWorkflow(db).StartStage2IncubationAsync(open, "Transfer count", openIncubator, User);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MIC-009")]
    public async Task Closing_a_window_that_is_not_the_last_is_refused()
    {
        foreach (var status in Closed)
        {
            var s = await TwoStepCountAsync(started: true);
            await SetStatusAsync(s.Count.OrderId, status);
            await RefusedAsync(s.Count.OrderId, status, async () =>
            {
                await using var act = Act();
                await TestServiceFactory.TestWorkflow(act).CloseCurrentIncubationWindowAsync(s.Count.OrderId, User);
            });
        }

        var open = await TwoStepCountAsync(started: true);
        await using var db = Act();
        await TestServiceFactory.TestWorkflow(db).CloseCurrentIncubationWindowAsync(open.Count.OrderId, User);
        await using var check = fixture.CreateDbContext();
        Assert.NotNull((await check.Incubations.AsNoTracking().SingleAsync(i => i.TestOrderId == open.Count.OrderId)).CompletedAt);
    }

    // A count result that is not on the last step never moves the order, so only the explicit check refuses it.
    [PostgresFact]
    [Trait("Requirement", "FS-MIC-005")]
    public async Task Recording_a_count_result_that_is_not_the_last_step_is_refused()
    {
        foreach (var status in Closed)
        {
            var s = await TwoStepCountAsync(started: true);
            await SetStatusAsync(s.Count.OrderId, status);
            await RefusedAsync(s.Count.OrderId, status, async () =>
            {
                await using var act = Act();
                await TestServiceFactory.TestWorkflow(act).RecordResultAsync(s.Count.OrderId, s.Count.StepName, new CountTestPayload(["12", "14"], 1), User);
            });
        }

        var open = await TwoStepCountAsync(started: true);
        await using var db = Act();
        var result = await TestServiceFactory.TestWorkflow(db).RecordResultAsync(open.Count.OrderId, open.Count.StepName, new CountTestPayload(["12", "14"], 1), User);
        Assert.False(result.AllStepsComplete);
    }

    // ------------------------------------------------------------------ waiting on a void (fix round 1)

    [PostgresFact]
    [Trait("Requirement", "FS-MIC-009")]
    public async Task Closing_a_window_waiting_on_a_void_is_refused_and_writes_nothing()
    {
        var s = await TwoStepCountAsync(started: true);
        var before = await SnapshotAsync(s.Count.OrderId);
        await using var act = Act();
        var error = await ClosedTestRace.RefusedWhileVoidingAsync(fixture, s.Count.OrderId, act,
            () => TestServiceFactory.TestWorkflow(act).CloseCurrentIncubationWindowAsync(s.Count.OrderId, User));
        Assert.Equal(MessageCodes.TestWorkflowLockedByStatus, error.Code);
        Assert.Equal(AsVoided(before), await SnapshotAsync(s.Count.OrderId));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MIC-009")]
    public async Task Overriding_the_minimum_duration_waiting_on_a_void_is_refused_and_writes_nothing()
    {
        var s = await TwoStepCountAsync(started: true);
        var before = await SnapshotAsync(s.Count.OrderId);
        await using var act = Act();
        var error = await ClosedTestRace.RefusedWhileVoidingAsync(fixture, s.Count.OrderId, act,
            () => TestServiceFactory.TestWorkflow(act).OverrideMinimumDurationAsync(s.Count.OrderId, User));
        Assert.Equal(MessageCodes.TestWorkflowLockedByStatus, error.Code);
        Assert.Equal(AsVoided(before), await SnapshotAsync(s.Count.OrderId));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MIC-005")]
    public async Task Recording_a_count_result_waiting_on_a_void_is_refused_and_writes_nothing()
    {
        var s = await TwoStepCountAsync(started: true);
        var before = await SnapshotAsync(s.Count.OrderId);
        await using var act = Act();
        var error = await ClosedTestRace.RefusedWhileVoidingAsync(fixture, s.Count.OrderId, act,
            () => TestServiceFactory.TestWorkflow(act).RecordResultAsync(s.Count.OrderId, s.Count.StepName, new CountTestPayload(["12", "14"], 1), User));
        Assert.Equal(MessageCodes.TestWorkflowLockedByStatus, error.Code);
        Assert.Equal(AsVoided(before), await SnapshotAsync(s.Count.OrderId));
    }

    private static string AsVoided(string snapshot) => ApprovalStatus.Voided + snapshot[snapshot.IndexOf('|')..];

    // ------------------------------------------------------------------ helpers

    private Task<RecordersEnvironment> EnvAsync() => _env.SeedRecordersEnvironmentAsync();

    // Closed first (each refused, nothing written), then the same step on the same test once it is open again.
    private async Task ClosedThenOpenAsync(int orderId, Func<Task> step)
    {
        await NoPhotoRequiredAsync(orderId);
        foreach (var status in Closed)
        {
            await SetStatusAsync(orderId, status);
            await RefusedAsync(orderId, status, step);
        }

        await SetStatusAsync(orderId, ApprovalStatus.Pending);
        var before = await SnapshotAsync(orderId);
        await step();
        Assert.NotEqual(before, await SnapshotAsync(orderId));
    }

    // The seed asks for a photo at every reading; that rule is not under test here.
    private async Task NoPhotoRequiredAsync(int orderId)
    {
        await using var db = fixture.CreateDbContext();
        var code = await db.TestOrders.AsNoTracking().Where(o => o.Id == orderId).Select(o => o.TestCode).SingleAsync();
        await db.TestWorkflowSteps.Where(s => s.TestDefinition!.Code == code).ExecuteUpdateAsync(set => set.SetProperty(s => s.PhotoRequired, false));
    }

    private async Task SetStatusAsync(int orderId, ApprovalStatus status)
    {
        await using var db = fixture.CreateDbContext();
        await db.TestOrders.Where(o => o.Id == orderId).ExecuteUpdateAsync(set => set.SetProperty(o => o.Status, status));
    }

    private async Task RefusedAsync(int orderId, ApprovalStatus status, Func<Task> step)
    {
        var before = await SnapshotAsync(orderId);
        var error = await Assert.ThrowsAsync<BusinessRuleException>(step);
        Assert.Equal(MessageCodes.TestWorkflowLockedByStatus, error.Code);
        Assert.Equal(status.ToString(), error.Parameters!["status"]);
        Assert.Equal(before, await SnapshotAsync(orderId));
    }

    private MicroLimsDbContext Act()
    {
        var db = fixture.CreateDbContext();
        db.CurrentUserId = User;
        return db;
    }

    // A transfer step with its first incubation running and its minimum duration overridden.
    private async Task<(int OrderId, int MediaId, int IncubatorId)> StartedTransferAsync()
    {
        var (orderId, mediaId, incubatorId) = await _race.SeedTransferOrderAsync();
        await using var arrange = Act();
        await TestServiceFactory.TestWorkflow(arrange).SelectMediaAsync(orderId, "Transfer count", mediaId, incubatorId, User);
        var stage1 = await arrange.Incubations.SingleAsync(i => i.TestOrderId == orderId);
        stage1.MinimumDurationOverriddenByUserId = User;
        stage1.MinimumDurationOverriddenAt = DateTime.UtcNow;
        await arrange.SaveChangesAsync();
        return (orderId, mediaId, incubatorId);
    }

    private sealed record TwoStep(Ctx Ctx, Count Count);

    // A count test whose first step is not the last: its result closes only that window.
    private async Task<TwoStep> TwoStepCountAsync(bool started)
    {
        // Its own laboratory: other classes switch the competency gate on for the shared one.
        var ctx = await _seed.WithOwnSectionAsync(await _seed.NewScenarioAsync());
        var count = await _seed.AddCountOrderAsync(ctx);
        await using (var db = fixture.CreateDbContext())
        {
            var step = await db.TestWorkflowSteps.SingleAsync(s => s.TestDefinition!.Code == db.TestOrders.Where(o => o.Id == count.OrderId).Select(o => o.TestCode).First());
            step.IsFinalStep = false;
            db.TestWorkflowSteps.Add(new MicroLIMS.Domain.Entities.TestWorkflowStep
            {
                TestDefinitionId = step.TestDefinitionId, StepOrder = 2, StepName = "CountSecond", StepType = StepType.PlateCount, IsFinalStep = true,
            });
            await db.SaveChangesAsync();
        }
        if (started)
        {
            await using var act = Act();
            await TestServiceFactory.TestWorkflow(act).SelectMediaAsync(count.OrderId, count.StepName, count.MediaId, count.IncubatorId, User);
            await using var clock = fixture.CreateDbContext();
            await IncubationTestClock.ElapseOpenIncubationsAsync(clock, count.OrderId);
        }
        return new TwoStep(ctx, count);
    }

    // Everything a step could write for the test, including the audit rows.
    private async Task<string> SnapshotAsync(int orderId)
    {
        await using var db = fixture.CreateDbContext();
        var order = await db.TestOrders.AsNoTracking().SingleAsync(o => o.Id == orderId);
        var incubations = await db.Incubations.AsNoTracking().Where(i => i.TestOrderId == orderId).OrderBy(i => i.Id)
            .Select(i => $"{i.Id}:{i.CompletedAt}:{i.StageNumber}:{i.MinimumDurationOverriddenByUserId}").ToListAsync();
        var locations = await db.SampleLocations.AsNoTracking().Where(l => l.TestOrderId == orderId).OrderBy(l => l.Id)
            .Select(l => $"{l.Id}:{l.Status}:{l.CFUResult}:{l.CalculatedResult}:{l.EnteredAt}").ToListAsync();
        var readings = await db.CountTestReadings.AsNoTracking().CountAsync(r => r.TestOrderId == orderId);
        var results = await db.Results.AsNoTracking().CountAsync(r => r.TestOrderId == orderId);
        var records = await db.ResultRecords.AsNoTracking().CountAsync(r => r.TestOrderId == orderId);
        var histories = await db.WorkflowHistories.AsNoTracking().CountAsync(h => h.TestOrderId == orderId);
        var audits = await db.AuditLogs.AsNoTracking().CountAsync();
        return string.Join('|', order.Status, order.CurrentStep, order.SopCaptureStatus, string.Join(',', incubations),
            string.Join(',', locations), readings, results, records, histories, audits);
    }
}
