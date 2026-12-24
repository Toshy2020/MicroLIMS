using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Stability;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Xunit;
using static MicroLIMS.Tests.IntegrationTests.StabilityWorkflowScenario;

namespace MicroLIMS.Tests.IntegrationTests;

// G89 fix round 2: the voided-retest rule (D2) in the places where a mistake is silent.
public sealed partial class StabilityResultsAndReportPostgresTests
{
    private sealed record RetestCase(World World, StabilityProtocolDetail Protocol, OosFixture Oos, int RetestId, StabilityPullResponse Pull);

    // An investigated pull whose reportable retest is approved, then voided; the origin sample is decided.
    private async Task<RetestCase> VoidedRetestAsync()
    {
        var (world, protocol, oos, retestId) = await ArrangeOosAsync(approveRetests: true);
        await ConcludeAsync(world, oos, OosConclusion.Invalidated);
        await DecideOriginAsync(oos.SampleId);
        await VoidDirectAsync(retestId);
        var pull = Assert.Single(Assert.Single(await _scenario.ActAsync(null, s => s.Placements.GetInventoryAsync(protocol.Protocol.Id, world.Head.Id))).Pulls);
        return new(world, protocol, oos, retestId, pull);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task A_voided_retest_of_a_test_outside_the_time_point_neither_blocks_nor_makes_the_pull_replaceable()
    {
        var (world, protocol, oos, retestId) = await ArrangeOosAsync(approveRetests: true);
        await ConcludeAsync(world, oos, OosConclusion.Invalidated);
        await DecideOriginAsync(oos.SampleId);
        await using (var arrange = fixture.CreateDbContext())
        {
            // The investigated test is not one of the time point's tests.
            var orders = await arrange.TestOrders.AsTracking().Where(o => o.SampleId == oos.SampleId || o.SampleId == retestId
                || arrange.Samples.Any(s => s.Id == o.SampleId && s.OriginSampleId == oos.SampleId)).ToListAsync();
            foreach (var order in orders) order.TestCode = world.ExtraCode;
            await arrange.SaveChangesAsync();
        }
        await VoidDirectAsync(retestId);

        var row = Assert.Single(Assert.Single(await _scenario.ActAsync(null, s => s.Placements.GetInventoryAsync(protocol.Protocol.Id, world.Head.Id))).Pulls);
        Assert.False(row.RetestSampleVoided);
        Assert.False(row.CanReplaceVoided);
        Assert.False(row.CanCloseMissed);
        Assert.DoesNotContain(await _scenario.ActAsync(null, s => s.Reminders.TasksAsync(world.Analyst.Id, null, default), When.AddDays(1)),
            t => t.StabilityPullId == row.Id);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task The_deviation_names_the_voided_retest_when_the_retest_was_the_reason()
    {
        var closed = await VoidedRetestAsync();
        var reference = Assert.IsType<string>(closed.Pull.VoidedRetestReference);
        var missed = await _scenario.ActAsync(closed.Pull.Version, s => s.Pulls.CloseMissedAsync(closed.Pull.Id,
            new("No units left in the chamber.", Password), closed.World.Head.Id), When.AddDays(1));
        var closeText = await DeviationTextAsync(missed.DeviationRecordId);
        Assert.Contains($"Retest sample {reference}", closeText);
        Assert.DoesNotContain("The sample of stability pull", closeText);

        var late = await VoidedRetestAsync();
        var replacement = await _scenario.ActAsync(late.Pull.Version, s => s.Pulls.ReplaceVoidedAsync(late.Pull.Id,
            new(late.World.Chamber.Id, 1, null, Password, "Chamber door fault delayed the replacement pull."), late.World.Head.Id), When.AddDays(5));
        var lateText = await DeviationTextAsync(replacement.DeviationRecordId);
        Assert.Contains($"Retest sample {late.Pull.VoidedRetestReference}", lateText);
        Assert.DoesNotContain("The sample of stability pull", lateText);
    }

    private async Task<string> DeviationTextAsync(int? id)
    {
        await using var read = fixture.CreateDbContext();
        return await read.QualityRecords.AsNoTracking().Where(r => r.Id == id).Select(r => r.Description).SingleAsync();
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task A_voided_retest_shows_as_voided_without_its_own_investigation_number_and_is_a_My_Work_task()
    {
        var voided = await VoidedRetestAsync();
        var cell = await CellAsync(voided.World, voided.Protocol);
        Assert.Equal("Voided", cell.ResultStatus);
        Assert.Null(cell.OosNumber);
        Assert.Empty(cell.Values);
        var task = Assert.Single(await _scenario.ActAsync(null, s => s.Reminders.TasksAsync(voided.World.Analyst.Id, null, default), When.AddDays(1)),
            t => t.StabilityPullId == voided.Pull.Id);
        Assert.Equal("StabilityPull", task.TaskType);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task A_voided_retest_of_a_time_zero_release_sample_is_gated_like_a_pulled_one()
    {
        var (world, protocol, oos, retestId) = await ArrangeOosAsync(approveRetests: true);
        await ConcludeAsync(world, oos, OosConclusion.Invalidated);
        await DecideOriginAsync(oos.SampleId);
        await using (var arrange = fixture.CreateDbContext())
        {
            var row = await arrange.StabilityPulls.AsTracking().SingleAsync(p => p.SampleId == oos.SampleId);
            row.Status = StabilityPullStatus.LinkedTimeZero;
            await arrange.SaveChangesAsync();
        }
        await VoidDirectAsync(retestId);
        var flags = Assert.Single(Assert.Single(await _scenario.ActAsync(null, s => s.Placements.GetInventoryAsync(protocol.Protocol.Id, world.Head.Id))).Pulls);
        Assert.True(flags.RetestSampleVoided);
        Assert.True(flags.CanReplaceVoided);
        var signed = await SignAsync(world, protocol);
        var blocked = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(signed.Version,
            s => s.Reports.ApproveAsync(protocol.Protocol.Id, Password, world.Approver.Id)));
        Assert.Equal(MessageCodes.StabilityReportOpenPulls, blocked.Code);
        Assert.Contains("retest sample", blocked.Message);
    }

    private async Task WaitForLockWaitAsync(int pid, Task running)
    {
        var deadline = DateTime.UtcNow.AddSeconds(60);
        while (true)
        {
            await using var db = fixture.CreateDbContext();
            if (await db.Database.SqlQuery<long>(
                    $"SELECT count(*) AS \"Value\" FROM pg_stat_activity WHERE pid = {pid} AND wait_event_type = 'Lock'").SingleAsync() > 0) return;
            Assert.False(running.IsCompleted, "The void finished without waiting for a lock.");
            Assert.True(DateTime.UtcNow < deadline, "The void never waited on a lock.");
            await Task.Delay(20);
        }
    }

    // The real void of the retest sample is in progress (waiting for a recorder's test locks) when approval starts:
    // approval must wait for it and then refuse, because it locks the retest samples too.
    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task Approval_waits_for_a_void_in_progress_of_the_reportable_retest_then_refuses()
    {
        var (world, protocol, oos, retestId) = await ArrangeOosAsync(approveRetests: true);
        await ConcludeAsync(world, oos, OosConclusion.Invalidated);
        await DecideOriginAsync(oos.SampleId);
        var signed = await SignAsync(world, protocol);
        var voider = await _seed.HeadAsync(world.Section);

        await using var holder = fixture.CreateDbContext();
        holder.CurrentUserId = voider.Id;
        await using var tx = await holder.Database.BeginTransactionAsync();
        await MicroLIMS.Application.Helpers.TestOrderLocks.LockSampleOrdersAsync(holder, retestId);
        await using var voidDb = fixture.CreateDbContext();
        await voidDb.Database.OpenConnectionAsync();
        var pid = ((NpgsqlConnection)voidDb.Database.GetDbConnection()).ProcessID;
        var voiding = Task.Run(async () => await TestServiceFactory.SampleCorrection(voidDb).VoidAsync(retestId, "Received in error", Password, voider.Id, null));
        await WaitForLockWaitAsync(pid, voiding);

        var approving = Task.Run(async () =>
        {
            try
            {
                await _scenario.ActAsync(signed.Version, s => s.Reports.ApproveAsync(protocol.Protocol.Id, Password, world.Approver.Id));
                return (Exception?)null;
            }
            catch (Exception ex) { return ex; }
        });
        await Task.Delay(1500);
        Assert.False(approving.IsCompleted, "Approval did not wait for the void of the retest sample in progress.");
        await tx.RollbackAsync();
        await voiding.WaitAsync(TimeSpan.FromSeconds(60));
        var outcome = Assert.IsType<BusinessRuleException>(await approving.WaitAsync(TimeSpan.FromSeconds(60)));
        Assert.Equal(MessageCodes.StabilityReportOpenPulls, outcome.Code);
    }

    // Two live retests of one test (no investigation): one voided does not block while the other is valid; both voided do.
    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task One_voided_retest_does_not_block_while_another_valid_retest_exists_but_all_voided_do()
    {
        var (world, protocol, pulls) = await PlaceAsync(0);
        var originId = await PullAsync(world, Assert.Single(pulls));
        await RecordAsync(originId, world.Analyst.Id, "7.5", approve: false);
        int originOrderId;
        await using (var arrange = fixture.CreateDbContext(new FixedTime(When)))
        {
            if (!await arrange.CausesOfTesting.AnyAsync(c => c.Name == "Retest"))
                arrange.CausesOfTesting.Add(new() { Name = "Retest", IsActive = true });
            await arrange.SaveChangesAsync();
            originOrderId = await arrange.TestOrders.AsNoTracking().Where(o => o.SampleId == originId).Select(o => o.Id).SingleAsync();
        }
        var one = await _seed.AnalystAsync(world.Section);
        var two = await _seed.AnalystAsync(world.Section);
        await using (var decide = fixture.CreateDbContext(new FixedTime(When)))
        {
            decide.CurrentUserId = world.Head.Id;
            await TestServiceFactory.SampleApproval(decide).DecideAsync(originId, world.Head.Id, Password,
                ApprovalDecision.NewSampleRequest, "Two new samples", null, selectedTestOrderIds: [originOrderId],
                newSampleAnalystOneId: one.Id, newSampleAnalystTwoId: two.Id, sectionId: world.Section.Id);
        }
        List<int> retests;
        await using (var read = fixture.CreateDbContext())
            retests = await read.Samples.AsNoTracking().Where(s => s.OriginSampleId == originId).OrderBy(s => s.Id).Select(s => s.Id).ToListAsync();
        Assert.Equal(2, retests.Count);
        foreach (var id in retests) await RecordAsync(id, world.Analyst.Id, "6.25");
        await DecideOriginAsync(originId);

        async Task<StabilityPullResponse> RowAsync() => Assert.Single(Assert.Single(
            await _scenario.ActAsync(null, s => s.Placements.GetInventoryAsync(protocol.Protocol.Id, world.Head.Id))).Pulls);
        await VoidDirectAsync(retests[0]);
        var single = await RowAsync();
        Assert.False(single.RetestSampleVoided);
        Assert.False(single.CanReplaceVoided);
        await VoidDirectAsync(retests[1]);
        var both = await RowAsync();
        Assert.True(both.RetestSampleVoided);
        Assert.True(both.CanReplaceVoided);
    }

    private sealed record SharedRelease(World World, StabilityProtocolDetail Protocol, int FirstPullId, int SecondPullId);

    // One release sample linked at month zero in two storage conditions of the same study; its reportable retest is
    // voided. A condition with affected = false tests something else at its time point.
    private async Task<SharedRelease> SharedReleaseAsync(bool firstAffected, bool secondAffected)
    {
        var (world, protocol, oos, retestId) = await ArrangeOosAsync(approveRetests: true);
        await ConcludeAsync(world, oos, OosConclusion.Invalidated);
        await DecideOriginAsync(oos.SampleId);
        int firstId, secondId;
        await using (var arrange = fixture.CreateDbContext())
        {
            var first = await arrange.StabilityPulls.AsTracking().SingleAsync(p => p.SampleId == oos.SampleId);
            first.Status = StabilityPullStatus.LinkedTimeZero;
            var placement = await arrange.StabilityPlacements.AsNoTracking().SingleAsync(p => p.Id == first.PlacementId);
            var point = await arrange.StabilityTimePoints.AsNoTracking().SingleAsync(p => p.Id == first.TimePointId);
            var tested = await arrange.StabilityTimePointTests.AsNoTracking().Where(t => t.TimePointId == point.Id).Select(t => t.TestCode).SingleAsync();
            if (!firstAffected)
            {
                // The tests of an approved time point cannot change, so the investigated test becomes the other one.
                var orders = await arrange.TestOrders.AsTracking().Where(o => o.SampleId == oos.SampleId
                    || arrange.Samples.Any(s => s.Id == o.SampleId && s.OriginSampleId == oos.SampleId)).ToListAsync();
                foreach (var order in orders) order.TestCode = world.ExtraCode;
            }
            var condition = new StabilityStudyCondition { ProtocolId = protocol.Protocol.Id, StorageConditionId = world.OtherStorageId, Pack = "Blister", UnitsPerPullSpare = 0 };
            arrange.Add(condition);
            await arrange.SaveChangesAsync();
            var otherPoint = new StabilityTimePoint { StudyConditionId = condition.Id, Months = 0, WindowDaysBefore = point.WindowDaysBefore,
                WindowDaysAfter = point.WindowDaysAfter, UnitsRequired = point.UnitsRequired };
            var otherPlacement = new StabilityPlacement { ProtocolId = protocol.Protocol.Id, BatchId = placement.BatchId, StudyConditionId = condition.Id,
                EquipmentId = world.SecondChamber.Id, Units = 5, PlacementDate = placement.PlacementDate };
            arrange.AddRange(otherPoint, otherPlacement);
            await arrange.SaveChangesAsync();
            arrange.StabilityTimePointTests.Add(new() { TimePointId = otherPoint.Id, TestCode = firstAffected && secondAffected ? tested : world.ExtraCode });
            var second = new StabilityPull { PlacementId = otherPlacement.Id, TimePointId = otherPoint.Id, TargetDate = first.TargetDate, WindowStart = first.WindowStart,
                WindowEnd = first.WindowEnd, Status = StabilityPullStatus.LinkedTimeZero, SampleId = oos.SampleId, LimitSetId = first.LimitSetId,
                PulledByUserId = first.PulledByUserId, PulledAtUtc = first.PulledAtUtc };
            arrange.StabilityPulls.Add(second);
            await arrange.SaveChangesAsync();
            (firstId, secondId) = (first.Id, second.Id);
        }
        await VoidDirectAsync(retestId);
        return new(world, protocol, firstId, secondId);
    }

    private async Task<Dictionary<int, StabilityPullResponse>> RowsAsync(SharedRelease shared) =>
        (await _scenario.ActAsync(null, s => s.Placements.GetInventoryAsync(shared.Protocol.Protocol.Id, shared.World.Head.Id)))
            .SelectMany(p => p.Pulls).ToDictionary(p => p.Id);

    // The retest rule is decided per time point, not per sample: only the condition that reports the voided retest is
    // blocked and replaceable, whichever of the two comes first.
    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task A_release_sample_shared_by_two_conditions_is_judged_by_each_time_points_own_tests() =>
        await PostgresCases.RunAsync(new[] { (First: true, Second: false), (First: false, Second: true) }, async c =>
    {
        var (firstAffected, secondAffected) = c;
        var shared = await SharedReleaseAsync(firstAffected, secondAffected);
        var rows = await RowsAsync(shared);
        Assert.Equal(firstAffected, rows[shared.FirstPullId].CanCloseMissed);
        Assert.Equal(secondAffected, rows[shared.SecondPullId].CanCloseMissed);
        var tasks = await _scenario.ActAsync(null, s => s.Reminders.TasksAsync(shared.World.Analyst.Id, null, default), When.AddDays(1));
        Assert.Equal(firstAffected, tasks.Any(t => t.StabilityPullId == shared.FirstPullId));
        Assert.Equal(secondAffected, tasks.Any(t => t.StabilityPullId == shared.SecondPullId));

        var signed = await SignAsync(shared.World, shared.Protocol);
        var blocked = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(signed.Version,
            s => s.Reports.ApproveAsync(shared.Protocol.Protocol.Id, Password, shared.World.Approver.Id)));
        Assert.Equal(MessageCodes.StabilityReportOpenPulls, blocked.Code);
        var (affected, other) = firstAffected ? (shared.FirstPullId, shared.SecondPullId) : (shared.SecondPullId, shared.FirstPullId);
        Assert.Contains($"pull {affected},", blocked.Parameters?["pulls"]);
        Assert.DoesNotContain($"pull {other},", blocked.Parameters?["pulls"]);
    });

    // Both conditions replaced their link because of the same voided retest: the report still opens and can be issued.
    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task The_report_opens_and_is_issued_after_two_conditions_replaced_the_same_release_sample()
    {
        var shared = await SharedReleaseAsync(true, true);
        foreach (var id in new[] { shared.FirstPullId, shared.SecondPullId })
            await _scenario.ActAsync((await RowsAsync(shared))[id].Version, s => s.Pulls.CloseMissedAsync(id,
                new("No other release sample exists for this batch.", Password), shared.World.Head.Id));

        var signed = await SignAsync(shared.World, shared.Protocol);
        Assert.Contains(signed.Snapshot.Investigations, o => o.VoidedRetestReference is not null);
        var issued = await _scenario.ActAsync(signed.Version,
            s => s.Reports.ApproveAsync(shared.Protocol.Protocol.Id, Password, shared.World.Approver.Id));
        Assert.NotNull(issued.IssuedAtUtc);
    }
}
