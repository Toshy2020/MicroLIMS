using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// G45 item 11: a session confirmatory start saves the locations it covers; the incubation closes when every one of
// them is read; a reading is accepted only for a covered location (starts made before the list existed excepted).
[Collection("PostgresDatabaseCollection")]
public class ConfirmatoryLocationsPostgresTests(PostgresTestFixture fixture, Xunit.Abstractions.ITestOutputHelper output)
{
    private const string Step = "Confirmatory Plating";

    internal sealed record Scene(
        IncubationStartRacePostgresTests.Chain Chain, int[] Locations, int[] Observations, int SecondLotId, int SecondIncubatorId)
    {
        public int SampleId => Chain.SampleId;
        public int OrderId => Chain.OrderIds[0];
        public int MaterialId => Chain.ConfirmMaterialId;
    }

    private IncubationStartRacePostgresTests Seeder() => new(fixture, output);

    // One order of a sample with three locations, each with a growth observation (so each can be confirmed), a
    // second lot of the same confirmatory medium and a second incubator.
    internal async Task<Scene> SeedAsync(IncubationStartRacePostgresTests.Done done = IncubationStartRacePostgresTests.Done.Nothing,
        bool withBroth = true, WorkflowStep orderStep = WorkflowStep.Incubating)
    {
        var chain = await Seeder().SeedChainAsync(done, orders: 1, orderStep: orderStep, withBroth: withBroth);
        await using var db = fixture.CreateDbContext();
        var uid = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var locations = new List<SampleLocation>();
        var observations = new List<LocationPathogenObservation>();
        for (var i = 0; i < 3; i++)
        {
            var location = new SampleLocation { SampleId = chain.SampleId, TestOrderId = chain.OrderIds[0] };
            locations.Add(location);
            var observation = new LocationPathogenObservation
            {
                SampleLocation = location, TestOrderId = chain.OrderIds[0], GrowthObservation = GrowthObservation.GrowthConforming,
                ObservedByUserId = fixture.SeededUserId, ObservedAt = DateTime.UtcNow.AddHours(-24),
            };
            observations.Add(observation);
        }
        var lot = await db.Media.AsNoTracking().SingleAsync(m => m.Id == chain.ConfirmLotId);
        var secondLot = new Media
        {
            MaterialId = lot.MaterialId, LotNumber = $"TSI2-{uid}", IsReleasedForUse = true, ApprovalStatus = ApprovalGateStatus.Approved,
            PreparedAt = DateTime.UtcNow.AddDays(-1), ExpiryDate = new DateTime(2099, 1, 1, 0, 0, 0, DateTimeKind.Utc),
            PreparedByUserId = fixture.SeededUserId,
        };
        var secondIncubator = new Equipment
        {
            Type = EquipmentType.Incubator, SectionId = fixture.SeededSectionId, Code = $"RC-INC2-{uid}", Name = $"Incubator two {uid}", SetPointTemperature = 33,
        };
        db.AddRange(secondLot, secondIncubator);
        db.LocationPathogenObservations.AddRange(observations);
        await db.SaveChangesAsync();
        return new Scene(chain, locations.Select(l => l.Id).ToArray(), observations.Select(o => o.Id).ToArray(), secondLot.Id, secondIncubator.Id);
    }

    internal Task RunAsync(Func<PathogenSessionService, Task> action, int? userId = null) => RunAsync(async s => { await action(s); return 0; }, userId);

    internal async Task<T> RunAsync<T>(Func<PathogenSessionService, Task<T>> action, int? userId = null)
    {
        await using var db = fixture.CreateDbContext();
        db.CurrentUserId = userId ?? fixture.SeededUserId;
        return await action(TestServiceFactory.PathogenSession(db));
    }

    internal Task<PathogenTestingSessionDto> StartAsync(Scene s, int[] locationIds, bool second = false, DateTime? startUtc = null) => RunAsync(service =>
        service.StartSharedConfirmatorySetupAsync(s.SampleId,
            new BatchConfirmatorySetupRequest(s.OrderId, locationIds.ToList(), [s.MaterialId], [second ? s.SecondLotId : s.Chain.ConfirmLotId],
                second ? s.SecondIncubatorId : s.Chain.IncubatorId, startUtc), fixture.SeededUserId));

    internal Task<PathogenTestingSessionDto> ReadAsync(Scene s, int[] locationIndexes, GrowthObservation observation = GrowthObservation.GrowthConforming) => RunAsync(service =>
        service.SaveBatchConfirmatoryPlateReadingsAsync(s.SampleId,
            new(locationIndexes.Select(i => new BatchConfirmatoryPlateReadingInput(s.Observations[i], 0, s.MaterialId, observation)).ToList()),
            fixture.SeededUserId));

    internal async Task<List<Incubation>> IncubationsAsync(Scene s)
    {
        await using var assert = fixture.CreateDbContext();
        return await assert.Incubations.AsNoTracking().Include(i => i.CoveredLocations)
            .Where(i => i.TestOrderId == s.OrderId && i.StepName == Step).OrderBy(i => i.Id).ToListAsync();
    }

    private async Task<(int Audits, int Plates, int Rows)> CountsAsync(Scene s)
    {
        await using var assert = fixture.CreateDbContext();
        return (await assert.AuditLogs.AsNoTracking().CountAsync(),
            await assert.ConfirmatoryPlateObservations.AsNoTracking().CountAsync(p => s.Observations.Contains(p.LocationPathogenObservationId!.Value)),
            await assert.IncubationLocations.AsNoTracking().CountAsync(l => s.Locations.Contains(l.SampleLocationId)));
    }

    // ------------------------------------------------------------------ lifecycle

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-004")]
    public async Task A_start_covers_its_locations_closes_when_all_are_read_and_the_next_location_starts_with_its_own_lot_and_incubator()
    {
        var s = await SeedAsync();

        var started = await StartAsync(s, [s.Locations[0], s.Locations[1]]);

        var first = Assert.Single(await IncubationsAsync(s));
        Assert.Null(first.CompletedAt);
        Assert.Equal(new[] { s.Locations[0], s.Locations[1] }.OrderBy(x => x), first.CoveredLocations.Select(l => l.SampleLocationId).OrderBy(x => x));
        var dto = Assert.Single(Assert.Single(started.AssignedTests).ConfirmatoryStarts!);
        Assert.True(dto.IsOpen);
        Assert.True(dto.HasLocationList);
        Assert.Equal(first.CoveredLocations.Select(l => l.SampleLocationId).OrderBy(x => x), dto.LocationIds);

        // While it is open a further start of this order's step is refused, and nothing is written.
        var before = await CountsAsync(s);
        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => StartAsync(s, [s.Locations[2]], second: true));
        Assert.Equal("Pathogen.IncubationAlreadyStarted", refused.Code);
        Assert.Equal(before, await CountsAsync(s));

        // One of two read: still open. Both read: closed by the reader, at the clock's time.
        await ReadAsync(s, [0]);
        Assert.Null(Assert.Single(await IncubationsAsync(s)).CompletedAt);
        var readAt = DateTime.UtcNow;
        await ReadAsync(s, [1]);
        var closed = Assert.Single(await IncubationsAsync(s));
        Assert.NotNull(closed.CompletedAt);
        Assert.InRange(closed.CompletedAt!.Value, readAt.AddSeconds(-5), DateTime.UtcNow.AddSeconds(5));
        Assert.Equal(fixture.SeededUserId, closed.CompletedByUserId);

        // C starts with another lot and incubator, is read, and closes on its own.
        var next = await StartAsync(s, [s.Locations[2]], second: true);
        var all = await IncubationsAsync(s);
        Assert.Equal(2, all.Count);
        var second = all[1];
        Assert.Null(second.CompletedAt);
        Assert.Equal(s.SecondIncubatorId, second.IncubatorEquipmentId);
        Assert.Equal(s.SecondLotId, second.MediaId);
        Assert.Equal([s.Locations[2]], second.CoveredLocations.Select(l => l.SampleLocationId));
        Assert.Equal(new[] { false, true }, Assert.Single(next.AssignedTests).ConfirmatoryStarts!.Select(x => x.IsOpen));
        await ReadAsync(s, [2]);
        Assert.NotNull((await IncubationsAsync(s))[1].CompletedAt);
        Assert.Equal(closed.CompletedAt, (await IncubationsAsync(s))[0].CompletedAt);

        // Every change is audited: the saved locations, and the close with its user.
        await using var assert = fixture.CreateDbContext();
        var rowIds = (await assert.IncubationLocations.AsNoTracking().Where(l => s.Locations.Contains(l.SampleLocationId)).Select(l => l.Id.ToString()).ToListAsync());
        var locationAudits = await assert.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == nameof(IncubationLocation) && rowIds.Contains(a.EntityId)).ToListAsync();
        Assert.Equal(rowIds.Count, locationAudits.Count);
        Assert.All(locationAudits, a => { Assert.Equal("Create", a.Action); Assert.Equal(fixture.SeededUserId, a.UserId); });
        Assert.Equal(s.Locations.Length, rowIds.Count);
        var closeAudit = await assert.AuditLogs.AsNoTracking().SingleAsync(a =>
            a.EntityName == nameof(Incubation) && a.EntityId == closed.Id.ToString() && a.Action == "Update");
        Assert.Equal(fixture.SeededUserId, closeAudit.UserId);
        Assert.Contains("CompletedAt", closeAudit.NewValue);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-004")]
    public async Task A_correction_after_the_close_is_accepted_and_neither_reopens_nor_moves_the_close()
    {
        var s = await SeedAsync();
        await StartAsync(s, [s.Locations[0]]);
        await ReadAsync(s, [0]);
        var closed = Assert.Single(await IncubationsAsync(s));
        Assert.NotNull(closed.CompletedAt);

        await ReadAsync(s, [0], GrowthObservation.GrowthNonConforming);

        var after = Assert.Single(await IncubationsAsync(s));
        Assert.Equal(closed.CompletedAt, after.CompletedAt);
        Assert.Equal(closed.CompletedByUserId, after.CompletedByUserId);
        await using var assert = fixture.CreateDbContext();
        var plate = await assert.ConfirmatoryPlateObservations.AsNoTracking().SingleAsync(p => p.LocationPathogenObservationId == s.Observations[0]);
        Assert.Equal(GrowthObservation.GrowthNonConforming, plate.Observation);
    }

    // ------------------------------------------------------------------ refusals

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-004")]
    public async Task A_reading_for_a_location_no_start_covers_is_refused_with_the_whole_save_and_nothing_is_written()
    {
        var s = await SeedAsync();
        await StartAsync(s, [s.Locations[0], s.Locations[1]]);
        var before = await CountsAsync(s);

        // The covered location A is in the same request as uncovered C: the whole save is refused.
        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => ReadAsync(s, [0, 2]));

        Assert.Equal("Pathogen.ConfirmatoryLocationNotCovered", refused.Code);
        Assert.Equal($"No confirmatory incubation covers: Location #{s.Locations[2]}.", refused.Message);
        Assert.Equal(before, await CountsAsync(s));
        Assert.Null(Assert.Single(await IncubationsAsync(s)).CompletedAt);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-004")]
    public async Task A_start_without_a_saved_list_keeps_accepting_readings_for_every_location_and_is_never_closed()
    {
        var s = await SeedAsync();
        await using (var arrange = fixture.CreateDbContext())
        {
            arrange.Incubations.Add(new Incubation
            {
                TestOrderId = s.OrderId, StepNumber = 4, StepName = Step, MediaId = s.Chain.ConfirmLotId, IncubatorEquipmentId = s.Chain.IncubatorId,
                StartedAt = DateTime.UtcNow.AddDays(-2), IncubationStartUtc = DateTime.UtcNow.AddDays(-2), IncubationEndUtc = DateTime.UtcNow.AddDays(-1),
                StartedByUserId = fixture.SeededUserId,
            });
            await arrange.SaveChangesAsync();
        }

        await ReadAsync(s, [0, 1, 2]);

        var legacy = Assert.Single(await IncubationsAsync(s));
        Assert.Empty(legacy.CoveredLocations);
        Assert.Null(legacy.CompletedAt);
        await using var assert = fixture.CreateDbContext();
        Assert.Equal(3, await assert.ConfirmatoryPlateObservations.AsNoTracking().CountAsync(p => s.Observations.Contains(p.LocationPathogenObservationId!.Value)));
        // Nothing is guessed or back-filled for it.
        Assert.Equal(0, await assert.IncubationLocations.AsNoTracking().CountAsync(l => l.IncubationId == legacy.Id));
        var dto = Assert.Single((await RunAsync(service => service.GetSessionAsync(s.SampleId)))!.AssignedTests).ConfirmatoryStarts!.Single();
        Assert.False(dto.HasLocationList);
        Assert.True(dto.IsOpen);
    }

    // A reading stored before this request, with no start behind it: a record made before installation.
    private async Task SeedStoredReadingAsync(Scene s, int index)
    {
        await using var arrange = fixture.CreateDbContext();
        var obs = await arrange.LocationPathogenObservations.AsNoTracking().SingleAsync(o => o.Id == s.Observations[index]);
        arrange.ConfirmatoryPlateObservations.Add(new ConfirmatoryPlateObservation
        {
            LocationPathogenObservationId = obs.Id, SampleLocationId = obs.SampleLocationId, MaterialId = s.MaterialId, MediumIndex = 0,
            Observation = GrowthObservation.GrowthConforming,
        });
        await arrange.SaveChangesAsync();
    }

    private async Task<(int Audits, int Plates, ApprovalStatus Status)> NothingWrittenSnapshotAsync(Scene s)
    {
        await using var assert = fixture.CreateDbContext();
        return (await assert.AuditLogs.AsNoTracking().CountAsync(),
            await assert.ConfirmatoryPlateObservations.AsNoTracking().CountAsync(p => s.Observations.Contains(p.LocationPathogenObservationId!.Value)),
            await assert.TestOrders.AsNoTracking().Where(o => o.Id == s.OrderId).Select(o => o.Status).SingleAsync());
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task A_reading_for_a_never_started_location_is_refused_and_nothing_is_written()
    {
        var s = await SeedAsync();
        var before = await NothingWrittenSnapshotAsync(s);

        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => ReadAsync(s, [0]));

        Assert.Equal("Pathogen.ConfirmatoryLocationNotCovered", refused.Code);
        Assert.Equal(before, await NothingWrittenSnapshotAsync(s));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task A_stored_reading_with_no_start_can_still_be_corrected_and_the_correction_is_audited()
    {
        var s = await SeedAsync();
        await SeedStoredReadingAsync(s, 0);
        var auditsBefore = (await NothingWrittenSnapshotAsync(s)).Audits;

        await ReadAsync(s, [0], GrowthObservation.GrowthNonConforming);

        await using var assert = fixture.CreateDbContext();
        var plate = await assert.ConfirmatoryPlateObservations.AsNoTracking().SingleAsync(p => p.LocationPathogenObservationId == s.Observations[0]);
        Assert.Equal(GrowthObservation.GrowthNonConforming, plate.Observation);
        Assert.True(await assert.AuditLogs.AsNoTracking().CountAsync() > auditsBefore);
        Assert.True(await assert.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(ConfirmatoryPlateObservation) && a.EntityId == plate.Id.ToString()));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task A_request_mixing_a_stored_reading_and_a_never_started_location_is_refused_as_a_whole()
    {
        var s = await SeedAsync();
        await SeedStoredReadingAsync(s, 0);
        var before = await NothingWrittenSnapshotAsync(s);

        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => ReadAsync(s, [0, 1], GrowthObservation.GrowthNonConforming));

        Assert.Equal("Pathogen.ConfirmatoryLocationNotCovered", refused.Code);
        Assert.Equal(before, await NothingWrittenSnapshotAsync(s));
        await using var assert = fixture.CreateDbContext();
        Assert.Equal(GrowthObservation.GrowthConforming,
            (await assert.ConfirmatoryPlateObservations.AsNoTracking().SingleAsync(p => p.LocationPathogenObservationId == s.Observations[0])).Observation);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-004")]
    public async Task A_location_a_start_of_this_step_already_covers_is_refused_and_the_first_record_is_kept()
    {
        var s = await SeedAsync();
        await StartAsync(s, [s.Locations[0]]);
        await ReadAsync(s, [0]);
        var kept = Assert.Single(await IncubationsAsync(s));
        var before = await CountsAsync(s);

        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => StartAsync(s, [s.Locations[0], s.Locations[2]], second: true));

        Assert.Equal("Pathogen.ConfirmatoryLocationAlreadyCovered", refused.Code);
        Assert.Equal(before, await CountsAsync(s));
        var after = Assert.Single(await IncubationsAsync(s));
        Assert.Equal(kept.Id, after.Id);
        Assert.Equal(kept.CompletedAt, after.CompletedAt);
        Assert.Equal(kept.IncubatorEquipmentId, after.IncubatorEquipmentId);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-004")]
    public async Task A_start_needs_distinct_locations_that_belong_to_the_sample()
    {
        var s = await SeedAsync();
        var other = await SeedAsync();

        var none = await Assert.ThrowsAsync<BusinessRuleException>(() => StartAsync(s, []));
        var twice = await Assert.ThrowsAsync<BusinessRuleException>(() => StartAsync(s, [s.Locations[0], s.Locations[0]]));
        var foreign = await Assert.ThrowsAsync<BusinessRuleException>(() => StartAsync(s, [other.Locations[0]]));

        Assert.Equal("Pathogen.ConfirmatoryLocationsRequired", none.Code);
        Assert.Equal("Pathogen.ConfirmatoryLocationsDuplicated", twice.Code);
        Assert.Equal("Pathogen.ConfirmatoryLocationNotOnSample", foreign.Code);
        Assert.Empty(await IncubationsAsync(s));
        Assert.Equal(0, (await CountsAsync(s)).Rows);
    }

    // ------------------------------------------------------------------ closing rules

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-004")]
    public async Task A_covered_location_corrected_to_no_growth_no_longer_holds_the_incubation_open()
    {
        var s = await SeedAsync(IncubationStartRacePostgresTests.Done.SelectivePlating);
        await using (var arrange = fixture.CreateDbContext())
        {
            // The enrichment was the sample's shared one, so result entry is allowed once the steps before are read.
            foreach (var result in await arrange.WorkflowStepResults.Where(r => r.TestOrderId == s.OrderId && r.StepType == StepType.BrothEnrichment).ToListAsync())
                result.IsSharedSessionStep = true;
            await arrange.SaveChangesAsync();
        }
        await StartAsync(s, [s.Locations[0], s.Locations[1]], startUtc: DateTime.UtcNow.AddDays(-2));
        await ReadAsync(s, [0]);
        Assert.Null(Assert.Single(await IncubationsAsync(s)).CompletedAt);
        var code = await using_(async db => await db.TestOrders.AsNoTracking().Where(o => o.Id == s.OrderId).Select(o => o.TestCode).SingleAsync());

        // The analyst corrects the primary observation of the unread location B to no growth.
        await RunAsync(service => service.SavePrimaryObservationsAsync(s.SampleId,
            new SavePrimaryObservationsRequest([new PrimaryObservationInput(s.Locations[1], code, GrowthObservation.NoGrowth)]), fixture.SeededUserId));

        var closed = Assert.Single(await IncubationsAsync(s));
        Assert.NotNull(closed.CompletedAt);
        Assert.Equal(fixture.SeededUserId, closed.CompletedByUserId);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task The_session_still_completes_is_corrected_and_completes_again_with_a_closed_confirmatory_start()
    {
        var s = await SeedAsync(IncubationStartRacePostgresTests.Done.SelectivePlating);
        await using (var arrange = fixture.CreateDbContext())
        {
            foreach (var result in await arrange.WorkflowStepResults.Where(r => r.TestOrderId == s.OrderId && r.StepType == StepType.BrothEnrichment).ToListAsync())
                result.IsSharedSessionStep = true;
            await arrange.SaveChangesAsync();
        }
        await StartAsync(s, s.Locations, startUtc: DateTime.UtcNow.AddDays(-2));
        await ReadAsync(s, [0, 1, 2]);
        Assert.NotNull(Assert.Single(await IncubationsAsync(s)).CompletedAt);

        await RunAsync(service => service.CompleteSessionAsync(s.SampleId, fixture.SeededUserId));
        Assert.Equal(ApprovalStatus.ResultEntered, await using_(db => db.TestOrders.AsNoTracking().Where(o => o.Id == s.OrderId).Select(o => o.Status).SingleAsync()));

        // Return to the analyst is not offered for this kind of workflow (the review refuses it, unchanged by this work),
        // so the path is: complete, correct a reading, complete again.
        // The analyst corrects a reading; the closed incubation neither reopens nor moves.
        var closedAt = Assert.Single(await IncubationsAsync(s)).CompletedAt;
        await ReadAsync(s, [0], GrowthObservation.GrowthNonConforming);
        Assert.Equal(closedAt, Assert.Single(await IncubationsAsync(s)).CompletedAt);

        await RunAsync(service => service.CompleteSessionAsync(s.SampleId, fixture.SeededUserId));
        Assert.Equal(ApprovalStatus.ResultEntered, await using_(db => db.TestOrders.AsNoTracking().Where(o => o.Id == s.OrderId).Select(o => o.Status).SingleAsync()));
    }

    internal async Task<T> using_<T>(Func<MicroLimsDbContext, Task<T>> action)
    {
        await using var db = fixture.CreateDbContext();
        return await action(db);
    }

    // ------------------------------------------------------------------ reset

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-002")]
    public async Task A_reset_removes_the_saved_locations_with_their_incubation_as_audited_deletions()
    {
        var s = await SeedAsync();
        await StartAsync(s, [s.Locations[0], s.Locations[1]]);
        var incubation = Assert.Single(await IncubationsAsync(s));
        var rowIds = incubation.CoveredLocations.Select(l => l.Id.ToString()).ToList();

        await RunAsync(service => service.ResetSessionAsync(s.SampleId, "Wrong incubator was chosen at the start", fixture.SeededUserId));

        Assert.Empty(await IncubationsAsync(s));
        await using var assert = fixture.CreateDbContext();
        Assert.Equal(0, await assert.IncubationLocations.AsNoTracking().CountAsync(l => l.IncubationId == incubation.Id));
        var deletions = await assert.AuditLogs.AsNoTracking()
            .Where(a => a.EntityName == nameof(IncubationLocation) && a.Action == "Delete" && rowIds.Contains(a.EntityId)).ToListAsync();
        Assert.Equal(2, deletions.Count);
        Assert.All(deletions, d => Assert.Equal(fixture.SeededUserId, d.UserId));
    }

    // ------------------------------------------------------------------ concurrency

    // A and B are each the last unread location of their request. Without the order lock both saves read "the other
    // plate is missing", neither closes, and the incubation stays open although everything is read.
    [PostgresFact]
    [Trait("Requirement", "FS-PAT-004")]
    public async Task Two_saves_of_the_last_readings_close_the_incubation_once()
    {
        var s = await SeedAsync();
        await StartAsync(s, [s.Locations[0], s.Locations[1]]);
        var seeder = Seeder();

        var race = await seeder.RunRaceAsync(
            async db => { db.CurrentUserId = fixture.SeededUserId; await TestServiceFactory.PathogenSession(db).SaveBatchConfirmatoryPlateReadingsAsync(s.SampleId,
                new([new(s.Observations[0], 0, s.MaterialId, GrowthObservation.GrowthConforming)]), fixture.SeededUserId); },
            async db => { db.CurrentUserId = fixture.SeededUserId; await TestServiceFactory.PathogenSession(db).SaveBatchConfirmatoryPlateReadingsAsync(s.SampleId,
                new([new(s.Observations[1], 0, s.MaterialId, GrowthObservation.GrowthConforming)]), fixture.SeededUserId); });

        Assert.Null(race.First);
        Assert.Null(race.Second);
        Assert.False(race.SecondWasHeldAtTheWrite, "The second save was not held back by the first.");
        Assert.True(race.SecondWaitedOnALock);
        Assert.NotNull(Assert.Single(await IncubationsAsync(s)).CompletedAt);
        Assert.Equal(2, (await CountsAsync(s)).Plates);
    }

    // The last reading and a start for the next location overlap: the start waits, then finds the incubation closed.
    [PostgresFact]
    [Trait("Requirement", "FS-PAT-004")]
    public async Task A_start_that_overlaps_the_closing_reading_waits_and_then_starts()
    {
        var s = await SeedAsync();
        await StartAsync(s, [s.Locations[0], s.Locations[1]]);
        await ReadAsync(s, [0]);
        var seeder = Seeder();

        var race = await seeder.RunRaceAsync(
            async db => { db.CurrentUserId = fixture.SeededUserId; await TestServiceFactory.PathogenSession(db).SaveBatchConfirmatoryPlateReadingsAsync(s.SampleId,
                new([new(s.Observations[1], 0, s.MaterialId, GrowthObservation.GrowthConforming)]), fixture.SeededUserId); },
            async db => { db.CurrentUserId = fixture.SeededUserId; await TestServiceFactory.PathogenSession(db).StartSharedConfirmatorySetupAsync(s.SampleId,
                new BatchConfirmatorySetupRequest(s.OrderId, [s.Locations[2]], [s.MaterialId], [s.SecondLotId], s.SecondIncubatorId, null), fixture.SeededUserId); });

        Assert.Null(race.First);
        Assert.Null(race.Second);
        Assert.True(race.SecondWaitedOnALock);
        var all = await IncubationsAsync(s);
        Assert.Equal(2, all.Count);
        Assert.NotNull(all[0].CompletedAt);
        Assert.Null(all[1].CompletedAt);
        Assert.Equal(1, all.Count(i => i.CompletedAt == null));
    }
}
