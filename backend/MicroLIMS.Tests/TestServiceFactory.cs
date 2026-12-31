using MicroLIMS.Application.Services.Competency;
using MicroLIMS.Application.Services.Oos;
using MicroLIMS.Application.Services.InstrumentImport;
using Microsoft.Extensions.Logging;
using MicroLIMS.Persistence.Helpers;
using Microsoft.Extensions.Logging.Abstractions;
using MicroLIMS.Application.Interfaces;
using MicroLIMS.Application.Services;
using MicroLIMS.Application.Services.Kpi;
using MicroLIMS.Application.Workflows;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;
using MicroLIMS.Infrastructure.Pdf;
using MicroLIMS.Application.Abstractions.Pdf;
using MicroLIMS.Infrastructure.Storage;
using MicroLIMS.Application.Abstractions.Storage;
using MicroLIMS.Persistence.DbContext;

namespace MicroLIMS.Tests;

// Keeps archived files in memory so tests never touch the filesystem.
public class InMemoryFileStorageService : IFileStorageService
{
    public Dictionary<string, byte[]> Files { get; } = new();

    public Task<string> SaveAsync(string fileName, byte[] content)
    {
        Files[fileName] = content;
        return Task.FromResult(fileName);
    }

    // Mirrors the real implementations: a missing key is a
    // StoredFileNotFoundException, not a dictionary KeyNotFoundException.
    public Task<byte[]> ReadAsync(string path) =>
        Files.TryGetValue(path, out var content)
            ? Task.FromResult(content)
            : Task.FromException<byte[]>(new StoredFileNotFoundException(path));
}

public class NoOpEmailSender : MicroLIMS.Application.Abstractions.Email.IEmailSender
{
    public Task SendAsync(string to, string subject, string body) => Task.CompletedTask;
}

public class SpyEmailSender : MicroLIMS.Application.Abstractions.Email.IEmailSender
{
    public List<(string To, string Subject, string Body)> Sent { get; } = new();

    public Task SendAsync(string to, string subject, string body)
    {
        Sent.Add((to, subject, body));
        return Task.CompletedTask;
    }
}

// Builds the real service graph for tests. Centralised so adding a
// dependency to a service does not mean editing every test file that
// constructs it.
public static class TestServiceFactory
{
    public static DashboardNotificationService DashboardNotification(
        MicroLimsDbContext db,
        TimeProvider? time = null) =>
        new(db, time);

    public static MicroLIMS.Application.Services.Notifications.EscalationService Escalation(
        MicroLimsDbContext db,
        TimeProvider? time = null,
        Microsoft.Extensions.Configuration.IConfiguration? config = null)
    {
        var effectiveTime = time ?? TimeProvider.System;
        var clock = new LabClock(effectiveTime, LabClock.ResolveTimeZone(config?["Lab:TimeZoneId"] ?? "Africa/Cairo"));
        var publisher = new MicroLIMS.Application.Services.Notifications.NotificationPublisher(db, effectiveTime, config, clock);
        var recipients = new MicroLIMS.Application.Services.Notifications.NotificationRecipients(db, new SegregationOfDutiesGuard(db));
        var permissions = new PermissionService(db);
        var scope = new UserSectionScopeService(db);
        return new MicroLIMS.Application.Services.Notifications.EscalationService(db, publisher, recipients, permissions, scope, clock, effectiveTime);
    }

    public static MicroLIMS.Application.Services.Notifications.NotificationScheduler NotificationScheduler(
        MicroLimsDbContext db,
        TimeProvider? time = null,
        MicroLIMS.Application.Interfaces.ISystemSettingsReader? settings = null,
        Microsoft.Extensions.Configuration.IConfiguration? config = null,
        MicroLIMS.Application.Services.Monitoring.MonitoringReminderService? monitoring = null)
    {
        var effectiveTime = time ?? TimeProvider.System;
        var clock = new LabClock(effectiveTime, LabClock.ResolveTimeZone(config?["Lab:TimeZoneId"] ?? "Africa/Cairo"));
        var publisher = new MicroLIMS.Application.Services.Notifications.NotificationPublisher(db, effectiveTime, config, clock);
        var recipients = new MicroLIMS.Application.Services.Notifications.NotificationRecipients(db, new SegregationOfDutiesGuard(db));
        var permissions = new PermissionService(db);
        var scope = new UserSectionScopeService(db);
        var escalation = new MicroLIMS.Application.Services.Notifications.EscalationService(db, publisher, recipients, permissions, scope, clock, effectiveTime);
        return new MicroLIMS.Application.Services.Notifications.NotificationScheduler(db, publisher, recipients, clock, settings, config, monitoring, escalation);
    }
    public static ReviewGateService ReviewGate(MicroLimsDbContext db) =>
        new(db, new ElectronicSignatureService(db));

    public static KpiSettingsService KpiSettings(MicroLimsDbContext db, TimeProvider? time = null) =>
        new(db, new UserSectionScopeService(db),
            new AuditEventService(db, new MicroLIMS.Persistence.Helpers.DatabaseSequenceHelper(db)), time);

    public static AnalystAvailabilityService AnalystAvailability(MicroLimsDbContext db, TimeProvider? time = null) =>
        new(db, new UserSectionScopeService(db),
            new AuditEventService(db, new MicroLIMS.Persistence.Helpers.DatabaseSequenceHelper(db)), time);

    public static AnalystWorkloadService AnalystWorkload(MicroLimsDbContext db, TimeProvider? time = null) =>
        new(db, WorkflowProfile(db, time), new UserSectionScopeService(db), time);

    public static PreparationMaterialService PreparationMaterial(MicroLimsDbContext db, TimeProvider? time = null, IUserSectionScopeService? scope = null) =>
        new(db, scope ?? new UserSectionScopeService(db), time);

    public static SamplePreparationService SamplePreparation(MicroLimsDbContext db, TimeProvider? time = null) =>
        new(db, new PreparationParameterValidator(), new ElectronicSignatureService(db), new UserSectionScopeService(db), PreparationMaterial(db, time), Competency(db), SopCapture(db, time), time);

    public static ItemPreparationConfigurationService ItemPreparationConfiguration(MicroLimsDbContext db) =>
        new(db, new PreparationParameterValidator(), PreparationMaterial(db));

    public static MicroLIMS.Application.Services.SignatureRequests.SignatureRequestService SignatureRequests(
        MicroLimsDbContext db, TimeProvider? time = null, ILabClock? monitoringClock = null)
    {
        var effectiveTime = time ?? TimeProvider.System;
        var sigs = new ElectronicSignatureService(db, effectiveTime);
        var perms = new PermissionService(db);
        var scope = new UserSectionScopeService(db);
        var audit = new AuditEventService(db, new MicroLIMS.Persistence.Helpers.DatabaseSequenceHelper(db), effectiveTime);
        var holds = new MicroLIMS.Application.Services.SignatureRequests.SignatureRequestOutboxHoldService(db);
        var clock = monitoringClock ?? (time is null ? LabClock.Default : new LabClock(time, LabClock.Default.LabTimeZone));
        MicroLIMS.Application.Services.SignatureRequests.ISignatureRequestHandler[] handlers =
        [
            new MicroLIMS.Application.Services.SignatureRequests.SampleVoidSignatureRequestHandler(db, perms, scope, audit, effectiveTime),
            new MicroLIMS.Application.Services.SignatureRequests.SampleCustomerChangeSignatureRequestHandler(db, perms, scope),
            new MicroLIMS.Application.Services.SignatureRequests.SampleAddLaboratorySignatureRequestHandler(db, perms),
            new MicroLIMS.Application.Services.SignatureRequests.IdentificationReplacementSignatureRequestHandler(db, perms, scope, effectiveTime),
            new MicroLIMS.Application.Services.SignatureRequests.MonitoringWindowChangeSignatureRequestHandler(db, perms, clock),
            new MicroLIMS.Application.Services.SignatureRequests.MonitoringDeviationCloseSignatureRequestHandler(db, perms,
                new MicroLIMS.Application.Services.Monitoring.OccurrenceStatusService(db, clock), clock)
        ];
        return new(db, sigs, perms, scope, audit, holds, handlers, effectiveTime);
    }

    public static SampleCorrectionService SampleCorrection(MicroLimsDbContext db) =>
        new(db, new ElectronicSignatureService(db),
            new AuditEventService(db, new MicroLIMS.Persistence.Helpers.DatabaseSequenceHelper(db)),
            signatureRequests: SignatureRequests(db));

    public static RecordArchiveService Archive(MicroLimsDbContext db, IFileStorageService? storage = null) =>
        new(db, new PdfGenerator(), storage ?? new InMemoryFileStorageService(), NullLogger<RecordArchiveService>.Instance);

    public static SampleSummaryService SampleSummary(MicroLimsDbContext db, TimeProvider? time = null) =>
        new(db, new PdfGenerator(), new MicroLIMS.Infrastructure.Word.WordGenerator(), ReviewGate(db), new OosGate(db, new OosOpeningRule(db)), time);

    public static SampleTrackingService SampleTracking(MicroLimsDbContext db) => new(db);

    public static MediaSummaryService MediaSummary(MicroLimsDbContext db) =>
        new(db, new PdfGenerator(), new MicroLIMS.Infrastructure.Word.WordGenerator(), ReviewGate(db));

    public static CryovialSummaryService CryovialSummary(MicroLimsDbContext db) =>
        new(db, new PdfGenerator(), new MicroLIMS.Infrastructure.Word.WordGenerator(), ReviewGate(db));

    public static SampleReviewService SampleReview(MicroLimsDbContext db, TimeProvider? time = null,
        MicroLIMS.Application.Services.ReviewExceptions.IReviewExceptionService? reviewExceptions = null) =>
        new(db, new SegregationOfDutiesGuard(db), ReviewGate(db), new UserSectionScopeService(db),
            new AuditEventService(db, new MicroLIMS.Persistence.Helpers.DatabaseSequenceHelper(db)),
            OosInvestigation(db, time),
            time,
            retainedSamples: RetainedSample(db, time),
            reviewExceptions: reviewExceptions);

    // The reviewer's "Seen" ticks over the real exception service with every source (real classes, same DbContext).
    internal static MicroLIMS.Application.Services.ReviewExceptions.ReviewExceptionTickService ReviewExceptionTicks(
        MicroLimsDbContext db, TimeProvider? time = null)
    {
        var labClock = time is null ? LabClock.Default : new LabClock(time, LabClock.Default.LabTimeZone);
        var scope = new UserSectionScopeService(db);
        var exceptions = new MicroLIMS.Application.Services.ReviewExceptions.ReviewExceptionService(db, scope,
            new MicroLIMS.Application.Services.ReviewExceptions.IReviewExceptionSource[]
            {
                new MicroLIMS.Application.Services.ReviewExceptions.ValuesSource(db),
                new MicroLIMS.Application.Services.ReviewExceptions.IncubationSource(db),
                new MicroLIMS.Application.Services.ReviewExceptions.MaterialsEquipmentSource(db, labClock),
                new MicroLIMS.Application.Services.ReviewExceptions.ResultsHistorySource(db)
            });
        return new(db, SampleReview(db, time), exceptions, scope, time ?? TimeProvider.System);
    }

    public static MicroLIMS.Application.Services.Retention.StorageLocationService StorageLocation(
        MicroLimsDbContext db,
        TimeProvider? time = null) =>
        new(db, new UserSectionScopeService(db),
            new AuditEventService(db, new MicroLIMS.Persistence.Helpers.DatabaseSequenceHelper(db)),
            time);

    public static MicroLIMS.Application.Services.Retention.RetainedSampleService RetainedSample(
        MicroLimsDbContext db,
        TimeProvider? time = null) =>
        new(db, new UserSectionScopeService(db),
            time is null ? LabClock.Default : new LabClock(time, LabClock.Default.LabTimeZone),
            new AuditEventService(db, new MicroLIMS.Persistence.Helpers.DatabaseSequenceHelper(db)),
            time);

    public static MicroLIMS.Application.Services.Retention.CustodyService Custody(
        MicroLimsDbContext db,
        TimeProvider? time = null,
        MicroLIMS.Application.Interfaces.ISystemSettingsReader? settings = null)
    {
        var clock = time is null ? LabClock.Default : new LabClock(time, LabClock.Default.LabTimeZone);
        var scope = new UserSectionScopeService(db);
        var audit = new AuditEventService(db, new MicroLIMS.Persistence.Helpers.DatabaseSequenceHelper(db));
        var register = new MicroLIMS.Application.Services.Retention.RetainedSampleService(db, scope, clock, audit, time);
        var scanResolve = new MicroLIMS.Application.Labels.ScanResolveService(
            new MicroLIMS.Application.Labels.LabelDataSource(db, scope, clock));
        return new(db, scope, register, scanResolve, settings, audit, time);
    }

    public static OosInvestigationService OosInvestigation(MicroLimsDbContext db, TimeProvider? time = null, int? actor = null)
    {
        if (actor.HasValue)
            db.CurrentUserId = actor;
        return new(db, new OosOpeningRule(db), new ReferenceNumberGenerator(db, time),
            time ?? TimeProvider.System, time is null ? LabClock.Default : new LabClock(time, LabClock.Default.LabTimeZone),
            new UserSectionScopeService(db), new PermissionService(db), new SegregationOfDutiesGuard(db), new ElectronicSignatureService(db, time));
    }

    public static ResultProjectionService ResultProjection(MicroLimsDbContext db) =>
        new(db, NullLogger<ResultProjectionService>.Instance);

    public static ICompetencyGuard Competency(MicroLimsDbContext db, ILabClock? clock = null) =>
        new CompetencyGuard(db, clock ?? LabClock.Default, new ItemSopResolver(db));

    public static ISopRevisionCapture SopCapture(MicroLimsDbContext db, TimeProvider? time = null) =>
        new SopRevisionCapture(db, new ItemSopResolver(db), time ?? TimeProvider.System);

    public static PathogenSessionService PathogenSession(MicroLimsDbContext db, TimeProvider? timeProvider = null) =>
        new(db, Competency(db), SopCapture(db, timeProvider), new UserSectionScopeService(db), timeProvider: timeProvider);

    public static TestWorkflowEngine TestWorkflow(MicroLimsDbContext db, IElectronicSignatureService? signatures = null, IUserSectionScopeService? scope = null, ILabClock? clock = null, ICompetencyGuard? competency = null, ISopRevisionCapture? sopCapture = null)
    {
        var engine = new TestWorkflowEngine(db, SampleReview(db), ResultProjection(db), IncubatorEligibility(db), AppearanceSnapshot(db),
            new SegregationOfDutiesGuard(db), ReviewGate(db), competency ?? Competency(db, clock), sopCapture ?? SopCapture(db),
            signatures ?? new ElectronicSignatureService(db), scope ?? new UserSectionScopeService(db),
            clock ?? LabClock.Default);
        EngineDatabases.AddOrUpdate(engine, db);
        return engine;
    }

    // The database an engine from TestWorkflow() was built over, for test
    // helpers that only receive the engine but need to adjust a record it
    // returned a response for (e.g. back-dating an incubation).
    private static readonly System.Runtime.CompilerServices.ConditionalWeakTable<object, MicroLimsDbContext> EngineDatabases = new();

    public static MicroLimsDbContext DatabaseOf(object engine) =>
        EngineDatabases.TryGetValue(engine, out var db) ? db : throw new InvalidOperationException("Engine was not built by TestServiceFactory.TestWorkflow.");

    public static SpecificationService Specification(MicroLimsDbContext db) => new(db);

    public static MicroLIMS.Application.Services.MasterData.TestDefinitionMasterDataService TestDefinitionMaster(
        MicroLimsDbContext db, IUserSectionScopeService? scope = null, IAuditEventService? audit = null) =>
        new(db, scope ?? new UserSectionScopeService(db),
            audit ?? new AuditEventService(db, new MicroLIMS.Persistence.Helpers.DatabaseSequenceHelper(db)));

    public static SampleApprovalService SampleApproval(MicroLimsDbContext db, IFileStorageService? storage = null) =>
        new(db, ReviewGate(db), SampleSummary(db), Archive(db, storage), ResultProjection(db), new ReferenceNumberGenerator(db), new UserSectionScopeService(db), new SegregationOfDutiesGuard(db), new TestOrderOutcomeService(db), new OosGate(db, new OosOpeningRule(db)));

    public static SectionClosureService SectionClosure(MicroLimsDbContext db) =>
        new(db, ReviewGate(db), new UserSectionScopeService(db), SampleApproval(db));

    public static AddLaboratoryService AddLaboratory(MicroLimsDbContext db, TimeProvider? time = null) =>
        new(db, new ReviewGateService(db, new ElectronicSignatureService(db, time)), SignatureRequests(db, time));

    public static SampleTestSelectionService SampleTestSelection(MicroLimsDbContext db) =>
        new(db, new ElectronicSignatureService(db),
            new AuditEventService(db, new MicroLIMS.Persistence.Helpers.DatabaseSequenceHelper(db)),
            new UserSectionScopeService(db));

    public static NotApplicableTestService NotApplicableTest(MicroLimsDbContext db, TimeProvider? time = null) =>
        new(db, new ElectronicSignatureService(db),
            new AuditEventService(db, new MicroLIMS.Persistence.Helpers.DatabaseSequenceHelper(db)), time);

    public static MediaReleaseService MediaRelease(MicroLimsDbContext db, IFileStorageService? storage = null) =>
        new(db, new SegregationOfDutiesGuard(db), ReviewGate(db), MediaSummary(db), Archive(db, storage));

    public static CryovialService Cryovial(MicroLimsDbContext db, IFileStorageService? storage = null) =>
        new(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), new SegregationOfDutiesGuard(db), ReviewGate(db),
            CryovialSummary(db), Archive(db, storage));

    public static MediaPreparationService MediaPreparation(MicroLimsDbContext db) =>
        new(db, new MaterialService(db, new UserSectionScopeService(db), new DatabaseSequenceHelper(db)), ReviewGate(db));

    public static MediaStorageService MediaStorage(MicroLimsDbContext db) =>
        new(db, ReviewGate(db));

    public static IncubatorEligibilityService IncubatorEligibility(MicroLimsDbContext db) => new(db);

    public static MediaAppearanceSnapshotService AppearanceSnapshot(MicroLimsDbContext db) =>
        new(db, NullLogger<MediaAppearanceSnapshotService>.Instance);

    public static KpiService Kpi(MicroLimsDbContext db) => new(db);

    public static DashboardService Dashboard(MicroLimsDbContext db) => new(db, Kpi(db));

    public static KpiRegistry BuildKpiRegistry(MicroLimsDbContext db, TimeProvider? time = null)
    {
        var profiles = WorkflowProfile(db, time);
        return new KpiRegistry(new IKpi[]
        {
            new SampleTatKpi(db), new OnTimeAllStagesKpi(db, profiles), new RightFirstTimeKpi(db, profiles),
            new RetestRateKpi(db), new OosRateKpi(db), new WipBacklogKpi(db), new IncubationReadsOnTimeKpi(db),
            new EmExcursionRateKpi(db), new StageTatKpi(db), new BacklogAgingKpi(db, profiles), new ReturnsByTestKpi(db)
        });
    }

    public static KpiDashboardService KpiDashboard(MicroLimsDbContext db, TimeProvider? time = null, IUserSectionScopeService? scope = null) =>
        new(db, BuildKpiRegistry(db, time), scope ?? new UserSectionScopeService(db), time);

    public static MyTasksService MyTasks(MicroLimsDbContext db) => new(db, new UserSectionScopeService(db));

    public static TestingWorkspaceService TestingWorkspace(MicroLimsDbContext db, IUserSectionScopeService? scope = null) =>
        new(db, scope ?? new UserSectionScopeService(db));

    public static GroupedTestActionService GroupedTestAction(MicroLimsDbContext db) =>
        new(db, TestWorkflow(db), IncubatorEligibility(db));

    public static DiscussionService Discussion(MicroLimsDbContext db, IFileStorageService? storage = null) =>
        new(db, storage ?? new InMemoryFileStorageService(), NullLogger<DiscussionService>.Instance);

    public static MessageService Message(MicroLimsDbContext db) =>
        new(db, NullLogger<MessageService>.Instance);

    public static MediaProductService MediaProduct(MicroLimsDbContext db) =>
        new(db, new ElectronicSignatureService(db),
            new AuditEventService(db, new MicroLIMS.Persistence.Helpers.DatabaseSequenceHelper(db)));

    public static WorkflowProfileService WorkflowProfile(MicroLimsDbContext db, TimeProvider? time = null) =>
        new(db, new ElectronicSignatureService(db),
            new AuditEventService(db, new MicroLIMS.Persistence.Helpers.DatabaseSequenceHelper(db)), time);

    public static MediaIncubationConditionService MediaIncubationCondition(MicroLimsDbContext db) => new(db);

    public static MaterialService Material(MicroLimsDbContext db, IUserSectionScopeService? scope = null) =>
        new(db, scope ?? new UserSectionScopeService(db), new MicroLIMS.Persistence.Helpers.DatabaseSequenceHelper(db));

    public static WorkingStandardService WorkingStandard(
        MicroLimsDbContext db,
        IUserSectionScopeService? scope = null,
        IElectronicSignatureService? signatures = null,
        IFileStorageService? storage = null,
        ILabClock? clock = null) =>
        new(db,
            scope ?? new UserSectionScopeService(db),
            signatures ?? new ElectronicSignatureService(db),
            storage ?? new InMemoryFileStorageService(),
            new MicroLIMS.Persistence.Helpers.DatabaseSequenceHelper(db),
            clock);

    public static MaterialMasterService MaterialMaster(MicroLimsDbContext db) =>
        new(db, new UserSectionScopeService(db), new ElectronicSignatureService(db),
            new AuditEventService(db, new MicroLIMS.Persistence.Helpers.DatabaseSequenceHelper(db)));

    public static ReferenceOrganismService ReferenceOrganism(MicroLimsDbContext db) =>
        new(db, new UserSectionScopeService(db), new ElectronicSignatureService(db),
            new AuditEventService(db, new MicroLIMS.Persistence.Helpers.DatabaseSequenceHelper(db)));

    public static MaterialCategoryService MaterialCategory(MicroLimsDbContext db, IElectronicSignatureService? signatures = null) =>
        new(db, signatures ?? new ElectronicSignatureService(db),
            new AuditEventService(db, new MicroLIMS.Persistence.Helpers.DatabaseSequenceHelper(db)));

    public static MaterialReleaseService MaterialRelease(MicroLimsDbContext db) =>
        new(db, new UserSectionScopeService(db), new SegregationOfDutiesGuard(db), ReviewGate(db));

    public static SolutionPreparationReleaseService SolutionPreparationRelease(MicroLimsDbContext db, ILabClock? clock = null) =>
        new(db, new UserSectionScopeService(db), new SegregationOfDutiesGuard(db), ReviewGate(db), clock);

    public static SolutionMasterService SolutionMaster(MicroLimsDbContext db) =>
        new(db, new UserSectionScopeService(db),
            new AuditEventService(db, new MicroLIMS.Persistence.Helpers.DatabaseSequenceHelper(db)));

    public static HplcMethodService HplcMethod(MicroLimsDbContext db) =>
        new(db, new UserSectionScopeService(db),
            new AuditEventService(db, new MicroLIMS.Persistence.Helpers.DatabaseSequenceHelper(db)));

    public static SolutionPreparationService SolutionPreparation(
        MicroLimsDbContext db,
        IUserSectionScopeService? scope = null,
        MaterialService? materials = null,
        IElectronicSignatureService? signatures = null,
        ILabClock? clock = null) =>
        new(db,
            scope ?? new UserSectionScopeService(db),
            materials ?? new MaterialService(db, scope ?? new UserSectionScopeService(db), new DatabaseSequenceHelper(db)),
            signatures ?? new ElectronicSignatureService(db),
            clock);

    public static TitrantStandardizationService TitrantStandardization(
        MicroLimsDbContext db,
        IUserSectionScopeService? scope = null,
        IElectronicSignatureService? signatures = null,
        ILabClock? clock = null) =>
        new(db,
            scope ?? new UserSectionScopeService(db),
            signatures ?? new ElectronicSignatureService(db),
            clock);

    public static HplcRunService HplcRun(
        MicroLimsDbContext db,
        IUserSectionScopeService? scope = null,
        IElectronicSignatureService? signatures = null,
        IFileStorageService? storage = null,
        ILabClock? clock = null) =>
        new(db,
            scope ?? new UserSectionScopeService(db),
            signatures ?? new ElectronicSignatureService(db),
            storage ?? new InMemoryFileStorageService(),
            clock);

    public static IcpRunService IcpRun(
        MicroLimsDbContext db,
        IUserSectionScopeService? scope = null,
        IElectronicSignatureService? signatures = null,
        IFileStorageService? storage = null,
        ILabClock? clock = null,
        IReportTextReader? reportReader = null) =>
        new(db,
            scope ?? new UserSectionScopeService(db),
            signatures ?? new ElectronicSignatureService(db),
            storage ?? new InMemoryFileStorageService(),
            clock,
            reportReader);

    // Finished Product receipts and corrections require a known production
    // stage (by name, case-insensitive) - fixtures seed the one they use.
    public static ProductionStage EnsureProductionStage(MicroLimsDbContext db, string name = "F.P")
    {
        var stage = db.ProductionStages.FirstOrDefault(p => p.Name == name);
        if (stage == null)
        {
            stage = new ProductionStage { Name = name, Role = ProductionStageRole.Finished };
            db.ProductionStages.Add(stage);
            db.SaveChanges();
        }
        return stage;
    }

    public static DocumentSection EnsureMicroSection(MicroLimsDbContext db)
    {
        var dept = db.DocumentDepartments.FirstOrDefault(d => d.Code == "QC");
        if (dept == null)
        {
            dept = new DocumentDepartment { Name = "Quality Control", Code = "QC", IsActive = true };
            db.DocumentDepartments.Add(dept);
            db.SaveChanges();
        }

        var section = db.DocumentSections.FirstOrDefault(s => s.Code == "MICRO");
        if (section == null)
        {
            section = new DocumentSection { Name = "Microbiology Laboratory", Code = "MICRO", DepartmentId = dept.Id, IsActive = true };
            db.DocumentSections.Add(section);
            db.SaveChanges();
        }

        return section;
    }

    public static UserOrgMembership AssignUserToMicroSection(MicroLimsDbContext db, int userId)
    {
        var section = EnsureMicroSection(db);
        var membership = db.UserOrgMemberships.FirstOrDefault(m => m.UserId == userId && (m.SectionId == section.Id || (m.DepartmentId == section.DepartmentId && m.SectionId == null)));
        if (membership == null)
        {
            membership = new UserOrgMembership
            {
                UserId = userId,
                DepartmentId = section.DepartmentId,
                SectionId = section.Id
            };
            db.UserOrgMemberships.Add(membership);
            db.SaveChanges();
        }
        return membership;
    }
}

