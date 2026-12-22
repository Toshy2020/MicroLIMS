using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// G45 round 4: the records of a first group stay true when a second group is started, the server (not the browser)
// decides the medium of a reading, unchanged data is not rewritten, and the closing rule sees fresh values.
[Collection("PostgresDatabaseCollection")]
public class ConfirmatoryRound4PostgresTests(PostgresTestFixture fixture, Xunit.Abstractions.ITestOutputHelper output)
{
    private ConfirmatoryLocationsPostgresTests L => new(fixture, output);

    // A second permitted confirmatory medium (its own product, material and released lot) on the order's step;
    // required = 2 makes the step ask for two media.
    internal async Task<(int MaterialId, int LotId)> AddSecondMediumAsync(ConfirmatoryLocationsPostgresTests.Scene s, bool requireTwo)
    {
        await using var db = fixture.CreateDbContext();
        var uid = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var product = new MediaProduct { Code = $"M2{uid[..6]}", Name = $"Second medium {uid}" };
        var lot = new Media
        {
            Material = new Material { SectionId = s.Chain.SectionId, BatchNumber = $"M2{uid}", MaterialName = product.Name, MediaProduct = product },
            LotNumber = $"M2-{uid}", IsReleasedForUse = true, ApprovalStatus = ApprovalGateStatus.Approved,
            PreparedAt = DateTime.UtcNow.AddDays(-1), ExpiryDate = new DateTime(2099, 1, 1, 0, 0, 0, DateTimeKind.Utc),
            PreparedByUserId = fixture.SeededUserId,
        };
        db.Media.Add(lot);
        var step = await db.TestWorkflowSteps.Include(x => x.StepMedia)
            .SingleAsync(x => x.StepName == "Confirmatory Plating" && x.TestDefinition!.Code == db.TestOrders.Where(o => o.Id == s.OrderId).Select(o => o.TestCode).First());
        step.StepMedia.Add(new TestWorkflowStepMedia { MediaProduct = product, IsRequired = true, IncubationMinHours = 18, IncubationMaxHours = 24, TempMin = 30, TempMax = 35 });
        if (requireTwo) step.ConfirmatoryMediaCount = 2;
        await db.SaveChangesAsync();
        return (lot.MaterialId, lot.Id);
    }

    internal Task<PathogenTestingSessionDto> StartWithAsync(ConfirmatoryLocationsPostgresTests.Scene s, int[] locations, int[] materials, int[] lots, bool secondIncubator = false) =>
        L.RunAsync(service => service.StartSharedConfirmatorySetupAsync(s.SampleId,
            new BatchConfirmatorySetupRequest(s.OrderId, locations.ToList(), materials.ToList(), lots.ToList(),
                secondIncubator ? s.SecondIncubatorId : s.Chain.IncubatorId, DateTime.UtcNow.AddDays(-2)), fixture.SeededUserId));

    internal Task<PathogenTestingSessionDto> SaveAsync(ConfirmatoryLocationsPostgresTests.Scene s, params (int Index, int Medium, int Material, GrowthObservation Obs)[] readings) =>
        L.RunAsync(service => service.SaveBatchConfirmatoryPlateReadingsAsync(s.SampleId,
            new(readings.Select(r => new BatchConfirmatoryPlateReadingInput(s.Observations[r.Index], r.Medium, r.Material, r.Obs)).ToList()), fixture.SeededUserId));

    internal async Task<List<ConfirmatoryPlateObservation>> PlatesAsync(ConfirmatoryLocationsPostgresTests.Scene s, params int[] indexes)
    {
        await using var assert = fixture.CreateDbContext();
        var ids = indexes.Select(i => s.Observations[i]).ToList();
        return await assert.ConfirmatoryPlateObservations.AsNoTracking()
            .Where(p => ids.Contains(p.LocationPathogenObservationId!.Value)).OrderBy(p => p.Id).ToListAsync();
    }

    private async Task<int> AuditCountAsync(string entity, IEnumerable<int> recordIds)
    {
        var ids = recordIds.Select(i => i.ToString()).ToList();
        await using var assert = fixture.CreateDbContext();
        return await assert.AuditLogs.AsNoTracking().CountAsync(a => a.EntityName == entity && ids.Contains(a.EntityId));
    }

    private Task<int> PlateCountAsync(ConfirmatoryLocationsPostgresTests.Scene s) =>
        L.using_(db => db.ConfirmatoryPlateObservations.AsNoTracking().CountAsync(p => s.Observations.Contains(p.LocationPathogenObservationId!.Value)));

    private async Task AllowResultEntryAsync(ConfirmatoryLocationsPostgresTests.Scene s)
    {
        await using var arrange = fixture.CreateDbContext();
        foreach (var result in await arrange.WorkflowStepResults.Where(r => r.TestOrderId == s.OrderId && r.StepType == StepType.BrothEnrichment).ToListAsync())
            result.IsSharedSessionStep = true;
        await arrange.SaveChangesAsync();
    }

    // ---------------------------------------------------------------- A1: the start records its media

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-004")]
    public async Task A_start_saves_its_media_exposes_them_and_the_reset_removes_them_as_audited_deletions()
    {
        var s = await L.SeedAsync();
        var session = await StartWithAsync(s, [s.Locations[0], s.Locations[1]], [s.MaterialId], [s.Chain.ConfirmLotId]);

        await using (var assert = fixture.CreateDbContext())
        {
            var incubation = await assert.Incubations.AsNoTracking().SingleAsync(i => i.TestOrderId == s.OrderId && i.StepName == "Confirmatory Plating");
            var medium = Assert.Single(await assert.IncubationMedia.AsNoTracking().Where(m => m.IncubationId == incubation.Id).ToListAsync());
            Assert.Equal(0, medium.MediumIndex);
            Assert.Equal(s.MaterialId, medium.MaterialId);
            Assert.Equal(s.Chain.ConfirmLotId, medium.MediaId);
            var audit = await assert.AuditLogs.AsNoTracking().SingleAsync(a => a.EntityName == nameof(IncubationMedium) && a.EntityId == medium.Id.ToString());
            Assert.Equal("Create", audit.Action);
            Assert.Equal(fixture.SeededUserId, audit.UserId);
            Assert.Contains(s.MaterialId.ToString(), audit.NewValue);
        }
        var dto = Assert.Single(Assert.Single(session.AssignedTests).ConfirmatoryStarts!);
        var shown = Assert.Single(dto.Media!);
        Assert.Equal((0, s.MaterialId, (int?)s.Chain.ConfirmLotId), (shown.MediumIndex, shown.MaterialId, shown.MediaLotId));

        var mediumId = await L.using_(db => db.IncubationMedia.AsNoTracking().Where(m => m.Incubation!.TestOrderId == s.OrderId).Select(m => m.Id).SingleAsync());
        await L.RunAsync(service => service.ResetSessionAsync(s.SampleId, "wrong start was entered", fixture.SeededUserId));

        await using var after = fixture.CreateDbContext();
        Assert.Empty(await after.IncubationMedia.AsNoTracking().Where(m => m.Incubation!.TestOrderId == s.OrderId).ToListAsync());
        var deleted = await after.AuditLogs.AsNoTracking().SingleAsync(a => a.EntityName == nameof(IncubationMedium) && a.EntityId == mediumId.ToString() && a.Action == "Delete");
        Assert.Equal(fixture.SeededUserId, deleted.UserId);
    }

    // ---------------------------------------------------------------- A2 / A4: the server decides the medium; unchanged data is not rewritten

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task A_second_group_with_another_lot_leaves_the_first_groups_plates_unchanged_and_unaudited()
    {
        var s = await L.SeedAsync();
        var (material2, lot2) = await AddSecondMediumAsync(s, requireTwo: false);
        await StartWithAsync(s, [s.Locations[0], s.Locations[1]], [s.MaterialId], [s.Chain.ConfirmLotId]);
        await SaveAsync(s, (0, 0, s.MaterialId, GrowthObservation.GrowthConforming), (1, 0, s.MaterialId, GrowthObservation.NoGrowth));
        var before = await PlatesAsync(s, 0, 1);
        var auditsBefore = await AuditCountAsync(nameof(ConfirmatoryPlateObservation), before.Select(p => p.Id));
        await StartWithAsync(s, [s.Locations[2]], [material2], [lot2], secondIncubator: true);

        // The screen re-sends A and B unchanged together with the new reading of C.
        await SaveAsync(s, (0, 0, s.MaterialId, GrowthObservation.GrowthConforming), (1, 0, s.MaterialId, GrowthObservation.NoGrowth),
            (2, 0, material2, GrowthObservation.GrowthConforming));

        var after = await PlatesAsync(s, 0, 1);
        Assert.Equal(before.Select(p => (p.Id, p.MaterialId, p.Observation, p.RecordedAtUtc, p.RecordedByUserId)),
            after.Select(p => (p.Id, p.MaterialId, p.Observation, p.RecordedAtUtc, p.RecordedByUserId)));
        Assert.Equal(auditsBefore, await AuditCountAsync(nameof(ConfirmatoryPlateObservation), after.Select(p => p.Id)));
        var plateC = Assert.Single(await PlatesAsync(s, 2));
        Assert.Equal(material2, plateC.MaterialId);
        await using var assert = fixture.CreateDbContext();
        var locations = await assert.SampleLocations.AsNoTracking().Where(l => s.Locations.Contains(l.Id)).ToDictionaryAsync(l => l.Id);
        Assert.Equal(ResultStatus.Detected, locations[s.Locations[0]].Status);
        Assert.Equal(ResultStatus.Absent, locations[s.Locations[1]].Status);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task A_reading_that_names_another_medium_than_its_start_is_refused_and_nothing_is_written()
    {
        var s = await L.SeedAsync();
        var (material2, lot2) = await AddSecondMediumAsync(s, requireTwo: false);
        await StartWithAsync(s, [s.Locations[0]], [s.MaterialId], [s.Chain.ConfirmLotId]);
        await SaveAsync(s, (0, 0, s.MaterialId, GrowthObservation.GrowthConforming));
        await StartWithAsync(s, [s.Locations[2]], [material2], [lot2], secondIncubator: true);
        var before = await PlateCountAsync(s);

        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => SaveAsync(s, (2, 0, s.MaterialId, GrowthObservation.GrowthConforming)));

        Assert.Equal("Pathogen.ConfirmatoryMediumMismatch", refused.Code);
        Assert.Equal(before, await PlateCountAsync(s));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task A_medium_index_outside_the_configured_range_is_refused()
    {
        var s = await L.SeedAsync();
        await StartWithAsync(s, [s.Locations[0]], [s.MaterialId], [s.Chain.ConfirmLotId]);

        foreach (var index in new[] { 1, -1 })
        {
            var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => SaveAsync(s, (0, index, s.MaterialId, GrowthObservation.GrowthConforming)));
            Assert.Equal("Pathogen.ConfirmatoryMediumIndexInvalid", refused.Code);
        }
        Assert.Equal(0, await PlateCountAsync(s));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task An_old_start_without_saved_media_corrects_the_stored_plate_and_keeps_its_material()
    {
        var s = await L.SeedAsync();
        var (material2, _) = await AddSecondMediumAsync(s, requireTwo: false);
        await using (var arrange = fixture.CreateDbContext())
        {
            arrange.Incubations.Add(new Incubation
            {
                TestOrderId = s.OrderId, StepNumber = 4, StepName = "Confirmatory Plating", MediaId = s.Chain.ConfirmLotId, IncubatorEquipmentId = s.Chain.IncubatorId,
                StartedAt = DateTime.UtcNow.AddDays(-2), IncubationStartUtc = DateTime.UtcNow.AddDays(-2), IncubationEndUtc = DateTime.UtcNow.AddDays(-1),
                StartedByUserId = fixture.SeededUserId,
            });
            arrange.ConfirmatoryPlateObservations.Add(new ConfirmatoryPlateObservation
            {
                LocationPathogenObservationId = s.Observations[0], SampleLocationId = s.Locations[0], MaterialId = s.MaterialId, MediumIndex = 0,
                Observation = GrowthObservation.GrowthConforming, RecordedByUserId = fixture.SeededUserId, RecordedAtUtc = DateTime.UtcNow.AddDays(-1),
            });
            await arrange.SaveChangesAsync();
        }

        await SaveAsync(s, (0, 0, material2, GrowthObservation.GrowthNonConforming));

        var plate = Assert.Single(await PlatesAsync(s, 0));
        Assert.Equal(s.MaterialId, plate.MaterialId);
        Assert.Equal(GrowthObservation.GrowthNonConforming, plate.Observation);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task A_reading_equal_to_the_stored_one_writes_nothing()
    {
        var s = await L.SeedAsync();
        await StartWithAsync(s, [s.Locations[0], s.Locations[1]], [s.MaterialId], [s.Chain.ConfirmLotId]);
        await SaveAsync(s, (0, 0, s.MaterialId, GrowthObservation.GrowthConforming));
        var plate = Assert.Single(await PlatesAsync(s, 0));
        var audits = await L.using_(db => db.AuditLogs.AsNoTracking().CountAsync());

        await SaveAsync(s, (0, 0, s.MaterialId, GrowthObservation.GrowthConforming));

        var again = Assert.Single(await PlatesAsync(s, 0));
        Assert.Equal((plate.RecordedAtUtc, plate.RecordedByUserId), (again.RecordedAtUtc, again.RecordedByUserId));
        Assert.Equal(audits, await L.using_(db => db.AuditLogs.AsNoTracking().CountAsync()));
    }

    // ---------------------------------------------------------------- A3: completeness counts distinct medium indexes

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task With_two_required_media_the_first_alone_keeps_the_start_open_and_the_second_closes_it()
    {
        var s = await L.SeedAsync();
        var (material2, lot2) = await AddSecondMediumAsync(s, requireTwo: true);
        await StartWithAsync(s, [s.Locations[0]], [s.MaterialId, material2], [s.Chain.ConfirmLotId, lot2]);

        await SaveAsync(s, (0, 0, s.MaterialId, GrowthObservation.GrowthConforming));
        Assert.Null(Assert.Single(await L.IncubationsAsync(s)).CompletedAt);
        await SaveAsync(s, (0, 1, material2, GrowthObservation.GrowthConforming));

        Assert.NotNull(Assert.Single(await L.IncubationsAsync(s)).CompletedAt);
        Assert.Equal(2, (await PlatesAsync(s, 0)).Count);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task Two_plates_of_different_materials_at_one_index_count_as_one_medium_and_the_location_is_not_decided()
    {
        var s = await L.SeedAsync();
        var (material2, lot2) = await AddSecondMediumAsync(s, requireTwo: true);
        await StartWithAsync(s, [s.Locations[0]], [s.MaterialId, material2], [s.Chain.ConfirmLotId, lot2]);
        await using (var arrange = fixture.CreateDbContext())
        {
            // Data of the kind an earlier guess of the medium could leave behind: two materials at index 0.
            arrange.ConfirmatoryPlateObservations.AddRange(
                new ConfirmatoryPlateObservation { LocationPathogenObservationId = s.Observations[0], SampleLocationId = s.Locations[0], MaterialId = s.MaterialId, MediumIndex = 0,
                    Observation = GrowthObservation.GrowthConforming, RecordedByUserId = fixture.SeededUserId, RecordedAtUtc = DateTime.UtcNow.AddHours(-2) },
                new ConfirmatoryPlateObservation { LocationPathogenObservationId = s.Observations[0], SampleLocationId = s.Locations[0], MaterialId = material2, MediumIndex = 0,
                    Observation = GrowthObservation.NoGrowth, RecordedByUserId = fixture.SeededUserId, RecordedAtUtc = DateTime.UtcNow.AddHours(-1) });
            await arrange.SaveChangesAsync();
        }

        // Re-saving the stored index-0 reading evaluates the location: one distinct medium of two is not complete.
        await SaveAsync(s, (0, 0, s.MaterialId, GrowthObservation.NoGrowth));

        Assert.Null(Assert.Single(await L.IncubationsAsync(s)).CompletedAt);
        await using var assert = fixture.CreateDbContext();
        Assert.NotEqual(ResultStatus.Detected, (await assert.SampleLocations.AsNoTracking().SingleAsync(l => l.Id == s.Locations[0])).Status);
        Assert.NotEqual(ResultStatus.Absent, (await assert.SampleLocations.AsNoTracking().SingleAsync(l => l.Id == s.Locations[0])).Status);
    }

    // ---------------------------------------------------------------- A5 / A6

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task A_stored_reading_of_a_location_no_listed_start_covers_can_still_be_corrected()
    {
        var s = await L.SeedAsync();
        await using (var arrange = fixture.CreateDbContext())
        {
            arrange.ConfirmatoryPlateObservations.Add(new ConfirmatoryPlateObservation
            {
                LocationPathogenObservationId = s.Observations[2], SampleLocationId = s.Locations[2], MaterialId = s.MaterialId, MediumIndex = 0,
                Observation = GrowthObservation.GrowthConforming, RecordedByUserId = fixture.SeededUserId, RecordedAtUtc = DateTime.UtcNow.AddDays(-1),
            });
            await arrange.SaveChangesAsync();
        }
        await StartWithAsync(s, [s.Locations[0]], [s.MaterialId], [s.Chain.ConfirmLotId]);

        await SaveAsync(s, (2, 0, s.MaterialId, GrowthObservation.GrowthNonConforming));

        Assert.Equal(GrowthObservation.GrowthNonConforming, Assert.Single(await PlatesAsync(s, 2)).Observation);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-004")]
    public async Task A_location_with_all_its_readings_cannot_be_put_on_a_new_start_but_an_incomplete_one_can()
    {
        var s = await L.SeedAsync();
        var (material2, lot2) = await AddSecondMediumAsync(s, requireTwo: true);
        await using (var arrange = fixture.CreateDbContext())
        {
            arrange.ConfirmatoryPlateObservations.AddRange(
                new ConfirmatoryPlateObservation { LocationPathogenObservationId = s.Observations[0], SampleLocationId = s.Locations[0], MaterialId = s.MaterialId, MediumIndex = 0,
                    Observation = GrowthObservation.GrowthConforming, RecordedByUserId = fixture.SeededUserId, RecordedAtUtc = DateTime.UtcNow.AddDays(-1) },
                new ConfirmatoryPlateObservation { LocationPathogenObservationId = s.Observations[0], SampleLocationId = s.Locations[0], MaterialId = material2, MediumIndex = 1,
                    Observation = GrowthObservation.GrowthConforming, RecordedByUserId = fixture.SeededUserId, RecordedAtUtc = DateTime.UtcNow.AddDays(-1) },
                new ConfirmatoryPlateObservation { LocationPathogenObservationId = s.Observations[1], SampleLocationId = s.Locations[1], MaterialId = s.MaterialId, MediumIndex = 0,
                    Observation = GrowthObservation.GrowthConforming, RecordedByUserId = fixture.SeededUserId, RecordedAtUtc = DateTime.UtcNow.AddDays(-1) });
            await arrange.SaveChangesAsync();
        }

        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            StartWithAsync(s, [s.Locations[0]], [s.MaterialId, material2], [s.Chain.ConfirmLotId, lot2]));
        Assert.Equal("Pathogen.ConfirmatoryLocationAlreadyRead", refused.Code);
        Assert.Empty(await L.IncubationsAsync(s));

        await StartWithAsync(s, [s.Locations[1]], [s.MaterialId, material2], [s.Chain.ConfirmLotId, lot2]);
        Assert.Single(await L.IncubationsAsync(s));
    }

    // ---------------------------------------------------------------- A4 (primary) and B8

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task Saving_the_primary_of_C_leaves_A_and_B_exactly_as_they_were_and_a_changed_primary_keeps_the_confirmed_result()
    {
        var s = await L.SeedAsync(IncubationStartRacePostgresTests.Done.SelectivePlating);
        await AllowResultEntryAsync(s);
        var code = await L.using_(db => db.TestOrders.AsNoTracking().Where(o => o.Id == s.OrderId).Select(o => o.TestCode).SingleAsync());
        await StartWithAsync(s, [s.Locations[0], s.Locations[1]], [s.MaterialId], [s.Chain.ConfirmLotId]);
        await SaveAsync(s, (0, 0, s.MaterialId, GrowthObservation.GrowthConforming), (1, 0, s.MaterialId, GrowthObservation.NoGrowth));
        async Task<(List<SampleLocation> Locations, List<LocationPathogenObservation> Primaries)> SnapshotAsync()
        {
            await using var db = fixture.CreateDbContext();
            return (await db.SampleLocations.AsNoTracking().Where(l => s.Locations.Take(2).Contains(l.Id)).OrderBy(l => l.Id).ToListAsync(),
                await db.LocationPathogenObservations.AsNoTracking().Where(o => s.Observations.Take(2).Contains(o.Id)).OrderBy(o => o.Id).ToListAsync());
        }
        var before = await SnapshotAsync();
        Task<int> AuditsOfAAndBAsync() => L.using_(db => db.AuditLogs.AsNoTracking().CountAsync(a =>
            (a.EntityName == nameof(SampleLocation) && (a.EntityId == s.Locations[0].ToString() || a.EntityId == s.Locations[1].ToString()))
            || (a.EntityName == nameof(LocationPathogenObservation) && (a.EntityId == s.Observations[0].ToString() || a.EntityId == s.Observations[1].ToString()))));
        var audits = await AuditsOfAAndBAsync();

        // The screen re-sends A and B as they are while it saves C.
        await L.RunAsync(service => service.SavePrimaryObservationsAsync(s.SampleId, new SavePrimaryObservationsRequest([
            new PrimaryObservationInput(s.Locations[0], code, GrowthObservation.GrowthConforming),
            new PrimaryObservationInput(s.Locations[1], code, GrowthObservation.GrowthConforming),
            new PrimaryObservationInput(s.Locations[2], code, GrowthObservation.GrowthNonConforming)]), fixture.SeededUserId));

        var after = await SnapshotAsync();
        Assert.Equal(before.Locations.Select(l => (l.Id, l.Status, l.ReportedResult, l.EnteredAt, l.EnteredByUserId)), after.Locations.Select(l => (l.Id, l.Status, l.ReportedResult, l.EnteredAt, l.EnteredByUserId)));
        Assert.Equal(before.Primaries.Select(o => (o.Id, o.GrowthObservation, o.ObservedAt, o.ObservedByUserId)), after.Primaries.Select(o => (o.Id, o.GrowthObservation, o.ObservedAt, o.ObservedByUserId)));
        Assert.Equal(audits, await AuditsOfAAndBAsync());

        // A changed primary that stays growth, with complete plates, keeps the confirmed result instead of going back to pending.
        await L.RunAsync(service => service.SavePrimaryObservationsAsync(s.SampleId, new SavePrimaryObservationsRequest([
            new PrimaryObservationInput(s.Locations[0], code, GrowthObservation.GrowthNonConforming)]), fixture.SeededUserId));
        await using var assert = fixture.CreateDbContext();
        var locationA = await assert.SampleLocations.AsNoTracking().SingleAsync(l => l.Id == s.Locations[0]);
        Assert.Equal(ResultStatus.Detected, locationA.Status);
        Assert.Equal("Detected (+)", locationA.ReportedResult);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-004")]
    public async Task A_matrix_save_that_sets_the_last_unread_location_to_not_detected_closes_the_start()
    {
        var s = await L.SeedAsync(IncubationStartRacePostgresTests.Done.SelectivePlating);
        await AllowResultEntryAsync(s);
        var code = await L.using_(db => db.TestOrders.AsNoTracking().Where(o => o.Id == s.OrderId).Select(o => o.TestCode).SingleAsync());
        await StartWithAsync(s, [s.Locations[0], s.Locations[1]], [s.MaterialId], [s.Chain.ConfirmLotId]);
        await SaveAsync(s, (0, 0, s.MaterialId, GrowthObservation.GrowthConforming));
        Assert.Null(Assert.Single(await L.IncubationsAsync(s)).CompletedAt);

        await L.RunAsync(service => service.SaveResultMatrixAsync(s.SampleId,
            new SaveResultMatrixRequest([new MatrixCellInput(s.Locations[1], code, "NOT_DETECTED", "Not Detected (-)", null, "Qualitative")]), fixture.SeededUserId));

        var closed = Assert.Single(await L.IncubationsAsync(s));
        Assert.NotNull(closed.CompletedAt);
        Assert.Equal(fixture.SeededUserId, closed.CompletedByUserId);
    }

    // ---------------------------------------------------------------- B7 / B9 races

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task Two_analysts_correcting_B_and_C_to_no_growth_at_the_same_time_close_the_start()
    {
        var s = await L.SeedAsync(IncubationStartRacePostgresTests.Done.SelectivePlating);
        await AllowResultEntryAsync(s);
        var code = await L.using_(db => db.TestOrders.AsNoTracking().Where(o => o.Id == s.OrderId).Select(o => o.TestCode).SingleAsync());
        await StartWithAsync(s, s.Locations, [s.MaterialId], [s.Chain.ConfirmLotId]);
        await SaveAsync(s, (0, 0, s.MaterialId, GrowthObservation.GrowthConforming));

        var race = await new IncubationStartRacePostgresTests(fixture, output).RunRaceAsync(
            async db => { db.CurrentUserId = fixture.SeededUserId; await TestServiceFactory.PathogenSession(db).SavePrimaryObservationsAsync(s.SampleId,
                new SavePrimaryObservationsRequest([new PrimaryObservationInput(s.Locations[1], code, GrowthObservation.NoGrowth)]), fixture.SeededUserId); },
            async db => { db.CurrentUserId = fixture.SeededUserId; await TestServiceFactory.PathogenSession(db).SavePrimaryObservationsAsync(s.SampleId,
                new SavePrimaryObservationsRequest([new PrimaryObservationInput(s.Locations[2], code, GrowthObservation.NoGrowth)]), fixture.SeededUserId); });

        Assert.Null(race.First);
        Assert.Null(race.Second);
        Assert.True(race.SecondWaitedOnALock);
        Assert.NotNull(Assert.Single(await L.IncubationsAsync(s)).CompletedAt);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-006")]
    public async Task Two_matrix_saves_setting_B_and_C_to_not_detected_at_the_same_time_close_the_start()
    {
        var s = await L.SeedAsync(IncubationStartRacePostgresTests.Done.SelectivePlating);
        await AllowResultEntryAsync(s);
        var code = await L.using_(db => db.TestOrders.AsNoTracking().Where(o => o.Id == s.OrderId).Select(o => o.TestCode).SingleAsync());
        await StartWithAsync(s, s.Locations, [s.MaterialId], [s.Chain.ConfirmLotId]);
        await SaveAsync(s, (0, 0, s.MaterialId, GrowthObservation.GrowthConforming));

        var race = await new IncubationStartRacePostgresTests(fixture, output).RunRaceAsync(
            async db => { db.CurrentUserId = fixture.SeededUserId; await TestServiceFactory.PathogenSession(db).SaveResultMatrixAsync(s.SampleId,
                new SaveResultMatrixRequest([new MatrixCellInput(s.Locations[1], code, "NOT_DETECTED", "Not Detected (-)", null, "Qualitative")]), fixture.SeededUserId); },
            async db => { db.CurrentUserId = fixture.SeededUserId; await TestServiceFactory.PathogenSession(db).SaveResultMatrixAsync(s.SampleId,
                new SaveResultMatrixRequest([new MatrixCellInput(s.Locations[2], code, "NOT_DETECTED", "Not Detected (-)", null, "Qualitative")]), fixture.SeededUserId); });

        Assert.Null(race.First);
        Assert.Null(race.Second);
        Assert.True(race.SecondWaitedOnALock);
        Assert.NotNull(Assert.Single(await L.IncubationsAsync(s)).CompletedAt);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-008")]
    public async Task A_selective_plating_submit_overlapping_the_session_reset_waits_for_it_and_is_then_refused_cleanly()
    {
        var seeder = new IncubationStartRacePostgresTests(fixture, output);
        var c = await seeder.SeedChainAsync(IncubationStartRacePostgresTests.Done.SelectiveBroth, orders: 1);
        await using (var arrange = fixture.CreateDbContext())
        {
            arrange.Incubations.Add(new Incubation
            {
                TestOrderId = c.OrderIds[0], StepNumber = 3, StepName = "Selective Plating", StageNumber = 1, MediaId = c.PlatingLotId, IncubatorEquipmentId = c.IncubatorId,
                StartedAt = DateTime.UtcNow.AddDays(-3), IncubationStartUtc = DateTime.UtcNow.AddDays(-3), IncubationEndUtc = DateTime.UtcNow.AddDays(-2),
                ExpectedReadingAt = DateTime.UtcNow.AddDays(-2), StartedByUserId = fixture.SeededUserId,
            });
            await arrange.SaveChangesAsync();
        }

        var race = await seeder.RunRaceAsync(
            async db => { db.CurrentUserId = fixture.SeededUserId; await TestServiceFactory.PathogenSession(db).ResetSessionAsync(c.SampleId, "reset for the overlap test", fixture.SeededUserId); },
            async db => { db.CurrentUserId = fixture.SeededUserId; await TestServiceFactory.TestWorkflow(db).SubmitSelectivePlatingObservationAsync(
                c.OrderIds[0], "Selective Plating", GrowthObservation.NoGrowth, null, fixture.SeededUserId); });

        Assert.Null(race.First);
        Assert.False(race.SecondWasHeldAtTheWrite);
        Assert.True(race.SecondWaitedOnALock);
        // Refused on the state the reset left (a workflow or business-rule refusal), never a database error.
        Assert.True(race.Second is BusinessRuleException or MicroLIMS.Application.Workflows.WorkflowStepException, race.Second?.ToString());
    }
}
