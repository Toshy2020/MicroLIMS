using System.Data.Common;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Services;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using Npgsql;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// G45: two starts of the same step of the same test order must not both commit. Each race here is real: two
// separate DbContexts on two connections, and both are held at the moment just before their first write to
// Incubations, which is after every check a start makes. The second start is released as soon as it is either
// held at that same point (nothing stopped it) or waiting on a database lock (something did). Nothing here
// depends on how long either start takes.
[Collection("PostgresDatabaseCollection")]
public class IncubationStartRacePostgresTests(PostgresTestFixture fixture, Xunit.Abstractions.ITestOutputHelper output)
{
    // One gate per start. The interceptor is one shared instance and finds the gate of the start it is running for
    // through an AsyncLocal, because a different interceptor instance per context makes EF build a new service
    // provider and model for each, which on a busy machine takes longer than the starts take to run.
    private sealed class WriteGate(Task release)
    {
        private int _armed = 1;
        public TaskCompletionSource Reached { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public static bool WritesIncubations(DbCommand command) =>
            command.CommandText.Contains("INSERT INTO \"ConfirmatoryPlateObservations\"", StringComparison.Ordinal)
            || command.CommandText.Contains("INSERT INTO \"Incubations\"", StringComparison.Ordinal)
            || command.CommandText.Contains("UPDATE \"Incubations\"", StringComparison.Ordinal)
            || command.CommandText.Contains("DELETE FROM \"Incubations\"", StringComparison.Ordinal)
            || command.CommandText.Contains("UPDATE \"LocationPathogenObservations\"", StringComparison.Ordinal)
            || command.CommandText.Contains("UPDATE \"SampleLocations\"", StringComparison.Ordinal);

        public async Task HoldAtFirstWriteAsync(CancellationToken cancellationToken)
        {
            if (Interlocked.Exchange(ref _armed, 0) != 1) return;
            Reached.TrySetResult();
            await Task.WhenAny(release, Task.Delay(TimeSpan.FromSeconds(120)));

            if (!release.IsCompleted)
                throw new InvalidOperationException("Test gate: the start was held for 120 seconds and never released.");
        }
    }

    private static readonly AsyncLocal<WriteGate?> ActiveGate = new();

    private sealed class GateInterceptor : DbCommandInterceptor
    {
        public override async ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
            DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result,
            CancellationToken cancellationToken = default)
        {
            var gate = ActiveGate.Value;
            if (gate is not null && WriteGate.WritesIncubations(command))
                await gate.HoldAtFirstWriteAsync(cancellationToken);
            return result;
        }
    }

    private static readonly GateInterceptor SharedInterceptor = new();

    public sealed record Race(Exception? First, Exception? Second, bool SecondWasHeldAtTheWrite, bool SecondWaitedOnALock);

    // Asks about the second start's own database backend (its pid, read from its connection), not about any lock
    // wait in the database: a wait by someone else must not release the second start early.
    internal async Task<bool> BackendWaitsOnALockAsync(int pid)
    {
        await using var db = fixture.CreateDbContext();
        var waiting = await db.Database.SqlQuery<long>(
            $"SELECT count(*) AS \"Value\" FROM pg_stat_activity WHERE pid = {pid} AND wait_event_type = 'Lock'")
            .SingleAsync();
        return waiting > 0;
    }

    public async Task<Race> RunRaceAsync(Func<MicroLimsDbContext, Task> first, Func<MicroLimsDbContext, Task> second)
    {
        // Build the service provider and model once, before either start is timed.
        await using (var warm = fixture.CreateDbContext(SharedInterceptor))
            _ = warm.Model;

        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var gateOne = new WriteGate(release.Task);
        var gateTwo = new WriteGate(release.Task);
        var pidTwo = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);

        Task<Exception?> Start(Func<MicroLimsDbContext, Task> action, WriteGate gate, TaskCompletionSource<int>? pid) => Task.Run(async () =>
        {
            try
            {
                ActiveGate.Value = gate;
                await using var db = fixture.CreateDbContext(SharedInterceptor);
                db.CurrentUserId = fixture.SeededUserId;
                // Opened here so the backend pid is known before the start runs; the start's own transaction uses
                // this same connection.
                await db.Database.OpenConnectionAsync();
                pid?.TrySetResult(((NpgsqlConnection)db.Database.GetDbConnection()).ProcessID);
                await action(db);
                return (Exception?)null;
            }
            catch (Exception ex)
            {
                pid?.TrySetResult(0);
                return ex;
            }
        });

        Task<Exception?>? one = null, two = null;
        try
        {
            one = Start(first, gateOne, null);
            await Task.WhenAny(gateOne.Reached.Task, one).WaitAsync(TimeSpan.FromSeconds(120));
            Assert.True(gateOne.Reached.Task.IsCompleted, $"The first start finished without writing an incubation: {(one.IsCompleted ? one.Result : null)}");

            two = Start(second, gateTwo, pidTwo);
            var pid = await pidTwo.Task.WaitAsync(TimeSpan.FromSeconds(60));
            var deadline = DateTime.UtcNow.AddSeconds(90);
            var waitedOnALock = false;
            while (!gateTwo.Reached.Task.IsCompleted && !two.IsCompleted)
            {
                if (pid != 0 && await BackendWaitsOnALockAsync(pid)) { waitedOnALock = true; break; }
                Assert.True(DateTime.UtcNow < deadline, "The second start neither reached the write nor waited on a lock.");
                await Task.Delay(20);
            }

            var heldAtTheWrite = gateTwo.Reached.Task.IsCompleted;
            release.TrySetResult();
            return new Race(await one, await two, heldAtTheWrite, waitedOnALock);
        }
        finally
        {
            // Never leave a start held: a failed assertion above must not strand a transaction holding row locks.
            release.TrySetResult();
            if (one is not null) await one.WaitAsync(TimeSpan.FromSeconds(60)).ContinueWith(_ => { });
            if (two is not null) await two.WaitAsync(TimeSpan.FromSeconds(60)).ContinueWith(_ => { });
        }
    }

    private async Task RunAloneAsync(Func<MicroLimsDbContext, Task> action)
    {
        await using var db = fixture.CreateDbContext();
        db.CurrentUserId = fixture.SeededUserId;
        await action(db);
    }

    // ------------------------------------------------------------------ seed

    public sealed record Chain(
        int SampleId, int[] OrderIds, int SectionId, int BrothLotId, int SelectiveLotId, int PlatingLotId, int ConfirmLotId,
        int ConfirmMaterialId, int IncubatorId, int ConfirmStepMediaId, string BrothName);

    public enum Done { Nothing, BrothEnrichment, SelectiveBroth, SelectivePlating }

    // A sample with one or more orders of an observation test: Broth Enrichment, Selective Broth, Selective Plating
    // and Confirmatory Plating, each with its own medium, plus a lot of each and a 32 degree incubator. The first
    // order has the steps in `done` already read out; every order is past Waiting, so a start never updates the
    // TestOrder row (a later step, which is what the check-then-insert gap is about).
    public async Task<Chain> SeedChainAsync(Done done = Done.Nothing, int orders = 1, WorkflowStep orderStep = WorkflowStep.Incubating,
        string brothName = "Broth Enrichment", SampleStatus sampleStatus = SampleStatus.InTesting, bool withBroth = true)
    {
        await using var db = fixture.CreateDbContext();
        var uid = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var sectionId = fixture.SeededSectionId;
        var cause = new CauseOfTesting { Name = $"Routine {uid}" };
        db.CausesOfTesting.Add(cause);
        var incubator = new Equipment
        {
            Type = EquipmentType.Incubator, SectionId = sectionId, Code = $"RC-INC-{uid}", Name = $"Incubator {uid}", SetPointTemperature = 32,
        };
        db.Equipment.Add(incubator);

        Media Lot(string kind, out MediaProduct product)
        {
            product = new MediaProduct { Code = $"{kind}{uid[..6]}", Name = $"{kind} medium {uid}" };
            return new Media
            {
                Material = new Material { SectionId = sectionId, BatchNumber = $"{kind}{uid}", MaterialName = product.Name, MediaProduct = product },
                LotNumber = $"{kind}-{uid}", IsReleasedForUse = true, ApprovalStatus = ApprovalGateStatus.Approved,
                PreparedAt = DateTime.UtcNow.AddDays(-1), ExpiryDate = new DateTime(2099, 1, 1, 0, 0, 0, DateTimeKind.Utc),
                PreparedByUserId = fixture.SeededUserId,
            };
        }

        var broth = Lot("TSB", out var brothProduct);
        var selective = Lot("RVS", out var selectiveProduct);
        var plating = Lot("XLD", out var platingProduct);
        var confirm = Lot("TSI", out var confirmProduct);
        db.Media.AddRange(broth, selective, plating, confirm);

        var sample = new Sample
        {
            Category = SampleCategory.FinishedProduct, ControlNumber = $"CTRL-{uid}", ReferenceNumber = $"RC-{uid}",
            CauseOfTesting = cause, ReceivedByUserId = fixture.SeededUserId, Status = sampleStatus,
            PreparationStatus = SamplePreparationStatus.Ready,
        };
        db.Samples.Add(sample);

        TestWorkflowStep Step(string name, int order, StepType type, MediaProduct product) => new()
        {
            StepName = name, StepOrder = order, StepType = type,
            StepMedia = { new TestWorkflowStepMedia { MediaProduct = product, IsRequired = true, IncubationMinHours = 18, IncubationMaxHours = 24, TempMin = 30, TempMax = 35 } },
        };

        var created = new List<TestOrder>();
        for (var i = 0; i < orders; i++)
        {
            var definition = new TestDefinition
            {
                Code = $"RC{i}_{uid}", DisplayName = $"Race test {i}", SectionId = sectionId, WorkflowType = WorkflowType.Observation,
                Steps = { },
            };
            // A test with no shared enrichment step (withBroth false) starts at its selective plating.
            if (withBroth)
            {
                definition.Steps.Add(Step(brothName, 1, StepType.BrothEnrichment, brothProduct));
                definition.Steps.Add(Step("Selective Broth", 2, StepType.SelectiveBroth, selectiveProduct));
            }
            definition.Steps.Add(Step("Selective Plating", withBroth ? 3 : 1, StepType.SelectivePlating, platingProduct));
            definition.Steps.Add(Step("Confirmatory Plating", withBroth ? 4 : 2, StepType.ConfirmatoryPlating, confirmProduct));
            db.TestDefinitions.Add(definition);
            var order = new TestOrder
            {
                Sample = sample, TestCode = definition.Code, SectionId = sectionId, Status = ApprovalStatus.InProgress, CurrentStep = orderStep,
            };
            db.TestOrders.Add(order);
            created.Add(order);
        }
        await db.SaveChangesAsync();

        // Read-out steps of the first order: a completed incubation and the step result that says it was recorded.
        var first = created[0];
        void ReadOut(string name, int stepOrder, StepType type, Media lot, GrowthObservation? growth = null)
        {
            var incubation = new Incubation
            {
                TestOrderId = first.Id, StepNumber = stepOrder, StepName = name, StageNumber = 1, MediaId = lot.Id,
                IncubatorEquipmentId = incubator.Id, StartedAt = DateTime.UtcNow.AddDays(-3),
                IncubationStartUtc = DateTime.UtcNow.AddDays(-3), IncubationEndUtc = DateTime.UtcNow.AddDays(-2),
                CompletedAt = DateTime.UtcNow.AddDays(-2), CompletedByUserId = fixture.SeededUserId, StartedByUserId = fixture.SeededUserId,
            };
            db.Incubations.Add(incubation);
            db.WorkflowStepResults.Add(new WorkflowStepResult
            {
                Incubation = incubation, TestOrderId = first.Id, StepName = name, StepType = type,
                SubmittedByUserId = fixture.SeededUserId, SubmittedAtUtc = DateTime.UtcNow.AddDays(-2),
                SelectivePlatingObservation = growth,
            });
        }
        if (withBroth && done >= Done.BrothEnrichment) ReadOut(brothName, 1, StepType.BrothEnrichment, broth);
        if (withBroth && done >= Done.SelectiveBroth) ReadOut("Selective Broth", 2, StepType.SelectiveBroth, selective);
        if (done >= Done.SelectivePlating) ReadOut("Selective Plating", withBroth ? 3 : 1, StepType.SelectivePlating, plating, GrowthObservation.GrowthConforming);
        await db.SaveChangesAsync();
        var confirmStepMediaId = await db.TestWorkflowStepMedias.AsNoTracking()
            .Where(m => m.TestWorkflowStep!.StepName == "Confirmatory Plating" && m.TestWorkflowStep!.TestDefinition!.Code == created[0].TestCode)
            .Select(m => m.Id).SingleAsync();

        return new Chain(sample.Id, created.Select(o => o.Id).ToArray(), sectionId, broth.Id, selective.Id, plating.Id, confirm.Id,
            confirm.MaterialId, incubator.Id, confirmStepMediaId, brothName);
    }

    private TestWorkflowEngine Engine(MicroLimsDbContext db) => TestServiceFactory.TestWorkflow(db);

    private async Task<(int Open, int Total)> CountAsync(int orderId, string stepName)
    {
        await using var assert = fixture.CreateDbContext();
        var rows = await assert.Incubations.AsNoTracking().Where(i => i.TestOrderId == orderId && i.StepName == stepName).ToListAsync();
        return (rows.Count(r => r.CompletedAt == null), rows.Count);
    }

    private static string CodeOf(Exception? ex) => ex switch
    {
        BusinessRuleException b => b.Code,
        WorkflowStepException w => w.ErrorCode,
        null => "(none)",
        _ => ex.GetType().Name + ": " + ex.Message + (ex.InnerException is null ? "" : " / " + ex.InnerException.GetType().Name + ": " + ex.InnerException.Message),
    };

    // Everything a start writes besides the incubation itself, counted from a marker taken before it: audit rows,
    // workflow history rows (which include those of a refused start) and signatures recorded against the orders.
    private sealed record Marker(int AuditId, int HistoryId);
    private sealed record Written(int Audits, int Histories, int Signatures);

    private async Task<Marker> MarkAsync()
    {
        await using var db = fixture.CreateDbContext();
        return new Marker(
            await db.AuditLogs.AsNoTracking().MaxAsync(a => (int?)a.Id) ?? 0,
            await db.WorkflowHistories.AsNoTracking().MaxAsync(h => (int?)h.Id) ?? 0);
    }

    private async Task<Written> WrittenSinceAsync(Marker marker, int[] orderIds)
    {
        await using var db = fixture.CreateDbContext();
        return new Written(
            await db.AuditLogs.AsNoTracking().CountAsync(a => a.Id > marker.AuditId),
            await db.WorkflowHistories.AsNoTracking().CountAsync(h => h.Id > marker.HistoryId),
            await db.ElectronicSignatures.AsNoTracking().CountAsync(g => g.EntityType == "TestOrder" && orderIds.Contains(g.EntityId)));
    }

    // A race scenario: the same start twice (or two different starts), prepared on a fresh chain each time so the
    // control run (the winner alone) and the race run start from identical data.
    private sealed record Scenario(
        int[] OrderIds, (int OrderIndex, string Step)[] Checks,
        Func<MicroLimsDbContext, Task> First, Func<MicroLimsDbContext, Task> Second);

    // Runs the winner alone to learn exactly what one start writes, then runs the race on identical data and requires:
    // the first start succeeds, the second is refused with the expected code after waiting on the lock (so the lock,
    // not luck, is what stopped it), and the database holds exactly what the single start wrote - one incubation per
    // checked step, and no audit, history or signature row from the refused start.
    private async Task<Scenario> AssertRaceAsync(Func<Task<Scenario>> prepare, string expectedSecondCode)
    {
        var control = await prepare();
        var controlMarker = await MarkAsync();
        await RunAloneAsync(control.First);
        var controlWritten = await WrittenSinceAsync(controlMarker, control.OrderIds);
        var controlCounts = new List<(int Open, int Total)>();
        foreach (var (index, step) in control.Checks) controlCounts.Add(await CountAsync(control.OrderIds[index], step));

        var scenario = await prepare();
        var marker = await MarkAsync();
        var race = await RunRaceAsync(scenario.First, scenario.Second);
        output.WriteLine($"RESULT first={CodeOf(race.First)} second={CodeOf(race.Second)} heldAtWrite={race.SecondWasHeldAtTheWrite} waitedOnLock={race.SecondWaitedOnALock}");

        Assert.Null(race.First);
        Assert.Equal(expectedSecondCode, CodeOf(race.Second));
        Assert.False(race.SecondWasHeldAtTheWrite, "The second start got past every check to the write: nothing stopped it.");
        Assert.True(race.SecondWaitedOnALock, "The second start never waited on a lock.");
        Assert.Equal(controlWritten, await WrittenSinceAsync(marker, scenario.OrderIds));
        for (var i = 0; i < scenario.Checks.Length; i++)
        {
            var counts = await CountAsync(scenario.OrderIds[scenario.Checks[i].OrderIndex], scenario.Checks[i].Step);
            Assert.Equal(1, counts.Open);
            Assert.Equal(controlCounts[i], counts);
        }
        return scenario;
    }

    // ------------------------------------------------------------------ scenarios

    private async Task<Scenario> MediaSelectionScenarioAsync()
    {
        var c = await SeedChainAsync(Done.BrothEnrichment);
        var order = c.OrderIds[0];
        Task Start(MicroLimsDbContext db) => Engine(db).SelectMediaAsync(order, "Selective Broth", c.SelectiveLotId, c.IncubatorId, fixture.SeededUserId);
        return new Scenario(c.OrderIds, [(0, "Selective Broth")], Start, Start);
    }

    private async Task<Scenario> SelectivePlatingScenarioAsync()
    {
        var c = await SeedChainAsync(Done.SelectiveBroth);
        var order = c.OrderIds[0];
        Task Start(MicroLimsDbContext db) => Engine(db).StartSelectivePlatingIncubationAsync(order, "Selective Plating", c.PlatingLotId, c.IncubatorId, null, fixture.SeededUserId);
        return new Scenario(c.OrderIds, [(0, "Selective Plating")], Start, Start);
    }

    private async Task<Scenario> Stage2ScenarioAsync()
    {
        var (orderId, mediaId, incubatorId) = await SeedTransferOrderAsync();
        await using (var arrange = fixture.CreateDbContext())
        {
            arrange.CurrentUserId = fixture.SeededUserId;
            await Engine(arrange).SelectMediaAsync(orderId, "Transfer count", mediaId, incubatorId, fixture.SeededUserId);
            var stage1 = await arrange.Incubations.SingleAsync(i => i.TestOrderId == orderId);
            stage1.MinimumDurationOverriddenByUserId = fixture.SeededUserId;
            stage1.MinimumDurationOverriddenAt = DateTime.UtcNow;
            await arrange.SaveChangesAsync();
        }
        Task Start(MicroLimsDbContext db) => Engine(db).StartStage2IncubationAsync(orderId, "Transfer count", incubatorId, fixture.SeededUserId);
        return new Scenario([orderId], [(0, "Transfer count")], Start, Start);
    }

    private async Task<Scenario> SessionConfirmatoryScenarioAsync()
    {
        var s = await SeedSessionConfirmatoryAsync(WorkflowStep.Incubating);
        BatchConfirmatorySetupRequest Request() => new(s.OrderId, [s.LocationId], [s.MaterialId], [s.LotId], s.IncubatorId, null);
        Task Start(MicroLimsDbContext db) => TestServiceFactory.PathogenSession(db).StartSharedConfirmatorySetupAsync(s.SampleId, Request(), fixture.SeededUserId);
        return new Scenario([s.OrderId], [(0, "Confirmatory Plating")], Start, Start);
    }

    private async Task<Scenario> OrderConfirmatorySetupScenarioAsync()
    {
        var c = await SeedChainAsync(Done.SelectivePlating);
        var order = c.OrderIds[0];
        Task Start(MicroLimsDbContext db) => Engine(db).SubmitConfirmatorySetupAsync(order, "Confirmatory Plating",
            [new ConfirmatorySelectionInput(c.ConfirmStepMediaId, c.ConfirmLotId, c.IncubatorId)],
            DateTime.UtcNow, DateTime.UtcNow.AddHours(24), fixture.SeededUserId);
        return new Scenario(c.OrderIds, [(0, "Confirmatory Plating")], Start, Start);
    }

    private Task SharedStart(Chain c, MicroLimsDbContext db) =>
        TestServiceFactory.PathogenSession(db).StartSharedTsbAsync(c.SampleId, new(c.BrothLotId, c.IncubatorId, DateTime.UtcNow), fixture.SeededUserId);

    private Task OwnEnrichmentStart(Chain c, int orderIndex, MicroLimsDbContext db) =>
        Engine(db).SelectMediaAsync(c.OrderIds[orderIndex], c.BrothName, c.BrothLotId, c.IncubatorId, fixture.SeededUserId);


    internal async Task<(int OrderId, int MediaId, int IncubatorId)> SeedTransferOrderAsync()
    {
        await using var db = fixture.CreateDbContext();
        var uid = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var sectionId = fixture.SeededSectionId;
        var cause = new CauseOfTesting { Name = $"Routine {uid}" };
        var product = new MediaProduct { Code = $"TR{uid[..6]}", Name = $"Transfer medium {uid}" };
        var lot = new Media
        {
            Material = new Material { SectionId = sectionId, BatchNumber = uid, MaterialName = product.Name, MediaProduct = product },
            LotNumber = $"TR-{uid}", IsReleasedForUse = true, ApprovalStatus = ApprovalGateStatus.Approved,
            PreparedAt = DateTime.UtcNow.AddDays(-1), ExpiryDate = new DateTime(2099, 1, 1, 0, 0, 0, DateTimeKind.Utc),
            PreparedByUserId = fixture.SeededUserId,
        };
        var incubator = new Equipment
        {
            Type = EquipmentType.Incubator, SectionId = sectionId, Code = $"TR-INC-{uid}", Name = $"Incubator {uid}", SetPointTemperature = 32,
        };
        var definition = new TestDefinition
        {
            Code = $"TR_{uid}", DisplayName = "Transfer count", SectionId = sectionId, WorkflowType = WorkflowType.CountTest,
            Steps =
            {
                new TestWorkflowStep
                {
                    StepName = "Transfer count", StepOrder = 1, StepType = StepType.PlateCount, IsFinalStep = true,
                    RequiresIncubationTransfer = true,
                    StepMedia = { new TestWorkflowStepMedia { MediaProduct = product, IsRequired = true, IncubationMinHours = 72, IncubationMaxHours = 120, TempMin = 30, TempMax = 35 } },
                    IncubationStages = { new TestWorkflowStepIncubationStage { StageNumber = 2, TempMin = 20, TempMax = 25, IncubationMinHours = 48, IncubationMaxHours = 72 } },
                },
            },
        };
        var sample = new Sample
        {
            Category = SampleCategory.FinishedProduct, ControlNumber = $"CTRL-{uid}", ReferenceNumber = $"TR-{uid}",
            CauseOfTesting = cause, ReceivedByUserId = fixture.SeededUserId, Status = SampleStatus.Received,
            PreparationStatus = SamplePreparationStatus.Ready,
        };
        var order = new TestOrder
        {
            Sample = sample, TestCode = definition.Code, SectionId = sectionId, Status = ApprovalStatus.Pending, CurrentStep = WorkflowStep.Waiting,
        };
        db.AddRange(lot, incubator, definition, order);
        await db.SaveChangesAsync();
        return (order.Id, lot.Id, incubator.Id);
    }

    internal async Task<(int SampleId, int OrderId, int LocationId, int MaterialId, int LotId, int IncubatorId)> SeedSessionConfirmatoryAsync(WorkflowStep orderStep)
    {
        var c = await SeedChainAsync(orders: 1, orderStep: orderStep);
        await using var db = fixture.CreateDbContext();
        var location = new SampleLocation { SampleId = c.SampleId, TestOrderId = c.OrderIds[0] };
        db.SampleLocations.Add(location);
        db.LocationPathogenObservations.Add(new LocationPathogenObservation
        {
            SampleLocation = location, TestOrderId = c.OrderIds[0], GrowthObservation = GrowthObservation.GrowthConforming,
            ObservedByUserId = fixture.SeededUserId, ObservedAt = DateTime.UtcNow.AddHours(-24),
        });
        await db.SaveChangesAsync();
        return (c.SampleId, c.OrderIds[0], location.Id, c.ConfirmMaterialId, c.ConfirmLotId, c.IncubatorId);
    }

    // ------------------------------------------------------------------ the races

    [PostgresFact]
    [Trait("Requirement", "FS-MIC-002")]
    public async Task Two_media_selections_for_a_later_step_start_one_incubation()
    {
        var scenario = await AssertRaceAsync(MediaSelectionScenarioAsync, "Incubation.MediaAlreadySelected");

        // The surviving record is the winner's, attributed and audited (state + audit trail + refusal, Rule 4.4).
        await using var assert = fixture.CreateDbContext();
        var incubation = await assert.Incubations.AsNoTracking().SingleAsync(i => i.TestOrderId == scenario.OrderIds[0] && i.StepName == "Selective Broth");
        Assert.Equal(fixture.SeededUserId, incubation.StartedByUserId);
        var audit = await assert.AuditLogs.AsNoTracking().SingleAsync(a => a.EntityName == "Incubation" && a.EntityId == incubation.Id.ToString());
        Assert.Equal(fixture.SeededUserId, audit.UserId);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-009")]
    public async Task Two_selective_plating_starts_for_a_later_step_start_one_incubation() =>
        await AssertRaceAsync(SelectivePlatingScenarioAsync, "Pathogen.IncubationAlreadyStarted");

    // The stage 1 row carries a concurrency token; without the lock the second save is refused by it
    // (DbUpdateConcurrencyException), never by the business rule.
    [PostgresFact]
    [Trait("Requirement", "FS-MIC-004")]
    public async Task Two_stage_2_transfers_start_one_stage_2_incubation()
    {
        var scenario = await AssertRaceAsync(Stage2ScenarioAsync, "Incubation.Stage2AlreadyStarted");
        await using var assert = fixture.CreateDbContext();
        var rows = await assert.Incubations.AsNoTracking().Where(i => i.TestOrderId == scenario.OrderIds[0]).OrderBy(i => i.StageNumber).ToListAsync();
        Assert.Equal(2, rows.Count);
        Assert.Single(rows, r => r.CompletedAt == null && r.StageNumber == 2);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-004")]
    public async Task Two_session_confirmatory_starts_start_one_incubation() =>
        await AssertRaceAsync(SessionConfirmatoryScenarioAsync, "Pathogen.IncubationAlreadyStarted");

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-010")]
    public async Task Two_confirmatory_setups_of_one_order_start_one_incubation() =>
        await AssertRaceAsync(OrderConfirmatorySetupScenarioAsync, WorkflowErrorCodes.ConfirmatorySetupAlreadySubmitted);

    // The shared enrichment is started for every test of the sample while one test starts its own enrichment.
    [PostgresFact]
    [Trait("Requirement", "FS-PAT-002")]
    public async Task Shared_enrichment_start_and_a_siblings_own_start_leave_one_open_incubation_each() =>
        await AssertRaceAsync(async () =>
        {
            var c = await SeedChainAsync(orders: 2);
            return new Scenario(c.OrderIds, [(0, c.BrothName), (1, c.BrothName)], db => SharedStart(c, db), db => OwnEnrichmentStart(c, 1, db));
        }, "Incubation.MediaAlreadySelected");

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-002")]
    public async Task Two_shared_enrichment_starts_start_one_incubation_per_test() =>
        await AssertRaceAsync(async () =>
        {
            var c = await SeedChainAsync(orders: 2);
            return new Scenario(c.OrderIds, [(0, c.BrothName), (1, c.BrothName)], db => SharedStart(c, db), db => SharedStart(c, db));
        }, "Pathogen.SharedStartAlreadyStarted");

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-002")]
    public async Task A_tests_own_enrichment_start_then_the_shared_start_is_refused_when_they_overlap_with_one_test() =>
        await AssertRaceAsync(async () =>
        {
            var c = await SeedChainAsync(orders: 1);
            return new Scenario(c.OrderIds, [(0, c.BrothName)], db => OwnEnrichmentStart(c, 0, db), db => SharedStart(c, db));
        }, "Pathogen.SharedStartAlreadyStarted");

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-002")]
    public async Task A_tests_own_enrichment_start_then_the_shared_start_is_refused_when_they_overlap_with_siblings() =>
        await AssertRaceAsync(async () =>
        {
            var c = await SeedChainAsync(orders: 2);
            return new Scenario(c.OrderIds, [(0, c.BrothName), (1, c.BrothName)], db => OwnEnrichmentStart(c, 0, db), db => SharedStart(c, db));
        }, "Pathogen.SharedStartAlreadyStarted");

    // The enrichment step is named without "TSB" or "Enrichment": it is recognised by its step type, and the refusal
    // is by that exact step name.
    [PostgresFact]
    [Trait("Requirement", "FS-PAT-002")]
    public async Task Two_shared_starts_of_a_step_with_an_unrelated_name_start_one_incubation() =>
        await AssertRaceAsync(async () =>
        {
            var c = await SeedChainAsync(orders: 1, brothName: "Pre-growth");
            return new Scenario(c.OrderIds, [(0, "Pre-growth")], db => SharedStart(c, db), db => SharedStart(c, db));
        }, "Pathogen.SharedStartAlreadyStarted");

    // Different orders, and different steps of different tests, are not serialised and not refused: both starts get
    // to the write together, and both commit.
    [PostgresFact]
    [Trait("Requirement", "FS-MIC-002")]
    public async Task Different_orders_and_different_steps_start_together_without_refusal()
    {
        var a = await SeedChainAsync(Done.BrothEnrichment);
        var b = await SeedChainAsync(Done.SelectiveBroth);

        var race = await RunRaceAsync(
            db => Engine(db).SelectMediaAsync(a.OrderIds[0], "Selective Broth", a.SelectiveLotId, a.IncubatorId, fixture.SeededUserId),
            db => Engine(db).StartSelectivePlatingIncubationAsync(b.OrderIds[0], "Selective Plating", b.PlatingLotId, b.IncubatorId, null, fixture.SeededUserId));

        Assert.Null(race.First);
        Assert.Null(race.Second);
        Assert.True(race.SecondWasHeldAtTheWrite, "A start of another order must not wait for the first.");
        Assert.Equal((1, 1), await CountAsync(a.OrderIds[0], "Selective Broth"));
        Assert.Equal((1, 1), await CountAsync(b.OrderIds[0], "Selective Plating"));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MIC-002")]
    public async Task Two_starts_of_the_same_step_on_two_samples_of_different_orders_both_succeed()
    {
        var a = await SeedChainAsync(Done.BrothEnrichment);
        var b = await SeedChainAsync(Done.BrothEnrichment);

        var race = await RunRaceAsync(
            db => Engine(db).SelectMediaAsync(a.OrderIds[0], "Selective Broth", a.SelectiveLotId, a.IncubatorId, fixture.SeededUserId),
            db => Engine(db).SelectMediaAsync(b.OrderIds[0], "Selective Broth", b.SelectiveLotId, b.IncubatorId, fixture.SeededUserId));

        Assert.Null(race.First);
        Assert.Null(race.Second);
        Assert.True(race.SecondWasHeldAtTheWrite);
        Assert.Equal((1, 1), await CountAsync(a.OrderIds[0], "Selective Broth"));
        Assert.Equal((1, 1), await CountAsync(b.OrderIds[0], "Selective Broth"));
    }

    // ------------------------------------------------------------------ shared enrichment, sequential

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-002")]
    public async Task A_second_shared_start_is_refused_and_the_first_record_is_kept()
    {
        var c = await SeedChainAsync(orders: 2);
        await RunAloneAsync(db => SharedStart(c, db));
        await using var before = fixture.CreateDbContext();
        var firstRows = await before.Incubations.AsNoTracking().Where(i => c.OrderIds.Contains(i.TestOrderId!.Value)).OrderBy(i => i.Id).ToListAsync();
        var marker = await MarkAsync();

        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => RunAloneAsync(db => SharedStart(c, db)));

        Assert.Equal("Pathogen.SharedStartAlreadyStarted", refused.Code);
        await using var assert = fixture.CreateDbContext();
        var rows = await assert.Incubations.AsNoTracking().Where(i => c.OrderIds.Contains(i.TestOrderId!.Value)).OrderBy(i => i.Id).ToListAsync();
        Assert.Equal(firstRows.Select(r => r.Id), rows.Select(r => r.Id));
        Assert.All(rows, r => Assert.Null(r.CompletedAt));
        Assert.Equal(new Written(0, 0, 0), await WrittenSinceAsync(marker, c.OrderIds));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-002")]
    public async Task A_shared_start_after_a_tests_own_enrichment_start_is_refused_and_writes_nothing()
    {
        var c = await SeedChainAsync(orders: 2);
        await RunAloneAsync(db => OwnEnrichmentStart(c, 0, db));
        var marker = await MarkAsync();

        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => RunAloneAsync(db => SharedStart(c, db)));

        Assert.Equal("Pathogen.SharedStartAlreadyStarted", refused.Code);
        Assert.Equal(new Written(0, 0, 0), await WrittenSinceAsync(marker, c.OrderIds));
        foreach (var order in c.OrderIds)
            Assert.Equal((1, 1), await CountAsync(order, c.BrothName));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-002")]
    public async Task A_shared_start_works_again_after_the_session_is_reset()
    {
        var c = await SeedChainAsync(orders: 2);
        await RunAloneAsync(db => SharedStart(c, db));
        await RunAloneAsync(db => TestServiceFactory.PathogenSession(db).ResetSessionAsync(c.SampleId, "Wrong lot was selected for the start", fixture.SeededUserId));
        foreach (var order in c.OrderIds)
            Assert.Equal((0, 0), await CountAsync(order, c.BrothName));

        await RunAloneAsync(db => SharedStart(c, db));

        foreach (var order in c.OrderIds)
            Assert.Equal((1, 1), await CountAsync(order, c.BrothName));
    }

    // A reset and a start of the same sample cannot interleave: the start commits first, then the reset removes what
    // it started. Without the lock the reset would read no incubations, commit, and leave the start's rows open.
    [PostgresFact]
    [Trait("Requirement", "FS-PAT-002")]
    public async Task A_reset_that_overlaps_a_shared_start_leaves_no_open_incubation_behind()
    {
        var c = await SeedChainAsync(orders: 2);

        var race = await RunRaceAsync(
            db => SharedStart(c, db),
            db => TestServiceFactory.PathogenSession(db).ResetSessionAsync(c.SampleId, "Wrong lot was selected for the start", fixture.SeededUserId));

        Assert.Null(race.First);
        Assert.Null(race.Second);
        Assert.True(race.SecondWaitedOnALock, "The reset never waited for the start.");
        foreach (var order in c.OrderIds)
            Assert.Equal((0, 0), await CountAsync(order, c.BrothName));
        await using var assert = fixture.CreateDbContext();
        var orders = await assert.TestOrders.AsNoTracking().Where(o => c.OrderIds.Contains(o.Id)).ToListAsync();
        Assert.All(orders, o => Assert.Equal(WorkflowStep.Waiting, o.CurrentStep));
        var resetAudit = await assert.AuditLogs.AsNoTracking().CountAsync(a => a.EntityName == "Sample" && a.EntityId == c.SampleId.ToString() && a.Action == "ResetWorkflowSteps");
        Assert.Equal(1, resetAudit);
    }

    // ------------------------------------------------------------------ batch start: nothing decided before the lock

    // The batch reads the order and the sample before the engine locks the order. While it waits for the lock the
    // sample is cancelled by someone else; the engine's reads must see that, not the copies the batch loaded earlier.
    [PostgresFact]
    [Trait("Requirement", "FS-MIC-002")]
    public async Task A_batch_start_waiting_for_the_lock_reads_fresh_data_and_neither_fails_nor_undoes_the_cancellation()
    {
        var c = await SeedChainAsync(Done.BrothEnrichment, sampleStatus: SampleStatus.Received);
        var order = c.OrderIds[0];

        await using var holder = new NpgsqlConnection(fixture.TestConnectionString);
        await holder.OpenAsync();
        await using var tx = await holder.BeginTransactionAsync();
        await using (var lockCmd = new NpgsqlCommand("SELECT 1 FROM \"TestOrders\" WHERE \"Id\" = @id FOR UPDATE", holder, tx))
        {
            lockCmd.Parameters.AddWithValue("id", order);
            await lockCmd.ExecuteScalarAsync();
        }

        await using var actDb = fixture.CreateDbContext();
        actDb.CurrentUserId = fixture.SeededUserId;
        await actDb.Database.OpenConnectionAsync();
        var pid = ((NpgsqlConnection)actDb.Database.GetDbConnection()).ProcessID;
        var eligibility = TestServiceFactory.IncubatorEligibility(actDb);
        var service = new GroupedTestActionService(actDb, Engine(actDb), eligibility);
        var batch = Task.Run(() => service.ExecuteBatchSelectMediaAsync(
            new BatchSelectMediaRequest([order], "Selective Broth", c.SelectiveLotId, c.IncubatorId, null, null, null, null),
            fixture.SeededUserId, RoleType.SectionHead));

        var deadline = DateTime.UtcNow.AddSeconds(60);
        while (!await BackendWaitsOnALockAsync(pid))
        {
            Assert.False(batch.IsCompleted, "The batch finished without waiting for the lock.");
            Assert.True(DateTime.UtcNow < deadline, "The batch never waited on the lock.");
            await Task.Delay(20);
        }

        await using (var change = new NpgsqlCommand("UPDATE \"Samples\" SET \"Status\" = @status WHERE \"Id\" = @id", holder, tx))
        {
            change.Parameters.AddWithValue("status", (int)SampleStatus.Cancelled);
            change.Parameters.AddWithValue("id", c.SampleId);
            await change.ExecuteNonQueryAsync();
        }
        await tx.CommitAsync();
        var response = await batch.WaitAsync(TimeSpan.FromSeconds(60));
        output.WriteLine($"RESULT batch succeeded={response.SucceededCount} skipped={response.SkippedCount} {string.Join(" | ", response.Skipped.Select(x => x.Reason))}");

        // Whatever the engine decides on fresh data, it must not fail on a stale copy and it must not undo the
        // cancellation: the sample stays Cancelled and no error text from a concurrency conflict is reported.
        // Neither the per-test start nor this batch has a closed-sample guard (only the session start does), so
        // whether it succeeds on a cancelled sample is not pinned here; that is reported as a gap, not a rule.
        Assert.DoesNotContain(response.Skipped, x => x.Reason.Contains("Unexpected error", StringComparison.Ordinal));
        await using var assert = fixture.CreateDbContext();
        Assert.Equal(SampleStatus.Cancelled, (await assert.Samples.AsNoTracking().SingleAsync(x => x.Id == c.SampleId)).Status);
    }

}
