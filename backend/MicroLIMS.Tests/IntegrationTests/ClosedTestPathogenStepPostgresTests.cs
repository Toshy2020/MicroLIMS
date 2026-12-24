using MicroLIMS.Application.Services;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Xunit;
using static MicroLIMS.Tests.IntegrationTests.IncubationStartRacePostgresTests;

namespace MicroLIMS.Tests.IntegrationTests;

// G79: voiding a sample or closing a laboratory's testing changes the test's status and leaves its workflow step
// (e.g. Incubating). No pathogen step may be recorded on such a test. Every case runs its step on an open test first,
// so a refusal can only come from the closed status.
[Collection("PostgresDatabaseCollection")]
[Trait("Requirement", "FS-PAT-013")]
public sealed class ClosedTestPathogenStepPostgresTests(PostgresTestFixture fixture, Xunit.Abstractions.ITestOutputHelper output)
{
    private static readonly ApprovalStatus[] Closed = [ApprovalStatus.Voided, ApprovalStatus.Cancelled];
    private readonly IncubationStartRacePostgresTests _chains = new(fixture, output);
    private readonly ConfirmatoryLocationsPostgresTests _locations = new(fixture, output);
    private readonly IdentificationPostgresSetup _identification = new(fixture);

    private int User => fixture.SeededUserId;

    // ------------------------------------------------------------------ steps of one test

    [PostgresFact]
    public Task Starting_an_enrichment_step_is_refused() => ChainStepAsync(Done.Nothing, null, StartBroth);

    [PostgresFact]
    public Task Reading_an_enrichment_step_is_refused() => ChainStepAsync(Done.Nothing, StartBroth,
        (c, engine) => engine.SubmitBrothAsync(c.OrderIds[0], c.BrothName, "Turbid", User));

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-009")]
    public Task Starting_selective_plating_is_refused() => ChainStepAsync(Done.SelectiveBroth, null, StartPlating);

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-009")]
    public Task Reading_selective_plating_is_refused() => ChainStepAsync(Done.SelectiveBroth, StartPlating,
        (c, engine) => engine.SubmitSelectivePlatingObservationAsync(c.OrderIds[0], "Selective Plating", GrowthObservation.GrowthConforming, null, User));

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-010")]
    public Task Starting_confirmatory_plating_is_refused() => ChainStepAsync(Done.SelectivePlating, null, StartConfirmatory);

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-010")]
    public Task Reading_confirmatory_plating_is_refused() => ChainStepAsync(Done.SelectivePlating, StartConfirmatory, ReadConfirmatory);

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-011")]
    public Task Choosing_biochemical_confirmation_is_refused() => ChainStepAsync(Done.SelectivePlating,
        async (c, engine) =>
        {
            await StartConfirmatory(c, engine);
            await ElapseAsync(c);
            // A fresh context: the first one still holds the incubation with its old times.
            await using var db = Act();
            await ReadConfirmatory(c, TestServiceFactory.TestWorkflow(db));
        },
        (c, engine) => engine.RecordAnalystDecisionAsync(c.OrderIds[0], AnalystDecision.ProceedToBiochemical, User));

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-011")]
    public async Task Recording_a_biochemical_step_that_is_not_the_last_is_refused()
    {
        foreach (var status in Closed)
        {
            var open = await _identification.SeedAsync(legacy: true, submitPlating: true, separateLocationOrder: true);
            await ConfirmIdentityAsync(open);
            await SubmitAsync(open);
            await using (var check = fixture.CreateDbContext())
            {
                Assert.True(await check.WorkflowStepResults.AsNoTracking().AnyAsync(r => r.TestOrderId == open.Order && r.StepType == StepType.BiochemicalTest));
                Assert.NotEqual(WorkflowStep.Ready, (await check.TestOrders.AsNoTracking().SingleAsync(o => o.Id == open.Order)).CurrentStep);
            }

            var s = await _identification.SeedAsync(legacy: true, submitPlating: true, separateLocationOrder: true);
            await ConfirmIdentityAsync(s);
            await CloseAsync(s.Order, status);
            await RefusedAsync(s.Order, status, () => SubmitAsync(s));
        }

        async Task SubmitAsync(IdentificationPostgresSetup.Scenario s)
        {
            await using var act = _identification.Act(s.Actor);
            await IdentificationPostgresSetup.Workflow(act).SubmitBiochemicalAsync(s.Order, "Biochemical 2", "Recorded observation", null, false, s.Actor);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-012")]
    public async Task Accepting_a_result_without_biochemical_confirmation_is_refused()
    {
        foreach (var status in Closed)
        {
            var open = await SubmittedAsDetectedAsync();
            await ApproveAsync(open);
            await using (var check = fixture.CreateDbContext())
                Assert.False((await check.WorkflowStepResults.AsNoTracking().SingleAsync(r => r.Id == open.Scenario.Plating)).RequiresBiochemical);

            var s = await SubmittedAsDetectedAsync();
            await CloseAsync(s.Scenario.Order, status);
            await RefusedAsync(s.Scenario.Order, status, () => ApproveAsync(s));
        }

        async Task<(IdentificationPostgresSetup.Scenario Scenario, int Reviewer)> SubmittedAsDetectedAsync()
        {
            var s = await _identification.SeedAsync(legacy: true, confirmatory: true, separateLocationOrder: true);
            await using (var act = _identification.Act(s.Actor))
                await IdentificationPostgresSetup.Workflow(act).SubmitConfirmatoryObservationsAsync(s.Order, "Plate A",
                    [new ConfirmatoryObservationInput(s.ConfirmatoryMaterial, GrowthObservation.GrowthConforming)], s.Actor);
            await ConfirmIdentityAsync(s);
            await using (var act = _identification.Act(s.Actor))
                await IdentificationPostgresSetup.Workflow(act).RecordAnalystDecisionAsync(s.Order, AnalystDecision.SubmitAsDetected, s.Actor);
            return (s, await _identification.AddActorAsync(s, RoleType.SectionHead));
        }

        async Task ApproveAsync((IdentificationPostgresSetup.Scenario Scenario, int Reviewer) s)
        {
            await using var act = _identification.Act(s.Reviewer);
            await IdentificationPostgresSetup.Workflow(act).RecordBiochemicalReviewDecisionAsync(s.Scenario.Plating, approve: true, "Accepted", s.Reviewer);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-002")]
    public async Task Starting_an_enrichment_step_on_a_test_replaced_by_a_retest_is_refused()
    {
        var c = await _chains.SeedChainAsync();
        await using (var db = fixture.CreateDbContext())
            await db.TestOrders.Where(o => o.Id == c.OrderIds[0]).ExecuteUpdateAsync(set => set.SetProperty(o => o.IsSuperseded, true));
        var before = await SnapshotAsync(c.OrderIds[0]);

        await using (var act = Act())
        {
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() => StartBroth(c, TestServiceFactory.TestWorkflow(act)));
            Assert.Equal(MessageCodes.TestReplacedByRetest, error.Code);
        }

        Assert.Equal(before, await SnapshotAsync(c.OrderIds[0]));
    }

    // ------------------------------------------------------------------ testing session of the sample

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-002")]
    public async Task A_shared_enrichment_start_leaves_a_closed_test_out_and_starts_the_open_one()
    {
        foreach (var status in Closed)
        {
            var c = await _chains.SeedChainAsync(orders: 2);
            await CloseAsync(c.OrderIds[0], status);
            var closedBefore = await SnapshotAsync(c.OrderIds[0], withAudits: false);

            await SharedStartAsync(c);

            Assert.Equal(closedBefore, await SnapshotAsync(c.OrderIds[0], withAudits: false));
            await using var check = fixture.CreateDbContext();
            Assert.Single(await check.Incubations.AsNoTracking().Where(i => i.TestOrderId == c.OrderIds[1]).ToListAsync());
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-002")]
    public async Task A_tests_own_enrichment_start_is_not_shared_with_a_closed_test()
    {
        foreach (var status in Closed)
        {
            var c = await _chains.SeedChainAsync(orders: 3);
            await CloseAsync(c.OrderIds[1], status);
            var closedBefore = await SnapshotAsync(c.OrderIds[1], withAudits: false);

            await using (var act = Act()) await StartBroth(c, TestServiceFactory.TestWorkflow(act));

            Assert.Equal(closedBefore, await SnapshotAsync(c.OrderIds[1], withAudits: false));
            await using var check = fixture.CreateDbContext();
            Assert.Single(await check.Incubations.AsNoTracking().Where(i => i.TestOrderId == c.OrderIds[2]).ToListAsync());
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-002")]
    public async Task A_shared_enrichment_start_with_only_closed_tests_is_refused()
    {
        foreach (var status in Closed)
        {
            var c = await _chains.SeedChainAsync();
            await CloseAsync(c.OrderIds[0], status);
            await RefusedAsync(c.OrderIds[0], status, () => SharedStartAsync(c));
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-003")]
    public Task Saving_primary_observations_is_refused() => SessionStepAsync(null, async s =>
    {
        var code = await CodeAsync(s.OrderId);
        await _locations.RunAsync(service => service.SavePrimaryObservationsAsync(s.SampleId,
            new([new(s.Locations[0], code, GrowthObservation.NoGrowth)]), User));
    });

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-004")]
    public Task Starting_shared_confirmatory_plating_is_refused() => SessionStepAsync(null, s => _locations.StartAsync(s, [s.Locations[0]]));

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public Task Saving_confirmatory_readings_is_refused() => SessionStepAsync(
        s => _locations.StartAsync(s, [s.Locations[0], s.Locations[1]]), s => _locations.ReadAsync(s, [0]));

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-006")]
    public Task Saving_the_result_matrix_is_refused() => SessionStepAsync(null, async s =>
    {
        var code = await CodeAsync(s.OrderId);
        await _locations.RunAsync(service => service.SaveResultMatrixAsync(s.SampleId,
            new([new(s.Locations[0], code, "NOT_DETECTED", "Not Detected (-)", null, "Qualitative")]), User));
    });

    // ------------------------------------------------------------------ the lock (fix round 1)

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-011")]
    public async Task A_choice_waiting_on_a_void_is_refused_and_writes_nothing()
    {
        var c = await PrepareAnalystAsync();
        var before = await SnapshotAsync(c.OrderIds[0]);
        await using var act = Act();
        var error = await ClosedTestRace.RefusedWhileVoidingAsync(fixture, c.OrderIds[0], act,
            () => TestServiceFactory.TestWorkflow(act).RecordAnalystDecisionAsync(c.OrderIds[0], AnalystDecision.ProceedToBiochemical, User));
        Assert.Equal(MessageCodes.TestWorkflowLockedByStatus, error.Code);
        Assert.Equal(AsVoided(before), await SnapshotAsync(c.OrderIds[0]));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-012")]
    public async Task A_reviewer_decision_waiting_on_a_void_is_refused_and_writes_nothing()
    {
        var s = await SubmittedAsDetectedAsync();
        var before = await SnapshotAsync(s.Scenario.Order);
        bool required;
        await using (var read = fixture.CreateDbContext())
            required = (await read.WorkflowStepResults.AsNoTracking().SingleAsync(r => r.Id == s.Scenario.Plating)).RequiresBiochemical;
        await using var act = _identification.Act(s.Reviewer);
        var error = await ClosedTestRace.RefusedWhileVoidingAsync(fixture, s.Scenario.Order, act,
            () => IdentificationPostgresSetup.Workflow(act).RecordBiochemicalReviewDecisionAsync(s.Scenario.Plating, approve: true, "Accepted", s.Reviewer));
        Assert.Equal(MessageCodes.TestWorkflowLockedByStatus, error.Code);
        Assert.Equal(AsVoided(before), await SnapshotAsync(s.Scenario.Order));
        await using var check = fixture.CreateDbContext();
        Assert.Equal(required, (await check.WorkflowStepResults.AsNoTracking().SingleAsync(r => r.Id == s.Scenario.Plating)).RequiresBiochemical);
    }

    // The first step leaves the order tracked by the context; the void comes from another context.
    [PostgresFact]
    [Trait("Requirement", "FS-PAT-002")]
    public async Task A_second_step_on_a_context_that_still_tracks_the_order_sees_the_void()
    {
        var c = await _chains.SeedChainAsync();
        await SetTargetOrganismAsync(c);
        await using var db = Act();
        var engine = TestServiceFactory.TestWorkflow(db);
        await StartBroth(c, engine);
        await ElapseAsync(c);
        foreach (var tracked in db.ChangeTracker.Entries<Incubation>().ToList()) await tracked.ReloadAsync();
        await engine.SubmitBrothAsync(c.OrderIds[0], c.BrothName, "Turbid", User);
        await CloseAsync(c.OrderIds[0], ApprovalStatus.Voided);
        var before = await SnapshotAsync(c.OrderIds[0]);

        var error = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            engine.SelectMediaAsync(c.OrderIds[0], "Selective Broth", c.SelectiveLotId, c.IncubatorId, User));

        Assert.Equal(MessageCodes.TestWorkflowLockedByStatus, error.Code);
        Assert.Equal(before, await SnapshotAsync(c.OrderIds[0]));
    }

    // ------------------------------------------------------------------ superseded tests (fix round 1)

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-009")]
    public async Task Starting_selective_plating_on_a_test_replaced_by_a_retest_is_refused()
    {
        var c = await _chains.SeedChainAsync(Done.SelectiveBroth);
        await SupersedeAsync(c.OrderIds[0]);
        var before = await SnapshotAsync(c.OrderIds[0]);
        await using var act = Act();
        var error = await Assert.ThrowsAsync<BusinessRuleException>(() => StartPlating(c, TestServiceFactory.TestWorkflow(act)));
        Assert.Equal(MessageCodes.TestReplacedByRetest, error.Code);
        Assert.Equal(before, await SnapshotAsync(c.OrderIds[0]));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task Saving_confirmatory_readings_of_a_test_replaced_by_a_retest_is_refused()
    {
        var s = await _locations.SeedAsync(Done.SelectivePlating);
        await _locations.StartAsync(s, [s.Locations[0], s.Locations[1]]);
        await SupersedeAsync(s.OrderId);
        var before = await SnapshotAsync(s.OrderId);
        var error = await Assert.ThrowsAsync<BusinessRuleException>(() => _locations.ReadAsync(s, [0]));
        Assert.Equal(MessageCodes.TestReplacedByRetest, error.Code);
        Assert.Equal(before, await SnapshotAsync(s.OrderId));
    }

    // Readings equal to the stored ones plus a comment still write (the note), so the comment alone is refused too.
    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task Saving_only_a_comment_with_the_confirmatory_readings_is_refused()
    {
        var open = await ReadOnceAsync();
        var openBefore = await SnapshotAsync(open.OrderId);
        await CommentAsync(open);
        Assert.NotEqual(openBefore, await SnapshotAsync(open.OrderId));

        foreach (var status in Closed)
        {
            var s = await ReadOnceAsync();
            await CloseAsync(s.OrderId, status);
            await RefusedAsync(s.OrderId, status, () => CommentAsync(s));
        }

        async Task<ConfirmatoryLocationsPostgresTests.Scene> ReadOnceAsync()
        {
            var scene = await _locations.SeedAsync(Done.SelectivePlating);
            await _locations.StartAsync(scene, [scene.Locations[0], scene.Locations[1]]);
            await _locations.ReadAsync(scene, [0, 1]);
            return scene;
        }

        Task CommentAsync(ConfirmatoryLocationsPostgresTests.Scene scene) => _locations.RunAsync(service =>
            service.SaveBatchConfirmatoryPlateReadingsAsync(scene.SampleId,
                new(scene.Observations.Take(2).Select(o => new BatchConfirmatoryPlateReadingInput(o, 0, scene.MaterialId, GrowthObservation.GrowthConforming)).ToList(),
                    "Checked again"), User));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-012")]
    public async Task A_reviewer_decision_on_a_test_replaced_by_a_retest_is_refused()
    {
        var s = await SubmittedAsDetectedAsync();
        await SupersedeAsync(s.Scenario.Order);
        var before = await SnapshotAsync(s.Scenario.Order);
        await using var act = _identification.Act(s.Reviewer);
        var error = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            IdentificationPostgresSetup.Workflow(act).RecordBiochemicalReviewDecisionAsync(s.Scenario.Plating, approve: true, "Accepted", s.Reviewer));
        Assert.Equal(MessageCodes.TestReplacedByRetest, error.Code);
        Assert.Equal(before, await SnapshotAsync(s.Scenario.Order));
    }

    private async Task<Chain> PrepareAnalystAsync()
    {
        var c = await _chains.SeedChainAsync(Done.SelectivePlating);
        await SetTargetOrganismAsync(c);
        await using (var db = Act()) await StartConfirmatory(c, TestServiceFactory.TestWorkflow(db));
        await ElapseAsync(c);
        await using (var db = Act()) await ReadConfirmatory(c, TestServiceFactory.TestWorkflow(db));
        return c;
    }

    private async Task<(IdentificationPostgresSetup.Scenario Scenario, int Reviewer)> SubmittedAsDetectedAsync()
    {
        var s = await _identification.SeedAsync(legacy: true, confirmatory: true, separateLocationOrder: true);
        await using (var act = _identification.Act(s.Actor))
            await IdentificationPostgresSetup.Workflow(act).SubmitConfirmatoryObservationsAsync(s.Order, "Plate A",
                [new ConfirmatoryObservationInput(s.ConfirmatoryMaterial, GrowthObservation.GrowthConforming)], s.Actor);
        await ConfirmIdentityAsync(s);
        await using (var act = _identification.Act(s.Actor))
            await IdentificationPostgresSetup.Workflow(act).RecordAnalystDecisionAsync(s.Order, AnalystDecision.SubmitAsDetected, s.Actor);
        return (s, await _identification.AddActorAsync(s, RoleType.SectionHead));
    }

    private async Task SupersedeAsync(int orderId)
    {
        await using var db = fixture.CreateDbContext();
        await db.TestOrders.Where(o => o.Id == orderId).ExecuteUpdateAsync(set => set.SetProperty(o => o.IsSuperseded, true));
    }

    // The same snapshot with the status the void leaves.
    private static string AsVoided(string snapshot) => ApprovalStatus.Voided + snapshot[snapshot.IndexOf('|')..];

    // ------------------------------------------------------------------ steps

    private Task StartBroth(Chain c, ITestWorkflowEngine engine) =>
        engine.SelectMediaAsync(c.OrderIds[0], c.BrothName, c.BrothLotId, c.IncubatorId, User);

    private Task StartPlating(Chain c, ITestWorkflowEngine engine) =>
        engine.StartSelectivePlatingIncubationAsync(c.OrderIds[0], "Selective Plating", c.PlatingLotId, c.IncubatorId, null, User);

    private Task StartConfirmatory(Chain c, ITestWorkflowEngine engine) =>
        engine.SubmitConfirmatorySetupAsync(c.OrderIds[0], "Confirmatory Plating",
            [new ConfirmatorySelectionInput(c.ConfirmStepMediaId, c.ConfirmLotId, c.IncubatorId)],
            DateTime.UtcNow, DateTime.UtcNow.AddHours(24), User);

    private Task ReadConfirmatory(Chain c, ITestWorkflowEngine engine) =>
        engine.SubmitConfirmatoryObservationsAsync(c.OrderIds[0], "Confirmatory Plating",
            [new ConfirmatoryObservationInput(c.ConfirmMaterialId, GrowthObservation.GrowthConforming)], User);

    private Task SharedStartAsync(Chain c) => _locations.RunAsync(service =>
        service.StartSharedTsbAsync(c.SampleId, new(c.BrothLotId, c.IncubatorId, DateTime.UtcNow), User));

    // ------------------------------------------------------------------ helpers

    private async Task ChainStepAsync(Done done, Func<Chain, ITestWorkflowEngine, Task>? arrange, Func<Chain, ITestWorkflowEngine, Task> step)
    {
        var open = await PrepareAsync();
        var before = await SnapshotAsync(open.OrderIds[0]);
        await RunAsync(open, step);
        Assert.NotEqual(before, await SnapshotAsync(open.OrderIds[0]));

        foreach (var status in Closed)
        {
            var c = await PrepareAsync();
            await CloseAsync(c.OrderIds[0], status);
            await RefusedAsync(c.OrderIds[0], status, () => RunAsync(c, step));
        }

        async Task<Chain> PrepareAsync()
        {
            var c = await _chains.SeedChainAsync(done);
            await SetTargetOrganismAsync(c);
            if (arrange is null) return c;
            await RunAsync(c, arrange);
            await ElapseAsync(c);
            return c;
        }

        async Task RunAsync(Chain c, Func<Chain, ITestWorkflowEngine, Task> action)
        {
            await using var db = Act();
            await action(c, TestServiceFactory.TestWorkflow(db));
        }
    }

    private async Task SessionStepAsync(
        Func<ConfirmatoryLocationsPostgresTests.Scene, Task>? arrange, Func<ConfirmatoryLocationsPostgresTests.Scene, Task> step)
    {
        var open = await PrepareAsync();
        var before = await SnapshotAsync(open.OrderId);
        await step(open);
        Assert.NotEqual(before, await SnapshotAsync(open.OrderId));

        foreach (var status in Closed)
        {
            var s = await PrepareAsync();
            await CloseAsync(s.OrderId, status);
            await RefusedAsync(s.OrderId, status, () => step(s));
        }

        async Task<ConfirmatoryLocationsPostgresTests.Scene> PrepareAsync()
        {
            var s = await _locations.SeedAsync(Done.SelectivePlating);
            if (arrange is not null) await arrange(s);
            return s;
        }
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

    // What voiding (Status = Voided) and closing a laboratory's testing (Status = Cancelled) leave on the test.
    private async Task CloseAsync(int orderId, ApprovalStatus status)
    {
        await using var db = fixture.CreateDbContext();
        await db.TestOrders.Where(o => o.Id == orderId).ExecuteUpdateAsync(set => set.SetProperty(o => o.Status, status));
    }

    // The shared chain seed leaves the plating steps without the target organism that a plating reading needs.
    private async Task SetTargetOrganismAsync(Chain c)
    {
        await using var db = fixture.CreateDbContext();
        var organism = new Organism { ScientificName = $"Generated {Guid.NewGuid():N}" };
        db.Add(organism);
        await db.SaveChangesAsync();
        var code = await db.TestOrders.Where(o => o.Id == c.OrderIds[0]).Select(o => o.TestCode).SingleAsync();
        await db.TestWorkflowSteps
            .Where(s => s.TestDefinition!.Code == code && (s.StepType == StepType.SelectivePlating || s.StepType == StepType.ConfirmatoryPlating))
            .ExecuteUpdateAsync(set => set.SetProperty(s => s.TargetOrganismId, organism.Id));
    }

    // Moves the started incubations into the past, so their minimum time is over.
    private async Task ElapseAsync(Chain c)
    {
        await using var db = fixture.CreateDbContext();
        await db.Incubations.Where(i => i.TestOrderId == c.OrderIds[0] && i.CompletedAt == null).ExecuteUpdateAsync(set => set
            .SetProperty(i => i.StartedAt, i => i.StartedAt.AddDays(-2))
            .SetProperty(i => i.IncubationStartUtc, i => i.IncubationStartUtc!.Value.AddDays(-2))
            .SetProperty(i => i.IncubationEndUtc, i => i.IncubationEndUtc!.Value.AddDays(-2)));
    }

    private async Task<string> CodeAsync(int orderId)
    {
        await using var db = fixture.CreateDbContext();
        return await db.TestOrders.AsNoTracking().Where(o => o.Id == orderId).Select(o => o.TestCode).SingleAsync();
    }

    private async Task ConfirmIdentityAsync(IdentificationPostgresSetup.Scenario s)
    {
        var isolate = await _identification.CreateAsync(s, plating: true);
        var head = await _identification.AddActorAsync(s, RoleType.SectionHead);
        Application.Services.Identification.AttemptDto choice;
        await using (var act = _identification.Act(s.Actor))
        {
            var attempt = await IdentificationPostgresSetup.Attempts(act).RecordSimpleTestsAsync(isolate.Id,
                new(null, [new(PhenotypicTestType.Gram, "Observed", null)]), s.Actor);
            choice = await _identification.Acceptance(act).ChooseAsync(attempt.Id, isolate.Version,
                new(IdentificationChoice.MorphologyOnly, "Reviewed result", null), s.Actor);
        }
        await using var sign = _identification.Act(head);
        await _identification.Acceptance(sign).ConfirmAsync(choice.Id, isolate.Version,
            new(true, IdentificationPostgresSetup.Password, null, choice.Version, null), head);
    }

    private async Task<string> SnapshotAsync(int orderId, bool withAudits = true)
    {
        await using var db = fixture.CreateDbContext();
        var order = await db.TestOrders.AsNoTracking().SingleAsync(o => o.Id == orderId);
        var incubations = await db.Incubations.AsNoTracking().Where(i => i.TestOrderId == orderId).OrderBy(i => i.Id)
            .Select(i => $"{i.Id}:{i.CompletedAt}").ToListAsync();
        var steps = await db.WorkflowStepResults.AsNoTracking().Where(r => r.TestOrderId == orderId).OrderBy(r => r.Id)
            .Select(r => $"{r.Id}:{r.AnalystDecision}:{r.RequiresBiochemical}:{r.ConfirmatoryResult}").ToListAsync();
        var observations = await db.LocationPathogenObservations.AsNoTracking().Where(o => o.TestOrderId == orderId).OrderBy(o => o.Id)
            .Select(o => $"{o.Id}:{o.GrowthObservation}:{o.ConfirmatoryPlateObservations.Count}").ToListAsync();
        var locations = await db.SampleLocations.AsNoTracking().Where(l => l.TestOrderId == orderId).OrderBy(l => l.Id)
            .Select(l => $"{l.Id}:{l.Status}:{l.EnteredAt}").ToListAsync();
        var results = await db.Results.AsNoTracking().Where(r => r.TestOrderId == orderId).OrderBy(r => r.Id)
            .Select(r => $"{r.Id}:{r.RawValue}").ToListAsync();
        var records = await db.ResultRecords.AsNoTracking().Where(r => r.TestOrderId == orderId).OrderBy(r => r.Id)
            .Select(r => $"{r.Id}:{r.ReportedValue}").ToListAsync();
        var histories = await db.WorkflowHistories.AsNoTracking().CountAsync(h => h.TestOrderId == orderId);
        // The collection runs one test at a time, so every audit row since the last snapshot belongs to the step.
        var audits = withAudits ? await db.AuditLogs.AsNoTracking().CountAsync() : 0;
        return string.Join('|', order.Status, order.CurrentStep, string.Join(',', incubations), string.Join(',', steps),
            string.Join(',', observations), string.Join(',', locations), string.Join(',', results), string.Join(',', records), histories, audits);
    }
}
