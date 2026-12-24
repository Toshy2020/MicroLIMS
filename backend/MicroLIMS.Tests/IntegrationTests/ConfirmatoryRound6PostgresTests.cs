using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

// G45 round 6: a record in progress keeps the media count of the start it was made under (Rule 3.1), an unknown lot is
// refused readably, and the isolate paths take the order lock before the source plate.
[Collection("PostgresDatabaseCollection")]
public class ConfirmatoryRound6PostgresTests(PostgresTestFixture fixture, Xunit.Abstractions.ITestOutputHelper output)
{
    private ConfirmatoryLocationsPostgresTests L => new(fixture, output);
    private ConfirmatoryRound4PostgresTests R4 => new(fixture, output);

    private async Task SetConfiguredCountAsync(ConfirmatoryLocationsPostgresTests.Scene s, int count)
    {
        await using var db = fixture.CreateDbContext();
        var step = await db.TestWorkflowSteps.SingleAsync(x => x.StepName == "Confirmatory Plating"
            && x.TestDefinition!.Code == db.TestOrders.Where(o => o.Id == s.OrderId).Select(o => o.TestCode).First());
        step.ConfirmatoryMediaCount = count;
        await db.SaveChangesAsync();
    }

    private async Task<SampleLocation> LocationAsync(int id)
    {
        await using var assert = fixture.CreateDbContext();
        return await assert.SampleLocations.AsNoTracking().SingleAsync(l => l.Id == id);
    }

    private async Task<MatrixCellResultDto> CellAsync(ConfirmatoryLocationsPostgresTests.Scene s, int locationId)
    {
        var session = await L.RunAsync(service => service.GetSessionAsync(s.SampleId));
        return session!.ResultMatrix.Single(c => c.SampleLocationId == locationId && c.PrimaryObservationId != null);
    }

    private static bool Decided(ResultStatus? status) => status is ResultStatus.Detected or ResultStatus.Absent or ResultStatus.Inconclusive;

    // ------------------------------------------------------------------ item 1: the count follows the start

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task A_count_lowered_while_two_media_incubate_decides_only_when_both_media_are_read_and_the_start_then_closes()
    {
        var s = await L.SeedAsync();
        var (material2, lot2) = await R4.AddSecondMediumAsync(s, requireTwo: true);
        await R4.StartWithAsync(s, [s.Locations[0], s.Locations[1]], [s.MaterialId, material2], [s.Chain.ConfirmLotId, lot2]);
        await SetConfiguredCountAsync(s, 1);

        // Medium 1 only: the start asked for two, so nothing is decided, in the database or in the matrix.
        await R4.SaveAsync(s, (0, 0, s.MaterialId, GrowthObservation.GrowthConforming));
        Assert.False(Decided((await LocationAsync(s.Locations[0])).Status));
        var openCell = await CellAsync(s, s.Locations[0]);
        Assert.Equal("Eligible", openCell.ConfirmationStatus);
        Assert.False(Decided(Enum.TryParse<ResultStatus>(openCell.Status, out var shown) ? shown : null));

        // Both media of A: A is decided; B is still unread so the start stays open.
        await R4.SaveAsync(s, (0, 1, material2, GrowthObservation.GrowthConforming));
        Assert.Equal(ResultStatus.Detected, (await LocationAsync(s.Locations[0])).Status);
        Assert.Equal("Completed", (await CellAsync(s, s.Locations[0])).ConfirmationStatus);
        Assert.Equal("Detected", (await CellAsync(s, s.Locations[0])).Status);
        Assert.Null(Assert.Single(await L.IncubationsAsync(s)).CompletedAt);

        // B read on both media: the start closes and C can start afterwards (a new start uses the configured count, 1).
        await R4.SaveAsync(s, (1, 0, s.MaterialId, GrowthObservation.NoGrowth), (1, 1, material2, GrowthObservation.NoGrowth));
        Assert.NotNull(Assert.Single(await L.IncubationsAsync(s)).CompletedAt);
        await R4.StartWithAsync(s, [s.Locations[2]], [s.MaterialId], [s.Chain.ConfirmLotId]);
        Assert.Equal(2, (await L.IncubationsAsync(s)).Count);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task A_count_raised_while_one_medium_incubates_decides_on_that_medium_and_refuses_a_second_position()
    {
        var s = await L.SeedAsync();
        await L.StartAsync(s, [s.Locations[0], s.Locations[1]]);
        var (material2, lot2) = await R4.AddSecondMediumAsync(s, requireTwo: true); // configured count is now 2

        // A second position was never part of this start.
        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => R4.SaveAsync(s, (0, 1, material2, GrowthObservation.NoGrowth)));
        Assert.Equal("Pathogen.ConfirmatoryMediumIndexInvalid", refused.Code);
        Assert.Empty(await R4.PlatesAsync(s, 0));

        // Medium 1 is all the start asked for: A is decided and the matrix agrees.
        await R4.SaveAsync(s, (0, 0, s.MaterialId, GrowthObservation.GrowthConforming));
        Assert.Equal(ResultStatus.Detected, (await LocationAsync(s.Locations[0])).Status);
        var cell = await CellAsync(s, s.Locations[0]);
        Assert.Equal("Completed", cell.ConfirmationStatus);
        Assert.Equal("Detected", cell.Status);

        await R4.SaveAsync(s, (1, 0, s.MaterialId, GrowthObservation.NoGrowth));
        Assert.NotNull(Assert.Single(await L.IncubationsAsync(s)).CompletedAt);
        // C starts afterwards with the configured count (2 media).
        await R4.StartWithAsync(s, [s.Locations[2]], [s.MaterialId, material2], [s.Chain.ConfirmLotId, lot2]);
        Assert.Equal(2, (await L.IncubationsAsync(s)).Count);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-005")]
    public async Task A_completed_location_keeps_its_result_when_the_count_changes_and_an_unrelated_save_is_made()
    {
        var s = await L.SeedAsync(IncubationStartRacePostgresTests.Done.SelectivePlating);
        await using (var arrange = fixture.CreateDbContext())
        {
            foreach (var result in await arrange.WorkflowStepResults.Where(r => r.TestOrderId == s.OrderId && r.StepType == StepType.BrothEnrichment).ToListAsync())
                result.IsSharedSessionStep = true;
            await arrange.SaveChangesAsync();
        }
        var code = await L.using_(db => db.TestOrders.AsNoTracking().Where(o => o.Id == s.OrderId).Select(o => o.TestCode).SingleAsync());
        await L.StartAsync(s, [s.Locations[0]]);
        await L.ReadAsync(s, [0], GrowthObservation.GrowthConforming);
        var before = await LocationAsync(s.Locations[0]);
        Assert.Equal(ResultStatus.Detected, before.Status);
        await R4.AddSecondMediumAsync(s, requireTwo: true); // configured count 2 now

        // An unrelated save: the primary observation of C.
        await L.RunAsync(service => service.SavePrimaryObservationsAsync(s.SampleId,
            new SavePrimaryObservationsRequest([new PrimaryObservationInput(s.Locations[2], code, GrowthObservation.GrowthNonConforming)]), fixture.SeededUserId));

        var after = await LocationAsync(s.Locations[0]);
        Assert.Equal((before.Status, before.ReportedResult, before.EnteredAt, before.EnteredByUserId), (after.Status, after.ReportedResult, after.EnteredAt, after.EnteredByUserId));
        Assert.Equal("Completed", (await CellAsync(s, s.Locations[0])).ConfirmationStatus);
        Assert.Equal(1, (await L.RunAsync(service => service.GetEligibleLocationsForConfirmationAsync(s.SampleId, s.OrderId)))
            .Single(e => e.LocationId == s.Locations[0]).RequiredConfirmatoryMediaCount);
    }

    // ------------------------------------------------------------------ item 3: an unknown lot is refused readably

    [PostgresFact]
    [Trait("Requirement", "FS-PAT-004")]
    public async Task A_lot_that_does_not_exist_is_refused_with_its_position_and_nothing_is_started()
    {
        var s = await L.SeedAsync();

        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            R4.StartWithAsync(s, [s.Locations[0]], [s.MaterialId], [s.Chain.ConfirmLotId + 100_000]));

        Assert.Equal("Pathogen.ConfirmatoryLotNotFound", refused.Code);
        Assert.Equal("1", refused.Parameters!["position"]);
        Assert.Empty(await L.IncubationsAsync(s));
        await using var assert = fixture.CreateDbContext();
        Assert.Empty(await assert.IncubationMedia.AsNoTracking().Where(m => m.Incubation!.TestOrderId == s.OrderId).ToListAsync());
    }
}
