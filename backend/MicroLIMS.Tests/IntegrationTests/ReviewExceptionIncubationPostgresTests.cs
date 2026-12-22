using MicroLIMS.Application.Services.ReviewExceptions;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// Incubation source: the window is inclusive at both ends, stage 2 is timed by the step's stage row, an override
// is always shown, and a window that cannot be found is "could not be checked". Every row is real, in PostgreSQL.
[Collection("PostgresDatabaseCollection")]
[Trait("URS", "URS-REV-014")]
[Trait("Requirement", "FS-REV-012")]
public class ReviewExceptionIncubationPostgresTests(PostgresTestFixture fixture)
{
    private static readonly DateTime Start = ReviewExceptionScenario.Now.AddDays(-5);

    private async Task<IReadOnlyList<ReviewException>> ComputeAsync(ReviewExceptionScenario s)
    {
        await using var actDb = fixture.CreateDbContext();
        var all = await ReviewExceptionScenario.CreateFullService(actDb).ComputeAsync(s.SampleId, s.SectionId);
        return all.Where(e => e.Group == ReviewExceptionGroup.Incubation).ToList();
    }

    // One order with a 24-72 hour step medium and one stage 1 incubation read at start + readAfter.
    private static async Task<int> OrderReadAfterAsync(ReviewExceptionScenario s, TimeSpan readAfter, DateTime? start = null)
    {
        var begin = start ?? Start;
        var order = await s.AddOrderAsync();
        var lot = await s.AddIncubationStepAsync(order);
        await s.AddIncubationAsync(order, begin, begin + readAfter, mediaId: lot);
        return order;
    }

    [PostgresFact]
    public async Task Read_exactly_at_min_ready_or_end_gives_no_exception()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        await OrderReadAfterAsync(s, TimeSpan.FromHours(24));
        await OrderReadAfterAsync(s, TimeSpan.FromHours(72));
        await OrderReadAfterAsync(s, TimeSpan.FromHours(48));

        Assert.Empty(await ComputeAsync(s));
    }

    [PostgresFact]
    public async Task One_minute_before_or_after_the_window_gives_read_outside_window_with_direction()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var earlyOrder = await OrderReadAfterAsync(s, TimeSpan.FromHours(24) - TimeSpan.FromMinutes(1));
        var lateOrder = await OrderReadAfterAsync(s, TimeSpan.FromHours(72) + TimeSpan.FromMinutes(1));

        var exceptions = await ComputeAsync(s);

        Assert.Equal(2, exceptions.Count);
        Assert.All(exceptions, e => Assert.Equal(ReviewExceptionKind.ReadOutsideWindow, e.Kind));
        var early = exceptions.Single(e => e.TestOrderId == earlyOrder);
        Assert.Equal("early", early.Details["direction"]);
        Assert.Equal("1", early.Details["differenceMinutes"]);
        Assert.Equal("24-72 hours", early.Details["window"]);
        Assert.Equal(Start.ToString("o"), early.Details["startUtc"]);
        Assert.Equal((Start.AddHours(24) - TimeSpan.FromMinutes(1)).ToString("o"), early.Details["readAtUtc"]);
        var late = exceptions.Single(e => e.TestOrderId == lateOrder);
        Assert.Equal("late", late.Details["direction"]);
        Assert.Equal("1", late.Details["differenceMinutes"]);
        Assert.StartsWith("incubation:", late.EvidenceRef);
    }

    // A session confirmatory start (it saved its locations) that closed because every covered location went to no
    // growth never had a plate read: its close time is not a reading time, so it is not "read too early". The same
    // start with a plate read for its order and locations is judged as before. Other incubations are unchanged.
    [PostgresFact]
    public async Task A_start_with_saved_locations_is_judged_only_when_a_plate_of_its_locations_was_read()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var unread = await s.AddOrderAsync();
        var unreadLot = await s.AddIncubationStepAsync(unread);
        var unreadId = await s.AddIncubationAsync(unread, Start, Start.AddHours(1), mediaId: unreadLot);
        var read = await s.AddOrderAsync();
        var readLot = await s.AddIncubationStepAsync(read);
        var readId = await s.AddIncubationAsync(read, Start, Start.AddHours(1), mediaId: readLot);
        var plain = await s.AddOrderAsync();
        var plainLot = await s.AddIncubationStepAsync(plain);
        await s.AddIncubationAsync(plain, Start, Start.AddHours(1), mediaId: plainLot);

        await using (var arrange = fixture.CreateDbContext())
        {
            foreach (var (order, incubationId, lot, withPlate) in new[] { (unread, unreadId, unreadLot, false), (read, readId, readLot, true) })
            {
                var location = new MicroLIMS.Domain.Entities.SampleLocation { SampleId = s.SampleId, TestOrderId = order };
                arrange.SampleLocations.Add(location);
                var observation = new MicroLIMS.Domain.Entities.LocationPathogenObservation
                {
                    SampleLocation = location, TestOrderId = order, GrowthObservation = MicroLIMS.Domain.Enums.GrowthObservation.GrowthConforming,
                    ObservedByUserId = fixture.SeededUserId, ObservedAt = Start,
                };
                arrange.LocationPathogenObservations.Add(observation);
                arrange.IncubationLocations.Add(new MicroLIMS.Domain.Entities.IncubationLocation { IncubationId = incubationId, SampleLocation = location });
                if (withPlate)
                {
                    var materialId = arrange.Media.Where(m => m.Id == lot).Select(m => m.MaterialId).Single();
                    arrange.ConfirmatoryPlateObservations.Add(new MicroLIMS.Domain.Entities.ConfirmatoryPlateObservation
                    {
                        LocationPathogenObservation = observation, SampleLocation = location, MaterialId = materialId, MediumIndex = 0,
                        Observation = MicroLIMS.Domain.Enums.GrowthObservation.NoGrowth, RecordedByUserId = fixture.SeededUserId, RecordedAtUtc = Start.AddHours(1),
                    });
                }
            }
            await arrange.SaveChangesAsync();
        }

        var exceptions = await ComputeAsync(s);

        Assert.DoesNotContain(exceptions, e => e.TestOrderId == unread);
        Assert.Contains(exceptions, e => e.TestOrderId == read && e.Kind == ReviewExceptionKind.ReadOutsideWindow);
        Assert.Contains(exceptions, e => e.TestOrderId == plain && e.Kind == ReviewExceptionKind.ReadOutsideWindow);
    }

    [PostgresFact]
    public async Task Key_is_built_from_the_incubation_id_and_the_read_time()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        var lot = await s.AddIncubationStepAsync(order);
        var readAt = Start.AddHours(10);
        var incubationId = await s.AddIncubationAsync(order, Start, readAt, mediaId: lot);

        var exception = Assert.Single(await ComputeAsync(s));

        Assert.Equal(ReviewExceptionKey.For(ReviewExceptionKind.ReadOutsideWindow, order, [incubationId.ToString(), readAt.ToString("o")]), exception.Key);
        Assert.Equal($"incubation:{incubationId}", exception.EvidenceRef);
        Assert.Equal(ReviewExceptionGroup.Incubation, exception.Group);
        Assert.Equal("early", exception.Details["direction"]);
        Assert.Equal("840", exception.Details["differenceMinutes"]);
    }

    [PostgresFact]
    public async Task Stage_two_window_comes_from_the_stage_row_and_not_from_the_medium()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        // The medium window is 24-72 h; the stage 2 row is 10-20 h.
        var lateInStage = await s.AddOrderAsync();
        var lot1 = await s.AddIncubationStepAsync(lateInStage, stage2: (10, 20));
        await s.AddIncubationAsync(lateInStage, Start, Start.AddHours(24), mediaId: lot1);
        // Read 25 h after stage 2 started: inside the medium window (24-72), outside the stage window (10-20).
        await s.AddIncubationAsync(lateInStage, Start.AddHours(24), Start.AddHours(49), stageNumber: 2, mediaId: lot1);

        var inStage = await s.AddOrderAsync();
        var lot2 = await s.AddIncubationStepAsync(inStage, stage2: (10, 20));
        await s.AddIncubationAsync(inStage, Start, Start.AddHours(24), mediaId: lot2);
        // Read 15 h after stage 2 started: inside the stage window, but 9 h before the medium minimum.
        await s.AddIncubationAsync(inStage, Start.AddHours(24), Start.AddHours(39), stageNumber: 2, mediaId: lot2);

        var exceptions = await ComputeAsync(s);

        var late = Assert.Single(exceptions);
        Assert.Equal(lateInStage, late.TestOrderId);
        Assert.Equal(ReviewExceptionKind.ReadOutsideWindow, late.Kind);
        Assert.Equal("late", late.Details["direction"]);
        Assert.Equal("10-20 hours", late.Details["window"]);
        Assert.Equal("2", late.Details["stage"]);
        Assert.Equal("300", late.Details["differenceMinutes"]);
    }

    [PostgresFact]
    public async Task Minimum_duration_override_gives_an_exception_with_who_and_when()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        var lot = await s.AddIncubationStepAsync(order);
        var incubationId = await s.AddIncubationAsync(order, Start, Start.AddHours(30), mediaId: lot, overridden: true);

        var exception = Assert.Single(await ComputeAsync(s));

        Assert.Equal(ReviewExceptionKind.MinimumDurationOverridden, exception.Kind);
        Assert.Equal(s.ReviewerName, exception.Details["overriddenBy"]);
        Assert.Equal(Start.AddHours(1).ToString("o"), exception.Details["overriddenAtUtc"]);
        Assert.Equal(ReviewExceptionKey.For(ReviewExceptionKind.MinimumDurationOverridden, order, [incubationId.ToString()]), exception.Key);
        Assert.Equal($"incubation:{incubationId}", exception.EvidenceRef);
    }

    [PostgresFact]
    public async Task Override_and_early_read_give_two_exceptions()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        var lot = await s.AddIncubationStepAsync(order);
        await s.AddIncubationAsync(order, Start, Start.AddHours(12), mediaId: lot, overridden: true);

        var exceptions = await ComputeAsync(s);

        Assert.Equal(
            [ReviewExceptionKind.ReadOutsideWindow, ReviewExceptionKind.MinimumDurationOverridden],
            exceptions.Select(e => e.Kind).OrderBy(k => k));
    }

    [PostgresFact]
    public async Task Unresolvable_window_gives_could_not_be_checked()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);

        var noStep = await s.AddOrderAsync();
        await s.AddIncubationAsync(noStep, Start, Start.AddHours(48));

        var noLot = await s.AddOrderAsync();
        await s.AddIncubationStepAsync(noLot);
        await s.AddIncubationAsync(noLot, Start, Start.AddHours(48), mediaId: null);

        var notConfigured = await s.AddOrderAsync();
        var lot = await s.AddIncubationStepAsync(notConfigured, mediumMinHours: 0, mediumMaxHours: 0);
        await s.AddIncubationAsync(notConfigured, Start, Start.AddHours(48), mediaId: lot);

        var noStage = await s.AddOrderAsync();
        var lot2 = await s.AddIncubationStepAsync(noStage);
        await s.AddIncubationAsync(noStage, Start, Start.AddHours(48), mediaId: lot2);
        await s.AddIncubationAsync(noStage, Start.AddHours(48), Start.AddHours(60), stageNumber: 2, mediaId: lot2);

        var exceptions = await ComputeAsync(s);

        Assert.Equal(4, exceptions.Count);
        Assert.All(exceptions, e => Assert.Equal(ReviewExceptionKind.CouldNotBeChecked, e.Kind));
        Assert.All(exceptions, e => Assert.Equal(ReviewExceptionGroup.Incubation, e.Group));
        Assert.Contains("no workflow step", exceptions.Single(e => e.TestOrderId == noStep).Details["missing"]);
        Assert.Contains("no medium lot", exceptions.Single(e => e.TestOrderId == noLot).Details["missing"]);
        Assert.Contains("not configured", exceptions.Single(e => e.TestOrderId == notConfigured).Details["missing"]);
        Assert.Contains("stage 2", exceptions.Single(e => e.TestOrderId == noStage).Details["missing"]);
        var incubationId = exceptions.Single(e => e.TestOrderId == noStep).EvidenceRef!["incubation:".Length..];
        Assert.Equal(ReviewExceptionKey.For(ReviewExceptionKind.CouldNotBeChecked, noStep, [incubationId, "window"]),
            exceptions.Single(e => e.TestOrderId == noStep).Key);
    }

    [PostgresFact]
    public async Task Open_incubation_gives_no_timing_exception()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var order = await s.AddOrderAsync();
        var lot = await s.AddIncubationStepAsync(order);
        await s.AddIncubationAsync(order, Start, completedAt: null, mediaId: lot);
        var noStepOrder = await s.AddOrderAsync();
        await s.AddIncubationAsync(noStepOrder, Start, completedAt: null);

        Assert.Empty(await ComputeAsync(s));
    }

    [PostgresFact]
    public async Task Superseded_and_other_section_orders_give_nothing()
    {
        var s = await ReviewExceptionScenario.CreateAsync(fixture);
        var superseded = await s.AddOrderAsync(superseded: true);
        var lot = await s.AddIncubationStepAsync(superseded);
        await s.AddIncubationAsync(superseded, Start, Start.AddHours(1), mediaId: lot);
        var other = await s.AddOrderAsync(sectionId: s.OtherSectionId);
        var otherLot = await s.AddIncubationStepAsync(other);
        await s.AddIncubationAsync(other, Start, Start.AddHours(1), mediaId: otherLot, overridden: true);

        Assert.Empty(await ComputeAsync(s));
    }

    [PostgresFact]
    public async Task Result_does_not_depend_on_the_present_time()
    {
        // The source reads no clock: the same relative times give the same answer whether they lie decades ago or
        // decades ahead of the machine's real time.
        foreach (var begin in new[] { new DateTime(2001, 1, 1, 8, 0, 0, DateTimeKind.Utc), new DateTime(2099, 1, 1, 8, 0, 0, DateTimeKind.Utc) })
        {
            var s = await ReviewExceptionScenario.CreateAsync(fixture);
            await OrderReadAfterAsync(s, TimeSpan.FromHours(24), begin);
            var early = await OrderReadAfterAsync(s, TimeSpan.FromHours(24) - TimeSpan.FromMinutes(1), begin);
            var late = await OrderReadAfterAsync(s, TimeSpan.FromHours(72) + TimeSpan.FromMinutes(1), begin);

            var exceptions = await ComputeAsync(s);

            Assert.Equal([early, late], exceptions.Select(e => e.TestOrderId).OrderBy(i => i));
            Assert.All(exceptions, e => Assert.Equal(ReviewExceptionKind.ReadOutsideWindow, e.Kind));
        }
    }
}
