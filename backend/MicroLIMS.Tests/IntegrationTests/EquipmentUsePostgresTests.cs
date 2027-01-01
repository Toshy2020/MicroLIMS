using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// What is in an instrument now, what was in it, and where an item is (FS-INV-011).
[Collection("PostgresDatabaseCollection")]
public class EquipmentUsePostgresTests
{
    private readonly PostgresTestFixture _fixture;
    public EquipmentUsePostgresTests(PostgresTestFixture fixture) => _fixture = fixture;

    private static async Task<List<EquipmentActivityDto>> CurrentAsync(EquipmentPostgresWorld w, int id)
    {
        await using var db = w.Db();
        return await EquipmentServices.Use(db, w.Time).GetCurrentAsync(id, w.HeadA.Id);
    }

    private static async Task<EquipmentActivityHistoryDto> EarlierAsync(
        EquipmentPostgresWorld w, int id, string? item = null, DateOnly? from = null, DateOnly? to = null)
    {
        await using var db = w.Db();
        return await EquipmentServices.Use(db, w.Time).GetEarlierAsync(id, w.HeadA.Id, item, from, to);
    }

    private static async Task<List<EquipmentInUseDto>> InUseAsync(EquipmentPostgresWorld w, params int[] labs)
    {
        await using var db = w.Db();
        return await EquipmentServices.Use(db, w.Time).GetInUseAsync(labs);
    }

    private static async Task<WhereIsItResultDto> FindAsync(EquipmentPostgresWorld w, string query, params int[] labs)
    {
        await using var db = w.Db();
        return await EquipmentServices.Use(db, w.Time).WhereIsItAsync(query, labs);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INV-011")]
    public async Task Plates_past_the_planned_end_stay_in_use_until_the_removal_is_recorded()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var instrument = await w.InstrumentAsync("INC");
        var configured = await w.ConfiguredAsync("inc"); // same code, other case
        var (running, order1) = await w.OrderAsync("RUN");
        var (late, order2) = await w.OrderAsync("LATE");
        var (removed, order3) = await w.OrderAsync("OUT");
        await w.IncubationAsync(configured.Id, order1.Id, startedHoursAgo: 2, plannedEndInHours: 22);
        await w.IncubationAsync(configured.Id, order2.Id, startedHoursAgo: 30, plannedEndInHours: -1);
        await w.IncubationAsync(configured.Id, order3.Id, startedHoursAgo: 48, plannedEndInHours: -24, completedHoursAgo: 20);

        var current = await CurrentAsync(w, instrument.Id);
        Assert.Equal(new[] { running.ReferenceNumber, late.ReferenceNumber }, current.Select(a => a.ItemCode));
        Assert.Equal(new[] { false, true }, current.Select(a => a.RemovalNotRecorded));
        Assert.All(current, a => { Assert.Null(a.EndedOn); Assert.Equal(w.HeadA.FullName, a.StartedBy); });

        var inUse = Assert.Single(await InUseAsync(w, w.LabA));
        Assert.Equal((instrument.Id, 2, 1), (inUse.EquipmentId, inUse.Total, inUse.RemovalNotRecorded));
        Assert.Equal(new EquipmentInUseKindDto(EquipmentActivityKind.Incubation, 2), Assert.Single(inUse.Kinds));

        var earlier = Assert.Single((await EarlierAsync(w, instrument.Id)).Items);
        Assert.Equal(removed.ReferenceNumber, earlier.ItemCode);
        Assert.Equal(EquipmentPostgresWorld.Now.UtcDateTime.AddHours(-20), earlier.EndedOn);
        Assert.Equal(w.HeadB.FullName, earlier.EndedBy);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INV-011")]
    public async Task A_finished_test_without_a_recorded_removal_is_earlier_use_with_no_invented_end_or_person()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var instrument = await w.InstrumentAsync("INC");
        var configured = await w.ConfiguredAsync("INC");
        var cases = new (string Ref, SampleStatus Sample, WorkflowStep Step)[]
        {
            ("REVIEW", SampleStatus.UnderReview, WorkflowStep.Incubating), ("APPR", SampleStatus.Approved, WorkflowStep.Incubating),
            ("VOID", SampleStatus.Voided, WorkflowStep.Incubating), ("REJ", SampleStatus.Rejected, WorkflowStep.Incubating),
            ("READY", SampleStatus.InTesting, WorkflowStep.Ready)
        };
        foreach (var c in cases)
        {
            var (sample, order) = await w.OrderAsync(c.Ref, c.Step);
            await w.IncubationAsync(configured.Id, order.Id, 72, plannedEndInHours: 5, startedByRecorded: false);
            if (c.Sample != SampleStatus.InTesting) await w.CloseSampleAsync(sample.Id, c.Sample);
        }

        Assert.Empty(await CurrentAsync(w, instrument.Id));
        Assert.Empty(await InUseAsync(w, w.LabA));
        var earlier = (await EarlierAsync(w, instrument.Id)).Items;
        Assert.Equal(cases.Length, earlier.Count);
        Assert.All(earlier, a => { Assert.Null(a.EndedOn); Assert.Null(a.EndedBy); Assert.Null(a.StartedBy); Assert.False(a.RemovalNotRecorded); });
    }

    // The fault this replaces: every refrigerator showed every lot, and every freezer every vial batch.
    [PostgresFact]
    [Trait("Requirement", "FS-INV-011")]
    public async Task Stored_media_and_vials_show_only_in_the_instrument_they_are_recorded_in()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var fridge = await w.InstrumentAsync("REF1", "Refrigerator");
        var otherFridge = await w.InstrumentAsync("REF2", "Refrigerator");
        var freezer = await w.InstrumentAsync("COD1", "Deep Freezer");
        var otherFreezer = await w.InstrumentAsync("COD2", "Deep Freezer");
        var cabinet = await w.InstrumentAsync("CAB", "Cabinet");
        await w.StoreMediaAsync(fridge.Id, 40);
        await w.StoreMediaAsync(cabinet.Id, 3, MediaStorageForm.Tubes);
        var kept = await w.VialsAsync("V1", freezer.Id);
        await w.VialsAsync("V2", freezer.Id, remaining: 0);
        await w.VialsAsync("V3", freezer.Id, destroyed: true);
        await w.VialsAsync("V4", null);

        var lot = Assert.Single(await CurrentAsync(w, fridge.Id));
        Assert.Equal((EquipmentActivityKind.MediaLot, w.MediaLot, (int?)40, (MediaStorageForm?)MediaStorageForm.Plates, w.HeadB.FullName),
            (lot.Kind, lot.ItemCode, lot.Quantity, lot.QuantityForm, lot.StartedBy));
        Assert.Equal(3, Assert.Single(await CurrentAsync(w, cabinet.Id)).Quantity);
        var vial = Assert.Single(await CurrentAsync(w, freezer.Id));
        Assert.Equal((EquipmentActivityKind.VialBatch, kept.Code, (int?)4), (vial.Kind, vial.ItemCode, vial.Quantity));
        Assert.Null(vial.StartedOn); // the storage date of vials is not recorded
        Assert.Null(vial.StartedBy);
        Assert.Empty(await CurrentAsync(w, otherFridge.Id));
        Assert.Empty(await CurrentAsync(w, otherFreezer.Id));

        Assert.Equal(new[] { fridge.Id, freezer.Id, cabinet.Id }.Order(), (await InUseAsync(w, w.LabA)).Select(e => e.EquipmentId));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INV-011")]
    public async Task Confirmations_and_runs_are_shown_and_move_to_earlier_use_when_they_end()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var incubator = await w.InstrumentAsync("INC");
        var configured = await w.ConfiguredAsync("INC");
        var icp = await w.InstrumentAsync("ICP", "ICP-OES");
        var icpConfigured = await w.ConfiguredAsync("ICP", type: EquipmentType.IcpOes);
        var vials = await w.VialsAsync("V", null);
        await w.ConfirmationAsync(vials.Id, configured.Id, endInHours: 4);
        await w.ConfirmationAsync(vials.Id, configured.Id, endInHours: -50);
        var open = await w.RunAsync("OPEN", icpConfigured.Id, IcpRunStatus.Open);
        var closed = await w.RunAsync("DONE", icpConfigured.Id, IcpRunStatus.Completed);

        Assert.Equal(EquipmentActivityKind.IdentityConfirmation, Assert.Single(await CurrentAsync(w, incubator.Id)).Kind);
        Assert.Equal(EquipmentPostgresWorld.Now.UtcDateTime.AddHours(-50), Assert.Single((await EarlierAsync(w, incubator.Id)).Items).EndedOn);
        var run = Assert.Single(await CurrentAsync(w, icp.Id));
        Assert.Equal((open.Code, (int?)open.Id, (EquipmentActivityEntityType?)EquipmentActivityEntityType.IcpRun), (run.ItemCode, run.EntityId, run.EntityType));
        Assert.Equal(closed.Code, Assert.Single((await EarlierAsync(w, icp.Id)).Items).ItemCode);
        Assert.All(await InUseAsync(w, w.LabA), e => Assert.Equal(1, e.Total));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INV-011")]
    public async Task Hplc_runs_are_counted_shown_found_and_moved_to_earlier_use_when_closed()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var hplc = await w.InstrumentAsync("LC", "HPLC");
        var configured = await w.ConfiguredAsync("LC");
        var open = await w.HplcRunAsync("LCOPEN", configured.Id, HplcRunStatus.Open);
        var closed = await w.HplcRunAsync("LCDONE", configured.Id, HplcRunStatus.Completed);

        var now = Assert.Single(await CurrentAsync(w, hplc.Id));
        Assert.Equal((open.Code, $"Assay LCOPEN {w.Tag}", (EquipmentActivityEntityType?)EquipmentActivityEntityType.HplcRun), (now.ItemCode, now.ItemName, now.EntityType));
        Assert.Equal(1, Assert.Single(await InUseAsync(w, w.LabA)).Total);
        Assert.Equal(closed.Code, Assert.Single((await EarlierAsync(w, hplc.Id, "lcdone")).Items).ItemCode);
        Assert.Empty((await EarlierAsync(w, hplc.Id, to: new DateOnly(2026, 12, 1))).Items);
        var found = await FindAsync(w, w.Tag, w.LabA);
        Assert.Contains(found.Now, p => p.Activity.ItemCode == open.Code && p.EquipmentId == hplc.Id);
        Assert.Contains(found.Earlier, p => p.Activity.ItemCode == closed.Code && p.EquipmentId == hplc.Id);
        Assert.Empty((await FindAsync(w, open.Code, w.LabB)).Now);
    }

    // Two laboratories may use the same code for different instruments.
    [PostgresFact]
    [Trait("Requirement", "FS-INV-011")]
    public async Task The_same_code_in_another_laboratory_is_another_instrument()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var instrument = await w.InstrumentAsync("SAME");
        var foreign = await w.ConfiguredAsync("same", sectionId: w.LabB, setPoint: 44m);
        var (sample, order) = await w.OrderAsync("B1", sectionId: w.LabB);
        await w.IncubationAsync(foreign.Id, order.Id, 1, 5);
        await w.IncubationAsync(foreign.Id, order.Id, 50, -20, completedHoursAgo: 20);

        Assert.Empty(await CurrentAsync(w, instrument.Id));
        Assert.Empty((await EarlierAsync(w, instrument.Id)).Items);
        Assert.Empty(await InUseAsync(w, w.LabA));
        Assert.Null(Assert.Single((await FindAsync(w, sample.ReferenceNumber, w.LabB)).Now).EquipmentId);
        await using var db = w.Db();
        Assert.Null((await EquipmentServices.Inventory(db, w.Time).GetByIdAsync(instrument.Id, w.HeadA.Id))!.SetPointTemperature);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INV-011")]
    public async Task A_replaced_test_order_and_a_destroyed_lot_are_no_longer_in_use()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var instrument = await w.InstrumentAsync("INC");
        var configured = await w.ConfiguredAsync("INC");
        var (_, order) = await w.OrderAsync("OLD");
        await w.IncubationAsync(configured.Id, order.Id, 30, -5);
        await w.IncubationAsync(configured.Id, null, 30, -5, mediaId: w.MediaLotId);
        Assert.Equal(2, (await CurrentAsync(w, instrument.Id)).Count);

        await using (var db = w.Db())
        {
            db.TestOrders.Single(o => o.Id == order.Id).IsSuperseded = true;
            db.Media.Single(m => m.Id == w.MediaLotId).Status = MediaStatus.Destroyed;
            await db.SaveChangesAsync();
        }
        Assert.Empty(await CurrentAsync(w, instrument.Id));
        Assert.Equal(2, (await EarlierAsync(w, instrument.Id)).Items.Count);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INV-011")]
    public async Task A_search_with_too_many_places_is_cut_and_says_so()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var configured = await w.ConfiguredAsync("INC");
        await using (var db = w.Db())
        {
            db.Incubations.AddRange(Enumerable.Range(0, EquipmentUseService.SearchCap + 1).Select(i => new Domain.Entities.Incubation
            {
                IncubatorEquipmentId = configured.Id, MediaId = w.MediaLotId, StepName = "Bulk", StartedAt = EquipmentPostgresWorld.Now.UtcDateTime.AddMinutes(-i)
            }));
            await db.SaveChangesAsync();
        }
        var found = await FindAsync(w, w.MediaLot, w.LabA);
        Assert.True(found.Truncated);
        Assert.Equal(EquipmentUseService.SearchCap, found.Now.Count);
    }

    // The register and the configuration list number their rows separately: the same number is another instrument.
    [PostgresFact]
    [Trait("Requirement", "FS-INV-011")]
    public async Task The_recorded_link_decides_the_instrument_before_the_code_and_ids_never_mix()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var byLink = await w.InstrumentAsync("LINKED");
        var byCode = await w.InstrumentAsync("CODE");
        var linked = await w.ConfiguredAsync("CODE", linkedTo: byLink.Id, setPoint: 0m); // code of one, linked to the other
        var (sample, order) = await w.OrderAsync("S1");
        await w.IncubationAsync(linked.Id, order.Id, 1, 10);

        Assert.Equal(sample.ReferenceNumber, Assert.Single(await CurrentAsync(w, byLink.Id)).ItemCode);
        Assert.Empty(await CurrentAsync(w, byCode.Id));
        Assert.Equal(byLink.Id, Assert.Single(await InUseAsync(w, w.LabA)).EquipmentId);
        Assert.Equal(byLink.Id, Assert.Single((await FindAsync(w, sample.ReferenceNumber, w.LabA)).Now).EquipmentId);

        await using var db = w.Db();
        var register = await EquipmentServices.Inventory(db, w.Time).GetAllAsync(new[] { w.LabA });
        Assert.Equal(0m, register.Single(e => e.Id == byLink.Id).SetPointTemperature); // zero is a set point, not "none"
        Assert.Null(register.Single(e => e.Id == byCode.Id).SetPointTemperature);
    }

    // Lab days: 00:30 on the 10th in Cairo is still the 9th in UTC.
    [PostgresFact]
    [Trait("Requirement", "FS-INV-011")]
    public async Task Earlier_use_filters_by_item_and_by_laboratory_days_and_says_when_it_is_cut()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var instrument = await w.InstrumentAsync("INC");
        var configured = await w.ConfiguredAsync("INC");
        var (early, order) = await w.OrderAsync("NIGHT");
        var hoursAgo = (EquipmentPostgresWorld.Now.UtcDateTime - new DateTime(2026, 12, 9, 22, 30, 0, DateTimeKind.Utc)).TotalHours;
        await w.IncubationAsync(configured.Id, order.Id, hoursAgo, null, completedHoursAgo: 1);

        async Task<int> CountAsync(string? item, DateOnly? from, DateOnly? to) => (await EarlierAsync(w, instrument.Id, item, from, to)).Items.Count;
        Assert.Equal(1, await CountAsync(null, new DateOnly(2026, 12, 10), new DateOnly(2026, 12, 10)));
        Assert.Equal(0, await CountAsync(null, null, new DateOnly(2026, 12, 9)));
        Assert.Equal(0, await CountAsync(null, new DateOnly(2026, 12, 11), DateOnly.MaxValue));
        Assert.Equal(1, await CountAsync(early.ReferenceNumber.ToLowerInvariant(), null, null));
        Assert.Equal(0, await CountAsync("no such item", null, null));

        await using (var db = w.Db())
        {
            db.Incubations.AddRange(Enumerable.Range(0, EquipmentUseService.HistoryCap).Select(i => new Domain.Entities.Incubation
            {
                IncubatorEquipmentId = configured.Id, StepName = "Bulk", StartedAt = EquipmentPostgresWorld.Now.UtcDateTime.AddMinutes(-i),
                CompletedAt = EquipmentPostgresWorld.Now.UtcDateTime
            }));
            await db.SaveChangesAsync();
        }
        var cut = await EarlierAsync(w, instrument.Id);
        Assert.True(cut.Truncated);
        Assert.Equal(EquipmentUseService.HistoryCap, cut.Items.Count);
        Assert.DoesNotContain(cut.Items, a => a.ItemCode == early.ReferenceNumber); // the oldest is what is cut
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INV-011")]
    public async Task Finding_an_item_gives_every_place_now_and_before()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var fridge = await w.InstrumentAsync("REF", "Refrigerator", due: new DateOnly(2026, 12, 15)); // overdue by lab date
        var incubator = await w.InstrumentAsync("INC");
        var configured = await w.ConfiguredAsync("INC");
        await w.StoreMediaAsync(fridge.Id, 12);
        await w.StoreMediaAsync(null, 2, MediaStorageForm.Tubes, "Shelf 4");
        await w.IncubationAsync(configured.Id, null, 1, 20, mediaId: w.MediaLotId);
        await w.IncubationAsync(configured.Id, null, 90, -60, completedHoursAgo: 60, mediaId: w.MediaLotId);
        var vials = await w.VialsAsync("VIAL", fridge.Id);

        var lot = await FindAsync(w, $"  {w.MediaLot.ToLowerInvariant()} ", w.LabA);
        Assert.Equal(new[] { fridge.Id, incubator.Id }.Order(), lot.Now.Where(p => p.EquipmentId != null).Select(p => p.EquipmentId!.Value).Order());
        Assert.Equal("Shelf 4", Assert.Single(lot.Now, p => p.EquipmentCode == null).Location);
        Assert.Equal(EquipmentUseStatus.CalibrationOverdue, lot.Now.Single(p => p.EquipmentId == fridge.Id).UseStatus);
        Assert.Equal(incubator.Id, Assert.Single(lot.Earlier).EquipmentId);
        Assert.False(lot.Truncated);
        Assert.Equal(fridge.Id, Assert.Single((await FindAsync(w, vials.Code, w.LabA)).Now).EquipmentId);
        Assert.Empty((await FindAsync(w, "   ", w.LabA)).Now);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INV-011")]
    public async Task Another_laboratory_finds_nothing_and_cannot_open_the_instrument()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var fridge = await w.InstrumentAsync("REF", "Refrigerator");
        var configured = await w.ConfiguredAsync("REF");
        await w.StoreMediaAsync(fridge.Id, 12);
        var vials = await w.VialsAsync("VIAL", fridge.Id);
        await w.ConfirmationAsync(vials.Id, configured.Id, 5);
        var (sample, order) = await w.OrderAsync("S");
        await w.IncubationAsync(configured.Id, order.Id, 1, 5);
        var run = await w.RunAsync("RUN", configured.Id, IcpRunStatus.Open);

        foreach (var q in new[] { w.MediaLot, vials.Code, sample.ReferenceNumber, run.Code })
        {
            Assert.NotEmpty((await FindAsync(w, q, w.LabA)).Now);
            var other = await FindAsync(w, q, w.LabB);
            Assert.Empty(other.Now);
            Assert.Empty(other.Earlier);
        }
        Assert.Empty(await InUseAsync(w, w.LabB));

        await using var db = w.Db(w.HeadB.Id);
        var use = EquipmentServices.Use(db, w.Time);
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => use.GetCurrentAsync(fridge.Id, w.HeadB.Id));
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => use.GetEarlierAsync(fridge.Id, w.HeadB.Id));
        await Assert.ThrowsAsync<NotFoundException>(() => use.GetCurrentAsync(int.MaxValue, w.HeadB.Id));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-INV-011")]
    public async Task An_item_inside_another_laboratorys_instrument_is_named_without_a_link_or_status()
    {
        var w = await EquipmentPostgresWorld.CreateAsync(_fixture);
        var instrument = await w.InstrumentAsync("INCB", sectionId: w.LabB);
        var configured = await w.ConfiguredAsync("INCB", sectionId: w.LabB);
        var (sample, order) = await w.OrderAsync("S");
        await w.IncubationAsync(configured.Id, order.Id, 1, 5);

        var place = Assert.Single((await FindAsync(w, sample.ReferenceNumber, w.LabA)).Now);
        Assert.Equal((instrument.Code, (int?)null, (EquipmentUseStatus?)null), (place.EquipmentCode, place.EquipmentId, place.UseStatus));
    }
}
