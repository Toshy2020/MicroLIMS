using MicroLIMS.Application.Services.Stability;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Xunit;
using static MicroLIMS.Tests.IntegrationTests.StabilityWorkflowScenario;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public sealed class StabilityPlacementPostgresTests(PostgresTestFixture fixture)
{
    private readonly StabilityWorkflowScenario _scenario = new(fixture);

    [PostgresFact]
    [Trait("Requirement", "FS-STB-006")]
    public Task Incorrect_condition_expired_calibration_and_non_chamber_are_refused() =>
        PostgresCases.RunAsync(new[]
        {
            ("wrong-condition", MessageCodes.StabilityChamberConditionMismatch),
            ("expired", MessageCodes.StabilityCalibrationExpired),
            ("non-chamber", MessageCodes.StabilityChamberRequired)
        }, item => AssertPlacementRefusedAsync(item.Item1, item.Item2));

    private async Task AssertPlacementRefusedAsync(string reason, string messageCode)
    {
        var world = await _scenario.SeedAsync(expired: reason == "expired");
        var protocol = await _scenario.ApprovedAsync(world, 0);
        await _scenario.AssignAsync(world, world.Chamber, reason == "wrong-condition" ? world.OtherStorageId : world.StorageId);
        var chamber = reason == "non-chamber" ? world.NonChamber : world.Chamber;

        var error = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(protocol.Protocol.Version,
            s => s.Placements.PlaceAsync(protocol.Protocol.Id, _scenario.Placement(world, protocol, 3, chamber), world.Analyst.Id)));
        Assert.Equal(messageCode, error.Code);
        await AssertNoPlacementAsync(protocol.Protocol.Id, world.Analyst.Id);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-006")]
    public async Task Insufficient_units_are_refused_with_available_required_and_shortfall()
    {
        var world = await _scenario.SeedAsync();
        var protocol = await _scenario.ApprovedAsync(world, 0, 1);
        await _scenario.AssignAsync(world, world.Chamber);
        var error = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.PlaceAsync(world, protocol, 5));
        Assert.Equal(MessageCodes.StabilityInsufficientUnits, error.Code);
        Assert.Equal("5", error.Parameters?["available"]);
        Assert.Equal("6", error.Parameters?["required"]);
        Assert.Equal("1", error.Parameters?["shortfall"]);
        await AssertNoPlacementAsync(protocol.Protocol.Id, world.Analyst.Id);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-006")]
    public async Task Placement_creates_one_audited_pull_per_time_point_and_refuses_repeat()
    {
        var world = await _scenario.SeedAsync();
        var protocol = await _scenario.ApprovedAsync(world, 0, 6);
        var assignment = await _scenario.AssignAsync(world, world.Chamber);
        var placed = await _scenario.PlaceAsync(world, protocol, 8);
        var duplicate = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.PlaceAsync(world, protocol, 8));
        Assert.Equal(MessageCodes.StabilityPlacementAlreadyExists, duplicate.Code);
        await using var check = fixture.CreateDbContext();
        var row = await check.StabilityPlacements.AsNoTracking().SingleAsync(p => p.ProtocolId == protocol.Protocol.Id);
        Assert.Equal(placed.Id, row.Id);
        Assert.Equal(placed.Version, row.Version);
        Assert.NotEqual(0u, row.Version);
        Assert.Equal(8, row.Units);
        Assert.Equal(Today, row.PlacementDate);
        Assert.Equal(world.Chamber.Id, row.EquipmentId);
        Assert.Equal(Assert.Single(protocol.Batches).Id, row.BatchId);
        Assert.Equal(Assert.Single(protocol.Conditions).Id, row.StudyConditionId);
        var pulls = await _scenario.PullsAsync(row.Id);
        Assert.Equal(protocol.TimePoints.Select(p => p.Id), pulls.Select(p => p.TimePointId));
        Assert.Equal(Today, pulls[0].TargetDate);
        Assert.Equal(Today.AddMonths(6), pulls[1].WindowStart);
        Assert.Equal(pulls[1].WindowStart.AddDays(2), pulls[1].WindowEnd);
        foreach (var pull in pulls)
        {
            Assert.Equal(StabilityPullStatus.Scheduled, pull.Status);
            Assert.NotEqual(0u, pull.Version);
            var audit = await AuditAsync(check, nameof(StabilityPull), pull.Id, world.Analyst.Id, "Create");
            Assert.Equal(When.UtcDateTime, audit.Timestamp);
            Assert.Contains(nameof(StabilityPull.WindowStart), audit.NewValue);
        }
        await AuditAsync(check, nameof(StabilityPlacement), row.Id, world.Analyst.Id, "Create");
        await AuditAsync(check, nameof(ChamberConditionAssignment), assignment.Id, world.Head.Id, "Create");
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-006")]
    public async Task Assignment_change_is_refused_while_another_conditions_units_are_inside()
    {
        var world = await _scenario.SeedAsync();
        var protocol = await _scenario.ApprovedAsync(world, 0);
        var assignment = await _scenario.AssignAsync(world, world.Chamber);
        await _scenario.PlaceAsync(world, protocol, 3);
        uint currentVersion;
        await using (var read = fixture.CreateDbContext())
            currentVersion = await read.Equipment.AsNoTracking().Where(e => e.Id == world.Chamber.Id).Select(e => e.Version).SingleAsync();
        var error = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            _scenario.AssignAsync(world, world.Chamber, world.OtherStorageId, When, currentVersion));
        Assert.Equal(MessageCodes.StabilityChamberOccupied, error.Code);
        await using var check = fixture.CreateDbContext();
        var current = await check.ChamberConditionAssignments.AsNoTracking().SingleAsync(a => a.EquipmentId == world.Chamber.Id);
        Assert.Equal(assignment.Id, current.Id);
        Assert.Equal(world.StorageId, current.StorageConditionId);
        Assert.Null(current.ToUtc);
        Assert.False(await check.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(ChamberConditionAssignment)
            && a.EntityId == current.Id.ToString() && a.Action == "Update"));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-006")]
    public async Task Shortfall_reported_after_move()
    {
        var world = await _scenario.SeedAsync();
        var protocol = await _scenario.ApprovedAsync(world, 0, 6);
        await _scenario.AssignAsync(world, world.Chamber);
        await _scenario.AssignAsync(world, world.SecondChamber);
        var placement = await _scenario.PlaceAsync(world, protocol, 6);
        var move = await _scenario.ActAsync(placement.Version,
            s => s.Placements.MoveUnitsAsync(placement.Id, new(world.Chamber.Id, world.SecondChamber.Id, 4, "Transfer reserve"), world.Analyst.Id));
        var scheduled = (await _scenario.PullsAsync(placement.Id))[0];

        var insufficient = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(scheduled.Version,
            s => s.Pulls.PullAsync(scheduled.Id, new(world.Chamber.Id, 4), world.Analyst.Id)));
        Assert.Equal(MessageCodes.StabilityInsufficientUnits, insufficient.Code);
        var pull = await _scenario.ActAsync(scheduled.Version, s => s.Pulls.PullAsync(scheduled.Id, new(world.SecondChamber.Id, 4), world.Analyst.Id));

        var inventory = Assert.Single(await _scenario.ActAsync(null,
            s => s.Placements.GetInventoryAsync(protocol.Protocol.Id, world.Head.Id)));
        Assert.Equal(6, inventory.UnitsPlaced);
        Assert.Equal(4, inventory.UnitsMoved);
        Assert.Equal(4, inventory.UnitsPulled);
        Assert.Equal(2, inventory.UnitsLeft);
        Assert.Equal(3, inventory.UnitsNeeded);
        Assert.Equal(1, inventory.Shortfall);
        var source = inventory.Chambers.Single(c => c.EquipmentId == world.Chamber.Id);
        Assert.Equal(4, source.UnitsMovedOut);
        Assert.Equal(2, source.UnitsLeft);
        var destination = inventory.Chambers.Single(c => c.EquipmentId == world.SecondChamber.Id);
        Assert.Equal(4, destination.UnitsMovedIn);
        Assert.Equal(4, destination.UnitsPulled);
        Assert.Equal(0, destination.UnitsLeft);

        await using var check = fixture.CreateDbContext();
        var saved = await check.StabilityUnitMoves.AsNoTracking().SingleAsync(m => m.Id == move.Id);
        Assert.Equal(world.Analyst.Id, saved.MovedByUserId);
        Assert.Equal(When.UtcDateTime, saved.MovedAtUtc);
        Assert.Equal(world.SecondChamber.Id, saved.ToEquipmentId);
        Assert.Equal(world.Chamber.Id, saved.FromEquipmentId);
        Assert.Equal(pull.Id, inventory.Pulls.Single(p => p.Status == StabilityPullStatus.Pulled).Id);
        Assert.Equal(world.SecondChamber.Id, inventory.Pulls.Single(p => p.Id == pull.Id).EquipmentId);
        Assert.Equal("Transfer reserve", (await AuditAsync(check, nameof(StabilityUnitMove), saved.Id, world.Analyst.Id, "Create")).Reason);
        await AuditAsync(check, nameof(StabilityPull), pull.Id, world.Analyst.Id, "Update");
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-006")]
    public async Task Move_ledger_and_signed_discontinuations_are_append_only()
    {
        var world = await _scenario.SeedAsync();
        var protocol = await _scenario.ApprovedAsync(world, 0);
        await _scenario.AssignAsync(world, world.Chamber);
        await _scenario.AssignAsync(world, world.SecondChamber);
        var placement = await _scenario.PlaceAsync(world, protocol, 3);
        var move = await _scenario.ActAsync(placement.Version, s => s.Placements.MoveUnitsAsync(placement.Id,
            new(world.Chamber.Id, world.SecondChamber.Id, 1, "Move"), world.Analyst.Id));
        var stop = await _scenario.ActAsync(protocol.Protocol.Version, s => s.Protocols.DiscontinueAsync(protocol.Protocol.Id,
            new(null, null, "Withdraw", Password), world.Approver.Id));
        foreach (var statement in new[]
        {
            $"""UPDATE "StabilityUnitMoves" SET "Units" = 2 WHERE "Id" = {move.Id}""",
            $"""DELETE FROM "StabilityUnitMoves" WHERE "Id" = {move.Id}""",
            """TRUNCATE "StabilityUnitMoves" CASCADE""",
            $"""UPDATE "StabilityDiscontinuations" SET "Reason" = 'Different' WHERE "Id" = {stop.Id}""",
            $"""DELETE FROM "StabilityDiscontinuations" WHERE "Id" = {stop.Id}""",
            """TRUNCATE "StabilityDiscontinuations" CASCADE"""
        })
        {
            await using var act = fixture.CreateDbContext();
            await using var transaction = await act.Database.BeginTransactionAsync();
            var error = await Assert.ThrowsAsync<PostgresException>(() => act.Database.ExecuteSqlRawAsync(statement));
            Assert.Contains("append-only", error.MessageText);
        }
        await using var check = fixture.CreateDbContext();
        Assert.Equal(1, await check.StabilityUnitMoves.AsNoTracking().Where(m => m.Id == move.Id).Select(m => m.Units).SingleAsync());
        Assert.Equal("Withdraw", await check.StabilityDiscontinuations.AsNoTracking().Where(s => s.Id == stop.Id).Select(s => s.Reason).SingleAsync());
    }


    [PostgresFact]
    [Trait("Requirement", "FS-STB-006")]
    public async Task Placement_and_move_require_chambers_in_the_protocol_section()
    {
        var world = await _scenario.SeedAsync();
        var protocol = await _scenario.ApprovedAsync(world, 0);
        var other = await new ActionGuardScenarios(fixture).SectionAsync();
        await using (var arrange = fixture.CreateDbContext())
        {
            var destination = await arrange.Equipment.SingleAsync(e => e.Id == world.SecondChamber.Id);
            destination.SectionId = other.Id;
            foreach (var userId in new[] { world.Analyst.Id, world.Head.Id })
                arrange.UserOrgMemberships.Add(new UserOrgMembership
                    { UserId = userId, SectionId = other.Id, DepartmentId = other.DepartmentId });
            await arrange.SaveChangesAsync();
        }
        uint destinationVersion;
        await using (var read = fixture.CreateDbContext())
            destinationVersion = await read.Equipment.AsNoTracking().Where(e => e.Id == world.SecondChamber.Id).Select(e => e.Version).SingleAsync();
        await _scenario.AssignAsync(world, world.Chamber);
        await _scenario.AssignAsync(world, world.SecondChamber, version: destinationVersion);

        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(protocol.Protocol.Version,
            s => s.Placements.PlaceAsync(protocol.Protocol.Id, _scenario.Placement(world, protocol, 3, world.SecondChamber), world.Analyst.Id)));
        Assert.Equal(MessageCodes.StabilityChamberSectionMismatch, refused.Code);
        await AssertNoPlacementAsync(protocol.Protocol.Id, world.Analyst.Id);
        var placement = await _scenario.PlaceAsync(world, protocol, 3);
        refused = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(placement.Version,
            s => s.Placements.MoveUnitsAsync(placement.Id, new(world.Chamber.Id, world.SecondChamber.Id, 1, "Transfer"), world.Analyst.Id)));
        Assert.Equal(MessageCodes.StabilityChamberSectionMismatch, refused.Code);
        await AssertNoMoveAsync(placement);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-006")]
    public async Task Move_refuses_wrong_condition_expired_calibration_and_stale_version()
    {
        var world = await _scenario.SeedAsync();
        var protocol = await _scenario.ApprovedAsync(world, 0);
        await _scenario.AssignAsync(world, world.Chamber);
        var assignment = await _scenario.AssignAsync(world, world.SecondChamber, world.OtherStorageId);
        var placement = await _scenario.PlaceAsync(world, protocol, 3);
        var request = new MoveStabilityUnitsRequest(world.Chamber.Id, world.SecondChamber.Id, 1, "Transfer");
        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(placement.Version,
            s => s.Placements.MoveUnitsAsync(placement.Id, request, world.Analyst.Id)));
        Assert.Equal(MessageCodes.StabilityChamberConditionMismatch, refused.Code);
        await AssertNoMoveAsync(placement);

        await _scenario.AssignAsync(world, world.SecondChamber, world.StorageId, When.AddDays(-1), assignment.EquipmentVersion);
        await Assert.ThrowsAnyAsync<DbUpdateConcurrencyException>(() => _scenario.ActAsync(placement.Version - 1,
            s => s.Placements.MoveUnitsAsync(placement.Id, request, world.Analyst.Id)));
        await AssertNoMoveAsync(placement);

        await using (var arrange = fixture.CreateDbContext())
        {
            var chamber = await arrange.Equipment.SingleAsync(e => e.Id == world.SecondChamber.Id);
            chamber.CalibrationDueDate = When.UtcDateTime.AddDays(-1);
            await arrange.SaveChangesAsync();
        }
        refused = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(placement.Version,
            s => s.Placements.MoveUnitsAsync(placement.Id, request, world.Analyst.Id)));
        Assert.Equal(MessageCodes.StabilityCalibrationExpired, refused.Code);
        await AssertNoMoveAsync(placement);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-006")]
    public async Task Backdated_placement_requires_one_continuous_condition_assignment()
    {
        var world = await _scenario.SeedAsync();
        var protocol = await _scenario.ApprovedAsync(world, 0);
        var jan1 = new DateTimeOffset(When.Year, 1, 1, 10, 0, 0, TimeSpan.Zero);
        var first = await _scenario.AssignAsync(world, world.Chamber, world.StorageId, jan1);
        var middle = await _scenario.AssignAsync(world, world.Chamber, world.OtherStorageId, jan1.AddDays(9), first.EquipmentVersion);
        var current = await _scenario.AssignAsync(world, world.Chamber, world.StorageId, jan1.AddDays(19), middle.EquipmentVersion);

        var refusal = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            _scenario.PlaceAsync(world, protocol, 3, new DateOnly(When.Year, 1, 5)));
        Assert.Equal(MessageCodes.StabilityChamberConditionMismatch, refusal.Code);
        await AssertNoPlacementAsync(protocol.Protocol.Id, world.Analyst.Id);
        await using var check = fixture.CreateDbContext();
        var history = await check.ChamberConditionAssignments.AsNoTracking().Where(a => a.EquipmentId == world.Chamber.Id)
            .OrderBy(a => a.FromUtc).ToListAsync();
        Assert.Equal(new[] { first.Id, middle.Id, current.Id }, history.Select(a => a.Id));
        Assert.Equal(history[1].FromUtc, history[0].ToUtc);
        Assert.Equal(history[2].FromUtc, history[1].ToUtc);
        Assert.Null(history[2].ToUtc);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-005")]
    [Trait("Requirement", "FS-STB-006")]
    [Trait("Requirement", "FS-STB-007")]
    public async Task User_in_another_section_cannot_read_or_operate_on_the_study()
    {
        var world = await _scenario.SeedAsync();
        var protocol = await _scenario.ApprovedAsync(world, 0);
        var assignment = await _scenario.AssignAsync(world, world.Chamber);
        var placement = await _scenario.PlaceAsync(world, protocol, 3);
        var pull = Assert.Single(await _scenario.PullsAsync(placement.Id));
        var seed = new ActionGuardScenarios(fixture);
        var otherSection = await seed.SectionAsync();
        var outsider = await seed.UserAsync(RoleType.SectionHead,
            [PermissionConstants.StabilityView, PermissionConstants.StabilityManage, PermissionConstants.StabilityPull], otherSection);

        (uint? Version, Func<StabilityTestServices, Task> Command)[] cases =
        [
            (null, s => s.Protocols.GetAsync(protocol.Protocol.Id, outsider.Id)),
            (null, s => s.Placements.GetInventoryAsync(protocol.Protocol.Id, outsider.Id)),
            (assignment.EquipmentVersion, s => s.Chambers.AssignAsync(world.Chamber.Id, new(world.OtherStorageId), outsider.Id)),
            (protocol.Protocol.Version, s => s.Placements.PlaceAsync(protocol.Protocol.Id, _scenario.Placement(world, protocol, 3), outsider.Id)),
            (placement.Version, s => s.Placements.MoveUnitsAsync(placement.Id, new(world.Chamber.Id, world.SecondChamber.Id, 1, "Move"), outsider.Id)),
            (pull.Version, s => s.Pulls.PullAsync(pull.Id, new(world.Chamber.Id, 2), outsider.Id)),
            (pull.Version, s => s.Pulls.LinkTimeZeroAsync(pull.Id, new(1, Password), outsider.Id))
        ];
        foreach (var (version, command) in cases)
        {
            var denial = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => _scenario.ActAsync(version, async s =>
            {
                await command(s);
                return true;
            }));
            Assert.Equal(MessageCodes.StabilityAccessDenied, denial.Code);
        }

        await AssertNoMoveAsync(placement);
        await using var check = fixture.CreateDbContext();
        Assert.Equal(protocol.Protocol.Version, await check.StabilityProtocols.AsNoTracking()
            .Where(p => p.Id == protocol.Protocol.Id).Select(p => p.Version).SingleAsync());
        Assert.Equal(assignment.Id, await check.ChamberConditionAssignments.AsNoTracking()
            .Where(a => a.EquipmentId == world.Chamber.Id && a.ToUtc == null).Select(a => a.Id).SingleAsync());
        var saved = await check.StabilityPulls.AsNoTracking().SingleAsync(p => p.PlacementId == placement.Id);
        Assert.Equal(pull.Version, saved.Version);
        Assert.Equal(StabilityPullStatus.Scheduled, saved.Status);
        Assert.Null(saved.SampleId);
        Assert.False(await check.Samples.AsNoTracking().AnyAsync(s => s.ItemId == world.Item.Id));
        Assert.False(await check.AuditLogs.AsNoTracking().AnyAsync(a => a.UserId == outsider.Id));
        Assert.False(await check.ElectronicSignatures.AsNoTracking().AnyAsync(s => s.UserId == outsider.Id));
    }

    private async Task AssertNoMoveAsync(StabilityPlacementResponse placement)
    {
        await using var check = fixture.CreateDbContext();
        var row = await check.StabilityPlacements.AsNoTracking().SingleAsync(p => p.Id == placement.Id);
        Assert.Equal(placement.Version, row.Version);
        Assert.Equal(placement.Units, row.Units);
        Assert.False(await check.StabilityUnitMoves.AsNoTracking().AnyAsync(m => m.PlacementId == placement.Id));
        Assert.False(await check.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(StabilityPlacement)
            && a.EntityId == placement.Id.ToString() && a.Action == "Update"));
    }

    private async Task AssertNoPlacementAsync(int protocolId, int actor)
    {
        await using var check = fixture.CreateDbContext();
        Assert.False(await check.StabilityPlacements.AsNoTracking().AnyAsync(p => p.ProtocolId == protocolId));
        Assert.False(await check.AuditLogs.AsNoTracking().AnyAsync(a => a.UserId == actor
            && (a.EntityName == nameof(StabilityPlacement) || a.EntityName == nameof(StabilityPull))));
    }
}
