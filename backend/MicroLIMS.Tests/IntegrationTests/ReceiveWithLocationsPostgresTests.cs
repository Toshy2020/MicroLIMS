using System.Reflection;
using Xunit;
using Microsoft.EntityFrameworkCore;
using MicroLIMS.Application.DTOs;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Competency;
using MicroLIMS.Application.Services.Monitoring;
using MicroLIMS.Application.Validators;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Shared.Exceptions;
using MicroLIMS.Shared.Messages;
using MicroLIMS.Tests.Fixtures;

namespace MicroLIMS.Tests.IntegrationTests;

// Receiving water, environmental and after-cleaning samples with their locations already chosen.
[Collection("PostgresDatabaseCollection")]
public class ReceiveWithLocationsPostgresTests(PostgresTestFixture fixture)
{
    private const string Ready = nameof(SamplePreparationStatus.Ready);
    private const string Later = nameof(SamplePreparationStatus.NeedsPreparation);

    [PostgresFact]
    public async Task Water_with_chosen_points_is_ready_unassigned_and_audited_without_the_receivers_competency()
    {
        var w = await SeedAsync();
        BatchReceiveResult result;
        await using (var act = fixture.CreateDbContext())
        {
            act.CurrentUserId = w.UserId;
            result = await Service(act).ReceiveAsync(Water(w,
                Row(w, "W1", new([w.PointId, w.SecondPointId], "Refrigerator", 3, [w.WaterOccurrenceId])),
                Row(w, "W2", null)), w.UserId);
        }

        Assert.Equal([Ready, Later], result.Samples.Select(s => s.PreparationStatus));
        await using var check = fixture.CreateDbContext();
        var chosen = await LoadAsync(check, result.Samples[0].SampleId);
        Assert.Equal(SamplePreparationStatus.Ready, chosen.PreparationStatus);
        Assert.Equal("Refrigerator", chosen.StorageCondition);
        Assert.Equal(3, chosen.StorageTimeHours);
        var order = Assert.Single(chosen.TestOrders);
        Assert.Null(order.AssignedAnalystId);
        Assert.Equal(w.TestCode, order.TestCode);
        Assert.Equal(new int?[] { w.PointId, w.SecondPointId }.Order(), chosen.Locations.Select(l => l.WaterSamplingPointId).Order());
        Assert.Single(chosen.Locations, l => l.MonitoringOccurrenceId == w.WaterOccurrenceId);
        var linked = await check.MonitoringOccurrenceEvents.AsNoTracking().SingleAsync(e => e.MonitoringOccurrenceId == w.WaterOccurrenceId);
        Assert.Equal((OccurrenceEventType.Linked, w.UserId), (linked.EventType, linked.PerformedByUserId));
        var orderId = order.Id.ToString();
        var audit = await check.AuditLogs.AsNoTracking().SingleAsync(a =>
            a.EntityName == nameof(TestOrder) && a.EntityId == orderId && a.Action == "Create");
        Assert.Equal(w.UserId, audit.UserId);

        var later = await LoadAsync(check, result.Samples[1].SampleId);
        Assert.Equal(SamplePreparationStatus.NeedsPreparation, later.PreparationStatus);
        Assert.Empty(later.TestOrders);
        Assert.Empty(later.Locations);

        // "Prepare" is as before: the preparer must be competent and becomes the analyst.
        await using (var refused = fixture.CreateDbContext())
        {
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() => new WaterWorkflowEngine(refused,
                    new ReferenceNumberGenerator(refused), Scope(refused), competency: NobodyQualified())
                .PrepareAsync(later.Id, [w.PointId], w.UserId, "RoomTemperature"));
            Assert.Equal(RefusedCode, error.Code);
        }
        await using (var prepare = fixture.CreateDbContext())
            await new WaterWorkflowEngine(prepare, new ReferenceNumberGenerator(prepare), Scope(prepare))
                .PrepareAsync(later.Id, [w.PointId], w.UserId, "RoomTemperature");
        await using var after = fixture.CreateDbContext();
        Assert.Equal(w.UserId, Assert.Single((await LoadAsync(after, later.Id)).TestOrders).AssignedAnalystId);
    }

    [PostgresFact]
    public async Task Rooms_and_machine_parts_chosen_at_receipt_give_unassigned_tests()
    {
        var w = await SeedAsync();
        BatchReceiveResult em, cleaning;
        await using (var act = fixture.CreateDbContext())
        {
            act.CurrentUserId = w.UserId;
            em = await Service(act).ReceiveAsync(new("EM", null, null,
                [new(w.DepartmentId, w.CauseId, "Sampler", $"E-{w.Tag}", null, new([w.RoomConfigId]))], null), w.UserId);
        }
        await using (var act = fixture.CreateDbContext())
        {
            act.CurrentUserId = w.UserId;
            cleaning = await Service(act).ReceiveAsync(new("AfterCleaning", null, null, null,
                [new(w.MachineId, w.CauseId, "Sampler", $"A-{w.Tag}", "Previous", "PB-1", null, w.MicroId, null, null, new([w.PartConfigId]))]), w.UserId);
        }

        await using var check = fixture.CreateDbContext();
        var room = await LoadAsync(check, em.Samples.Single().SampleId);
        var part = await LoadAsync(check, cleaning.Samples.Single().SampleId);
        Assert.Equal([Ready, Ready], new[] { em.Samples.Single().PreparationStatus, cleaning.Samples.Single().PreparationStatus });
        Assert.Null(Assert.Single(room.TestOrders).AssignedAnalystId);
        Assert.Equal(w.RoomConfigId, Assert.Single(room.Locations).RoomTestConfigurationId);
        Assert.Null(Assert.Single(part.TestOrders).AssignedAnalystId);
        Assert.Equal(w.PartConfigId, Assert.Single(part.Locations).MachinePartConfigurationId);
        var partOrderId = part.TestOrders[0].Id.ToString();
        Assert.Equal(w.UserId, (await check.AuditLogs.AsNoTracking().SingleAsync(a =>
            a.EntityName == nameof(TestOrder) && a.EntityId == partOrderId && a.Action == "Create")).UserId);
    }

    [PostgresFact]
    public async Task Every_refused_choice_is_reported_against_its_row_and_nothing_is_saved()
    {
        var w = await SeedAsync();
        await using (var act = fixture.CreateDbContext())
        {
            var error = await Assert.ThrowsAsync<FieldValidationException>(() => Service(act).ReceiveAsync(Water(w,
                Row(w, "R1", new([w.PointId], "RoomTemperature", null, [w.WaterOccurrenceId])),
                Row(w, "R2", new([], "RoomTemperature")),
                Row(w, "R3", new([w.PointId], "Refrigerator", -1)),
                Row(w, "R4", new([w.InactivePointId], "RoomTemperature")),
                Row(w, "R5", new([w.PointId], null)),
                Row(w, "R6", new([w.PointId], "RoomTemperature", null, [w.WaterOccurrenceId]))), w.UserId));

            Assert.Equal(
                new (int?, string)[] { (1, "preparation"), (2, "storageTimeHours"), (3, "preparation"), (4, "storageCondition"), (5, "monitoringOccurrenceIds") },
                error.FieldErrors.Select(e => (e.Row, e.Field)).ToArray());
            Assert.Equal(
                new[]
                {
                    MessageCodes.MonitoringWaterPointRequired, MessageCodes.SampleStorageTimeNegative,
                    MessageCodes.MonitoringWaterPointsInactiveCannotPrepare, MessageCodes.MonitoringWaterStorageConditionRequired,
                    MessageCodes.MonitoringOccurrenceTickedTwiceInBatch
                },
                error.ErrorDetails!.Select(d => d.Code).ToArray());
        }
        await AssertNothingSavedAsync(w, w.WaterOccurrenceId);
    }

    // The point is switched off after the checks passed, while the batch is being saved.
    [PostgresFact]
    public async Task A_point_switched_off_during_saving_refuses_its_row_and_rolls_the_batch_back()
    {
        var w = await SeedAsync();
        await using (var act = fixture.CreateDbContext())
        {
            var engine = new WaterWorkflowEngine(act, new ReferenceNumberGenerator(act), Scope(act), Links(act));
            var service = Service(act, water: Before<IWaterWorkflowEngine>.Call(engine, nameof(IWaterWorkflowEngine.PrepareAtReceiptAsync), 2, () =>
            {
                using var other = fixture.CreateDbContext();
                other.WaterSamplingPoints.Single(p => p.Id == w.SecondPointId).IsActive = false;
                other.SaveChanges();
            }));

            var error = await Assert.ThrowsAsync<FieldValidationException>(() => service.ReceiveAsync(Water(w,
                Row(w, "T1", new([w.PointId], "RoomTemperature", null, [w.WaterOccurrenceId])),
                Row(w, "T2", new([w.SecondPointId], "RoomTemperature"))), w.UserId));
            var field = Assert.Single(error.FieldErrors);
            Assert.Equal((1, "preparation"), (field.Row, field.Field));
            Assert.Equal(MessageCodes.MonitoringWaterPointsInactiveCannotPrepare, Assert.Single(error.ErrorDetails!).Code);
        }
        await AssertNothingSavedAsync(w, w.WaterOccurrenceId);
    }

    [PostgresFact]
    public async Task Prepare_refuses_negative_storage_hours()
    {
        var w = await SeedAsync();
        BatchReceiveResult received;
        await using (var act = fixture.CreateDbContext())
            received = await Service(act).ReceiveAsync(Water(w, Row(w, "N1", null)), w.UserId);
        var id = received.Samples.Single().SampleId;
        await using (var act = fixture.CreateDbContext())
        {
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() => new WaterWorkflowEngine(act,
                new ReferenceNumberGenerator(act), Scope(act)).PrepareAsync(id, [w.PointId], w.UserId, "Refrigerator", -1));
            Assert.Equal(MessageCodes.SampleStorageTimeNegative, error.Code);
        }
        await using var check = fixture.CreateDbContext();
        var sample = await LoadAsync(check, id);
        Assert.Equal(SamplePreparationStatus.NeedsPreparation, sample.PreparationStatus);
        Assert.Empty(sample.TestOrders);
    }

    [PostgresFact]
    public async Task A_correction_refuses_negative_storage_hours()
    {
        var w = await SeedAsync();
        BatchReceiveResult received;
        await using (var act = fixture.CreateDbContext())
            received = await Service(act).ReceiveAsync(
                Water(w, Row(w, "C1", new([w.PointId], "Refrigerator", 4))), w.UserId);
        var id = received.Samples.Single().SampleId;
        await using (var act = fixture.CreateDbContext())
        {
            var service = new SampleCorrectionService(act, new ElectronicSignatureService(act),
                new AuditEventService(act, fixture.CreateSequenceHelper(act)));
            var sample = await act.Samples.AsNoTracking().SingleAsync(s => s.Id == id);
            var error = await Assert.ThrowsAsync<BusinessRuleException>(() => service.CorrectAsync(id,
                new SampleCorrectionRequest(sample.ControlNumber, sample.SampledBy, sample.CauseOfTestingId,
                    StorageCondition: "Refrigerator", StorageTimeHours: -1,
                    WaterDepartmentId: sample.WaterDepartmentId),
                "Wrong hours", "not reached", w.UserId, null));
            Assert.Equal(MessageCodes.SampleStorageTimeNegative, error.Code);
        }
        await using var check = fixture.CreateDbContext();
        Assert.Equal(4, (await check.Samples.AsNoTracking().SingleAsync(s => s.Id == id)).StorageTimeHours);
    }

    [PostgresFact]
    public async Task Choices_and_plan_entries_are_offered_before_the_sample_exists()
    {
        var w = await SeedAsync();
        await using var db = fixture.CreateDbContext();
        var scope = Scope(db);
        var choices = new ReceiptChoicesService(db, scope,
            new AfterCleaningWorkflowEngine(db, new ReferenceNumberGenerator(db), scope));

        var points = await choices.GetAsync(w.UserId, SampleCategory.Water, w.WaterDepartmentId, w.MicroId, null, null);
        // The switched-off point and the point without a test of this laboratory are not offered.
        Assert.Equal(new[] { w.PointId, w.SecondPointId }.Order(), points.Select(p => p.Id).Order());
        Assert.All(points, p => Assert.Equal(w.TestCode, Assert.Single(p.Tests).TestCode));

        var rooms = await choices.GetAsync(w.UserId, SampleCategory.EnvironmentalMonitoring, w.DepartmentId, null, null, null);
        Assert.Equal([w.RoomConfigId], rooms.Single(r => r.Id == w.RoomId).ChoiceIds);
        Assert.Empty(rooms.Single(r => r.Id != w.RoomId).ChoiceIds);

        var parts = await choices.GetAsync(w.UserId, SampleCategory.AfterCleaning, w.MachineId, w.MicroId, null, null);
        var offered = Assert.Single(parts);
        // Another laboratory's part test is neither shown nor sent.
        Assert.Equal([w.PartConfigId], offered.ChoiceIds);
        Assert.Equal(w.TestCode, Assert.Single(offered.Tests).TestCode);

        var checklist = await Links(db).GetReceiptChecklistAsync(w.UserId, SampleCategory.Water, w.WaterDepartmentId, w.MicroId);
        var entry = checklist.Sections.SelectMany(s => s.Occurrences).Single(o => o.OccurrenceId == w.WaterOccurrenceId);
        Assert.Equal([w.PointId], Assert.Single(entry.RemainingItems).ChoiceIds);
    }

    private async Task AssertNothingSavedAsync(World w, int occurrenceId)
    {
        await using var check = fixture.CreateDbContext();
        Assert.False(await check.Samples.AsNoTracking().AnyAsync(s => s.WaterDepartmentId == w.WaterDepartmentId));
        Assert.False(await check.TestOrders.AsNoTracking().AnyAsync(o => o.TestCode == w.TestCode));
        Assert.False(await check.MonitoringOccurrenceEvents.AsNoTracking().AnyAsync(e => e.MonitoringOccurrenceId == occurrenceId));
        Assert.False(await check.AuditLogs.AsNoTracking().AnyAsync(a => a.ControlNumber != null && a.ControlNumber.EndsWith(w.Tag)));
    }

    private static Task<Sample> LoadAsync(MicroLimsDbContext db, int id) =>
        db.Samples.AsNoTracking().Include(s => s.TestOrders).Include(s => s.Locations).SingleAsync(s => s.Id == id);

    private static ReceiveWaterRequest Row(World w, string label, ReceiveWaterPreparation? preparation) =>
        new(w.WaterDepartmentId, w.CauseId, "500 mL", "Sampler", $"{label}-{w.Tag}", null, w.MicroId, preparation);

    private static BatchReceiveRequest Water(World w, params ReceiveWaterRequest[] rows) => new("Water", null, rows, null, null);

    private static UserSectionScopeService Scope(MicroLimsDbContext db) => new(db);

    private static MonitoringLinkService Links(MicroLimsDbContext db)
    {
        var clock = new LabClock(TimeProvider.System, TimeZoneInfo.Utc);
        return new MonitoringLinkService(db, clock, new OccurrenceStatusService(db, clock), Scope(db));
    }

    // Every competency question is answered with a refusal, so receipt passes only if it never asks.
    private const string RefusedCode = "Competency.AssignmentRefused";

    private static ICompetencyGuard NobodyQualified() => Before<ICompetencyGuard>.Call(null, null, 0,
        () => throw new BusinessRuleException(RefusedCode, "Not qualified."));

    private static SampleBatchReceiveService Service(MicroLimsDbContext db, IWaterWorkflowEngine? water = null)
    {
        var refGen = new ReferenceNumberGenerator(db);
        var scope = Scope(db);
        water ??= new WaterWorkflowEngine(db, refGen, scope, Links(db), NobodyQualified());
        var em = new EMWorkflowEngine(db, refGen, scope, Links(db), NobodyQualified());
        var cleaning = new AfterCleaningWorkflowEngine(db, refGen, scope, Links(db), NobodyQualified());
        return new SampleBatchReceiveService(db,
            new ReceivingService(new ProductWorkflowEngine(db, refGen), new ReceiveSampleValidator(), db),
            new ReceiveSampleValidator(), new ReceiptLabService(db, scope),
            new WaterService(water, db), new EMService(em, db), new AfterCleaningService(cleaning, db), scope);
    }

    // Runs an action before one call of an interface; without a target, every call is only the action.
    public class Before<T> : DispatchProxy where T : class
    {
        private T? _target;
        private string? _method;
        private int _call, _seen;
        private Action _action = () => { };

        public static T Call(T? target, string? method, int call, Action action)
        {
            var proxy = Create<T, Before<T>>();
            var self = (Before<T>)(object)proxy;
            (self._target, self._method, self._call, self._action) = (target, method, call, action);
            return proxy;
        }

        protected override object? Invoke(MethodInfo? targetMethod, object?[]? args)
        {
            if (_target is null) _action();
            else if (targetMethod!.Name == _method && ++_seen == _call) _action();
            return targetMethod!.Invoke(_target, BindingFlags.DoNotWrapExceptions, null, args, null);
        }
    }

    private sealed record World(
        string Tag, int UserId, int MicroId, int CauseId, string TestCode, int WaterDepartmentId, int PointId, int SecondPointId,
        int InactivePointId, int DepartmentId, int RoomId, int RoomConfigId, int MachineId, int PartConfigId, int WaterOccurrenceId);

    private async Task<World> SeedAsync()
    {
        var tag = Guid.NewGuid().ToString("N")[..8];
        await using var db = fixture.CreateDbContext();
        var micro = await db.DocumentSections.SingleAsync(s => s.Code == LaboratoryCodes.Microbiology);
        var otherLab = new DocumentSection { Code = $"RL-{tag}", Name = $"Other lab {tag}", DepartmentId = micro.DepartmentId };
        var role = await db.Roles.FirstAsync(r => r.Type == RoleType.Analyst);
        var user = new User { Username = $"rl-{tag}", PasswordHash = "x", FullName = $"Receiver {tag}", RoleId = role.Id, IsActive = true };
        var cause = new CauseOfTesting { Name = $"Routine {tag}", IsActive = true };
        db.AddRange(user, cause, otherLab);
        await db.SaveChangesAsync();
        db.UserOrgMemberships.Add(new UserOrgMembership { UserId = user.Id, DepartmentId = micro.DepartmentId, SectionId = micro.Id });

        var code = $"RL-T-{tag}";
        var foreign = $"RL-F-{tag}";
        db.TestDefinitions.AddRange(
            new TestDefinition { Code = code, DisplayName = $"Count {tag}", SectionId = micro.Id, IsActive = true, WorkflowType = WorkflowType.CountTest },
            new TestDefinition { Code = foreign, DisplayName = $"Foreign {tag}", SectionId = otherLab.Id, IsActive = true, WorkflowType = WorkflowType.CountTest });

        var waterDepartment = new WaterDepartment { Name = $"Water {tag}", IsActive = true };
        var department = new Department { Name = $"Area {tag}", IsActive = true };
        var machine = new Machine { Name = $"Mixer {tag}", IsActive = true };
        db.AddRange(waterDepartment, department, machine);
        await db.SaveChangesAsync();

        WaterSamplingPoint Point(string label, bool active, string test) => new()
        {
            Code = $"{label}-{tag}", Location = label, IsActive = active, WaterDepartmentId = waterDepartment.Id,
            AssignedTestCodes = [test],
        };
        var point = Point("P1", true, code);
        var second = Point("P2", true, code);
        var inactive = Point("P3", false, code);
        var foreignPoint = Point("P4", true, foreign);
        var room = new Room { Name = $"Room A {tag}", DepartmentId = department.Id, IsActive = true };
        var emptyRoom = new Room { Name = $"Room B {tag}", DepartmentId = department.Id, IsActive = true };
        var part = new MachinePart { Name = $"Nozzle {tag}", MachineId = machine.Id, IsActive = true };
        db.AddRange(point, second, inactive, foreignPoint, room, emptyRoom, part);
        await db.SaveChangesAsync();

        var roomConfig = new RoomTestConfiguration { RoomId = room.Id, TestType = "Settle plate", TestCode = code };
        var partConfig = new MachinePartConfiguration { MachinePartId = part.Id, TestType = "Swab", TestCode = code };
        var foreignConfig = new MachinePartConfiguration { MachinePartId = part.Id, TestType = "Rinse", TestCode = foreign };
        var revision = new MonitoringPlanRevision
        {
            Year = 3000 + Random.Shared.Next(100_000), RevisionNumber = 1, Status = PlanRevisionStatus.Approved,
            EffectiveFrom = new DateOnly(2026, 1, 1), GeneratedAt = DateTime.UtcNow, GeneratedByUserId = user.Id,
        };
        db.AddRange(roomConfig, partConfig, foreignConfig, revision);
        await db.SaveChangesAsync();

        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var occurrence = new MonitoringOccurrence
        {
            CreatedByRevisionId = revision.Id, Category = MonitoringCategory.Water,
            TargetType = MonitoringTargetType.WaterSamplingPoint, WaterSamplingPointId = point.Id, LabSectionId = micro.Id,
            PeriodKey = $"manual-{tag}", FrequencySnapshot = "Manual entry", TargetDate = today,
            WindowStart = today, WindowEnd = today.AddDays(5), OriginalWindowEnd = today.AddDays(5),
            Items = [new MonitoringOccurrenceItem { TestCode = code }],
        };
        db.MonitoringOccurrences.Add(occurrence);
        await db.SaveChangesAsync();

        return new(tag, user.Id, micro.Id, cause.Id, code, waterDepartment.Id, point.Id, second.Id, inactive.Id,
            department.Id, room.Id, roomConfig.Id, machine.Id, partConfig.Id, occurrence.Id);
    }
}
