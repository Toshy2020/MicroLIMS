using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.MyWork;
using MicroLIMS.Application.Services.MyWork.Sources;
using MicroLIMS.Application.Services.Notifications;
using MicroLIMS.Application.Services.Stability;
using MicroLIMS.Domain.Entities.Quality;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static MicroLIMS.Tests.IntegrationTests.StabilityWorkflowScenario;

namespace MicroLIMS.Tests.IntegrationTests;

[Collection("PostgresDatabaseCollection")]
public sealed class StabilityMissedAndExcursionPostgresTests(PostgresTestFixture fixture)
{
    private readonly StabilityWorkflowScenario _scenario = new(fixture);

    [PostgresFact]
    [Trait("Requirement", "FS-STB-008")]
    public async Task Missed_pull_opens_exactly_one_deviation_on_repeated_runs()
    {
        var (world, protocol, placement, pull) = await PlaceAsync(0, 1);
        var notifier = new CommittedNotificationProbe(fixture);
        await using (var act = fixture.CreateDbContext(new FixedTime(When.AddDays(3))))
            Assert.True(await new StabilityTestServices(act, new FixedTime(When.AddDays(3)), notifier).Pulls.MarkMissedAsync() >= 1);

        int deviationId;
        uint pullVersion;
        await using (var mid = fixture.CreateDbContext())
        {
            var firstSaved = await mid.StabilityPulls.AsNoTracking().SingleAsync(p => p.Id == pull.Id);
            Assert.Equal(StabilityPullStatus.Missed, firstSaved.Status);
            deviationId = Assert.IsType<int>(firstSaved.DeviationRecordId);
            pullVersion = firstSaved.Version;
        }

        await using (var again = fixture.CreateDbContext(new FixedTime(When.AddDays(3))))
            await new StabilityTestServices(again, new FixedTime(When.AddDays(3)), notifier).Pulls.MarkMissedAsync();

        await using var check = fixture.CreateDbContext();
        var saved = await check.StabilityPulls.AsNoTracking().SingleAsync(p => p.Id == pull.Id);
        Assert.Equal(StabilityPullStatus.Missed, saved.Status);
        Assert.Equal(deviationId, saved.DeviationRecordId);
        Assert.Equal(pullVersion, saved.Version);
        var deviation = await check.QualityRecords.AsNoTracking().SingleAsync(r => r.Id == deviationId);
        Assert.Null(deviation.RaisedByUserId);
        Assert.Equal(StabilityDeviationService.MissedProcessName, deviation.RaisedBySystemProcess);
        Assert.Equal(world.Section.Id, deviation.SectionId);
        Assert.Equal(QualityRecordType.Deviation, deviation.Type);
        var links = await check.QualityRecordLinks.AsNoTracking().Where(l => l.RecordId == deviation.Id).ToListAsync();
        Assert.Contains(links, l => l.TargetType == QualityLinkTargetType.Item && l.TargetId == world.Item.Id);
        Assert.Contains(links, l => l.TargetType == QualityLinkTargetType.Equipment && l.TargetId == world.Chamber.Id);
        Assert.Single(await check.QualityRecordLinks.AsNoTracking().Where(l => l.TargetType == QualityLinkTargetType.StabilityProtocol
            && l.TargetId == protocol.Protocol.Id).ToListAsync());
        Assert.Equal(1, notifier.Sent.Count(id => id == deviation.Id));
        foreach (var record in new[] { (nameof(QualityRecord), deviation.Id), (nameof(StabilityPull), pull.Id) })
        {
            var audit = await check.AuditLogs.AsNoTracking().SingleAsync(a => a.EntityName == record.Item1 &&
                a.EntityId == record.Id.ToString() && a.SystemProcessName == StabilityDeviationService.MissedProcessName);
            Assert.Equal(ActorType.System, audit.ActorType);
            Assert.Null(audit.UserId);
            Assert.NotNull(audit.NewValue);
        }
        var untouched = Assert.Single(await _scenario.PullsAsync(placement.Id), p => p.Id != pull.Id);
        Assert.Equal(StabilityPullStatus.Scheduled, untouched.Status);
        Assert.Null(untouched.DeviationRecordId);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-008")]
    public async Task Pull_is_untouched_on_last_day_of_window()
    {
        var (_, _, _, pull) = await PlaceAsync(0);
        await _scenario.ActAsync(null, s => s.Pulls.MarkMissedAsync(), When.AddDays(2));
        await using var check = fixture.CreateDbContext();
        var saved = await check.StabilityPulls.AsNoTracking().SingleAsync(p => p.Id == pull.Id);
        Assert.Equal(pull.Version, saved.Version);
        Assert.Equal(StabilityPullStatus.Scheduled, saved.Status);
        Assert.Null(saved.DeviationRecordId);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-008")]
    public async Task Excursion_links_every_affected_protocol_including_a_move_inside_the_period()
    {
        var (world, original, _, _) = await PlaceAsync(0);
        await _scenario.AssignAsync(world, world.SecondChamber);
        var moved = await _scenario.ApprovedAsync(world, 0);
        var outside = await _scenario.ApprovedAsync(world, 0);
        var movedPlacement = await _scenario.ActAsync(moved.Protocol.Version, s => s.Placements.PlaceAsync(moved.Protocol.Id,
            _scenario.Placement(world, moved, 3, world.SecondChamber), world.Analyst.Id));
        var outsidePlacement = await _scenario.ActAsync(outside.Protocol.Version, s => s.Placements.PlaceAsync(outside.Protocol.Id,
            _scenario.Placement(world, outside, 3, world.SecondChamber), world.Analyst.Id));
        await _scenario.ActAsync(movedPlacement.Version, s => s.Placements.MoveUnitsAsync(movedPlacement.Id,
            new(world.SecondChamber.Id, world.Chamber.Id, 2, "Transfer during excursion"), world.Analyst.Id), When.AddHours(1));
        await _scenario.ActAsync(outsidePlacement.Version, s => s.Placements.MoveUnitsAsync(outsidePlacement.Id,
            new(world.SecondChamber.Id, world.Chamber.Id, 2, "Transfer after excursion"), world.Analyst.Id), When.AddHours(3));

        var time = new FixedTime(When.AddHours(4));
        var notifier = new CommittedNotificationProbe(fixture);
        StabilityExcursionResponse excursion;
        await using (var act = fixture.CreateDbContext(time))
            excursion = await new StabilityTestServices(act, time, notifier).Deviations.RecordExcursionAsync(
                new(world.Chamber.Id, When, When.AddHours(2), 41m, "Reviewed chamber log."), world.Analyst.Id);

        await using var check = fixture.CreateDbContext();
        var links = await check.QualityRecordLinks.AsNoTracking().Where(l => l.RecordId == excursion.DeviationRecordId &&
            l.TargetType == QualityLinkTargetType.StabilityProtocol).OrderBy(l => l.TargetId).Select(l => l.TargetId).ToListAsync();
        Assert.Equal(new int?[] { original.Protocol.Id, moved.Protocol.Id }, links);
        Assert.DoesNotContain(outside.Protocol.Id, excursion.ProtocolIds);
        Assert.Equal(excursion.DeviationRecordId, await check.ChamberExcursions.AsNoTracking()
            .Where(e => e.Id == excursion.Id).Select(e => e.DeviationRecordId).SingleAsync());
        Assert.Equal(excursion.DeviationRecordId, Assert.Single(notifier.Sent));
        await AuditAsync(check, nameof(ChamberExcursion), excursion.Id, world.Analyst.Id, "Create");
        await AuditAsync(check, nameof(QualityRecord), excursion.DeviationRecordId, world.Analyst.Id, "Create");
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-008")]
    public async Task Notifications_are_created_after_commit_and_rolled_back_run_sends_none()
    {
        var (_, _, _, pull) = await PlaceAsync(0);
        var time = new FixedTime(When.AddDays(3));
        var notifier = new CommittedNotificationProbe(fixture);
        await using (var act = fixture.CreateDbContext(time))
        {
            await using var transaction = await act.Database.BeginTransactionAsync();
            Assert.True(await new StabilityTestServices(act, time, notifier).Pulls.MarkMissedAsync() >= 1);
            Assert.Empty(notifier.Attempts);
            await transaction.RollbackAsync();
        }
        await using (var check = fixture.CreateDbContext())
        {
            var saved = await check.StabilityPulls.AsNoTracking().SingleAsync(p => p.Id == pull.Id);
            Assert.Equal(StabilityPullStatus.Scheduled, saved.Status);
            Assert.Null(saved.DeviationRecordId);
            Assert.False(await check.AuditLogs.AsNoTracking().AnyAsync(a => a.EntityName == nameof(StabilityPull)
                && a.EntityId == pull.Id.ToString() && a.SystemProcessName == StabilityDeviationService.MissedProcessName));
        }
        Assert.Empty(notifier.Attempts);
        await using (var act = fixture.CreateDbContext(time))
            Assert.True(await new StabilityTestServices(act, time, notifier).Pulls.MarkMissedAsync() >= 1);
        await using var verify = fixture.CreateDbContext();
        var id = await verify.StabilityPulls.AsNoTracking().Where(p => p.Id == pull.Id).Select(p => p.DeviationRecordId).SingleAsync();
        Assert.Contains(Assert.IsType<int>(id), notifier.Sent);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-008")]
    public async Task My_Work_uses_section_reminder_lead_and_defaults_to_window_start()
    {
        var (world, protocol, _, pull) = await PlaceAsync(0);
        bool Includes(IEnumerable<MicroLIMS.Application.Services.MyTaskDto> tasks) =>
            tasks.Any(t => t.TaskType == "StabilityPull" && t.ReferenceId == pull.Id.ToString() &&
                t.StabilityProtocolId == protocol.Protocol.Id);
        Assert.False(Includes(await _scenario.ActAsync(null, s => s.MyTasks.GetMyTasksAsync(world.Analyst.Id), When.AddDays(-1))));
        Assert.True(Includes(await _scenario.ActAsync(null, s => s.MyTasks.GetMyTasksAsync(world.Analyst.Id))));
        var setting = await _scenario.ActAsync(null, s => s.Reminders.SaveAsync(world.Section.Id, new(2), world.Head.Id));
        Assert.True(Includes(await _scenario.ActAsync(null, s => s.MyTasks.GetMyTasksAsync(world.Analyst.Id), When.AddDays(-1))));
        var work = await _scenario.ActAsync(null, async s =>
        {
            var source = new StabilityPullSource(s.Reminders);
            var context = new MyWorkContext(world.Analyst.Id, new HashSet<string> { PermissionConstants.StabilityPull },
                [world.Section.Id], [world.Section.Id], null, When.AddDays(-1).UtcDateTime, When.UtcDateTime, 2, 4);
            Assert.True(source.AppliesTo(context));
            return await source.GetAsync(context, MyWorkService.GroupCap, CancellationToken.None);
        }, When.AddDays(-1));
        var item = Assert.Single(work.Items);
        Assert.Equal("StabilityPull", item.GroupKey);
        Assert.Equal(protocol.Protocol.Id, item.Target.StabilityProtocolId);
        Assert.Equal(pull.Id, item.Target.StabilityPullId);
        var outsider = await new ActionGuardScenarios(fixture).UserAsync(RoleType.Analyst,
            [PermissionConstants.StabilityView, PermissionConstants.StabilityPull]);
        Assert.False(Includes(await _scenario.ActAsync(null, s => s.MyTasks.GetMyTasksAsync(outsider.Id))));
        var stale = await Assert.ThrowsAnyAsync<DbUpdateConcurrencyException>(() =>
            _scenario.ActAsync(unchecked(setting.Version.GetValueOrDefault() + 1),
                s => s.Reminders.SaveAsync(world.Section.Id, new(0), world.Head.Id)));
        Assert.Equal(MessageCodes.StabilityVersionConflict, Assert.IsAssignableFrom<ICodedMessage>(stale).Code);
        await using var check = fixture.CreateDbContext();
        var saved = await check.StabilitySectionSettings.AsNoTracking().SingleAsync(s => s.SectionId == world.Section.Id);
        Assert.Equal(2, saved.StabilityReminderLeadWorkingDays);
        await AuditAsync(check, nameof(StabilitySectionSetting), world.Section.Id, world.Head.Id, "Create");
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-008")]
    public async Task Real_notifier_delivers_once_to_section_head_approver_and_qa_without_other_sections()
    {
        var (world, _, _, pull) = await PlaceAsync(0);
        var seed = new ActionGuardScenarios(fixture);
        var otherSection = await seed.SectionAsync();
        var otherHead = await seed.UserAsync(RoleType.SectionHead, [PermissionConstants.StabilityView, PermissionConstants.StabilityManage], otherSection);
        var qaWithView = await seed.UserAsync(RoleType.Qa, [PermissionConstants.StabilityView, PermissionConstants.SectionsViewAll]);
        var qaWithoutView = await seed.UserAsync(RoleType.Qa, [PermissionConstants.SectionsViewAll]);

        var time = new FixedTime(When.AddDays(3));
        var services = new ServiceCollection();
        services.AddSingleton<TimeProvider>(time);
        services.AddScoped<IMicroLimsDbContext>(_ => fixture.CreateDbContext(time));
        services.AddScoped<SegregationOfDutiesGuard>();
        services.AddScoped<NotificationRecipients>();
        services.AddScoped<INotificationPublisher>(sp => new NotificationPublisher(sp.GetRequiredService<IMicroLimsDbContext>(), time));
        await using var provider = services.BuildServiceProvider();
        var realNotifier = new StabilityNotifier(provider.GetRequiredService<IServiceScopeFactory>());

        await using (var act = fixture.CreateDbContext(time))
            Assert.True(await new StabilityTestServices(act, time, realNotifier).Pulls.MarkMissedAsync() >= 1);

        int deviationId;
        int firstCount;
        await using (var check = fixture.CreateDbContext())
        {
            deviationId = Assert.IsType<int>(await check.StabilityPulls.AsNoTracking()
                .Where(p => p.Id == pull.Id).Select(p => p.DeviationRecordId).SingleAsync());
            var recipients = await check.NotificationLogs.AsNoTracking()
                .Where(n => n.TargetType == "quality-record" && n.TargetId == deviationId)
                .Select(n => n.UserId).ToListAsync();
            firstCount = recipients.Count;
            Assert.Contains(world.Head.Id, recipients);
            Assert.Contains(world.Approver.Id, recipients);
            Assert.Contains(qaWithView.Id, recipients);
            Assert.DoesNotContain(otherHead.Id, recipients);
            Assert.DoesNotContain(world.Analyst.Id, recipients);
            Assert.DoesNotContain(qaWithoutView.Id, recipients);
        }

        await realNotifier.NotifyAsync(deviationId);
        await using var verify = fixture.CreateDbContext();
        Assert.Equal(firstCount, await verify.NotificationLogs.AsNoTracking()
            .CountAsync(n => n.TargetType == "quality-record" && n.TargetId == deviationId));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-008")]
    public async Task Excursion_enforces_scope_chamber_type_period_and_move_out_before_from()
    {
        var (world, original, _, _) = await PlaceAsync(0);
        await _scenario.AssignAsync(world, world.SecondChamber);
        var movedOut = await _scenario.ApprovedAsync(world, 0);
        var movedOutPlacement = await _scenario.ActAsync(movedOut.Protocol.Version, s => s.Placements.PlaceAsync(movedOut.Protocol.Id,
            _scenario.Placement(world, movedOut, 3, world.SecondChamber), world.Analyst.Id));
        await _scenario.ActAsync(movedOutPlacement.Version, s => s.Placements.MoveUnitsAsync(movedOutPlacement.Id,
            new(world.SecondChamber.Id, world.Chamber.Id, 3, "Moved all out before excursion"), world.Analyst.Id), When.AddMinutes(30));

        var seed = new ActionGuardScenarios(fixture);
        var outsider = await seed.UserAsync(RoleType.Analyst, [PermissionConstants.StabilityView, PermissionConstants.StabilityPull], await seed.SectionAsync());

        var outsiderDenied = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => _scenario.ActAsync(null, s =>
            s.Deviations.RecordExcursionAsync(new(world.Chamber.Id, When, When.AddHours(1), 41m, "Outsider"), outsider.Id), When.AddHours(4)));
        Assert.Equal(MessageCodes.StabilityAccessDenied, outsiderDenied.Code);

        var nonChamber = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(null, s =>
            s.Deviations.RecordExcursionAsync(new(world.NonChamber.Id, When, When.AddHours(1), 41m, "Incubator"), world.Analyst.Id), When.AddHours(4)));
        Assert.Equal(MessageCodes.StabilityChamberRequired, nonChamber.Code);

        var reversed = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(null, s =>
            s.Deviations.RecordExcursionAsync(new(world.Chamber.Id, When.AddHours(2), When.AddHours(1), 41m, "Reversed"), world.Analyst.Id), When.AddHours(4)));
        Assert.Equal(MessageCodes.StabilityInvalid, reversed.Code);

        var future = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(null, s =>
            s.Deviations.RecordExcursionAsync(new(world.Chamber.Id, When, When.AddHours(5), 41m, "Future"), world.Analyst.Id), When.AddHours(4)));
        Assert.Equal(MessageCodes.StabilityInvalid, future.Code);

        var onSecondChamber = await _scenario.ActAsync(null, s => s.Deviations.RecordExcursionAsync(
            new(world.SecondChamber.Id, When.AddHours(1), When.AddHours(2), 42m, "After move out"), world.Analyst.Id), When.AddHours(4));
        Assert.DoesNotContain(movedOut.Protocol.Id, onSecondChamber.ProtocolIds);
        Assert.DoesNotContain(original.Protocol.Id, onSecondChamber.ProtocolIds);
        await using var check = fixture.CreateDbContext();
        Assert.False(await check.QualityRecordLinks.AsNoTracking().AnyAsync(l => l.RecordId == onSecondChamber.DeviationRecordId
            && l.TargetType == QualityLinkTargetType.StabilityProtocol && l.TargetId == movedOut.Protocol.Id));
    }

    [PostgresFact]
    [Trait("Requirement", "FS-STB-008")]
    public async Task Reminder_settings_enforce_scope_and_nonnegative_lead()
    {
        var world = await _scenario.SeedAsync();
        var seed = new ActionGuardScenarios(fixture);
        var outsider = await seed.UserAsync(RoleType.SectionHead, [PermissionConstants.StabilityView, PermissionConstants.StabilityManage], await seed.SectionAsync());

        var readDenied = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => _scenario.ActAsync(null,
            s => s.Reminders.GetAsync(world.Section.Id, outsider.Id)));
        Assert.Equal(MessageCodes.StabilityAccessDenied, readDenied.Code);

        var writeDenied = await Assert.ThrowsAsync<CodedAccessDeniedException>(() => _scenario.ActAsync(null,
            s => s.Reminders.SaveAsync(world.Section.Id, new(1), outsider.Id)));
        Assert.Equal(MessageCodes.StabilityAccessDenied, writeDenied.Code);

        var negative = await Assert.ThrowsAsync<BusinessRuleException>(() => _scenario.ActAsync(null,
            s => s.Reminders.SaveAsync(world.Section.Id, new(-1), world.Head.Id)));
        Assert.Equal(MessageCodes.StabilityInvalid, negative.Code);

        await using var check = fixture.CreateDbContext();
        Assert.False(await check.StabilitySectionSettings.AsNoTracking().AnyAsync(s => s.SectionId == world.Section.Id));
    }

    private async Task<(World World, StabilityProtocolDetail Protocol, StabilityPlacementResponse Placement, StabilityPull Pull)> PlaceAsync(params int[] months)
    {
        var world = await _scenario.SeedAsync();
        var protocol = await _scenario.ApprovedAsync(world, months);
        await _scenario.AssignAsync(world, world.Chamber);
        var placement = await _scenario.PlaceAsync(world, protocol, months.Length * 3);
        return (world, protocol, placement, (await _scenario.PullsAsync(placement.Id))[0]);
    }

    private sealed class CommittedNotificationProbe(PostgresTestFixture fixture) : IStabilityNotifier
    {
        public List<int> Sent { get; } = [];
        public List<int> Attempts { get; } = [];

        public async Task NotifyAsync(int deviationId, CancellationToken ct = default)
        {
            Attempts.Add(deviationId);
            await using var read = fixture.CreateDbContext();
            if (await read.QualityRecords.AsNoTracking().AnyAsync(r => r.Id == deviationId, ct))
                Sent.Add(deviationId);
        }
    }
}
