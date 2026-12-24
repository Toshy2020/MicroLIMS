using System.Data.Common;
using System.Text.Json;
using MicroLIMS.Application.Abstractions.Pdf;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Stability;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Quality;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Npgsql;
using Xunit;
using static MicroLIMS.Tests.IntegrationTests.StabilityWorkflowScenario;

namespace MicroLIMS.Tests.IntegrationTests;

// G89 fix round 1: report approval against a void, the issued report, reason limits, audit reasons, flags, units,
// My Work, voided values nowhere, and the rules the first review found untested.
public sealed partial class StabilityVoidedReplacementPostgresTests
{
    // ---- helpers -----------------------------------------------------------------------------------------------

    private async Task<StabilityReportResponse> SignedReportAsync(Study s)
    {
        var protocolVersion = await ProtocolVersionAsync(s.Protocol.Protocol.Id);
        var draft = await _scenario.ActAsync(protocolVersion, x => x.Reports.CreateDraftAsync(s.Protocol.Protocol.Id, s.World.Head.Id));
        return await _scenario.ActAsync(draft.Version, x => x.Reports.SignConclusionAsync(s.Protocol.Protocol.Id,
            new("Study reviewed against the limits.", Password), s.World.Head.Id));
    }

    private async Task<uint> ProtocolVersionAsync(int id)
    {
        await using var read = fixture.CreateDbContext();
        return await read.StabilityProtocols.AsNoTracking().Where(p => p.Id == id).Select(p => p.Version).SingleAsync();
    }

    // A study with one live, approved pulled sample (not voided yet).
    private async Task<Study> DecidedAsync(int units = 10)
    {
        var world = await _scenario.SeedAsync();
        var protocol = await _scenario.ApprovedAsync(world, 0);
        await _scenario.AssignAsync(world, world.Chamber);
        var placement = await _scenario.PlaceAsync(world, protocol, units);
        var scheduled = Assert.Single(await _scenario.PullsAsync(placement.Id));
        var first = await _scenario.ActAsync(scheduled.Version, x => x.Pulls.PullAsync(scheduled.Id, new(world.Chamber.Id, 2), world.Analyst.Id));
        var sampleId = Assert.IsType<int>(first.SampleId);
        await ApproveSampleAsync(sampleId);
        return new(world, protocol, placement, await RowAsync(scheduled.Id), sampleId);
    }

    private sealed record ZeroStudy(World World, StabilityProtocolDetail Protocol, StabilityPlacementResponse Placement, StabilityPull Zero,
        int FirstRelease, int SecondRelease, DocumentSection Testing, User TestingHead);

    // Month zero linked to an approved release sample; a second approved release sample is ready for a re-link.
    private async Task<ZeroStudy> ZeroAsync()
    {
        var world = await _scenario.SeedAsync();
        var protocol = await _scenario.ApprovedAsync(world, 0);
        await _scenario.AssignAsync(world, world.Chamber);
        var placement = await _scenario.PlaceAsync(world, protocol, 6);
        var zero = Assert.Single(await _scenario.PullsAsync(placement.Id));
        var batch = Assert.Single(protocol.Batches).BatchNumber;
        var seed = new ActionGuardScenarios(fixture);
        var testing = await seed.SectionAsync();
        await using (var arrange = fixture.CreateDbContext())
        {
            (await arrange.TestDefinitions.SingleAsync(t => t.Code == world.ExtraCode)).SectionId = testing.Id;
            arrange.UserOrgMemberships.Add(new UserOrgMembership { UserId = world.Head.Id, SectionId = testing.Id, DepartmentId = testing.DepartmentId });
            await arrange.SaveChangesAsync();
        }
        var testingHead = await seed.HeadAsync(testing);
        var first = await ReleaseSampleAsync(world, testing.Id, batch);
        var second = await ReleaseSampleAsync(world, testing.Id, batch);
        await _scenario.ActAsync(zero.Version, x => x.Pulls.LinkTimeZeroAsync(zero.Id, new(first, Password), world.Head.Id));
        return new(world, protocol, placement, await RowAsync(zero.Id), first, second, testing, testingHead);
    }

    private async Task VoidForRealAsync(int sampleId, int actor)
    {
        await using var voidDb = fixture.CreateDbContext();
        await TestServiceFactory.SampleCorrection(voidDb).VoidAsync(sampleId, "Received in error", Password, actor, null);
    }

    private async Task WaitUntilWaitingOnALockAsync(int pid, Task running)
    {
        var deadline = DateTime.UtcNow.AddSeconds(60);
        while (true)
        {
            await using var db = fixture.CreateDbContext();
            var waiting = await db.Database.SqlQuery<long>(
                $"SELECT count(*) AS \"Value\" FROM pg_stat_activity WHERE pid = {pid} AND wait_event_type = 'Lock'").SingleAsync() > 0;
            if (waiting) return;
            Assert.False(running.IsCompleted, "The operation finished without waiting for a lock.");
            Assert.True(DateTime.UtcNow < deadline, "The operation never waited on a lock.");
            await Task.Delay(20);
        }
    }

    // Holds the test locks of the sample like a recorder does, runs the real void (it takes its locks, then waits for the
    // recorder) and, while it is in progress, starts the report approval. Approval must wait, then see the void.
    private async Task<Exception> ApprovalWhileVoidInProgressAsync(int protocolId, uint? reportVersion, int approver, int sampleId, int voider)
    {
        await using var holder = fixture.CreateDbContext();
        holder.CurrentUserId = voider;
        await using var tx = await holder.Database.BeginTransactionAsync();
        await MicroLIMS.Application.Helpers.TestOrderLocks.LockSampleOrdersAsync(holder, sampleId);

        await using var voidDb = fixture.CreateDbContext();
        await voidDb.Database.OpenConnectionAsync();
        var pid = ((NpgsqlConnection)voidDb.Database.GetDbConnection()).ProcessID;
        var voiding = Task.Run(async () => await TestServiceFactory.SampleCorrection(voidDb)
            .VoidAsync(sampleId, "Received in error", Password, voider, null));
        await WaitUntilWaitingOnALockAsync(pid, voiding);

        var approving = Task.Run(async () =>
        {
            try
            {
                await _scenario.ActAsync(reportVersion, x => x.Reports.ApproveAsync(protocolId, Password, approver));
                return (Exception?)null;
            }
            catch (Exception ex) { return ex; }
        });
        await Task.Delay(1500);
        Assert.False(approving.IsCompleted, "Approval did not wait for the void in progress.");
        await holder.Database.CurrentTransaction!.RollbackAsync();
        await voiding.WaitAsync(TimeSpan.FromSeconds(60));
        var outcome = await approving.WaitAsync(TimeSpan.FromSeconds(60));
        return Assert.IsType<BusinessRuleException>(outcome);
    }

    private sealed class PauseAfterSampleLock : DbCommandInterceptor
    {
        private int _paused;
        public TaskCompletionSource Locked { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public override async ValueTask<int> NonQueryExecutedAsync(DbCommand command, CommandExecutedEventData eventData, int result,
            CancellationToken cancellationToken = default)
        {
            if (command.CommandText.Contains("FROM \"Samples\" WHERE \"Id\"", StringComparison.Ordinal)
                && command.CommandText.Contains("FOR UPDATE", StringComparison.Ordinal) && Interlocked.Exchange(ref _paused, 1) == 0)
            {
                Locked.TrySetResult();
                await Release.Task;
            }
            return result;
        }
    }

    // Approval starts first and holds the sample lock; the real void must wait for it, then finish.
    private async Task<StabilityReportResponse> VoidWhileApprovalInProgressAsync(int protocolId, uint? reportVersion, int approver, int sampleId, int voider)
    {
        var pause = new PauseAfterSampleLock();
        var approving = Task.Run(async () =>
        {
            var time = new FixedTime(When);
            await using var act = fixture.CreateDbContext(pause);
            act.ExpectedVersion = reportVersion;
            return await new StabilityTestServices(act, time).Reports.ApproveAsync(protocolId, Password, approver);
        });
        await pause.Locked.Task.WaitAsync(TimeSpan.FromSeconds(60));

        try
        {
            await using var voidDb = fixture.CreateDbContext();
            await voidDb.Database.OpenConnectionAsync();
            var pid = ((NpgsqlConnection)voidDb.Database.GetDbConnection()).ProcessID;
            var voiding = Task.Run(async () => await TestServiceFactory.SampleCorrection(voidDb)
                .VoidAsync(sampleId, "Received in error", Password, voider, null));
            await WaitUntilWaitingOnALockAsync(pid, voiding);
            pause.Release.TrySetResult();
            var issued = await approving.WaitAsync(TimeSpan.FromSeconds(60));
            await voiding.WaitAsync(TimeSpan.FromSeconds(60));
            return issued;
        }
        finally
        {
            // A failing step must never leave the approval holding the stability write lock.
            pause.Release.TrySetResult();
        }
    }


    // ---- B1 ------------------------------------------------------------------------------------------------------

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task Approval_waits_for_a_void_in_progress_of_a_pulled_sample_then_refuses()
    {
        var s = await DecidedAsync();
        var signed = await SignedReportAsync(s);
        var voider = await new ActionGuardScenarios(fixture).HeadAsync(s.World.Section);
        var refused = await ApprovalWhileVoidInProgressAsync(s.Protocol.Protocol.Id, signed.Version, s.World.Approver.Id, s.SampleId, voider.Id);
        Assert.Equal(MessageCodes.StabilityReportOpenPulls, ((BusinessRuleException)refused).Code);
        await using var check = fixture.CreateDbContext();
        Assert.Null((await check.StabilityReports.AsNoTracking().SingleAsync(r => r.ProtocolId == s.Protocol.Protocol.Id)).IssuedAtUtc);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task Approval_waits_for_a_void_in_progress_of_a_time_zero_release_sample_then_refuses()
    {
        var z = await ZeroAsync();
        var s = new Study(z.World, z.Protocol, z.Placement, z.Zero, z.FirstRelease);
        var signed = await SignedReportAsync(s);
        var refused = await ApprovalWhileVoidInProgressAsync(z.Protocol.Protocol.Id, signed.Version, z.World.Approver.Id, z.FirstRelease, z.TestingHead.Id);
        Assert.Equal(MessageCodes.StabilityReportOpenPulls, ((BusinessRuleException)refused).Code);
        await using var check = fixture.CreateDbContext();
        Assert.Null((await check.StabilityReports.AsNoTracking().SingleAsync(r => r.ProtocolId == z.Protocol.Protocol.Id)).IssuedAtUtc);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task A_void_waits_for_an_approval_in_progress_of_a_pulled_sample()
    {
        var s = await DecidedAsync();
        var signed = await SignedReportAsync(s);
        var voider = await new ActionGuardScenarios(fixture).HeadAsync(s.World.Section);
        var issued = await VoidWhileApprovalInProgressAsync(s.Protocol.Protocol.Id, signed.Version, s.World.Approver.Id, s.SampleId, voider.Id);
        Assert.NotNull(issued.IssuedAtUtc);
        Assert.Equal(s.SampleId, Assert.Single(Assert.Single(Assert.Single(issued.Snapshot.Results).Rows).Cells).SampleId);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task A_void_waits_for_an_approval_in_progress_of_a_time_zero_release_sample()
    {
        var z = await ZeroAsync();
        var s = new Study(z.World, z.Protocol, z.Placement, z.Zero, z.FirstRelease);
        var signed = await SignedReportAsync(s);
        var issued = await VoidWhileApprovalInProgressAsync(z.Protocol.Protocol.Id, signed.Version, z.World.Approver.Id, z.FirstRelease, z.TestingHead.Id);
        Assert.NotNull(issued.IssuedAtUtc);
        Assert.Equal(z.FirstRelease, Assert.Single(Assert.Single(Assert.Single(issued.Snapshot.Results).Rows).Cells).SampleId);
    }

    // ---- S1 ------------------------------------------------------------------------------------------------------

    [PostgresFact]
    [Trait("Requirement", "FS-STB-008")]
    public async Task Once_the_report_is_issued_nothing_can_be_replaced_or_closed_even_for_a_discontinued_study()
    {
        var s = await DecidedAsync();
        await _scenario.ActAsync(s.Protocol.Protocol.Version, x => x.Protocols.DiscontinueAsync(s.Protocol.Protocol.Id,
            new(null, null, "Withdraw the product", Password), s.World.Approver.Id));
        var signed = await SignedReportAsync(s);
        var issued = await _scenario.ActAsync(signed.Version, x => x.Reports.ApproveAsync(s.Protocol.Protocol.Id, Password, s.World.Approver.Id));
        Assert.NotNull(issued.IssuedAtUtc);
        await VoidSampleAsync(s.SampleId);
        var row = await RowAsync(s.Pull.Id);
        var voided = new Study(s.World, s.Protocol, s.Placement, row, s.SampleId);

        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => CloseAsync(voided, s.World.Head.Id));
        Assert.Equal(MessageCodes.StabilityReportIssued, refused.Code);
        var replace = await Assert.ThrowsAsync<BusinessRuleException>(() => ReplaceAsync(voided, s.World.Analyst.Id));
        Assert.Contains(replace.Code, new[] { MessageCodes.StabilityReportIssued, MessageCodes.StabilityProtocolNotApproved });
        await AssertNoReplacementAsync(voided);
        var flags = Assert.Single(Assert.Single(await _scenario.ActAsync(null, x => x.Placements.GetInventoryAsync(s.Protocol.Protocol.Id, s.World.Head.Id))).Pulls);
        Assert.False(flags.CanCloseMissed);
        Assert.False(flags.CanReplaceVoided);
    }

    // ---- S2 ------------------------------------------------------------------------------------------------------

    [PostgresFact]
    [Trait("Requirement", "FS-STB-008")]
    public async Task A_reason_at_the_limit_is_accepted_and_one_over_is_refused_with_a_coded_message_for_both_actions()
    {
        var limit = StabilityPullService.MaxReasonLength;
        var late = When.AddDays(5);
        var s = await VoidedAsync();
        var tooLong = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            ReplaceAsync(s, s.World.Head.Id, new(s.World.Chamber.Id, 2, null, Password, new string('x', limit + 1)), late));
        Assert.Equal(MessageCodes.StabilityReasonTooLong, tooLong.Code);
        Assert.Equal(limit.ToString(), tooLong.Parameters?["max"]);
        await AssertNoReplacementAsync(s);
        var done = await ReplaceAsync(s, s.World.Head.Id, new(s.World.Chamber.Id, 2, null, Password, new string('x', limit)), late);
        await using (var check = fixture.CreateDbContext())
        {
            var row = await check.StabilityPulls.AsNoTracking().SingleAsync(p => p.Id == done.Id);
            var deviation = await check.QualityRecords.AsNoTracking().SingleAsync(r => r.Id == row.DeviationRecordId);
            Assert.True(deviation.Description.Length <= 4000);
            Assert.EndsWith(new string('x', limit), deviation.Description);
        }

        var c = await VoidedAsync(units: 3);
        var tooLongClose = await Assert.ThrowsAsync<BusinessRuleException>(() => CloseAsync(c, c.World.Head.Id, new string('y', limit + 1)));
        Assert.Equal(MessageCodes.StabilityReasonTooLong, tooLongClose.Code);
        await AssertNoReplacementAsync(c);
        var closed = await CloseAsync(c, c.World.Head.Id, new string('y', limit));
        await using var verify = fixture.CreateDbContext();
        var missed = await verify.StabilityPulls.AsNoTracking().SingleAsync(p => p.Id == closed.Id);
        var record = await verify.QualityRecords.AsNoTracking().SingleAsync(r => r.Id == missed.DeviationRecordId);
        Assert.True(record.Description.Length <= 4000);
        Assert.EndsWith(new string('y', limit), record.Description);
    }

    // ---- S3, M4 --------------------------------------------------------------------------------------------------

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task The_report_document_names_the_deviation_of_each_replaced_sample()
    {
        var s = await VoidedAsync();
        var done = await ReplaceAsync(s, s.World.Head.Id, new(s.World.Chamber.Id, 2, null, Password, LateReason), When.AddDays(5));
        var report = await _scenario.ActAsync(null, x => x.Reports.GetAsync(s.Protocol.Protocol.Id, s.World.Head.Id), When.AddDays(5));
        string number;
        await using (var read = fixture.CreateDbContext())
        {
            var id = await read.StabilityPulls.AsNoTracking().Where(p => p.Id == done.Id).Select(p => p.DeviationRecordId).SingleAsync();
            number = await read.QualityRecords.AsNoTracking().Where(r => r.Id == id).Select(r => r.Number).SingleAsync();
        }
        var document = StabilityReportDocument.Build(report);
        var block = Assert.Single(document.Blocks.OfType<ListBlock>(), b => b.Label == "Replaced voided samples");
        var row = Assert.Single(block.Rows);
        Assert.Contains(number, row.Right);
        Assert.Contains("voided", row.Right);
        Assert.Contains("late", row.Right);

        var missed = await VoidedAsync(units: 3);
        var closed = await CloseAsync(missed, missed.World.Head.Id);
        var closedReport = await _scenario.ActAsync(null, x => x.Reports.GetAsync(missed.Protocol.Protocol.Id, missed.World.Head.Id));
        var closedBlock = Assert.Single(StabilityReportDocument.Build(closedReport).Blocks.OfType<ListBlock>(), b => b.Label == "Replaced voided samples");
        Assert.Contains("closed as missed", Assert.Single(closedBlock.Rows).Right);
        Assert.NotNull(closed.Id);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task A_replaced_row_says_its_sample_was_voided_and_which_pull_replaced_it()
    {
        var s = await VoidedAsync();
        var replacement = await ReplaceAsync(s, s.World.Analyst.Id);
        var pulls = Assert.Single(await _scenario.ActAsync(null, x => x.Placements.GetInventoryAsync(s.Protocol.Protocol.Id, s.World.Head.Id))).Pulls;
        var old = pulls.Single(p => p.Id == s.Pull.Id);
        Assert.True(old.SampleVoided);
        Assert.True(old.IsReplaced);
        Assert.Equal(replacement.Id, old.ReplacedByPullId);
        Assert.Null(pulls.Single(p => p.Id == replacement.Id).ReplacedByPullId);
    }

    // ---- S4 ------------------------------------------------------------------------------------------------------

    private async Task AssertEveryAuditRowCarriesAReasonAsync(int pullId)
    {
        await using var check = fixture.CreateDbContext();
        var rows = await check.AuditLogs.AsNoTracking().Where(a => a.EntityName == nameof(StabilityPull) && a.EntityId == pullId.ToString()).ToListAsync();
        Assert.NotEmpty(rows);
        Assert.All(rows, a => Assert.False(string.IsNullOrWhiteSpace(a.Reason), $"{a.Action} audit row of pull {pullId} has no reason"));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task Every_audit_row_of_a_late_replacement_carries_the_reason()
    {
        var s = await VoidedAsync();
        var done = await ReplaceAsync(s, s.World.Head.Id, new(s.World.Chamber.Id, 2, null, Password, LateReason), When.AddDays(5));
        await AssertEveryAuditRowCarriesAReasonAsync(done.Id);
        var inWindow = await VoidedAsync();
        await AssertEveryAuditRowCarriesAReasonAsync((await ReplaceAsync(inWindow, inWindow.World.Analyst.Id)).Id);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-008")]
    public async Task Every_audit_row_of_a_close_as_missed_carries_the_reason()
    {
        var s = await VoidedAsync(units: 3);
        var closed = await CloseAsync(s, s.World.Head.Id);
        await AssertEveryAuditRowCarriesAReasonAsync(closed.Id);
    }

    // ---- S5: the rules that had no test that could fail -----------------------------------------------------------

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task A_discontinued_batch_refuses_a_new_pull_hides_the_flag_but_allows_closing_as_missed()
    {
        var s = await VoidedAsync();
        var batchId = Assert.Single(s.Protocol.Batches).Id;
        await _scenario.ActAsync(s.Protocol.Protocol.Version, x => x.Protocols.DiscontinueAsync(s.Protocol.Protocol.Id,
            new(batchId, null, "Stop this batch", Password), s.World.Approver.Id));
        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => ReplaceAsync(s, s.World.Analyst.Id));
        Assert.Equal(MessageCodes.StabilityTransitionRefused, refused.Code);
        await AssertNoReplacementAsync(s);
        var flags = Assert.Single(Assert.Single(await _scenario.ActAsync(null, x => x.Placements.GetInventoryAsync(s.Protocol.Protocol.Id, s.World.Head.Id))).Pulls);
        Assert.False(flags.CanReplaceVoided);
        Assert.True(flags.CanCloseMissed);
        Assert.Equal(StabilityPullStatus.Missed, (await CloseAsync(s, s.World.Head.Id)).Status);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task A_replacement_before_the_window_opens_is_refused_with_the_opening_date()
    {
        var s = await VoidedAsync();
        var refused = await Assert.ThrowsAsync<BusinessRuleException>(() => ReplaceAsync(s, s.World.Analyst.Id, at: When.AddDays(-3)));
        Assert.Equal(MessageCodes.StabilityPullNotOpen, refused.Code);
        Assert.Equal(s.Pull.WindowStart.ToString("yyyy-MM-dd"), refused.Parameters?["date"]);
        await AssertNoReplacementAsync(s);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task The_flags_follow_the_server_state_in_window_late_replaced_and_closed()
    {
        var s = await VoidedAsync();
        async Task<StabilityPullResponse> FlagsAsync(DateTimeOffset at, int id) =>
            Assert.Single(Assert.Single(await _scenario.ActAsync(null, x => x.Placements.GetInventoryAsync(s.Protocol.Protocol.Id, s.World.Head.Id), at)).Pulls, p => p.Id == id);

        var inWindow = await FlagsAsync(When.AddDays(1), s.Pull.Id);
        Assert.True(inWindow.CanReplaceVoided);
        Assert.False(inWindow.ReplaceNeedsLateReason);
        Assert.True(inWindow.CanCloseMissed);
        var late = await FlagsAsync(When.AddDays(5), s.Pull.Id);
        Assert.True(late.CanReplaceVoided);
        Assert.True(late.ReplaceNeedsLateReason);
        Assert.True(late.CanCloseMissed);

        var replacement = await ReplaceAsync(s, s.World.Analyst.Id);
        var after = await FlagsAsync(When.AddDays(1), s.Pull.Id);
        Assert.False(after.CanReplaceVoided);
        Assert.False(after.CanCloseMissed);
        var current = await FlagsAsync(When.AddDays(1), replacement.Id);
        Assert.False(current.CanReplaceVoided);
        Assert.False(current.CanCloseMissed);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task The_time_zero_relink_refuses_a_closed_state_another_section_a_missing_permission_and_a_stale_version()
    {
        var z = await ZeroAsync();
        await VoidSampleAsync(z.FirstRelease);
        var row = await RowAsync(z.Zero.Id);
        var other = await new ActionGuardScenarios(fixture).SectionAsync();
        var outsider = await new ActionGuardScenarios(fixture).UserAsync(RoleType.SectionHead,
            [PermissionConstants.StabilityView, PermissionConstants.StabilityManage, PermissionConstants.StabilityPull], other);
        Task<StabilityPullResponse> Relink(int actor, uint version) =>
            _scenario.ActAsync(version, x => x.Pulls.ReplaceTimeZeroAsync(z.Zero.Id, new(z.SecondRelease, Password), actor));

        await Assert.ThrowsAsync<CodedAccessDeniedException>(() => Relink(outsider.Id, row.Version));
        await Assert.ThrowsAsync<CodedAccessDeniedException>(() => Relink(z.World.Analyst.Id, row.Version));
        var stale = await Assert.ThrowsAnyAsync<DbUpdateConcurrencyException>(() => Relink(z.World.Head.Id, row.Version - 1));
        Assert.Equal(MessageCodes.StabilityVersionConflict, Assert.IsAssignableFrom<ICodedMessage>(stale).Code);
        Assert.Equal(row.Version, (await RowAsync(z.Zero.Id)).Version);
        await using (var none = fixture.CreateDbContext())
            Assert.Single(await none.StabilityPulls.AsNoTracking().Where(p => p.PlacementId == z.Placement.Id).ToListAsync());

        await _scenario.ActAsync(z.Protocol.Protocol.Version, x => x.Protocols.DiscontinueAsync(z.Protocol.Protocol.Id,
            new(null, null, "Withdraw the product", Password), z.World.Approver.Id));
        var closed = await Assert.ThrowsAsync<BusinessRuleException>(() => Relink(z.World.Head.Id, row.Version));
        Assert.Equal(MessageCodes.StabilityTransitionRefused, closed.Code);
        await using var check = fixture.CreateDbContext();
        Assert.Single(await check.StabilityPulls.AsNoTracking().Where(p => p.PlacementId == z.Placement.Id).ToListAsync());
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task Recorded_values_of_a_voided_sample_appear_in_no_grid_trend_export_snapshot_or_document()
    {
        const string Marker = "7.77";
        var s = await DecidedAsync();
        await using (var arrange = fixture.CreateDbContext(new FixedTime(When)))
        {
            var order = await arrange.TestOrders.AsNoTracking().SingleAsync(o => o.SampleId == s.SampleId);
            arrange.Results.Add(new() { TestOrderId = order.Id, EnteredByUserId = s.World.Analyst.Id, EnteredAt = When.UtcDateTime, RawValue = Marker });
            await arrange.SaveChangesAsync();
        }
        var live = await _scenario.ActAsync(null, x => x.Results.GetResultsAsync(s.Protocol.Protocol.Id, s.World.Head.Id));
        Assert.Contains(Marker, JsonSerializer.Serialize(live));

        await VoidSampleAsync(s.SampleId);
        var grids = await _scenario.ActAsync(null, x => x.Results.GetResultsAsync(s.Protocol.Protocol.Id, s.World.Head.Id));
        Assert.DoesNotContain(Marker, JsonSerializer.Serialize(grids));
        var trend = await _scenario.ActAsync(null, x => x.Results.GetTrendAsync(s.Protocol.Protocol.Id, s.World.TestCode, s.World.Head.Id));
        Assert.DoesNotContain(Marker, JsonSerializer.Serialize(trend));
        var csv = System.Text.Encoding.UTF8.GetString(await _scenario.ActAsync(null, x => x.Results.ExportCsvAsync(s.Protocol.Protocol.Id, s.World.Head.Id)));
        Assert.DoesNotContain(Marker, csv);
        var report = await _scenario.ActAsync(null, x => x.Reports.GetAsync(s.Protocol.Protocol.Id, s.World.Head.Id));
        Assert.DoesNotContain(Marker, JsonSerializer.Serialize(report.Snapshot));
        Assert.DoesNotContain(Marker, JsonSerializer.Serialize(StabilityReportDocument.Build(report)));

        var replacement = await ReplaceAsync(new Study(s.World, s.Protocol, s.Placement, await RowAsync(s.Pull.Id), s.SampleId), s.World.Analyst.Id);
        await ApproveSampleAsync(Assert.IsType<int>(replacement.SampleId));
        var signed = await SignedReportAsync(s);
        var issued = await _scenario.ActAsync(signed.Version, x => x.Reports.ApproveAsync(s.Protocol.Protocol.Id, Password, s.World.Approver.Id));
        Assert.DoesNotContain(Marker, JsonSerializer.Serialize(issued.Snapshot));
        Assert.DoesNotContain(Marker, JsonSerializer.Serialize(StabilityReportDocument.Build(issued)));
    }

    // ---- M2 ------------------------------------------------------------------------------------------------------

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task A_voided_sample_with_an_open_investigation_shows_as_voided_not_as_a_result_status_or_oos_number()
    {
        var s = await DecidedAsync();
        await using (var arrange = fixture.CreateDbContext(new FixedTime(When)))
        {
            var orderId = await arrange.TestOrders.AsNoTracking().Where(o => o.SampleId == s.SampleId).Select(o => o.Id).SingleAsync();
            arrange.OosInvestigations.Add(new OosInvestigation
            {
                Number = $"OOS-{Guid.NewGuid():N}"[..20], SampleId = s.SampleId, SectionId = s.World.Section.Id, Kind = OosInvestigationKind.Oos,
                Status = OosInvestigationStatus.PhaseTwo, OpenedAtUtc = When.UtcDateTime, OpenedByUserId = s.World.Head.Id,
                TemplateSnapshotJson = "{}",
                Results = [new() { TestOrderId = orderId, OutcomeAtOpening = OosOutcomeClass.Fails, AddedAtUtc = When.UtcDateTime }]
            });
            await arrange.SaveChangesAsync();
        }
        await VoidSampleAsync(s.SampleId);
        var cell = Assert.Single(Assert.Single(Assert.Single(await _scenario.ActAsync(null,
            x => x.Results.GetResultsAsync(s.Protocol.Protocol.Id, s.World.Head.Id))).Rows).Cells);
        Assert.Equal("Voided", cell.ResultStatus);
        Assert.Null(cell.OosNumber);
        Assert.False(cell.OosUnderInvestigation);
        Assert.Empty(cell.Values);
    }

    // ---- M3 ------------------------------------------------------------------------------------------------------

    [PostgresFact]
    [Trait("Requirement", "FS-STB-006")]
    public async Task A_voided_pull_awaiting_replacement_counts_as_needed_units_and_is_a_My_Work_task()
    {
        var s = await VoidedAsync(units: 3);
        var inventory = Assert.Single(await _scenario.ActAsync(null, x => x.Placements.GetInventoryAsync(s.Protocol.Protocol.Id, s.World.Head.Id)));
        Assert.Equal(3, inventory.UnitsNeeded);
        Assert.Equal(1, inventory.UnitsLeft);
        Assert.Equal(2, inventory.Shortfall);

        var tasks = await _scenario.ActAsync(null, x => x.Reminders.TasksAsync(s.World.Analyst.Id, null, default), When.AddDays(1));
        var task = Assert.Single(tasks, t => t.StabilityPullId == s.Pull.Id);
        Assert.Equal("StabilityPull", task.TaskType);
        Assert.Equal(s.Protocol.Protocol.Id, task.StabilityProtocolId);
        Assert.Empty(await _scenario.ActAsync(null, x => x.Reminders.TasksAsync(s.World.Approver.Id, null, default), When.AddDays(1)));

        await CloseAsync(s, s.World.Head.Id);
        var after = Assert.Single(await _scenario.ActAsync(null, x => x.Placements.GetInventoryAsync(s.Protocol.Protocol.Id, s.World.Head.Id)));
        Assert.Equal(0, after.UnitsNeeded);
        Assert.Empty(await _scenario.ActAsync(null, x => x.Reminders.TasksAsync(s.World.Analyst.Id, null, default), When.AddDays(1)));
    }

    // ---- D1 ------------------------------------------------------------------------------------------------------

    [PostgresFact]
    [Trait("Requirement", "FS-STB-009")]
    public async Task The_report_lists_the_confirmed_oos_of_a_voided_and_replaced_sample_but_none_of_its_values()
    {
        const string Marker = "8.88";
        var s = await DecidedAsync();
        string number;
        await using (var arrange = fixture.CreateDbContext(new FixedTime(When)))
        {
            var orderId = await arrange.TestOrders.AsNoTracking().Where(o => o.SampleId == s.SampleId).Select(o => o.Id).SingleAsync();
            number = $"OOS-{Guid.NewGuid():N}"[..20];
            arrange.OosInvestigations.Add(new OosInvestigation
            {
                Number = number, SampleId = s.SampleId, SectionId = s.World.Section.Id, Kind = OosInvestigationKind.Oos,
                Status = OosInvestigationStatus.Concluded, Conclusion = OosConclusion.Confirmed, OpenedAtUtc = When.UtcDateTime,
                OpenedByUserId = s.World.Head.Id, TemplateSnapshotJson = "{}",
                Results = [new() { TestOrderId = orderId, OutcomeAtOpening = OosOutcomeClass.Fails, AddedAtUtc = When.UtcDateTime }]
            });
            arrange.Results.Add(new() { TestOrderId = orderId, EnteredByUserId = s.World.Analyst.Id, EnteredAt = When.UtcDateTime, RawValue = Marker });
            await arrange.SaveChangesAsync();
        }
        await VoidSampleAsync(s.SampleId);
        var replacement = await ReplaceAsync(new Study(s.World, s.Protocol, s.Placement, await RowAsync(s.Pull.Id), s.SampleId), s.World.Analyst.Id);
        await ApproveSampleAsync(Assert.IsType<int>(replacement.SampleId));
        var signed = await SignedReportAsync(s);
        var issued = await _scenario.ActAsync(signed.Version, x => x.Reports.ApproveAsync(s.Protocol.Protocol.Id, Password, s.World.Approver.Id));

        var listed = Assert.Single(issued.Snapshot.Investigations, i => i.Number == number);
        Assert.Equal(OosConclusion.Confirmed, listed.Conclusion);
        Assert.True(listed.SampleVoided);
        Assert.True(listed.Replaced);
        var document = StabilityReportDocument.Build(issued);
        var row = Assert.Single(Assert.Single(document.Blocks.OfType<ListBlock>(), b => b.Label == "OOS investigations").Rows, r => r.Left == number);
        Assert.Contains("Confirmed", row.Right);
        Assert.Contains("voided and replaced", row.Right);
        Assert.DoesNotContain(Marker, JsonSerializer.Serialize(issued.Snapshot));
        Assert.DoesNotContain(Marker, JsonSerializer.Serialize(document));
    }

    // ---- Round 2 ---------------------------------------------------------------------------------------------------

    [PostgresFact]
    [Trait("Requirement", "FS-STB-007")]
    public async Task The_time_zero_relink_refuses_a_release_sample_already_linked_anywhere_in_the_chain()
    {
        var z = await ZeroAsync();
        await VoidSampleAsync(z.FirstRelease);
        var row = await RowAsync(z.Zero.Id);
        var same = await Assert.ThrowsAsync<BusinessRuleException>(() =>
            _scenario.ActAsync(row.Version, x => x.Pulls.ReplaceTimeZeroAsync(z.Zero.Id, new(z.FirstRelease, Password), z.World.Head.Id)));
        Assert.Equal(MessageCodes.StabilityReleaseSampleAlreadyLinked, same.Code);
        await using (var none = fixture.CreateDbContext())
            Assert.Single(await none.StabilityPulls.AsNoTracking().Where(p => p.PlacementId == z.Placement.Id).ToListAsync());

        var second = await _scenario.ActAsync(row.Version, x => x.Pulls.ReplaceTimeZeroAsync(z.Zero.Id, new(z.SecondRelease, Password), z.World.Head.Id));
        await VoidSampleAsync(z.SecondRelease);
        foreach (var earlier in new[] { z.FirstRelease, z.SecondRelease })
        {
            var refused = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                _scenario.ActAsync(second.Version, x => x.Pulls.ReplaceTimeZeroAsync(second.Id, new(earlier, Password), z.World.Head.Id)));
            Assert.Equal(MessageCodes.StabilityReleaseSampleAlreadyLinked, refused.Code);
        }
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-006")]
    public async Task A_voided_pull_of_a_discontinued_placement_needs_no_units()
    {
        var s = await VoidedAsync(units: 3);
        var before = Assert.Single(await _scenario.ActAsync(null, x => x.Placements.GetInventoryAsync(s.Protocol.Protocol.Id, s.World.Head.Id)));
        Assert.Equal(3, before.UnitsNeeded);
        await _scenario.ActAsync(s.Protocol.Protocol.Version, x => x.Protocols.DiscontinueAsync(s.Protocol.Protocol.Id,
            new(null, null, "Withdraw the product", Password), s.World.Approver.Id));
        var after = Assert.Single(await _scenario.ActAsync(null, x => x.Placements.GetInventoryAsync(s.Protocol.Protocol.Id, s.World.Head.Id)));
        Assert.Equal(0, after.UnitsNeeded);
        Assert.Equal(0, after.Shortfall);
    }
}
