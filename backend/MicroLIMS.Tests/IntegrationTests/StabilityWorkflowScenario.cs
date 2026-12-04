using MicroLIMS.Application.Services;
using MicroLIMS.Application.Abstractions.Pdf;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Application.Services.Stability;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Persistence.DbContext;
using MicroLIMS.Shared.Constants;
using MicroLIMS.Tests.Fixtures;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace MicroLIMS.Tests.IntegrationTests;

internal sealed class StabilityTestServices
{
    public StabilityTestServices(MicroLimsDbContext db, TimeProvider? time = null, IStabilityNotifier? notifier = null,
        IPdfGenerator? pdf = null, IFileStorageService? storage = null)
    {
        time ??= TimeProvider.System;
        Clock = new LabClock(time, TimeZoneInfo.Utc);
        var scope = new UserSectionScopeService(db);
        var access = new StabilityAccess(db, new PermissionService(db), scope);
        Signatures = new ElectronicSignatureService(db, time);
        Protocols = new StabilityProtocolService(db, access, Clock, Signatures, new StabilityProtocolNumbering(db, Clock));
        Amendments = new StabilityAmendmentService(db, access, Protocols, new SpecificationService(db), Signatures, Clock);
        Chambers = new ChamberService(db, access, Clock);
        Placements = new StabilityPlacementService(db, access, Chambers, Protocols, Clock);
        var numbers = new ReferenceNumberGenerator(db, time, Clock);
        Deviations = new StabilityDeviationService(db, access, Chambers, numbers, Clock, notifier ?? new IgnoreNotifications());
        Pulls = new StabilityPullService(db, access, Chambers, Placements, new ProductWorkflowEngine(db, numbers, time),
            Signatures, Clock, scope, Deviations);
        Reminders = new StabilityReminders(db, access, scope, Clock);
        MyTasks = new MyTasksService(db, scope, time, Reminders);
        Results = new StabilityResultsService(db, access, new DataExportAuditService(db, time));
        Reports = new StabilityReportService(db, access, Protocols, Placements, Results, Signatures, Clock,
            pdf ?? new MicroLIMS.Infrastructure.Pdf.PdfGenerator());
        Attachments = new StabilityReportAttachments(db, access,
            storage ?? new UnusedFileStorage(), Clock);
    }

    public LabClock Clock { get; }
    public ElectronicSignatureService Signatures { get; }
    public StabilityProtocolService Protocols { get; }
    public StabilityAmendmentService Amendments { get; }
    public ChamberService Chambers { get; }
    public StabilityPlacementService Placements { get; }
    public StabilityPullService Pulls { get; }
    public StabilityDeviationService Deviations { get; }
    public StabilityReminders Reminders { get; }
    public MyTasksService MyTasks { get; }
    public StabilityResultsService Results { get; }
    public StabilityReportService Reports { get; }
    public StabilityReportAttachments Attachments { get; }

    private sealed class IgnoreNotifications : IStabilityNotifier
    {
        public Task NotifyAsync(int deviationId, CancellationToken ct = default) => Task.CompletedTask;
    }

    // Accepts staged uploads (an upload stores the object before its version check) and keeps nothing.
    private sealed class UnusedFileStorage : IFileStorageService
    {
        public Task<string> SaveAsync(string fileName, byte[] content) => Task.FromResult(fileName);
        public Task<byte[]> ReadAsync(string path) => throw new NotSupportedException();
    }
}

internal sealed class StabilityWorkflowScenario(PostgresTestFixture fixture)
{
    public const string Password = ActionGuardScenarios.Password;
    public static readonly DateTimeOffset When = new(2036, 9, 8, 10, 0, 0, TimeSpan.Zero);
    public static readonly DateOnly Today = DateOnly.FromDateTime(When.UtcDateTime);
    private readonly ActionGuardScenarios _seed = new(fixture);
    public sealed class FixedTime(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }

    public sealed record World(DocumentSection Section, User Head, User Analyst, User Approver, Item Item,
        string TestCode, string ExtraCode, int StorageId, int OtherStorageId, Equipment Chamber, Equipment SecondChamber,
        Equipment NonChamber, int RoutineSpecId, int StageSpecId);

    public async Task<World> SeedAsync(bool stageSpecific = false, bool expired = false)
    {
        var section = await _seed.SectionAsync();
        var head = await _seed.UserAsync(RoleType.SectionHead, [PermissionConstants.StabilityView, PermissionConstants.StabilityManage,
            PermissionConstants.StabilityPull, PermissionConstants.OosManage, ..ActionGuardScenarios.HeadCodes], section);
        var analyst = await _seed.UserAsync(RoleType.Analyst, [PermissionConstants.StabilityPull, PermissionConstants.StabilityView,
            ..ActionGuardScenarios.AnalystCodes], section);
        var approver = await _seed.UserAsync(RoleType.RdManager, [PermissionConstants.StabilityView, PermissionConstants.StabilityApprove,
            PermissionConstants.SectionsViewAll], section);
        await using var arrange = fixture.CreateDbContext();
        var suffix = Guid.NewGuid().ToString("N")[..10];
        var code = $"D3-{suffix}";
        var extraCode = $"EX-{suffix}";
        var item = new Item
        {
            Code = code, Name = $"Stability product {suffix}", Category = SampleCategory.FinishedProduct, IsActive = true,
            AssignedTests = [new SampleTest { TestCode = code, DisplayName = code }, new SampleTest { TestCode = extraCode, DisplayName = extraCode }]
        };
        var chamber = Chamber($"A-{suffix}", EquipmentType.StabilityChamber, expired ? When.UtcDateTime.AddDays(-1) : null);
        var second = Chamber($"B-{suffix}", EquipmentType.StabilityChamber);
        var wrongType = Chamber($"C-{suffix}", EquipmentType.Incubator);
        arrange.AddRange(item, chamber, second, wrongType);
        arrange.TestDefinitions.AddRange(Test(code), Test(extraCode));
        await arrange.SaveChangesAsync();

        var routine = Limit(code, 10m);
        arrange.Specifications.Add(routine);
        var stage = stageSpecific ? Limit(code, 5m) : Limit(extraCode, 5m);
        if (stageSpecific)
        {
            stage.ProductionStageRole = ProductionStageRole.Stability;
            stage.Stages.Add(new SpecificationStage { StageNumber = 1, StageLabel = "First tier", AcceptanceCriteriaText = "Copy this stage" });
        }
        arrange.Specifications.Add(stage);
        await arrange.SaveChangesAsync();
        var storage = await arrange.StorageConditions.AsNoTracking().Where(s => s.Code == "25-60").Select(s => s.Id).SingleAsync();
        var otherStorage = await arrange.StorageConditions.AsNoTracking().Where(s => s.Code == "40-75").Select(s => s.Id).SingleAsync();
        return new(section, head, analyst, approver, item, code, extraCode, storage, otherStorage, chamber, second, wrongType, routine.Id, stage.Id);

        TestDefinition Test(string testCode) => new()
        {
            Code = testCode, DisplayName = testCode, SectionId = section.Id, IsActive = true, WorkflowType = WorkflowType.Measurement,
            EquationType = EquationType.Measurement, ReplicateCount = 1, EvaluationBasis = MeasurementEvaluationBasis.Mean
        };
        Equipment Chamber(string equipmentCode, EquipmentType type, DateTime? due = null) => new()
        {
            Name = equipmentCode, Code = equipmentCode, Type = type, SectionId = section.Id, CalibrationDueDate = due
        };
        Specification Limit(string testCode, decimal max) => new()
        {
            ItemId = item.Id, TestCode = testCode, ParameterName = "Value", Unit = "mg", LimitType = LimitType.NotMoreThan,
            UpperLimit = max, SpecLimit = $"NMT {max}"
        };
    }

    public StabilityTimePointDraft Point(World world, int months) => new(months, 0, 2, 2, [world.TestCode]);

    public Task<StabilityProtocolResponse> CreateAsync(World world) => ActAsync(null, services => services.Protocols.CreateAsync(
        new("Stability protocol", world.Item.Id, world.Section.Id, StabilityStudyType.LongTerm, "Study approved product"), world.Head.Id));

    public Task<StabilityProtocolResponse> DraftAsync(World world, StabilityProtocolResponse protocol, params int[] months) =>
        ActAsync(protocol.Version, services => services.Protocols.SaveDraftAsync(protocol.Id,
            new([new("B-" + world.Item.Code, Today.AddMonths(-1), Today.AddYears(2), "100", "Blister")],
                [new(world.StorageId, "Blister", "Upright", 1, months.Select(m => Point(world, m)).ToList())]), world.Head.Id));

    public Task<StabilityProtocolResponse> AuthorAsync(World world, StabilityProtocolResponse protocol) =>
        ActAsync(protocol.Version, services => services.Protocols.AuthorAsync(protocol.Id, Password, world.Head.Id));

    public Task<StabilityProtocolResponse> ApproveAsync(World world, StabilityProtocolResponse protocol) =>
        ActAsync(protocol.Version, services => services.Protocols.ApproveAsync(protocol.Id, Password, world.Approver.Id));

    public async Task<StabilityProtocolDetail> ApprovedAsync(World world, params int[] months)
    {
        var created = await CreateAsync(world);
        var draft = await DraftAsync(world, created, months);
        var authored = await AuthorAsync(world, draft);
        var approved = await ApproveAsync(world, authored);
        return await ActAsync(null, services => services.Protocols.GetAsync(approved.Id, world.Head.Id));
    }

    public Task<ChamberAssignmentResponse> AssignAsync(World world, Equipment chamber, int? condition = null,
        DateTimeOffset? when = null, uint? version = null) =>
        ActAsync(version ?? chamber.Version, services => services.Chambers.AssignAsync(chamber.Id, new(condition ?? world.StorageId), world.Head.Id),
            when ?? When.AddMonths(-2));

    public PlaceStabilityRequest Placement(World world, StabilityProtocolDetail protocol, int units,
        Equipment? chamber = null, DateOnly? date = null) =>
        new(Assert.Single(protocol.Batches).Id, Assert.Single(protocol.Conditions).Id, (chamber ?? world.Chamber).Id, units, date ?? Today);

    public Task<StabilityPlacementResponse> PlaceAsync(World world, StabilityProtocolDetail protocol, int units, DateOnly? date = null) =>
        ActAsync(protocol.Protocol.Version, services =>
            services.Placements.PlaceAsync(protocol.Protocol.Id, Placement(world, protocol, units, date: date), world.Analyst.Id));

    public async Task<StabilityPull[]> PullsAsync(int placement)
    {
        await using var read = fixture.CreateDbContext();
        return await read.StabilityPulls.AsNoTracking().Where(p => p.PlacementId == placement).OrderBy(p => p.TargetDate).ToArrayAsync();
    }

    public async Task<T> ActAsync<T>(uint? version, Func<StabilityTestServices, Task<T>> action, DateTimeOffset? at = null)
    {
        var time = new FixedTime(at ?? When);
        await using var act = fixture.CreateDbContext(time);
        act.ExpectedVersion = version;
        return await action(new StabilityTestServices(act, time));
    }

    public async Task<StabilityAmendmentResponse> AuthorChangeAsync(World world, StabilityProtocolDetail protocol, AmendmentChange change)
    {
        var draft = await ActAsync(null, s => s.Amendments.CreateAmendmentAsync(protocol.Protocol.Id, new("Change future study work"), world.Head.Id));
        var saved = await ActAsync(draft.Version, s => s.Amendments.SaveAmendmentAsync(draft.Id, change, world.Head.Id));
        return await ActAsync(saved.Version, s => s.Amendments.AuthorAmendmentAsync(saved.Id, Password, world.Head.Id));
    }

    public static async Task<AuditLog> AuditAsync(MicroLimsDbContext check, string entity, int id, int actor, string action)
    {
        var log = await check.AuditLogs.AsNoTracking().Where(a => a.EntityName == entity && a.EntityId == id.ToString()
                && a.UserId == actor && a.Action == action).OrderByDescending(a => a.Id).FirstAsync();
        Assert.NotNull(log.NewValue);
        if (action == "Update") Assert.NotNull(log.PreviousValue);
        else Assert.Null(log.PreviousValue);
        return log;
    }
}
