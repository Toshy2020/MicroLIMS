using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Monitoring;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Tests.Fixtures;
using Xunit;

namespace MicroLIMS.Tests.WorkflowTests;

// Generating, previewing and approving a year's plan: go-live date, moving
// occurrences that have not started, and revising a year that has daily rules.
public class MonitoringPlanServiceTests : IAsyncLifetime
{
    // Sunday 25 Oct 2026, 09:00 in Cairo.
    private static readonly DateTimeOffset Now = new(2026, 10, 25, 6, 0, 0, TimeSpan.Zero);
    private static readonly FixedTimeProvider Clock = new(Now);
    private const string Password = "Correct-horse-1";

    // Revisions and eligible master data are global, so these scenarios need isolated databases.
    private readonly PostgresTestFixture _fixture = new();
    public Task InitializeAsync() => _fixture.InitializeAsync();
    public Task DisposeAsync() => _fixture.DisposeAsync();

    private sealed record World(int GeneratorId, int ApproverId, Room Room, int RoomConfigId);

    private async Task<World> BuildAsync(MicroLimsDbContext db, FrequencyType type, int interval = 1, DayOfWeek? weekday = null)
    {
        var roleId = await db.Users.Where(u => u.Id == _fixture.SeededControllerUserId).Select(u => u.RoleId).SingleAsync();
        var hash = TestPasswords.Hash(Password);
        var generator = new User { Username = TestData.Unique("head"), FullName = "Head", RoleId = roleId, PasswordHash = hash };
        var approver = new User { Username = TestData.Unique("approver"), FullName = "Approver", RoleId = roleId, PasswordHash = hash };
        db.Users.AddRange(generator, approver);

        var dept = new Department { Name = TestData.Unique("Filling") };
        var room = new Room
        {
            Name = TestData.Unique("Room A"), Department = dept, GradeClassification = "A",
            FrequencyType = type, FrequencyInterval = type == FrequencyType.Daily ? null : interval,
            SamplingWeekday = weekday
        };
        var roomConfig = new RoomTestConfiguration { Room = room, TestType = "PassiveAirSample", TestCode = "TAMC" };
        db.RoomTestConfigurations.Add(roomConfig);
        await db.SaveChangesAsync();

        Assert.True(await new PermissionService(db).UserHasPermissionAsync(approver.Id, PermissionConstants.MonitoringPlanApprove));
        return new World(generator.Id, approver.Id, room, roomConfig.Id);
    }

    private static MonitoringPlanService Service(MicroLimsDbContext db) =>
        new(db, new LabClock(Clock, LabClock.ResolveTimeZone("Africa/Cairo")),
            new ElectronicSignatureService(db, Clock), new UserSectionScopeService(db), TestServiceFactory.SignatureRequests(db, Clock));

    private static Task<PlanRevisionResponse> ApproveAsync(MicroLimsDbContext db, World w, PlanPreviewResponse draft, string? reason = null)
    {
        db.CurrentUserId = w.ApproverId;
        db.ExpectedVersion = draft.Revision.Version;
        return Service(db).ApproveAsync(draft.Revision.Id, new ApprovePlanRequest(Password, reason), w.ApproverId, null);
    }

    // ---- go-live date ----

    [PostgresFact]
    [Trait("Requirement", "FS-MON-002")]
    public async Task FirstPlanOfTheCurrentYear_StartsToday_AndPlansNothingBeforeIt()
    {
        World w;
        await using (var arrange = _fixture.CreateDbContext())
            w = await BuildAsync(arrange, FrequencyType.Weekly, 1, DayOfWeek.Sunday);

        PlanPreviewResponse draft;
        await using (var act = _fixture.CreateDbContext(Clock))
            draft = await Service(act).GenerateDraftAsync(2026, w.GeneratorId);

        Assert.Equal(new DateOnly(2026, 10, 25), draft.Revision.EffectiveFrom);
        await using var verify = _fixture.CreateDbContext();
        var occurrences = await verify.MonitoringOccurrences.AsNoTracking().Where(o => o.CreatedByRevisionId == draft.Revision.Id).ToListAsync();
        Assert.NotEmpty(occurrences);
        Assert.All(occurrences, o => Assert.True(o.WindowEnd >= new DateOnly(2026, 10, 25)));
        Assert.Equal("2026-W43", occurrences.OrderBy(o => o.WindowStart).First().PeriodKey);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MON-002")]
    public async Task AChosenGoLiveDate_IsUsed_ButNeverInThePastOrOutsideTheYear()
    {
        World w;
        await using (var arrange = _fixture.CreateDbContext())
            w = await BuildAsync(arrange, FrequencyType.Weekly, 1, DayOfWeek.Sunday);

        PlanPreviewResponse draft;
        await using (var act = _fixture.CreateDbContext(Clock))
            draft = await Service(act).GenerateDraftAsync(2026, w.GeneratorId, new DateOnly(2026, 11, 8));
        Assert.Equal(new DateOnly(2026, 11, 8), draft.Revision.EffectiveFrom);

        int occurrenceCount;
        await using (var verify = _fixture.CreateDbContext())
        {
            var persisted = Assert.Single(await verify.MonitoringPlanRevisions.AsNoTracking().ToListAsync());
            Assert.Equal(draft.Revision.Id, persisted.Id);
            Assert.Equal(new DateOnly(2026, 11, 8), persisted.EffectiveFrom);
            var occurrences = await verify.MonitoringOccurrences.AsNoTracking()
                .Where(o => o.CreatedByRevisionId == persisted.Id)
                .ToListAsync();
            Assert.NotEmpty(occurrences);
            Assert.All(occurrences, o => Assert.True(o.WindowEnd >= new DateOnly(2026, 11, 8)));
            occurrenceCount = occurrences.Count;
        }

        await using (var pastAct = _fixture.CreateDbContext(Clock))
        {
            var past = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Service(pastAct).GenerateDraftAsync(2026, w.GeneratorId, new DateOnly(2026, 10, 1)));
            Assert.Contains("cannot be before", past.Message);
        }

        await using (var verifyAfterPast = _fixture.CreateDbContext())
        {
            var persisted = Assert.Single(await verifyAfterPast.MonitoringPlanRevisions.AsNoTracking().ToListAsync());
            Assert.Equal(new DateOnly(2026, 11, 8), persisted.EffectiveFrom);
            Assert.Equal(occurrenceCount, await verifyAfterPast.MonitoringOccurrences.AsNoTracking().CountAsync());
        }

        await using (var outsideAct = _fixture.CreateDbContext(Clock))
        {
            var outside = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Service(outsideAct).GenerateDraftAsync(2026, w.GeneratorId, new DateOnly(2027, 1, 4)));
            Assert.Contains("inside 2026", outside.Message);
        }

        await using (var verifyAfterOutside = _fixture.CreateDbContext())
        {
            var persisted = Assert.Single(await verifyAfterOutside.MonitoringPlanRevisions.AsNoTracking().ToListAsync());
            Assert.Equal(new DateOnly(2026, 11, 8), persisted.EffectiveFrom);
            Assert.Equal(occurrenceCount, await verifyAfterOutside.MonitoringOccurrences.AsNoTracking().CountAsync());
        }
    }

    [PostgresFact]
    public async Task AFutureYear_StartsOnTheFirstOfJanuary_AndAPastYearIsRefused()
    {
        World w;
        await using (var arrange = _fixture.CreateDbContext())
            w = await BuildAsync(arrange, FrequencyType.Weekly, 1, DayOfWeek.Sunday);

        PlanPreviewResponse next;
        await using (var act = _fixture.CreateDbContext(Clock))
            next = await Service(act).GenerateDraftAsync(2027, w.GeneratorId);
        Assert.Equal(new DateOnly(2027, 1, 1), next.Revision.EffectiveFrom);

        await using (var refuse = _fixture.CreateDbContext(Clock))
        {
            var ex = await Assert.ThrowsAsync<BusinessRuleException>(() =>
                Service(refuse).GenerateDraftAsync(2025, w.GeneratorId));
            Assert.Contains("already ended", ex.Message);
        }

        await using var verify = _fixture.CreateDbContext();
        var revision2027 = await verify.MonitoringPlanRevisions.AsNoTracking().SingleAsync(r => r.Year == 2027);
        Assert.Equal(next.Revision.Id, revision2027.Id);
        Assert.Equal(new DateOnly(2027, 1, 1), revision2027.EffectiveFrom);
        Assert.Equal(PlanRevisionStatus.Draft, revision2027.Status);
        var occurrences2027 = await verify.MonitoringOccurrences.AsNoTracking()
            .Where(o => o.CreatedByRevisionId == revision2027.Id)
            .ToListAsync();
        Assert.NotEmpty(occurrences2027);
        Assert.All(occurrences2027, o => Assert.True(o.WindowStart >= new DateOnly(2027, 1, 1)));
        Assert.Equal(0, await verify.MonitoringPlanRevisions.AsNoTracking().CountAsync(r => r.Year == 2025));
        Assert.Equal(0, await verify.MonitoringOccurrences.AsNoTracking()
            .CountAsync(o => o.PeriodKey.StartsWith("2025-") || o.PeriodKey.StartsWith("D2025")));
    }

    // ---- moving occurrences that have not started ----

    private static MonitoringOccurrence WeekendWeek(World w, MonitoringPlanRevision revision) => new()
    {
        CreatedByRevisionId = revision.Id,
        Category = MonitoringCategory.EnvironmentalMonitoring,
        TargetType = MonitoringTargetType.Room,
        RoomId = w.Room.Id,
        PeriodKey = "2026-W44",
        FrequencySnapshot = "Weekly (own)",
        // The old generator ran the flexible window to the lab week's Saturday.
        WindowStart = new DateOnly(2026, 11, 1),
        WindowEnd = new DateOnly(2026, 11, 7),
        OriginalWindowEnd = new DateOnly(2026, 11, 7),
        Items = new List<MonitoringOccurrenceItem> { new() { RoomTestConfigurationId = w.RoomConfigId } }
    };

    private static async Task<MonitoringPlanRevision> SeedApprovedYearAsync(MicroLimsDbContext db, World w)
    {
        var revision = new MonitoringPlanRevision
        {
            Year = 2026, RevisionNumber = 1, Status = PlanRevisionStatus.Approved,
            EffectiveFrom = new DateOnly(2026, 1, 1), GeneratedAt = Now.UtcDateTime, GeneratedByUserId = w.GeneratorId
        };
        db.MonitoringPlanRevisions.Add(revision);
        await db.SaveChangesAsync();
        return revision;
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MON-002")]
    [Trait("Requirement", "FS-MON-005")]
    public async Task ARevision_MovesAWeekendWindowToTheLastWorkingDay_WithASignedEvent()
    {
        World w;
        MonitoringOccurrence weekend;
        await using (var arrange = _fixture.CreateDbContext())
        {
            w = await BuildAsync(arrange, FrequencyType.Weekly, 1);
            weekend = WeekendWeek(w, await SeedApprovedYearAsync(arrange, w));
            arrange.MonitoringOccurrences.Add(weekend);
            await arrange.SaveChangesAsync();
        }

        PlanPreviewResponse draft;
        await using (var generate = _fixture.CreateDbContext(Clock))
            draft = await Service(generate).GenerateDraftAsync(2026, w.GeneratorId);

        var move = Assert.Single(draft.ToReschedule, m => m.OccurrenceId == weekend.Id);
        Assert.Equal(new DateOnly(2026, 11, 7), move.OldWindowEnd);
        Assert.Equal(new DateOnly(2026, 11, 5), move.NewWindowEnd);
        Assert.Equal(w.Room.Name, move.Target);

        await using (var act = _fixture.CreateDbContext(Clock))
            await ApproveAsync(act, w, draft, "Align windows with working days");

        await using var verify = _fixture.CreateDbContext();
        var after = await verify.MonitoringOccurrences.AsNoTracking().SingleAsync(o => o.Id == weekend.Id);
        Assert.Equal(new DateOnly(2026, 11, 1), after.WindowStart);
        Assert.Equal(new DateOnly(2026, 11, 5), after.WindowEnd);
        // The original end stays on the record, so the change is visible later.
        Assert.Equal(new DateOnly(2026, 11, 7), after.OriginalWindowEnd);
        var ev = await verify.MonitoringOccurrenceEvents.AsNoTracking().SingleAsync(e => e.MonitoringOccurrenceId == weekend.Id);
        Assert.Equal(OccurrenceEventType.Rescheduled, ev.EventType);
        Assert.NotNull(ev.ElectronicSignatureId);
        Assert.Contains("2026-11-07", ev.OldValue);
        Assert.Contains("2026-11-05", ev.NewValue);
        Assert.Equal("Align windows with working days", ev.Reason);
        Assert.Equal(w.ApproverId, ev.PerformedByUserId);
        Assert.Equal(Now.UtcDateTime, ev.PerformedAt);
        var audit = await verify.AuditLogs.AsNoTracking().SingleAsync(a => a.EntityName == nameof(MonitoringOccurrence)
            && a.EntityId == weekend.Id.ToString() && a.Action == "Update");
        Assert.Equal(w.ApproverId, audit.UserId);
        Assert.Equal(Now.UtcDateTime, audit.Timestamp);
        using (var oldOccurrence = JsonDocument.Parse(Assert.IsType<string>(audit.PreviousValue)))
        using (var newOccurrence = JsonDocument.Parse(Assert.IsType<string>(audit.NewValue)))
        {
            Assert.Equal("2026-11-07", oldOccurrence.RootElement.GetProperty("WindowEnd").GetString());
            Assert.Equal("2026-11-05", newOccurrence.RootElement.GetProperty("WindowEnd").GetString());
        }

        var approvedRevision = await verify.MonitoringPlanRevisions.AsNoTracking().SingleAsync(r => r.Id == draft.Revision.Id);
        await AssertRevisionApprovalAuditAsync(verify, approvedRevision, w.ApproverId);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MON-002")]
    public async Task AWindowAPersonChangedWithSignatures_IsLeftAlone()
    {
        World w;
        MonitoringOccurrence weekend;
        await using (var arrange = _fixture.CreateDbContext())
        {
            w = await BuildAsync(arrange, FrequencyType.Weekly, 1);
            weekend = WeekendWeek(w, await SeedApprovedYearAsync(arrange, w));
            arrange.MonitoringOccurrences.Add(weekend);
            await arrange.SaveChangesAsync();
            arrange.MonitoringOccurrenceEvents.Add(new MonitoringOccurrenceEvent
            {
                MonitoringOccurrenceId = weekend.Id, EventType = OccurrenceEventType.WindowExtended,
                OldValue = "2026-11-05", NewValue = "2026-11-07", Reason = "Room busy",
                PerformedByUserId = w.GeneratorId, PerformedAt = Now.UtcDateTime
            });
            await arrange.SaveChangesAsync();
        }

        await using var act = _fixture.CreateDbContext(Clock);
        var draft = await Service(act).GenerateDraftAsync(2026, w.GeneratorId);

        Assert.DoesNotContain(draft.ToReschedule, m => m.OccurrenceId == weekend.Id);
    }

    [PostgresFact]
    [Trait("Requirement", "FS-MON-002")]
    public async Task AnOccurrenceWithATestStarted_IsNeverMoved()
    {
        World w;
        MonitoringOccurrence weekend;
        await using (var arrange = _fixture.CreateDbContext())
        {
            w = await BuildAsync(arrange, FrequencyType.Weekly, 1);
            weekend = WeekendWeek(w, await SeedApprovedYearAsync(arrange, w));
            var cause = new CauseOfTesting { Name = TestData.Unique("Monitoring") };
            var sample = new Sample
            {
                ReferenceNumber = TestData.Unique("EM"), ControlNumber = TestData.Unique("EM"),
                Category = SampleCategory.EnvironmentalMonitoring, CauseOfTesting = cause,
                ReceivedByUserId = w.GeneratorId, ReceivedAt = Now.UtcDateTime, DepartmentId = w.Room.DepartmentId
            };
            var order = new TestOrder { Sample = sample, TestCode = "TAMC", SectionId = _fixture.SeededSectionId };
            arrange.SampleLocations.Add(new SampleLocation
            {
                Sample = sample, TestOrder = order, MonitoringOccurrence = weekend,
                RoomTestConfigurationId = w.RoomConfigId, LocationType = LocationType.Room
            });
            await arrange.SaveChangesAsync();
        }

        await using var act = _fixture.CreateDbContext(Clock);
        var draft = await Service(act).GenerateDraftAsync(2026, w.GeneratorId);

        Assert.DoesNotContain(draft.ToReschedule, m => m.OccurrenceId == weekend.Id);
    }

    // ---- revising a year that has daily rules ----

    [PostgresFact]
    [Trait("Requirement", "FS-MON-002")]
    public async Task ApprovedYearWithDailyRules_NeedsNoRevisionWhenNothingChanged()
    {
        World w;
        await using (var arrange = _fixture.CreateDbContext())
            w = await BuildAsync(arrange, FrequencyType.Daily);

        PlanPreviewResponse first;
        await using (var generate = _fixture.CreateDbContext(Clock))
            first = await Service(generate).GenerateDraftAsync(2026, w.GeneratorId);
        await using (var approve = _fixture.CreateDbContext(Clock))
            await ApproveAsync(approve, w, first);

        // Daily keys look like "D20261026"; they must count as already planned.
        await using var act = _fixture.CreateDbContext(Clock);
        var ex = await Assert.ThrowsAsync<BusinessRuleException>(() => Service(act).GenerateDraftAsync(2026, w.GeneratorId));

        Assert.Contains("nothing to revise", ex.Message, StringComparison.OrdinalIgnoreCase);
        await using var verify = _fixture.CreateDbContext();
        var revision = await verify.MonitoringPlanRevisions.AsNoTracking().SingleAsync(r => r.Id == first.Revision.Id);
        Assert.True(revision.Version > first.Revision.Version);
        await AssertRevisionApprovalAuditAsync(verify, revision, w.ApproverId);
    }

    private static async Task AssertRevisionApprovalAuditAsync(MicroLimsDbContext verify, MonitoringPlanRevision revision, int approverId)
    {
        Assert.Equal(PlanRevisionStatus.Approved, revision.Status);
        Assert.Equal(Now.UtcDateTime, revision.ApprovedAt);
        var signature = await verify.ElectronicSignatures.AsNoTracking().SingleAsync(s => s.Id == revision.ApprovalSignatureId);
        Assert.Equal(approverId, signature.UserId);

        var audit = await verify.AuditLogs.AsNoTracking().SingleAsync(a => a.EntityName == nameof(MonitoringPlanRevision)
            && a.EntityId == revision.Id.ToString() && a.Action == "Update");
        Assert.Equal(approverId, audit.UserId);
        Assert.Equal(Now.UtcDateTime, audit.Timestamp);
        using var oldValues = JsonDocument.Parse(Assert.IsType<string>(audit.PreviousValue));
        using var newValues = JsonDocument.Parse(Assert.IsType<string>(audit.NewValue));
        Assert.Equal((int)PlanRevisionStatus.Draft, oldValues.RootElement.GetProperty("Status").GetInt32());
        Assert.Equal(JsonValueKind.Null, oldValues.RootElement.GetProperty("ApprovalSignatureId").ValueKind);
        Assert.Equal((int)PlanRevisionStatus.Approved, newValues.RootElement.GetProperty("Status").GetInt32());
        Assert.Equal(signature.Id, newValues.RootElement.GetProperty("ApprovalSignatureId").GetInt32());
        Assert.Equal(Now.UtcDateTime, newValues.RootElement.GetProperty("ApprovedAt").GetDateTime());
    }
}
