using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// G45 round 5: the order leaves "Incubating" when its last open incubation closes, same material twice, stored plates
// decide their own medium, and the other items of the round-5 brief.
[Collection("PostgresDatabaseCollection")]
public class ConfirmatoryRound5PostgresTests(PostgresTestFixture fixture, Xunit.Abstractions.ITestOutputHelper output)
{
    private ConfirmatoryLocationsPostgresTests L => new(fixture, output);

    private Task<PathogenTestingSessionDto> StartAsync(ConfirmatoryLocationsPostgresTests.Scene s, int[] locations, int? lotId = null, int? materialId = null) =>
        L.RunAsync(service => service.StartSharedConfirmatorySetupAsync(s.SampleId,
            new BatchConfirmatorySetupRequest(s.OrderId, locations.ToList(), [materialId ?? s.MaterialId], [lotId ?? s.Chain.ConfirmLotId],
                s.Chain.IncubatorId, DateTime.UtcNow.AddDays(-2)), fixture.SeededUserId));

    private Task<PathogenTestingSessionDto> ReadAsync(ConfirmatoryLocationsPostgresTests.Scene s, int[] indexes, GrowthObservation obs = GrowthObservation.NoGrowth) =>
        L.RunAsync(service => service.SaveBatchConfirmatoryPlateReadingsAsync(s.SampleId,
            new(indexes.Select(i => new BatchConfirmatoryPlateReadingInput(s.Observations[i], 0, s.MaterialId, obs)).ToList()), fixture.SeededUserId));

    private async Task<TestOrder> OrderAsync(ConfirmatoryLocationsPostgresTests.Scene s)
    {
        await using var assert = fixture.CreateDbContext();
        return await assert.TestOrders.AsNoTracking().SingleAsync(o => o.Id == s.OrderId);
    }

    private async Task<List<WorkflowHistory>> HistoryAsync(ConfirmatoryLocationsPostgresTests.Scene s)
    {
        await using var assert = fixture.CreateDbContext();
        return await assert.WorkflowHistories.AsNoTracking().Where(h => h.TestOrderId == s.OrderId).OrderBy(h => h.Id).ToListAsync();
    }

    private async Task AllowResultEntryAsync(ConfirmatoryLocationsPostgresTests.Scene s)
    {
        await using var arrange = fixture.CreateDbContext();
        foreach (var result in await arrange.WorkflowStepResults.Where(r => r.TestOrderId == s.OrderId && r.StepType == StepType.BrothEnrichment).ToListAsync())
            result.IsSharedSessionStep = true;
        await arrange.SaveChangesAsync();
    }

    // ------------------------------------------------------------------ N1

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task A_test_without_shared_enrichment_leaves_Incubating_when_its_start_closes_and_the_session_completes()
    {
        var s = await L.SeedAsync(IncubationStartRacePostgresTests.Done.SelectivePlating, withBroth: false, orderStep: WorkflowStep.Running);

        var started = await StartAsync(s, s.Locations);
        var open = Assert.Single(started.AssignedTests);
        Assert.False(open.RequiresTsb);
        Assert.Equal(WorkflowStep.Incubating.ToString(), open.CurrentStep);
        // Open and past its minimum time (started two days ago): the resolver lets results be entered.
        Assert.Equal("AWAITING_RESULTS", open.TestSessionState);

        var closed = await ReadAsync(s, [0, 1, 2]);

        Assert.Equal(WorkflowStep.Running, (await OrderAsync(s)).CurrentStep);
        var moved = (await HistoryAsync(s)).Last();
        Assert.Equal((WorkflowStep.Incubating, WorkflowStep.Running), (moved.FromStep, moved.ToStep));
        Assert.Equal(fixture.SeededUserId, moved.PerformedByUserId);
        Assert.NotEqual("INCUBATING", Assert.Single(closed.AssignedTests).TestSessionState);

        var completed = await L.RunAsync(service => service.CompleteSessionAsync(s.SampleId, fixture.SeededUserId));
        Assert.Equal(WorkflowStep.Ready.ToString(), Assert.Single(completed.AssignedTests).CurrentStep);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task A_second_group_on_the_same_order_goes_to_Incubating_again_and_back_when_it_closes()
    {
        var s = await L.SeedAsync(IncubationStartRacePostgresTests.Done.SelectivePlating, withBroth: false, orderStep: WorkflowStep.Running);
        await StartAsync(s, [s.Locations[0], s.Locations[1]]);
        await ReadAsync(s, [0, 1]);
        Assert.Equal(WorkflowStep.Running, (await OrderAsync(s)).CurrentStep);

        await StartAsync(s, [s.Locations[2]], lotId: s.SecondLotId);
        Assert.Equal(WorkflowStep.Incubating, (await OrderAsync(s)).CurrentStep);
        await ReadAsync(s, [2]);

        Assert.Equal(WorkflowStep.Running, (await OrderAsync(s)).CurrentStep);
        var moves = (await HistoryAsync(s)).Where(h => h.ToStep == WorkflowStep.Running && h.FromStep == WorkflowStep.Incubating).ToList();
        Assert.Equal(2, moves.Count);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task An_order_with_another_open_incubation_stays_Incubating_when_the_start_closes()
    {
        var s = await L.SeedAsync(IncubationStartRacePostgresTests.Done.SelectivePlating, withBroth: false, orderStep: WorkflowStep.Running);
        await StartAsync(s, s.Locations);
        await using (var arrange = fixture.CreateDbContext())
        {
            arrange.Incubations.Add(new Incubation
            {
                TestOrderId = s.OrderId, StepNumber = 9, StepName = "Other open step", StageNumber = 1, IncubatorEquipmentId = s.Chain.IncubatorId,
                StartedAt = DateTime.UtcNow.AddHours(-1), IncubationStartUtc = DateTime.UtcNow.AddHours(-1), IncubationEndUtc = DateTime.UtcNow.AddHours(20),
                StartedByUserId = fixture.SeededUserId,
            });
            await arrange.SaveChangesAsync();
        }
        var before = (await HistoryAsync(s)).Count;

        await ReadAsync(s, [0, 1, 2]);

        Assert.Equal(WorkflowStep.Incubating, (await OrderAsync(s)).CurrentStep);
        Assert.Equal(before, (await HistoryAsync(s)).Count);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task An_order_in_another_step_is_not_touched_when_its_start_closes()
    {
        var s = await L.SeedAsync(IncubationStartRacePostgresTests.Done.SelectivePlating, withBroth: false, orderStep: WorkflowStep.Running);
        await StartAsync(s, s.Locations);
        await using (var arrange = fixture.CreateDbContext())
        {
            var order = await arrange.TestOrders.SingleAsync(o => o.Id == s.OrderId);
            order.CurrentStep = WorkflowStep.Ready;
            await arrange.SaveChangesAsync();
        }
        var before = (await HistoryAsync(s)).Count;

        await ReadAsync(s, [0, 1, 2]);

        Assert.Equal(WorkflowStep.Ready, (await OrderAsync(s)).CurrentStep);
        Assert.Equal(before, (await HistoryAsync(s)).Count);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task The_enrichment_chain_closes_its_start_and_completes_as_before()
    {
        var s = await L.SeedAsync(IncubationStartRacePostgresTests.Done.SelectivePlating);
        await AllowResultEntryAsync(s);
        await StartAsync(s, s.Locations);

        await ReadAsync(s, [0, 1, 2]);

        Assert.Equal(WorkflowStep.Running, (await OrderAsync(s)).CurrentStep);
        var completed = await L.RunAsync(service => service.CompleteSessionAsync(s.SampleId, fixture.SeededUserId));
        Assert.Equal(WorkflowStep.Ready.ToString(), Assert.Single(completed.AssignedTests).CurrentStep);
    }

    // ------------------------------------------------------------------ items 1 and N12: the start's own checks

    private ConfirmatoryRound4PostgresTests R4 => new(fixture, output);

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-004")]
    public async Task A_start_with_the_same_material_at_two_positions_is_refused_with_its_code_and_nothing_is_written()
    {
        var s = await L.SeedAsync();
        var (_, lot2) = await R4.AddSecondMediumAsync(s, requireTwo: true);

        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            R4.StartWithAsync(s, [s.Locations[0]], [s.MaterialId, s.MaterialId], [s.Chain.ConfirmLotId, lot2]));

        Assert.Equal("Pathogen.ConfirmatoryMaterialDuplicated", refused.Code);
        Assert.Empty(await L.IncubationsAsync(s));
        Assert.Equal(0, await L.using_(db => db.IncubationLocations.AsNoTracking().CountAsync(l => s.Locations.Contains(l.SampleLocationId))));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-004")]
    public async Task A_lot_that_is_not_of_the_material_named_for_its_position_is_refused_and_nothing_is_written()
    {
        var s = await L.SeedAsync();
        var (material2, lot2) = await R4.AddSecondMediumAsync(s, requireTwo: true);

        // Position 2 names material2 but carries the lot of the first medium.
        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            R4.StartWithAsync(s, [s.Locations[0]], [s.MaterialId, material2], [s.Chain.ConfirmLotId, s.Chain.ConfirmLotId]));

        Assert.Equal("Pathogen.ConfirmatoryLotNotOfMaterial", refused.Code);
        Assert.Equal("2", refused.Parameters!["position"]);
        Assert.Empty(await L.IncubationsAsync(s));

        // The matching lots start.
        await R4.StartWithAsync(s, [s.Locations[0]], [s.MaterialId, material2], [s.Chain.ConfirmLotId, lot2]);
        Assert.Single(await L.IncubationsAsync(s));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-004")]
    public async Task A_start_without_a_lot_is_refused_with_its_code_instead_of_a_foreign_key_error()
    {
        var s = await L.SeedAsync();

        var none = await Assert.ThrowsAsync<BusinessRuleException>(() => L.RunAsync(service => service.StartSharedConfirmatorySetupAsync(s.SampleId,
            new BatchConfirmatorySetupRequest(s.OrderId, [s.Locations[0]], [s.MaterialId], [], s.Chain.IncubatorId, DateTime.UtcNow.AddDays(-2)), fixture.SeededUserId)));
        var zero = await Assert.ThrowsAsync<BusinessRuleException>(() => L.RunAsync(service => service.StartSharedConfirmatorySetupAsync(s.SampleId,
            new BatchConfirmatorySetupRequest(s.OrderId, [s.Locations[0]], [s.MaterialId], [0], s.Chain.IncubatorId, DateTime.UtcNow.AddDays(-2)), fixture.SeededUserId)));

        Assert.Equal("Pathogen.ConfirmatoryLotRequired", none.Code);
        Assert.Equal("Pathogen.ConfirmatoryLotRequired", zero.Code);
        Assert.Empty(await L.IncubationsAsync(s));
    }

    // ------------------------------------------------------------------ item 3: a stored plate decides its own medium

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task A_stored_plate_keeps_its_medium_when_the_location_later_joins_a_start_with_another_medium_at_that_position()
    {
        var s = await L.SeedAsync();
        var (material2, lot2) = await R4.AddSecondMediumAsync(s, requireTwo: true);
        await using (var arrange = fixture.CreateDbContext())
        {
            arrange.ConfirmatoryPlateObservations.Add(new ConfirmatoryPlateObservation
            {
                LocationPathogenObservationId = s.Observations[0], SampleLocationId = s.Locations[0], MaterialId = s.MaterialId, MediumIndex = 0,
                Observation = GrowthObservation.GrowthConforming, RecordedByUserId = fixture.SeededUserId, RecordedAtUtc = DateTime.UtcNow.AddDays(-1),
                ExpectedAppearanceSnapshot = "Stored appearance of the first medium",
            });
            await arrange.SaveChangesAsync();
        }
        // The new start puts the second medium at position 1 of the screen (index 0): different from the stored plate.
        await R4.StartWithAsync(s, [s.Locations[0]], [material2, s.MaterialId], [lot2, s.Chain.ConfirmLotId]);

        // The screen sends the start's medium for that position; the stored plate keeps the medium it was read on.
        await R4.SaveAsync(s, (0, 0, material2, GrowthObservation.NoGrowth));

        var plate = Assert.Single(await R4.PlatesAsync(s, 0));
        Assert.Equal(s.MaterialId, plate.MaterialId);
        Assert.NotEqual(material2, plate.MaterialId);
        Assert.Equal("Stored appearance of the first medium", plate.ExpectedAppearanceSnapshot);
        Assert.Equal(0, plate.MediumIndex);
        Assert.Equal(GrowthObservation.NoGrowth, plate.Observation);
        Assert.Equal(fixture.SeededUserId, plate.RecordedByUserId);
    }

    // ------------------------------------------------------------------ item 7: the start's saved media decide when it closes

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-004")]
    public async Task A_start_made_with_one_medium_closes_when_it_is_read_even_if_the_configured_count_was_raised_meanwhile()
    {
        var s = await L.SeedAsync();
        await StartAsync(s, s.Locations);
        await using (var arrange = fixture.CreateDbContext())
        {
            var step = await arrange.TestWorkflowSteps.SingleAsync(x => x.StepName == "Confirmatory Plating"
                && x.TestDefinition!.Code == arrange.TestOrders.Where(o => o.Id == s.OrderId).Select(o => o.TestCode).First());
            step.ConfirmatoryMediaCount = 2;
            await arrange.SaveChangesAsync();
        }

        await ReadAsync(s, [0, 1, 2]);

        Assert.NotNull(Assert.Single(await L.IncubationsAsync(s)).CompletedAt);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-004")]
    public async Task A_start_made_with_two_media_stays_open_until_both_are_read_even_if_the_configured_count_was_lowered_meanwhile()
    {
        var s = await L.SeedAsync();
        var (material2, lot2) = await R4.AddSecondMediumAsync(s, requireTwo: true);
        await R4.StartWithAsync(s, s.Locations, [s.MaterialId, material2], [s.Chain.ConfirmLotId, lot2]);
        await using (var arrange = fixture.CreateDbContext())
        {
            var step = await arrange.TestWorkflowSteps.SingleAsync(x => x.StepName == "Confirmatory Plating"
                && x.TestDefinition!.Code == arrange.TestOrders.Where(o => o.Id == s.OrderId).Select(o => o.TestCode).First());
            step.ConfirmatoryMediaCount = 1;
            await arrange.SaveChangesAsync();
        }

        await ReadAsync(s, [0, 1, 2]);
        Assert.Null(Assert.Single(await L.IncubationsAsync(s)).CompletedAt);

        await R4.SaveAsync(s, (0, 1, material2, GrowthObservation.GrowthConforming), (1, 1, material2, GrowthObservation.GrowthConforming), (2, 1, material2, GrowthObservation.GrowthConforming));
        Assert.NotNull(Assert.Single(await L.IncubationsAsync(s)).CompletedAt);
    }

    // ------------------------------------------------------------------ item 8: repair of data left by the old defect

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task Saving_an_unchanged_primary_of_a_pending_location_with_complete_plates_applies_the_agreement_rule_and_changes_nothing_else()
    {
        var s = await L.SeedAsync(IncubationStartRacePostgresTests.Done.SelectivePlating);
        await AllowResultEntryAsync(s);
        var code = await L.using_(db => db.TestOrders.AsNoTracking().Where(o => o.Id == s.OrderId).Select(o => o.TestCode).SingleAsync());
        var plateTime = new DateTime(DateTime.UtcNow.AddHours(-3).Ticks / TimeSpan.TicksPerSecond * TimeSpan.TicksPerSecond, DateTimeKind.Utc);
        await using (var arrange = fixture.CreateDbContext())
        {
            arrange.ConfirmatoryPlateObservations.Add(new ConfirmatoryPlateObservation
            {
                LocationPathogenObservationId = s.Observations[0], SampleLocationId = s.Locations[0], MaterialId = s.MaterialId, MediumIndex = 0,
                Observation = GrowthObservation.NoGrowth, RecordedByUserId = fixture.SeededUserId, RecordedAtUtc = plateTime,
            });
            // What the old defect left: the location stayed "pending" although its plates are complete.
            (await arrange.SampleLocations.SingleAsync(l => l.Id == s.Locations[0])).Status = ResultStatus.PendingConfirmation;
            await arrange.SaveChangesAsync();
        }
        var before = await L.using_(db => db.LocationPathogenObservations.AsNoTracking().SingleAsync(o => o.Id == s.Observations[0]));

        await L.RunAsync(service => service.SavePrimaryObservationsAsync(s.SampleId,
            new SavePrimaryObservationsRequest([new PrimaryObservationInput(s.Locations[0], code, GrowthObservation.GrowthConforming)]), fixture.SeededUserId));

        await using var assert = fixture.CreateDbContext();
        var location = await assert.SampleLocations.AsNoTracking().SingleAsync(l => l.Id == s.Locations[0]);
        Assert.NotEqual(ResultStatus.PendingConfirmation, location.Status);
        Assert.Equal(fixture.SeededUserId, location.EnteredByUserId);
        var primary = await assert.LocationPathogenObservations.AsNoTracking().SingleAsync(o => o.Id == s.Observations[0]);
        Assert.Equal((before.GrowthObservation, before.ObservedAt, before.ObservedByUserId), (primary.GrowthObservation, primary.ObservedAt, primary.ObservedByUserId));
        var plate = await assert.ConfirmatoryPlateObservations.AsNoTracking().SingleAsync(p => p.LocationPathogenObservationId == s.Observations[0]);
        Assert.Equal((GrowthObservation.NoGrowth, plateTime, s.MaterialId), (plate.Observation, plate.RecordedAtUtc, plate.MaterialId));
        var audit = await assert.AuditLogs.AsNoTracking().Where(a => a.EntityName == nameof(SampleLocation) && a.EntityId == s.Locations[0].ToString()).OrderBy(a => a.Id).LastAsync();
        Assert.Equal(fixture.SeededUserId, audit.UserId);
        Assert.Equal("Update", audit.Action);
        Assert.Equal(0, await assert.AuditLogs.AsNoTracking().CountAsync(a => a.EntityName == nameof(LocationPathogenObservation) && a.EntityId == s.Observations[0].ToString() && a.Action == "Update"));
    }

    // ------------------------------------------------------------------ N7: unchanged readings cause no write and no check

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task An_unchanged_reading_is_not_checked_for_a_photo_that_became_required_later()
    {
        var s = await L.SeedAsync();
        await StartAsync(s, s.Locations);
        await ReadAsync(s, [0], GrowthObservation.GrowthConforming);
        await using (var arrange = fixture.CreateDbContext())
        {
            var step = await arrange.TestWorkflowSteps.SingleAsync(x => x.StepName == "Confirmatory Plating"
                && x.TestDefinition!.Code == arrange.TestOrders.Where(o => o.Id == s.OrderId).Select(o => o.TestCode).First());
            step.PhotoRequired = true;
            await arrange.SaveChangesAsync();
        }
        var audits = await L.using_(db => db.AuditLogs.AsNoTracking().CountAsync());

        // A is re-sent exactly as stored: no photo is asked for, nothing is written.
        await ReadAsync(s, [0], GrowthObservation.GrowthConforming);

        await using var assert = fixture.CreateDbContext();
        Assert.False((await assert.SampleLocations.AsNoTracking().SingleAsync(l => l.Id == s.Locations[0])).PhotoRequiredAtReading);
        Assert.Equal(audits, await assert.AuditLogs.AsNoTracking().CountAsync());

        // A changed reading is still checked: C needs its photo now.
        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => ReadAsync(s, [0, 2], GrowthObservation.GrowthConforming));
        Assert.Equal("EvidencePhoto.Required", refused.Code);
        Assert.Empty(await R4.PlatesAsync(s, 2));
    }

    // ------------------------------------------------------------------ item 9: the closed-sample check comes after the lock

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task A_readings_save_waiting_for_the_order_lock_refuses_a_sample_closed_while_it_waited()
    {
        var s = await L.SeedAsync();
        await StartAsync(s, s.Locations);

        await using var holder = new Npgsql.NpgsqlConnection(fixture.TestConnectionString);
        await holder.OpenAsync();
        await using var tx = await holder.BeginTransactionAsync();
        await using (var lockCmd = new Npgsql.NpgsqlCommand("SELECT 1 FROM \"TestOrders\" WHERE \"Id\" = @id FOR UPDATE", holder, tx))
        {
            lockCmd.Parameters.AddWithValue("id", s.OrderId);
            await lockCmd.ExecuteScalarAsync();
        }

        await using var actDb = fixture.CreateDbContext();
        actDb.CurrentUserId = fixture.SeededUserId;
        await actDb.Database.OpenConnectionAsync();
        var pid = ((Npgsql.NpgsqlConnection)actDb.Database.GetDbConnection()).ProcessID;
        var service = TestServiceFactory.PathogenSession(actDb);
        var save = Task.Run(() => service.SaveBatchConfirmatoryPlateReadingsAsync(s.SampleId,
            new([new BatchConfirmatoryPlateReadingInput(s.Observations[0], 0, s.MaterialId, GrowthObservation.GrowthConforming)]), fixture.SeededUserId));

        var deadline = DateTime.UtcNow.AddSeconds(60);
        while (true)
        {
            var waiting = await L.using_(db => db.Database.SqlQuery<long>(
                $"SELECT count(*) AS \"Value\" FROM pg_stat_activity WHERE pid = {pid} AND wait_event_type = 'Lock'").SingleAsync());
            if (waiting > 0) break;
            Assert.False(save.IsCompleted, "The save finished without waiting for the lock.");
            Assert.True(DateTime.UtcNow < deadline, "The save never waited on the lock.");
            await Task.Delay(20);
        }
        await using (var change = new Npgsql.NpgsqlCommand("UPDATE \"Samples\" SET \"Status\" = @status WHERE \"Id\" = @id", holder, tx))
        {
            change.Parameters.AddWithValue("status", (int)SampleStatus.Cancelled);
            change.Parameters.AddWithValue("id", s.SampleId);
            await change.ExecuteNonQueryAsync();
        }
        await tx.CommitAsync();

        await Assert.ThrowsAnyAsync<BusinessRuleException>(() => save.WaitAsync(TimeSpan.FromSeconds(60)));
        Assert.Empty(await R4.PlatesAsync(s, 0));
    }

    // ------------------------------------------------------------------ item 12: two orders in one save

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-004")]
    public async Task One_save_for_two_orders_closes_the_start_that_is_fully_read_and_leaves_the_other_open()
    {
        var chain = await new IncubationStartRacePostgresTests(fixture, output).SeedChainAsync(IncubationStartRacePostgresTests.Done.SelectivePlating, orders: 2);
        var locations = new List<SampleLocation>();
        var observations = new List<LocationPathogenObservation>();
        await using (var arrange = fixture.CreateDbContext())
        {
            foreach (var orderId in chain.OrderIds)
                for (var i = 0; i < 2; i++)
                {
                    var location = new SampleLocation { SampleId = chain.SampleId, TestOrderId = orderId };
                    locations.Add(location);
                    observations.Add(new LocationPathogenObservation
                    {
                        SampleLocation = location, TestOrderId = orderId, GrowthObservation = GrowthObservation.GrowthConforming,
                        ObservedByUserId = fixture.SeededUserId, ObservedAt = DateTime.UtcNow.AddHours(-24),
                    });
                }
            arrange.LocationPathogenObservations.AddRange(observations);
            await arrange.SaveChangesAsync();
        }
        foreach (var (orderId, first) in new[] { (chain.OrderIds[0], 0), (chain.OrderIds[1], 2) })
            await L.RunAsync(service => service.StartSharedConfirmatorySetupAsync(chain.SampleId,
                new BatchConfirmatorySetupRequest(orderId, [locations[first].Id, locations[first + 1].Id], [chain.ConfirmMaterialId], [chain.ConfirmLotId], chain.IncubatorId, DateTime.UtcNow.AddDays(-2)), fixture.SeededUserId));

        // Both locations of order 1 are read, only one of order 2.
        await L.RunAsync(service => service.SaveBatchConfirmatoryPlateReadingsAsync(chain.SampleId,
            new SaveBatchConfirmatoryPlateReadingsRequest(new[] { 0, 1, 2 }.Select(i => new BatchConfirmatoryPlateReadingInput(observations[i].Id, 0, chain.ConfirmMaterialId, GrowthObservation.GrowthConforming)).ToList()), fixture.SeededUserId));

        await using var assert = fixture.CreateDbContext();
        var first1 = await assert.Incubations.AsNoTracking().SingleAsync(i => i.TestOrderId == chain.OrderIds[0] && i.StepName == "Confirmatory Plating");
        var second = await assert.Incubations.AsNoTracking().SingleAsync(i => i.TestOrderId == chain.OrderIds[1] && i.StepName == "Confirmatory Plating");
        Assert.NotNull(first1.CompletedAt);
        Assert.Null(second.CompletedAt);
    }

    // ------------------------------------------------------------------ item 13: the latest plate at a position decides

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task When_two_plates_share_a_position_the_latest_decides_the_location_result_once_the_second_position_is_read()
    {
        var s = await L.SeedAsync();
        var (material2, _) = await R4.AddSecondMediumAsync(s, requireTwo: true);
        var (material3, lot3) = await R4.AddSecondMediumAsync(s, requireTwo: true);
        await R4.StartWithAsync(s, [s.Locations[0]], [s.MaterialId, material3], [s.Chain.ConfirmLotId, lot3]);
        await using (var arrange = fixture.CreateDbContext())
        {
            // Old data: two plates at position 1, the earlier one with growth, the later one without.
            arrange.ConfirmatoryPlateObservations.AddRange(
                new ConfirmatoryPlateObservation { LocationPathogenObservationId = s.Observations[0], SampleLocationId = s.Locations[0], MaterialId = s.MaterialId, MediumIndex = 0,
                    Observation = GrowthObservation.GrowthConforming, RecordedByUserId = fixture.SeededUserId, RecordedAtUtc = DateTime.UtcNow.AddHours(-2) },
                new ConfirmatoryPlateObservation { LocationPathogenObservationId = s.Observations[0], SampleLocationId = s.Locations[0], MaterialId = material2, MediumIndex = 0,
                    Observation = GrowthObservation.NoGrowth, RecordedByUserId = fixture.SeededUserId, RecordedAtUtc = DateTime.UtcNow.AddHours(-1) });
            await arrange.SaveChangesAsync();
        }

        // Position 2 is read: now both positions exist and the agreement rule runs on the latest plate of each.
        await R4.SaveAsync(s, (0, 1, material3, GrowthObservation.NoGrowth));

        await using var assert = fixture.CreateDbContext();
        var location = await assert.SampleLocations.AsNoTracking().SingleAsync(l => l.Id == s.Locations[0]);
        Assert.Equal(ResultStatus.Absent, location.Status);
    }

    // ------------------------------------------------------------------ N11: the matrix counts distinct positions

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task The_result_matrix_does_not_call_two_plates_at_one_position_a_completed_set_of_two_media()
    {
        var s = await L.SeedAsync();
        var (material2, _) = await R4.AddSecondMediumAsync(s, requireTwo: true);
        await using (var arrange = fixture.CreateDbContext())
        {
            // Old data: two plates, both at position 1; position 2 was never read.
            arrange.ConfirmatoryPlateObservations.AddRange(
                new ConfirmatoryPlateObservation { LocationPathogenObservationId = s.Observations[0], SampleLocationId = s.Locations[0], MaterialId = s.MaterialId, MediumIndex = 0,
                    Observation = GrowthObservation.GrowthConforming, RecordedByUserId = fixture.SeededUserId, RecordedAtUtc = DateTime.UtcNow.AddHours(-2) },
                new ConfirmatoryPlateObservation { LocationPathogenObservationId = s.Observations[0], SampleLocationId = s.Locations[0], MaterialId = material2, MediumIndex = 0,
                    Observation = GrowthObservation.NoGrowth, RecordedByUserId = fixture.SeededUserId, RecordedAtUtc = DateTime.UtcNow.AddHours(-1) });
            await arrange.SaveChangesAsync();
        }

        var session = await L.RunAsync(service => service.GetSessionAsync(s.SampleId));

        var cell = session!.ResultMatrix.Single(c => c.SampleLocationId == s.Locations[0] && c.TestCode != null && c.ConfirmatoryPlates != null);
        Assert.Equal("Eligible", cell.ConfirmationStatus);
    }
}
