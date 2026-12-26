using MicroLIMS.Domain.Entities.Retention;
using MicroLIMS.Domain.Entities.Stability;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata;
using Microsoft.Extensions.Logging;
using MicroLIMS.Application.Abstractions.Live;
using MicroLIMS.Application.Abstractions.Persistence;
using MicroLIMS.Domain.Attributes;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Entities.PublicApi;
using MicroLIMS.Domain.Entities.Instruments;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Entities.Quality;
using MicroLIMS.Domain.Entities.Reports;
using MicroLIMS.Persistence.Helpers;
using MicroLIMS.Persistence.Configurations;
using System.Collections.Concurrent;
using System.Reflection;
using System.Text.Json;

namespace MicroLIMS.Persistence.DbContext;

public class MicroLimsDbContext : Microsoft.EntityFrameworkCore.DbContext, IMicroLimsDbContext
{
    // Set by JwtMiddleware from the authenticated token so SaveChanges can
    // stamp the audit trail with who made the change.
    public int? CurrentUserId { get; set; }

    // Set by AuditMiddleware for an instrument agent (AgentKey scheme), which
    // has no user id. Only used when CurrentUserId is null: a user always wins.
    public string? CurrentAgentCode { get; set; }

    // Set by a hosted worker that writes outside any request (e.g. the
    // calibration-overdue job): the audit trail records the System actor and
    // this process name instead of "user 0". Only used when there is no user
    // and no agent code.
    public string? CurrentSystemProcessName { get; set; }
    public uint? ExpectedVersion { get; set; }
    public string? CurrentReason { get; set; }
    private readonly Dictionary<object, string> _nextAuditReasons = new(ReferenceEqualityComparer.Instance);

    public void SetNextAuditReason(object entity, string reason) => _nextAuditReasons[entity] = reason;

    // G88: the void of a sample writes to the sample after it holds Voided in the database (signature, review event,
    // audit event). Only the void opens this scope, for the one sample it voids; every other writer is refused.
    private readonly HashSet<int> _voidScopeSampleIds = new();

    // G88: the void takes the exclusive lock of its sample, as the first statement of its transaction, before the
    // sample row and the test locks. It waits for every writer of the sample that already passed the backstop; a writer
    // that comes later is refused at once (VoidedSampleBackstop). Nothing is locked on a provider without advisory locks.
    public async Task LockSampleForVoidAsync(int sampleId, CancellationToken cancellationToken = default)
    {
        if (!Database.IsNpgsql()) return;
        if (Database.CurrentTransaction is null)
            throw new InvalidOperationException("The void of a sample must run inside its own transaction.");
        await Database.ExecuteSqlInterpolatedAsync(
            $"SELECT pg_advisory_xact_lock({MicroLIMS.Application.Helpers.AdvisoryLockKeys.SampleVoidClass}, {sampleId})", cancellationToken);
    }

    public IDisposable OpenVoidedSampleScope(int sampleId)
    {
        _voidScopeSampleIds.Add(sampleId);
        return new VoidScope(() => _voidScopeSampleIds.Remove(sampleId));
    }

    private sealed class VoidScope(Action close) : IDisposable
    {
        public void Dispose() => close();
    }

    // Set by DraftContextMiddleware; copied to AuditLog.SourceContext for the
    // rows the automatic capture builds. Never changes the audit timestamp.
    public string? CurrentSourceContext { get; set; }

    // Stamps every audit row (CLAUDE.md Rule 3.3.2 / 5.6): the application's
    // injected TimeProvider, never the static system clock, so audit time and
    // every time-dependent rule share one clock that tests can control.
    private readonly TimeProvider _clock = TimeProvider.System;
    private readonly ILiveSignalPublisher? _signalPublisher;
    private readonly ILogger<MicroLimsDbContext>? _logger;
    private readonly object _signalsLock = new();
    private readonly List<LiveSignal> _pendingSignals = new();
    private readonly HashSet<LiveSignal> _pendingSignalSet = new();
    private static readonly SignalTransactionInterceptor s_signalInterceptor = new();

    public MicroLimsDbContext(DbContextOptions<MicroLimsDbContext> options) : base(options) { }

    // The DI container picks this constructor (TimeProvider is registered as a
    // singleton), so production audit rows use the application clock.
    public MicroLimsDbContext(
        DbContextOptions<MicroLimsDbContext> options,
        TimeProvider clock,
        ILiveSignalPublisher? signalPublisher = null,
        ILogger<MicroLimsDbContext>? logger = null)
        : base(options)
    {
        _clock = clock;
        _signalPublisher = signalPublisher;
        _logger = logger;
    }

    protected override void OnConfiguring(DbContextOptionsBuilder optionsBuilder)
    {
        base.OnConfiguring(optionsBuilder);
        optionsBuilder.AddInterceptors(s_signalInterceptor);
    }

    public DbSet<User> Users => Set<User>();
    public DbSet<Role> Roles => Set<Role>();
    public DbSet<Permission> Permissions => Set<Permission>();
    public DbSet<RolePermission> RolePermissions => Set<RolePermission>();
    public DbSet<LoginHistory> LoginHistories => Set<LoginHistory>();
    public DbSet<RefreshToken> RefreshTokens => Set<RefreshToken>();
    public DbSet<SecurityAuditEvent> SecurityAuditEvents => Set<SecurityAuditEvent>();
    public DbSet<PasswordResetToken> PasswordResetTokens => Set<PasswordResetToken>();
    public DbSet<PasswordHistory> PasswordHistories => Set<PasswordHistory>();
    public DbSet<AdminPasswordRecovery> AdminPasswordRecoveries => Set<AdminPasswordRecovery>();
    public DbSet<UserMfaCredential> UserMfaCredentials => Set<UserMfaCredential>();
    public DbSet<MfaRecoveryCode> MfaRecoveryCodes => Set<MfaRecoveryCode>();
    public DbSet<MfaChallenge> MfaChallenges => Set<MfaChallenge>();
    public DbSet<UserUiState> UserUiStates => Set<UserUiState>();
    public DbSet<RecentRecord> RecentRecords => Set<RecentRecord>();
    public DbSet<TableView> TableViews => Set<TableView>();
    public DbSet<UserTableDefault> UserTableDefaults => Set<UserTableDefault>();
    public DbSet<TrustedDevice> TrustedDevices => Set<TrustedDevice>();
    public DbSet<SsoPendingRequest> SsoPendingRequests => Set<SsoPendingRequest>();
    public DbSet<SsoExchangeCode> SsoExchangeCodes => Set<SsoExchangeCode>();
    public DbSet<ElectronicSignature> ElectronicSignatures => Set<ElectronicSignature>();
    public DbSet<Item> Items => Set<Item>();
    public DbSet<Specification> Specifications => Set<Specification>();
    public DbSet<StabilityProtocol> StabilityProtocols => Set<StabilityProtocol>();
    public DbSet<StabilityBatch> StabilityBatches => Set<StabilityBatch>();
    public DbSet<StabilityStudyCondition> StabilityStudyConditions => Set<StabilityStudyCondition>();
    public DbSet<StabilityTimePoint> StabilityTimePoints => Set<StabilityTimePoint>();
    public DbSet<StabilityTimePointTest> StabilityTimePointTests => Set<StabilityTimePointTest>();
    public DbSet<StabilityLimitSet> StabilityLimitSets => Set<StabilityLimitSet>();
    public DbSet<StabilityAmendment> StabilityAmendments => Set<StabilityAmendment>();
    public DbSet<StorageCondition> StorageConditions => Set<StorageCondition>();
    public DbSet<StabilityPlacement> StabilityPlacements => Set<StabilityPlacement>();
    public DbSet<ChamberConditionAssignment> ChamberConditionAssignments => Set<ChamberConditionAssignment>();
    public DbSet<StabilityUnitMove> StabilityUnitMoves => Set<StabilityUnitMove>();
    public DbSet<StabilityDiscontinuation> StabilityDiscontinuations => Set<StabilityDiscontinuation>();
    public DbSet<StabilityPull> StabilityPulls => Set<StabilityPull>();
    public DbSet<ChamberExcursion> ChamberExcursions => Set<ChamberExcursion>();
    public DbSet<StabilitySectionSetting> StabilitySectionSettings => Set<StabilitySectionSetting>();
    public DbSet<StabilityReport> StabilityReports => Set<StabilityReport>();
    public DbSet<StabilityReportAttachment> StabilityReportAttachments => Set<StabilityReportAttachment>();
    public DbSet<StorageLocation> StorageLocations => Set<StorageLocation>();
    public DbSet<RetainedSample> RetainedSamples => Set<RetainedSample>();
    public DbSet<RetentionRule> RetentionRules => Set<RetentionRule>();
    public DbSet<DisposalRequest> DisposalRequests => Set<DisposalRequest>();
    public DbSet<DisposalRequestItem> DisposalRequestItems => Set<DisposalRequestItem>();
    public DbSet<RetainedSampleEvent> RetainedSampleEvents => Set<RetainedSampleEvent>();
    public DbSet<SpecificationStage> SpecificationStages => Set<SpecificationStage>();
    public DbSet<SupplierStatedAttribute> SupplierStatedAttributes => Set<SupplierStatedAttribute>();
    public DbSet<Media> Media => Set<Media>();
    public DbSet<MediaEvaluation> MediaEvaluations => Set<MediaEvaluation>();
    public DbSet<MediaEvaluationChallenge> MediaEvaluationChallenges => Set<MediaEvaluationChallenge>();
    public DbSet<MediaEvaluationPhotoSetting> MediaEvaluationPhotoSettings => Set<MediaEvaluationPhotoSetting>();
    public DbSet<EvidencePhoto> EvidencePhotos => Set<EvidencePhoto>();
    public DbSet<MediaStorageEntry> MediaStorageEntries => Set<MediaStorageEntry>();
    public DbSet<MediaAdditive> MediaAdditives => Set<MediaAdditive>();
    public DbSet<Cryovial> Cryovials => Set<Cryovial>();
    public DbSet<IdentityConfirmationEntry> IdentityConfirmationEntries => Set<IdentityConfirmationEntry>();
    public DbSet<ThawEvent> ThawEvents => Set<ThawEvent>();
    public DbSet<BiologicalWasteDestruction> BiologicalWasteDestructions => Set<BiologicalWasteDestruction>();
    public DbSet<BiologicalWasteDestructionItem> BiologicalWasteDestructionItems => Set<BiologicalWasteDestructionItem>();
    public DbSet<NotificationLog> NotificationLogs => Set<NotificationLog>();
    public DbSet<EmailOutbox> EmailOutbox => Set<EmailOutbox>();
    public DbSet<UserNotificationPreference> UserNotificationPreferences => Set<UserNotificationPreference>();
    public DbSet<MandatoryNotificationType> MandatoryNotificationTypes => Set<MandatoryNotificationType>();
    public DbSet<EscalationRule> EscalationRules => Set<EscalationRule>();
    public DbSet<EscalationEvent> EscalationEvents => Set<EscalationEvent>();
    public DbSet<LabWorkingHours> LabWorkingHours => Set<LabWorkingHours>();
    public DbSet<Sample> Samples => Set<Sample>();
    public DbSet<SampleSectionSignoff> SampleSectionSignoffs => Set<SampleSectionSignoff>();
    public DbSet<SampleTest> SampleTests => Set<SampleTest>();
    public DbSet<TestOrder> TestOrders => Set<TestOrder>();
    public DbSet<Result> Results => Set<Result>();
    public DbSet<Incubation> Incubations => Set<Incubation>();
    public DbSet<CountTestReading> CountTestReadings => Set<CountTestReading>();
    public DbSet<Department> Departments => Set<Department>();
    public DbSet<Room> Rooms => Set<Room>();
    public DbSet<LabCalendarDate> LabCalendarDates => Set<LabCalendarDate>();
    public DbSet<MonitoringSettings> MonitoringSettings => Set<MonitoringSettings>();
    public DbSet<MonitoringPlanRevision> MonitoringPlanRevisions => Set<MonitoringPlanRevision>();
    public DbSet<MonitoringOccurrence> MonitoringOccurrences => Set<MonitoringOccurrence>();
    public DbSet<MonitoringOccurrenceItem> MonitoringOccurrenceItems => Set<MonitoringOccurrenceItem>();
    public DbSet<MonitoringOccurrenceEvent> MonitoringOccurrenceEvents => Set<MonitoringOccurrenceEvent>();
    public DbSet<MonitoringDeviation> MonitoringDeviations => Set<MonitoringDeviation>();
    public DbSet<EquipmentPlanRevision> EquipmentPlanRevisions => Set<EquipmentPlanRevision>();
    public DbSet<EquipmentTask> EquipmentTasks => Set<EquipmentTask>();
    public DbSet<EquipmentTaskEvent> EquipmentTaskEvents => Set<EquipmentTaskEvent>();
    public DbSet<MaintenanceLogEntry> MaintenanceLogEntries => Set<MaintenanceLogEntry>();
    public DbSet<CalendarEvent> CalendarEvents => Set<CalendarEvent>();
    public DbSet<CalendarEventDocument> CalendarEventDocuments => Set<CalendarEventDocument>();
    public DbSet<Machine> Machines => Set<Machine>();
    public DbSet<MachinePart> MachineParts => Set<MachinePart>();
    public DbSet<WaterSamplingPoint> WaterSamplingPoints => Set<WaterSamplingPoint>();
    public DbSet<WaterPointLabFrequency> WaterPointLabFrequencies => Set<WaterPointLabFrequency>();
    public DbSet<WaterDepartment> WaterDepartments => Set<WaterDepartment>();
    public DbSet<EMRoom> EMRooms => Set<EMRoom>();
    public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
    public DbSet<AuditEventChange> AuditEventChanges => Set<AuditEventChange>();
    public DbSet<Report> Reports => Set<Report>();
    public DbSet<WorkflowHistory> WorkflowHistories => Set<WorkflowHistory>();
    public DbSet<ReviewWorkflowEvent> ReviewWorkflowEvents => Set<ReviewWorkflowEvent>();
    public DbSet<TestReturnEvent> TestReturnEvents => Set<TestReturnEvent>();
    public DbSet<ArchivedRecord> ArchivedRecords => Set<ArchivedRecord>();
    public DbSet<MediaUsage> MediaUsages => Set<MediaUsage>();
    public DbSet<RoomMonitoring> RoomMonitorings => Set<RoomMonitoring>();
    public DbSet<SampleLocation> SampleLocations => Set<SampleLocation>();
    public DbSet<MachinePartConfiguration> MachinePartConfigurations => Set<MachinePartConfiguration>();
    public DbSet<SamplingConfiguration> SamplingConfigurations => Set<SamplingConfiguration>();
    public DbSet<PathogenObservation> PathogenObservations => Set<PathogenObservation>();
    public DbSet<ReportSnapshot> ReportSnapshots => Set<ReportSnapshot>();
    public DbSet<SavedReport> SavedReports => Set<SavedReport>();
    public DbSet<ReportShare> ReportShares => Set<ReportShare>();
    public DbSet<ReportSchedule> ReportSchedules => Set<ReportSchedule>();
    public DbSet<ReportScheduleRecipient> ReportScheduleRecipients => Set<ReportScheduleRecipient>();
    public DbSet<ScheduledReportSnapshot> ScheduledReportSnapshots => Set<ScheduledReportSnapshot>();
    public DbSet<ResultRecord> ResultRecords => Set<ResultRecord>();
    public DbSet<DataExportLog> DataExportLogs => Set<DataExportLog>();
    public DbSet<MasterDataImport> MasterDataImports => Set<MasterDataImport>();
    public DbSet<MasterDataImportRecord> MasterDataImportRecords => Set<MasterDataImportRecord>();

    // Phase 1 additions
    public DbSet<CauseOfTesting> CausesOfTesting => Set<CauseOfTesting>();
    public DbSet<Neutralizer> Neutralizers => Set<Neutralizer>();
    public DbSet<Sampler> Samplers => Set<Sampler>();
    public DbSet<ProductionStage> ProductionStages => Set<ProductionStage>();
    public DbSet<Equipment> Equipment => Set<Equipment>();
    public DbSet<ChromatographyColumn> ChromatographyColumns => Set<ChromatographyColumn>();
    public DbSet<TestDefinitionStageReplicate> TestDefinitionStageReplicates => Set<TestDefinitionStageReplicate>();
    public DbSet<TestAnalysis> TestAnalyses => Set<TestAnalysis>();
    public DbSet<ParameterResult> ParameterResults => Set<ParameterResult>();
    public DbSet<ResultReading> ResultReadings => Set<ResultReading>();
    public DbSet<IncubatorSetPointHistory> IncubatorSetPointHistories => Set<IncubatorSetPointHistory>();
    public DbSet<AutoclaveProgram> AutoclavePrograms => Set<AutoclaveProgram>();
    public DbSet<AutoclaveProgramHistory> AutoclaveProgramHistories => Set<AutoclaveProgramHistory>();
    public DbSet<RoomTestConfiguration> RoomTestConfigurations => Set<RoomTestConfiguration>();
    public DbSet<SamplePreparation> SamplePreparations => Set<SamplePreparation>();
    public DbSet<ItemPreparationConfiguration> ItemPreparationConfigurations => Set<ItemPreparationConfiguration>();
    public DbSet<Organism> Organisms => Set<Organism>();

    // Workload Weights
    public DbSet<WorkloadWeight> WorkloadWeights => Set<WorkloadWeight>();
    public DbSet<WorkloadWeightHistory> WorkloadWeightHistories => Set<WorkloadWeightHistory>();
    public DbSet<WorkflowProfileVersion> WorkflowProfileVersions => Set<WorkflowProfileVersion>();
    public DbSet<KpiSetting> KpiSettings => Set<KpiSetting>();
    public DbSet<SystemSetting> SystemSettings => Set<SystemSetting>();
    public DbSet<SystemSettingVersion> SystemSettingVersions => Set<SystemSettingVersion>();
    public DbSet<AccessReview> AccessReviews => Set<AccessReview>();
    public DbSet<AccessReviewFinding> AccessReviewFindings => Set<AccessReviewFinding>();
    public DbSet<AuditTrailReview> AuditTrailReviews => Set<AuditTrailReview>();
    public DbSet<AuditTrailReviewFinding> AuditTrailReviewFindings => Set<AuditTrailReviewFinding>();
    public DbSet<AnalystAvailability> AnalystAvailabilities => Set<AnalystAvailability>();

    // Media Configuration
    public DbSet<MediaProduct> MediaProducts => Set<MediaProduct>();
    public DbSet<MediaIncubationCondition> MediaIncubationConditions => Set<MediaIncubationCondition>();
    public DbSet<MediaConfiguration> MediaConfigurations => Set<MediaConfiguration>();
    public DbSet<MediaConfigurationChallenge> MediaConfigurationChallenges => Set<MediaConfigurationChallenge>();

    // Inventory module
    public DbSet<Material> Materials => Set<Material>();
    public DbSet<MaterialMasterEntry> MaterialMasterEntries => Set<MaterialMasterEntry>();
    public DbSet<ReferenceOrganism> ReferenceOrganisms => Set<ReferenceOrganism>();
    public DbSet<MaterialCategory> MaterialCategories => Set<MaterialCategory>();
    public DbSet<MaterialCategorySection> MaterialCategorySections => Set<MaterialCategorySection>();
    public DbSet<SolutionMaster> SolutionMasters => Set<SolutionMaster>();
    public DbSet<SolutionComponent> SolutionComponents => Set<SolutionComponent>();
    public DbSet<HplcMethod> HplcMethods => Set<HplcMethod>();
    public DbSet<HplcMethodAnalyte> HplcMethodAnalytes => Set<HplcMethodAnalyte>();
    public DbSet<TestDefinitionIcpElement> TestDefinitionIcpElements => Set<TestDefinitionIcpElement>();
    public DbSet<HplcMethodMobilePhase> HplcMethodMobilePhases => Set<HplcMethodMobilePhase>();
    public DbSet<HplcMethodGradientStep> HplcMethodGradientSteps => Set<HplcMethodGradientStep>();
    public DbSet<HplcMethodOvenStep> HplcMethodOvenSteps => Set<HplcMethodOvenStep>();
    public DbSet<HplcMethodImpurity> HplcMethodImpurities => Set<HplcMethodImpurity>();
    public DbSet<SolutionPreparation> SolutionPreparations => Set<SolutionPreparation>();
    public DbSet<SolutionPreparationComponent> SolutionPreparationComponents => Set<SolutionPreparationComponent>();
    public DbSet<SolutionPreparationStatusHistory> SolutionPreparationStatusHistories => Set<SolutionPreparationStatusHistory>();
    public DbSet<TitrantStandardization> TitrantStandardizations => Set<TitrantStandardization>();
    public DbSet<TitrantStandardizationReplicate> TitrantStandardizationReplicates => Set<TitrantStandardizationReplicate>();
    public DbSet<HplcRun> HplcRuns => Set<HplcRun>();
    public DbSet<HplcRunMobilePhase> HplcRunMobilePhases => Set<HplcRunMobilePhase>();
    public DbSet<HplcSstRecord> HplcSstRecords => Set<HplcSstRecord>();
    public DbSet<HplcSstAnalyte> HplcSstAnalytes => Set<HplcSstAnalyte>();
    public DbSet<HplcSstInjection> HplcSstInjections => Set<HplcSstInjection>();
    public DbSet<HplcRunSample> HplcRunSamples => Set<HplcRunSample>();
    public DbSet<WorkingStandardQualification> WorkingStandardQualifications => Set<WorkingStandardQualification>();
    public DbSet<WorkingStandardDocument> WorkingStandardDocuments => Set<WorkingStandardDocument>();
    public DbSet<InstrumentAgent> InstrumentAgents => Set<InstrumentAgent>();
    public DbSet<InstrumentAgentEquipment> InstrumentAgentEquipments => Set<InstrumentAgentEquipment>();
    public DbSet<InstrumentFormat> InstrumentFormats => Set<InstrumentFormat>();
    public DbSet<InstrumentFormatVersion> InstrumentFormatVersions => Set<InstrumentFormatVersion>();
    public DbSet<InstrumentReading> InstrumentReadings => Set<InstrumentReading>();
    public DbSet<InstrumentReadingUse> InstrumentReadingUses => Set<InstrumentReadingUse>();
    public DbSet<BalanceCheckConfig> BalanceCheckConfigs => Set<BalanceCheckConfig>();
    public DbSet<BalanceCheckWeight> BalanceCheckWeights => Set<BalanceCheckWeight>();
    public DbSet<BalanceCheckRecord> BalanceCheckRecords => Set<BalanceCheckRecord>();
    public DbSet<BalanceCheckResult> BalanceCheckResults => Set<BalanceCheckResult>();
    public DbSet<InstrumentIngest> InstrumentIngests => Set<InstrumentIngest>();
    public DbSet<InstrumentIngestVersion> InstrumentIngestVersions => Set<InstrumentIngestVersion>();
    public DbSet<InstrumentIngestPayload> InstrumentIngestPayloads => Set<InstrumentIngestPayload>();
    public DbSet<HplcSampleReplicate> HplcSampleReplicates => Set<HplcSampleReplicate>();
    public DbSet<HplcReplicateResponse> HplcReplicateResponses => Set<HplcReplicateResponse>();
    public DbSet<HplcReplicatePeak> HplcReplicatePeaks => Set<HplcReplicatePeak>();
    public DbSet<HplcEvidence> HplcEvidences => Set<HplcEvidence>();
    public DbSet<IcpRun> IcpRuns => Set<IcpRun>();
    public DbSet<IcpCalibration> IcpCalibrations => Set<IcpCalibration>();
    public DbSet<IcpCalibrationElement> IcpCalibrationElements => Set<IcpCalibrationElement>();
    public DbSet<IcpRunSample> IcpRunSamples => Set<IcpRunSample>();
    public DbSet<IcpSampleConcentration> IcpSampleConcentrations => Set<IcpSampleConcentration>();
    public DbSet<IcpEvidence> IcpEvidences => Set<IcpEvidence>();
    public DbSet<EquipmentInventory> EquipmentInventories => Set<EquipmentInventory>();
    public DbSet<EquipmentStatusHistory> EquipmentStatusHistories => Set<EquipmentStatusHistory>();
    public DbSet<MaterialDocument> MaterialDocuments => Set<MaterialDocument>();
    public DbSet<SampleDocument> SampleDocuments => Set<SampleDocument>();
    public DbSet<MaterialDocumentAccessLog> MaterialDocumentAccessLogs => Set<MaterialDocumentAccessLog>();
    public DbSet<EquipmentDocument> EquipmentDocuments => Set<EquipmentDocument>();
    public DbSet<EquipmentDocumentAccessLog> EquipmentDocumentAccessLogs => Set<EquipmentDocumentAccessLog>();
    public DbSet<ItemDocument> ItemDocuments => Set<ItemDocument>();
    public DbSet<ItemDocumentAccessLog> ItemDocumentAccessLogs => Set<ItemDocumentAccessLog>();
    public DbSet<OosInvestigationDocument> OosInvestigationDocuments => Set<OosInvestigationDocument>();
    public DbSet<EmTrendNotificationDelivery> EmTrendNotificationDeliveries => Set<EmTrendNotificationDelivery>();
    public DbSet<EmSeason> EmSeasons => Set<EmSeason>();
    public DbSet<EmTrendRule> EmTrendRules => Set<EmTrendRule>();
    public DbSet<EmTrendRuleVersion> EmTrendRuleVersions => Set<EmTrendRuleVersion>();
    public DbSet<EmTrendFiring> EmTrendFirings => Set<EmTrendFiring>();
    public DbSet<SampleLocationTrendFlag> SampleLocationTrendFlags => Set<SampleLocationTrendFlag>();
    public DbSet<EmTrendEvaluationRequest> EmTrendEvaluationRequests => Set<EmTrendEvaluationRequest>();
    public DbSet<EmGrade> EmGrades => Set<EmGrade>();
    public DbSet<EmGradeMapping> EmGradeMappings => Set<EmGradeMapping>();
    public DbSet<EmGradeMappingCompletion> EmGradeMappingCompletions => Set<EmGradeMappingCompletion>();
    public DbSet<EmArea> EmAreas => Set<EmArea>();
    public DbSet<EmAreaDrawing> EmAreaDrawings => Set<EmAreaDrawing>();
    public DbSet<EmMarker> EmMarkers => Set<EmMarker>();
    public DbSet<OosInvestigation> OosInvestigations => Set<OosInvestigation>();
    public DbSet<OosInvestigationResult> OosInvestigationResults => Set<OosInvestigationResult>();
    public DbSet<OosInvestigationEntry> OosInvestigationEntrys => Set<OosInvestigationEntry>();
    public DbSet<OosRetestPlan> OosRetestPlans => Set<OosRetestPlan>();
    public DbSet<OosRetestPlanSample> OosRetestPlanSamples => Set<OosRetestPlanSample>();
    public DbSet<OosDeviationRequest> OosDeviationRequests => Set<OosDeviationRequest>();
    public DbSet<OosInvestigationReopening> OosInvestigationReopenings => Set<OosInvestigationReopening>();
    public DbSet<OosInvestigationTemplate> OosInvestigationTemplates => Set<OosInvestigationTemplate>();
    public DbSet<OosChecklistItem> OosChecklistItems => Set<OosChecklistItem>();
    public DbSet<OosCauseCategory> OosCauseCategories => Set<OosCauseCategory>();

    // Quality Events (D2)
    public DbSet<QualityRecord> QualityRecords => Set<QualityRecord>();
    public DbSet<DeviationDetail> DeviationDetails => Set<DeviationDetail>();
    public DbSet<CapaDetail> CapaDetails => Set<CapaDetail>();
    public DbSet<ChangeControlDetail> ChangeControlDetails => Set<ChangeControlDetail>();
    public DbSet<ComplaintDetail> ComplaintDetails => Set<ComplaintDetail>();
    public DbSet<QualityRecordStep> QualityRecordSteps => Set<QualityRecordStep>();
    public DbSet<QualityAction> QualityActions => Set<QualityAction>();
    public DbSet<QualityRecordLink> QualityRecordLinks => Set<QualityRecordLink>();
    public DbSet<QualityAttachment> QualityAttachments => Set<QualityAttachment>();
    public DbSet<QualityComment> QualityComments => Set<QualityComment>();
    public DbSet<QualityExtensionRequest> QualityExtensionRequests => Set<QualityExtensionRequest>();
    public DbSet<QualityChecklistAnswer> QualityChecklistAnswers => Set<QualityChecklistAnswer>();
    public DbSet<QualityChecklistTemplate> QualityChecklistTemplates => Set<QualityChecklistTemplate>();
    public DbSet<QualityChecklistItem> QualityChecklistItems => Set<QualityChecklistItem>();
    public DbSet<QualityClassification> QualityClassifications => Set<QualityClassification>();
    public DbSet<QualityDueRule> QualityDueRules => Set<QualityDueRule>();
    public DbSet<QualitySectionSetting> QualitySectionSettings => Set<QualitySectionSetting>();

    // Test Master
    public DbSet<CompetencyOverride> CompetencyOverrides => Set<CompetencyOverride>();
    public DbSet<AnalystQualification> AnalystQualifications => Set<AnalystQualification>();
    public DbSet<QualificationAttachment> QualificationAttachments => Set<QualificationAttachment>();
    public DbSet<TestDefinition> TestDefinitions => Set<TestDefinition>();
    public DbSet<TestWorkflowStep> TestWorkflowSteps => Set<TestWorkflowStep>();
    public DbSet<TestWorkflowStepMedia> TestWorkflowStepMedias => Set<TestWorkflowStepMedia>();
    public DbSet<TestWorkflowStepIncubationStage> TestWorkflowStepIncubationStages => Set<TestWorkflowStepIncubationStage>();
    public DbSet<TestWorkflowStepPhenotypicTest> TestWorkflowStepPhenotypicTests => Set<TestWorkflowStepPhenotypicTest>();
    public DbSet<WorkflowStepResult> WorkflowStepResults => Set<WorkflowStepResult>();
    public DbSet<ConfirmatoryMediaSelection> ConfirmatoryMediaSelections => Set<ConfirmatoryMediaSelection>();
    public DbSet<ConfirmatoryPlateObservation> ConfirmatoryPlateObservations => Set<ConfirmatoryPlateObservation>();
    public DbSet<IncubationLocation> IncubationLocations => Set<IncubationLocation>();
    public DbSet<IncubationMedium> IncubationMedia => Set<IncubationMedium>();
    public DbSet<LocationPathogenObservation> LocationPathogenObservations => Set<LocationPathogenObservation>();

    // Discussions & Messages module (V1)
    public DbSet<DiscussionPost> DiscussionPosts => Set<DiscussionPost>();
    public DbSet<DiscussionPostVersion> DiscussionPostVersions => Set<DiscussionPostVersion>();
    public DbSet<DiscussionComment> DiscussionComments => Set<DiscussionComment>();
    public DbSet<DiscussionAttachment> DiscussionAttachments => Set<DiscussionAttachment>();
    public DbSet<Conversation> Conversations => Set<Conversation>();
    public DbSet<ConversationParticipant> ConversationParticipants => Set<ConversationParticipant>();
    public DbSet<DirectMessage> DirectMessages => Set<DirectMessage>();

    // Document Control Module (Release 1a)
    public DbSet<DocumentMaster> DocumentMasters => Set<DocumentMaster>();
    public DbSet<DocumentRevision> DocumentRevisions => Set<DocumentRevision>();
    public DbSet<DocumentMasterAssignment> DocumentMasterAssignments => Set<DocumentMasterAssignment>();
    public DbSet<DocumentKeyword> DocumentKeywords => Set<DocumentKeyword>();
    public DbSet<DocumentMasterSection> DocumentMasterSections => Set<DocumentMasterSection>();
    public DbSet<RevisionFile> RevisionFiles => Set<RevisionFile>();
    public DbSet<DocumentType> DocumentTypes => Set<DocumentType>();
    public DbSet<DocumentDepartment> DocumentDepartments => Set<DocumentDepartment>();
    public DbSet<DocumentSection> DocumentSections => Set<DocumentSection>();
    public DbSet<SectionSelfAssignmentSetting> SectionSelfAssignmentSettings => Set<SectionSelfAssignmentSetting>();
    public DbSet<CompetencySectionSetting> CompetencySectionSettings => Set<CompetencySectionSetting>();
    public DbSet<ReviewSectionSetting> ReviewSectionSettings => Set<ReviewSectionSetting>();
    public DbSet<ReviewExceptionTick> ReviewExceptionTicks => Set<ReviewExceptionTick>();
    public DbSet<ReviewExceptionList> ReviewExceptionLists => Set<ReviewExceptionList>();
    public DbSet<ReviewExceptionRecord> ReviewExceptionRecords => Set<ReviewExceptionRecord>();
    public DbSet<UserOrgMembership> UserOrgMemberships => Set<UserOrgMembership>();
    public DbSet<DocumentNumberingConfiguration> DocumentNumberingConfigurations => Set<DocumentNumberingConfiguration>();
    public DbSet<ConfigurationSetting> ConfigurationSettings => Set<ConfigurationSetting>();

    // Document Control Module (Release 1b - WP1 Technical Review)
    public DbSet<DocumentReviewTask> DocumentReviewTasks => Set<DocumentReviewTask>();
    public DbSet<DocumentReviewFinding> DocumentReviewFindings => Set<DocumentReviewFinding>();

    // Document Control Module (Release 1b - WP2 Revision Management)
    public DbSet<RevisionChangeItem> RevisionChangeItems => Set<RevisionChangeItem>();
    public DbSet<RevisionImpactAssessment> RevisionImpactAssessments => Set<RevisionImpactAssessment>();

    // Document Control Module (Release 1b - WP3 Approval Workflow)
    public DbSet<DocumentApprovalTask> DocumentApprovalTasks => Set<DocumentApprovalTask>();

    // Document Control Module (Release 1b - WP6 Periodic Review Engine)
    public DbSet<PeriodicReviewTask> PeriodicReviewTasks => Set<PeriodicReviewTask>();
    public DbSet<PeriodicReviewFinding> PeriodicReviewFindings => Set<PeriodicReviewFinding>();

    // Document Control Module (Release 1c - WP1/WP3/WP4 Training Matrix, Acknowledgements & Escalations)
    public DbSet<DocumentTrainingAssignment> DocumentTrainingAssignments => Set<DocumentTrainingAssignment>();
    public DbSet<DocumentTrainingConfiguration> DocumentTrainingConfigurations => Set<DocumentTrainingConfiguration>();
    public DbSet<DocumentRoleCurriculum> DocumentRoleCurricula => Set<DocumentRoleCurriculum>();
    public DbSet<DocumentRoleCurriculumItem> DocumentRoleCurriculumItems => Set<DocumentRoleCurriculumItem>();
    public DbSet<DocumentAcknowledgementRecord> DocumentAcknowledgementRecords => Set<DocumentAcknowledgementRecord>();
    public DbSet<DocumentEscalationRecord> DocumentEscalationRecords => Set<DocumentEscalationRecord>();

    // Error Log & Monitoring - operational/technical data, not a GxP
    // record. Excluded from CaptureAuditEntries below and prunable.
    public DbSet<Incident> Incidents => Set<Incident>();
    public DbSet<ErrorLog> ErrorLogs => Set<ErrorLog>();
    public DbSet<NotApplicableTest> NotApplicableTests => Set<NotApplicableTest>();
    public DbSet<BackgroundJobRun> BackgroundJobRuns => Set<BackgroundJobRun>();
    public DbSet<BackupRun> BackupRuns => Set<BackupRun>();
    public DbSet<LabelPrintLog> LabelPrintLogs => Set<LabelPrintLog>();
    public DbSet<LabelFormat> LabelFormats => Set<LabelFormat>();

    // Integration / ERP (E2)
    public DbSet<Customer> Customers => Set<Customer>();
    public DbSet<ServiceAccountScope> ServiceAccountScopes => Set<ServiceAccountScope>();
    public DbSet<ApiAccessLogEntry> ApiAccessLogEntries => Set<ApiAccessLogEntry>();
    public DbSet<IntegrationClient> IntegrationClients => Set<IntegrationClient>();
    public DbSet<WebhookSubscription> WebhookSubscriptions => Set<WebhookSubscription>();
    public DbSet<IntegrationClientKey> IntegrationClientKeys => Set<IntegrationClientKey>();
    public DbSet<IntegrationInboxMessage> IntegrationInboxMessages => Set<IntegrationInboxMessage>();
    public DbSet<IntegrationOutboxMessage> IntegrationOutboxMessages => Set<IntegrationOutboxMessage>();
    public DbSet<ErpPlantMapping> ErpPlantMappings => Set<ErpPlantMapping>();
    public DbSet<ErpCategoryMapping> ErpCategoryMappings => Set<ErpCategoryMapping>();
    public DbSet<ErpDecisionMapping> ErpDecisionMappings => Set<ErpDecisionMapping>();
    public DbSet<ErpCharacteristicMapping> ErpCharacteristicMappings => Set<ErpCharacteristicMapping>();
    public DbSet<ExpectedSample> ExpectedSamples => Set<ExpectedSample>();
    public DbSet<ErpManualCorrectionTask> ErpManualCorrectionTasks => Set<ErpManualCorrectionTask>();
    public DbSet<SignatureRequest> SignatureRequests => Set<SignatureRequest>();
    public DbSet<SignatureRequestTarget> SignatureRequestTargets => Set<SignatureRequestTarget>();
    public DbSet<SignatureRequestOutboxHold> SignatureRequestOutboxHolds => Set<SignatureRequestOutboxHold>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        // Individual per-table configuration classes live in
        // MicroLIMS.Persistence/Configurations and are applied here.
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(MicroLimsDbContext).Assembly);

        // Optimistic concurrency on every table. PostgreSQL bumps the xmin
        // system column on each write, so an UPDATE or DELETE that still
        // carries the xmin it read fails when someone else wrote the row in
        // between - DbUpdateConcurrencyException, answered as 409 - instead
        // of silently overwriting their change. xmin is a system column:
        // nothing is added to the schema. PostgreSQL only; the InMemory
        // unit tests have no such column.
        if (Database.IsNpgsql())
        {
            IdentificationConfiguration.ConfigureSourceKeys(modelBuilder.Entity<Isolate>());
            foreach (var entityType in modelBuilder.Model.GetEntityTypes()
                         // Shared-type many-to-many join rows are only ever inserted
                         // or deleted, never updated, so they need no token.
                         .Where(t => t.BaseType is null && !t.IsOwned() && !t.HasSharedClrType && t.FindPrimaryKey() is not null && t.GetTableName() is not null)
                         .ToList())
            {
                // Records edited through a form expose it as Version, so the
                // client can send back the version its form was loaded with.
                var property = typeof(IVersionedEntity).IsAssignableFrom(entityType.ClrType)
                    ? modelBuilder.Entity(entityType.ClrType).Property<uint>(nameof(IVersionedEntity.Version))
                    : modelBuilder.Entity(entityType.ClrType).Property<uint>("xmin");
                property
                    .HasColumnName("xmin")
                    .HasColumnType("xid")
                    .ValueGeneratedOnAddOrUpdate()
                    .IsConcurrencyToken();
            }
        }

        // Water sample locations hang off a WaterDepartment (mirrors EM's
        // Department -> Room). Optional FK; deletion is guarded in the
        // controller, so keep existing points intact rather than cascading.
        modelBuilder.Entity<WaterSamplingPoint>()
            .HasOne(p => p.WaterDepartment)
            .WithMany(d => d.SamplingPoints)
            .HasForeignKey(p => p.WaterDepartmentId)
            .OnDelete(DeleteBehavior.Restrict);

        // Existing rows become active. ValueGeneratedNever so an explicit
        // IsActive = false is saved as false rather than replaced by the
        // column default.
        modelBuilder.Entity<Department>().Property(e => e.IsActive).HasDefaultValue(true).ValueGeneratedNever();

        // Existing roles start at revision 1; the application increments it.
        modelBuilder.Entity<Role>().Property(e => e.PermissionVersion).HasDefaultValue(1).ValueGeneratedNever();
        modelBuilder.Entity<Room>().Property(e => e.IsActive).HasDefaultValue(true).ValueGeneratedNever();

        // An LAF's parent Room. Restrict: a Room with LAFs cannot be removed
        // out from under them.
        modelBuilder.Entity<Room>()
            .HasOne(r => r.ParentRoom).WithMany()
            .HasForeignKey(r => r.ParentRoomId)
            .OnDelete(DeleteBehavior.Restrict);
        modelBuilder.Entity<LabCalendarDate>().HasIndex(d => d.Date).IsUnique();

        // Annual Monitoring Plan. Nothing here is deleted once approved, so
        // every foreign key restricts; only an occurrence's own items go
        // with it (a draft being rebuilt).
        modelBuilder.Entity<MonitoringPlanRevision>(e =>
        {
            e.HasIndex(r => new { r.Year, r.RevisionNumber }).IsUnique();
            // At most one approved revision per year. 1 = PlanRevisionStatus.Approved.
            e.HasIndex(r => r.Year).IsUnique().HasFilter("\"Status\" = 1").HasDatabaseName("IX_MonitoringPlanRevisions_Year_Approved");
            e.HasOne(r => r.ApprovalSignature).WithMany().HasForeignKey(r => r.ApprovalSignatureId).OnDelete(DeleteBehavior.Restrict);
        });
        modelBuilder.Entity<WaterPointLabFrequency>(e =>
        {
            e.HasOne(f => f.WaterSamplingPoint)
                .WithMany(p => p.LabFrequencies)
                .HasForeignKey(f => f.WaterSamplingPointId)
                .OnDelete(DeleteBehavior.Cascade);

            e.HasOne(f => f.Section)
                .WithMany()
                .HasForeignKey(f => f.SectionId)
                .OnDelete(DeleteBehavior.Restrict);

            e.HasIndex(f => new { f.WaterSamplingPointId, f.SectionId }).IsUnique();
        });

        modelBuilder.Entity<MonitoringOccurrence>(e =>
        {
            e.HasOne(o => o.CreatedByRevision).WithMany(r => r.CreatedOccurrences).HasForeignKey(o => o.CreatedByRevisionId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(o => o.RetiredByRevision).WithMany().HasForeignKey(o => o.RetiredByRevisionId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(o => o.LabSection).WithMany().HasForeignKey(o => o.LabSectionId).OnDelete(DeleteBehavior.Restrict);
            e.Property(o => o.PeriodKey).HasMaxLength(40);
            e.Property(o => o.FrequencySnapshot).HasMaxLength(200);
            e.HasIndex(o => new { o.TargetType, o.WaterSamplingPointId, o.RoomId, o.MachineId, o.LabSectionId, o.PeriodKey, o.Sequence })
                // Two of the three target ids are always null, so nulls must compare equal.
                .IsUnique().AreNullsDistinct(false).HasDatabaseName("IX_MonitoringOccurrences_Target_Period");
            e.HasIndex(o => o.WindowStart);
            e.HasIndex(o => o.WindowEnd);
            e.HasIndex(o => o.WaterSamplingPointId);
            e.HasIndex(o => o.RoomId);
            e.HasIndex(o => o.MachineId);
            e.HasIndex(o => o.LabSectionId);
            e.HasIndex(o => o.CreatedByRevisionId);
            e.ToTable(t => t.HasCheckConstraint("CK_MonitoringOccurrences_OneTarget",
                "(CASE WHEN \"WaterSamplingPointId\" IS NULL THEN 0 ELSE 1 END + CASE WHEN \"RoomId\" IS NULL THEN 0 ELSE 1 END + CASE WHEN \"MachineId\" IS NULL THEN 0 ELSE 1 END) = 1"));
        });
        modelBuilder.Entity<MonitoringOccurrenceItem>(e =>
        {
            e.HasOne(i => i.MonitoringOccurrence).WithMany(o => o.Items).HasForeignKey(i => i.MonitoringOccurrenceId).OnDelete(DeleteBehavior.Cascade);
            e.Property(i => i.TestCode).HasMaxLength(100);
            e.HasIndex(i => i.MonitoringOccurrenceId);
        });
        modelBuilder.Entity<SampleLocation>(e =>
        {
            e.HasOne(l => l.MonitoringOccurrence).WithMany().HasForeignKey(l => l.MonitoringOccurrenceId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(l => l.MonitoringOccurrenceId);
        });
        modelBuilder.Entity<MonitoringOccurrenceEvent>(e =>
        {
            e.HasOne(v => v.MonitoringOccurrence).WithMany().HasForeignKey(v => v.MonitoringOccurrenceId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(v => v.ElectronicSignature).WithMany().HasForeignKey(v => v.ElectronicSignatureId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(v => v.SecondElectronicSignature).WithMany().HasForeignKey(v => v.SecondElectronicSignatureId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(v => v.SecondElectronicSignatureId);
            e.HasIndex(v => v.MonitoringOccurrenceId);
        });
        modelBuilder.Entity<MonitoringDeviation>(e =>
        {
            e.Property(d => d.Number).HasMaxLength(30);
            e.Property(d => d.Description).HasMaxLength(500);
            e.Property(d => d.ClosureReason).HasMaxLength(1000);
            e.HasOne(d => d.MonitoringOccurrence).WithMany().HasForeignKey(d => d.MonitoringOccurrenceId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(d => d.FollowUpOccurrence).WithMany().HasForeignKey(d => d.FollowUpOccurrenceId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(d => d.ClosureSignature).WithMany().HasForeignKey(d => d.ClosureSignatureId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(d => d.ClosureSecondSignature).WithMany().HasForeignKey(d => d.ClosureSecondSignatureId).OnDelete(DeleteBehavior.Restrict);
            // One deviation of each kind per occurrence, so a scan can run again and again.
            e.HasIndex(d => new { d.MonitoringOccurrenceId, d.Kind }).IsUnique();
            e.HasIndex(d => d.Status);
            e.HasIndex(d => d.FollowUpOccurrenceId);
            e.HasIndex(d => d.ClosureSignatureId);
            e.HasIndex(d => d.ClosureSecondSignatureId);
        });

        // Equipment Plan revisions, tasks, events, logbook, and calendar events.
        modelBuilder.Entity<EquipmentPlanRevision>(e =>
        {
            e.HasIndex(r => new { r.Year, r.RevisionNumber }).IsUnique();
            // At most one approved revision per year. 1 = PlanRevisionStatus.Approved.
            e.HasIndex(r => r.Year).IsUnique().HasFilter("\"Status\" = 1").HasDatabaseName("IX_EquipmentPlanRevisions_Year_Approved");
            e.HasOne(r => r.ApprovalSignature).WithMany().HasForeignKey(r => r.ApprovalSignatureId).OnDelete(DeleteBehavior.Restrict);
        });
        modelBuilder.Entity<EquipmentTask>(e =>
        {
            e.HasIndex(t => new { t.EquipmentInventoryId, t.TaskType, t.Year, t.Sequence }).IsUnique();
            e.HasOne(t => t.EquipmentInventory).WithMany().HasForeignKey(t => t.EquipmentInventoryId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(t => t.CreatedByRevision).WithMany(r => r.CreatedTasks).HasForeignKey(t => t.CreatedByRevisionId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(t => t.RetiredByRevision).WithMany().HasForeignKey(t => t.RetiredByRevisionId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(t => t.CalibrationDocument).WithMany().HasForeignKey(t => t.CalibrationDocumentId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(t => t.MaintenanceLogEntry).WithMany().HasForeignKey(t => t.MaintenanceLogEntryId).OnDelete(DeleteBehavior.Restrict);
            e.Property(t => t.IntervalSnapshot).HasMaxLength(200);
            e.HasIndex(t => t.EquipmentInventoryId);
            e.HasIndex(t => t.DueDate);
            e.HasIndex(t => t.CreatedByRevisionId);
            e.HasIndex(t => t.RetiredByRevisionId);
            e.HasIndex(t => t.CalibrationDocumentId);
            e.HasIndex(t => t.MaintenanceLogEntryId);
        });
        modelBuilder.Entity<EquipmentTaskEvent>(e =>
        {
            e.HasOne(v => v.EquipmentTask).WithMany(t => t.Events).HasForeignKey(v => v.EquipmentTaskId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(v => v.ElectronicSignature).WithMany().HasForeignKey(v => v.ElectronicSignatureId).OnDelete(DeleteBehavior.Restrict);
            e.Property(v => v.Reason).HasMaxLength(1000);
            e.HasIndex(v => v.EquipmentTaskId);
            e.HasIndex(v => v.ElectronicSignatureId);
        });
        modelBuilder.Entity<MaintenanceLogEntry>(e =>
        {
            e.HasOne(l => l.EquipmentInventory).WithMany().HasForeignKey(l => l.EquipmentInventoryId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(l => l.ElectronicSignature).WithMany().HasForeignKey(l => l.ElectronicSignatureId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(l => l.CalendarEvent).WithMany().HasForeignKey(l => l.CalendarEventId).OnDelete(DeleteBehavior.Restrict);
            e.Property(l => l.WorkDone).IsRequired().HasMaxLength(2000);
            e.Property(l => l.PartsReplaced).HasMaxLength(1000);
            e.Property(l => l.Findings).HasMaxLength(2000);
            e.Property(l => l.VoidReason).HasMaxLength(1000);
            e.HasIndex(l => l.EquipmentInventoryId);
            e.HasIndex(l => l.PerformedOn);
            e.HasIndex(l => l.ElectronicSignatureId);
            e.HasIndex(l => l.CalendarEventId);
        });
        modelBuilder.Entity<CalendarEvent>(e =>
        {
            e.HasOne(c => c.EquipmentInventory).WithMany().HasForeignKey(c => c.EquipmentInventoryId).OnDelete(DeleteBehavior.Restrict);
            e.Property(c => c.Title).IsRequired().HasMaxLength(200);
            e.Property(c => c.Month).HasMaxLength(7);
            e.Property(c => c.Note).HasMaxLength(2000);
            e.Property(c => c.CancelReason).HasMaxLength(1000);
            e.HasIndex(c => c.Date);
            e.HasIndex(c => c.Month);
            e.HasIndex(c => c.EquipmentInventoryId);
            e.HasIndex(c => c.Status);
            e.ToTable(t => t.HasCheckConstraint("CK_CalendarEvents_DateOrMonth", "(\"Date\" IS NULL) <> (\"Month\" IS NULL)"));
        });
        modelBuilder.Entity<CalendarEventDocument>(e =>
        {
            e.Property(d => d.OriginalFileName).IsRequired().HasMaxLength(500);
            e.Property(d => d.StorageKey).IsRequired().HasMaxLength(500);
            e.Property(d => d.FileExtension).IsRequired().HasMaxLength(10);
            e.Property(d => d.ContentType).IsRequired().HasMaxLength(100);
            e.Property(d => d.ContentSha256).IsRequired().HasMaxLength(64);
            e.Property(d => d.VoidReason).HasMaxLength(1000);

            e.HasOne(d => d.CalendarEvent)
                .WithMany(c => c.Documents)
                .HasForeignKey(d => d.CalendarEventId)
                .OnDelete(DeleteBehavior.Restrict);

            e.HasOne(d => d.UploadedByUser)
                .WithMany()
                .HasForeignKey(d => d.UploadedByUserId)
                .IsRequired(false)
                .OnDelete(DeleteBehavior.Restrict);

            e.HasIndex(d => d.CalendarEventId);
            e.HasIndex(d => new { d.CalendarEventId, d.Status });
        });
        modelBuilder.Entity<RoomTestConfiguration>().Property(e => e.IsActive).HasDefaultValue(true).ValueGeneratedNever();
        modelBuilder.Entity<WaterDepartment>().Property(e => e.IsActive).HasDefaultValue(true).ValueGeneratedNever();
        modelBuilder.Entity<WaterSamplingPoint>().Property(e => e.IsActive).HasDefaultValue(true).ValueGeneratedNever();
        modelBuilder.Entity<Machine>().Property(e => e.IsActive).HasDefaultValue(true).ValueGeneratedNever();
        modelBuilder.Entity<MachinePart>().Property(e => e.IsActive).HasDefaultValue(true).ValueGeneratedNever();
        modelBuilder.Entity<MachinePartConfiguration>().Property(e => e.IsActive).HasDefaultValue(true).ValueGeneratedNever();

        modelBuilder.Entity<SamplingConfiguration>(b =>
        {
            b.Property(e => e.LowerLimit).HasPrecision(18, 6);
            b.Property(e => e.UpperLimit).HasPrecision(18, 6);
            b.Property(e => e.LowerInclusive).HasDefaultValue(true);
            b.Property(e => e.UpperInclusive).HasDefaultValue(true);
            b.Property(e => e.ExpectedResultText).HasMaxLength(1000);
        });

        modelBuilder.Entity<MachinePartConfiguration>(b =>
        {
            b.Property(e => e.LowerLimit).HasPrecision(18, 6);
            b.Property(e => e.UpperLimit).HasPrecision(18, 6);
            b.Property(e => e.LowerInclusive).HasDefaultValue(true);
            b.Property(e => e.UpperInclusive).HasDefaultValue(true);
            b.Property(e => e.ExpectedResultText).HasMaxLength(1000);
        });
    }

    public Task<bool> TrySaveChangesAsync(params string[] uniqueIndexNames) =>
        TrySaveChangesAsync(CancellationToken.None, uniqueIndexNames);

    public Task<bool> TrySaveChangesAsync(CancellationToken ct, params string[] uniqueIndexNames) =>
        UniqueIndexSave.TrySaveChangesAsync(this, ct, uniqueIndexNames);

    public void QueueSignal(string kind, string key) =>
        QueueSignal(kind, key, CurrentUserId);

    public void QueueSignal(string kind, string key, int? actorUserId)
    {
        if (string.IsNullOrWhiteSpace(kind) || string.IsNullOrWhiteSpace(key))
            return;

        var signal = new LiveSignal(kind, key, actorUserId);
        lock (_signalsLock)
        {
            if (_pendingSignalSet.Add(signal))
                _pendingSignals.Add(signal);
        }
    }

    // Transaction commit and rollback use the same flush/discard lifecycle as live signals.
    private readonly List<Func<Task>> _afterCommit = new();

    public void AfterCommit(Func<Task> callback) => _afterCommit.Add(callback);

    public async Task FlushSignalsAsync(CancellationToken cancellationToken = default)
    {
        var callbacks = _afterCommit.ToArray();
        _afterCommit.Clear();
        foreach (var callback in callbacks)
        {
            try { await callback(); }
            catch (Exception ex) { _logger?.LogError(ex, "Post-commit callback failed"); }
        }
        var batch = DrainPendingSignals();
        if (batch is null || _signalPublisher is null)
            return;

        try
        {
            await _signalPublisher.PublishAsync(batch, cancellationToken);
        }
        catch (Exception ex)
        {
            _logger?.LogError(ex, "Live signal publish failed for {Count} signal(s) after commit", batch.Length);
        }
    }

    internal void FlushSignalsSync() => FlushSignalsAsync().GetAwaiter().GetResult();

    public void DiscardSignals()
    {
        _afterCommit.Clear();
        lock (_signalsLock)
        {
            _pendingSignals.Clear();
            _pendingSignalSet.Clear();
        }
    }

    private LiveSignal[]? DrainPendingSignals()
    {
        lock (_signalsLock)
        {
            if (_pendingSignals.Count == 0)
                return null;

            var batch = _pendingSignals.ToArray();
            _pendingSignals.Clear();
            _pendingSignalSet.Clear();
            return batch;
        }
    }

    // G45: the unique index on open incubations is the backstop behind the start paths' lock-and-check. A violation of
    // that index (and only that one) is a conflict the analyst can act on - another start got there first - not a
    // server error. The failed save wrote nothing; when an outer transaction owns the commit (UnitOfWork),
    // that owner rolls it back, so the refused start leaves nothing behind.
    private static bool IsOpenIncubationViolation(DbUpdateException ex) =>
        ex.InnerException is Npgsql.PostgresException { SqlState: Npgsql.PostgresErrorCodes.UniqueViolation } postgres
        && postgres.ConstraintName == IncubationConfiguration.OpenPerOrderStepIndex;

    private static MicroLIMS.Shared.Exceptions.CodedConflictException OpenIncubationConflict(DbUpdateException ex) =>
        new(MicroLIMS.Shared.Messages.MessageCodes.IncubationStartedByAnotherRequest,
            "Another request has just started an incubation for this step. Reload the test and check its state before starting again.",
            innerException: ex);

    // Frozen Principle #5 - Traceability. Captures every insert/update/
    // delete automatically so no service can forget to log a change.
    //
    // Two phases, because a new row has no real key until it is inserted:
    // EF gives it a temporary one (on PostgreSQL a large negative number),
    // and so does every foreign key pointing at it. Deletes and previous
    // values are read before the save, while the tracker still holds them;
    // the record ids and new values are read after it, once the database
    // has assigned the real keys. Both saves share one transaction, so a
    // change is never committed without its audit rows.
    public override int SaveChanges()
    {
        try
        {
            return SaveChangesCore();
        }
        catch (DbUpdateException ex) when (IsOpenIncubationViolation(ex))
        {
            throw OpenIncubationConflict(ex);
        }
    }

    private int SaveChangesCore()
    {
        var pending = CapturePendingAuditEntries();
        var recordChanges = CaptureRecordChanges();
        if (pending.Count == 0)
        {
            try
            {
                var writtenZero = base.SaveChanges();
                QueueRecordSignals(recordChanges);
                if (Database.CurrentTransaction is null)
                    FlushSignalsSync();
                return writtenZero;
            }
            catch
            {
                if (Database.CurrentTransaction is null)
                    DiscardSignals();
                throw;
            }
        }

        var ownsTransaction = Database.IsRelational() && Database.CurrentTransaction is null;
        using var tx = ownsTransaction ? Database.BeginTransaction() : null;
        try
        {
            VoidedSampleBackstop.EnsureNoVoidedSampleAsync(this, _voidScopeSampleIds, CancellationToken.None).GetAwaiter().GetResult();
            var written = base.SaveChanges();
            QueueRecordSignals(recordChanges);
            AddAuditLogs(pending);
            written += base.SaveChanges();
            tx?.Commit();
            if (Database.CurrentTransaction is null)
                FlushSignalsSync();
            return written;
        }
        catch
        {
            if (ownsTransaction || Database.CurrentTransaction is null)
                DiscardSignals();
            throw;
        }
    }

    public override async Task<int> SaveChangesAsync(CancellationToken cancellationToken = default)
    {
        try
        {
            return await SaveChangesCoreAsync(cancellationToken);
        }
        catch (DbUpdateException ex) when (IsOpenIncubationViolation(ex))
        {
            throw OpenIncubationConflict(ex);
        }
    }

    private async Task<int> SaveChangesCoreAsync(CancellationToken cancellationToken)
    {
        var pending = CapturePendingAuditEntries();
        var recordChanges = CaptureRecordChanges();
        if (pending.Count == 0)
        {
            try
            {
                var writtenZero = await base.SaveChangesAsync(cancellationToken);
                QueueRecordSignals(recordChanges);
                if (Database.CurrentTransaction is null)
                    await FlushSignalsAsync(cancellationToken);
                return writtenZero;
            }
            catch
            {
                if (Database.CurrentTransaction is null)
                    DiscardSignals();
                throw;
            }
        }

        var ownsTransaction = Database.IsRelational() && Database.CurrentTransaction is null;
        await using var tx = ownsTransaction ? await Database.BeginTransactionAsync(cancellationToken) : null;
        try
        {
            await VoidedSampleBackstop.EnsureNoVoidedSampleAsync(this, _voidScopeSampleIds, cancellationToken);
            var written = await base.SaveChangesAsync(cancellationToken);
            QueueRecordSignals(recordChanges);
            AddAuditLogs(pending);
            written += await base.SaveChangesAsync(cancellationToken);
            if (tx is not null)
                await tx.CommitAsync(cancellationToken);
            if (Database.CurrentTransaction is null)
                await FlushSignalsAsync(cancellationToken);
            return written;
        }
        catch
        {
            if (ownsTransaction || Database.CurrentTransaction is null)
                DiscardSignals();
            throw;
        }
    }

    // "Changed by someone else" banner support. Entity type -> the record type name that
    // LiveHub.WatchRecord accepts. Signals are only queued here (data-free; flushed after commit
    // and discarded on rollback by the save paths above); no audit behaviour depends on this.
    private static readonly IReadOnlyDictionary<Type, string> RecordSignalTypes = new Dictionary<Type, string>
    {
        [typeof(Sample)] = "sample",
        [typeof(TestOrder)] = "testOrder",
        [typeof(DocumentMaster)] = "document",
        [typeof(Specification)] = "specification",
        [typeof(Equipment)] = "equipment",
        [typeof(SolutionMaster)] = "solutionMaster",
        [typeof(MaterialMasterEntry)] = "materialMasterEntry",
        [typeof(Item)] = "item",
        [typeof(Department)] = "department",
        [typeof(Room)] = "room",
        [typeof(RoomTestConfiguration)] = "roomTestConfiguration",
        [typeof(WaterDepartment)] = "waterDepartment",
        [typeof(WaterSamplingPoint)] = "waterSamplingPoint",
        [typeof(WaterPointLabFrequency)] = "waterPointLabFrequency",
        [typeof(Machine)] = "machine",
        [typeof(MachinePart)] = "machinePart",
        [typeof(MachinePartConfiguration)] = "machinePartConfiguration"
    };

    private sealed record RecordChange(
        Microsoft.EntityFrameworkCore.ChangeTracking.EntityEntry Entry, string Type, int? KnownId);

    private List<RecordChange> CaptureRecordChanges()
    {
        var changes = new List<RecordChange>();
        foreach (var entry in ChangeTracker.Entries())
        {
            if (entry.State is not (EntityState.Added or EntityState.Modified or EntityState.Deleted))
                continue;
            if (!RecordSignalTypes.TryGetValue(entry.Entity.GetType(), out var type))
                continue;
            // An added row has only a temporary key until it is inserted; read it after the save.
            int? knownId = entry.State == EntityState.Added ? null : ReadIntId(entry);
            changes.Add(new RecordChange(entry, type, knownId));
        }
        return changes;
    }

    private void QueueRecordSignals(List<RecordChange> changes)
    {
        foreach (var change in changes)
        {
            var id = change.KnownId ?? ReadIntId(change.Entry);
            if (id is > 0)
                QueueSignal(LiveSignalKinds.Record, $"record:{change.Type}:{id}", CurrentUserId);
        }
    }

    private static int? ReadIntId(Microsoft.EntityFrameworkCore.ChangeTracking.EntityEntry entry)
    {
        var property = entry.Metadata.FindProperty("Id");
        return property is not null && entry.Property("Id").CurrentValue is int id ? id : null;
    }

    private sealed record PendingAuditEntry(
        Microsoft.EntityFrameworkCore.ChangeTracking.EntityEntry Entry,
        string Action,
        string? PreviousValue,
        string? Reason,
        AuditLog? Completed);

    // Entity types the automatic capture skips. Public so the redaction
    // architecture test scans exactly the entities that DO reach AuditLogs.
    public static readonly IReadOnlySet<Type> AuditCaptureExcludedTypes = new HashSet<Type>
    {
        // append-only API access log; user-approved 2026-11-11, re-confirmed 2026-12-02
        typeof(ApiAccessLogEntry),
        typeof(AuditLog),
        typeof(AuditEventChange), // append-only; excluded to prevent recursive audit
        typeof(MaterialDocumentAccessLog), // append-only; excluded to prevent recursive audit
        typeof(EquipmentDocumentAccessLog), // append-only; excluded to prevent recursive audit
        typeof(Incident), // operational error monitoring; not a GxP record
        typeof(ErrorLog), // operational error monitoring; not a GxP record
        typeof(BackgroundJobRun), // operational run log; a row per pass would be noise. Manual triggers are audited as security events
        typeof(BackupRun), // operational backup status, written by backup.sh; not a GxP record
        typeof(RefreshToken), // session state; recorded in the Security Audit Trail instead
        typeof(MfaChallenge), // short-lived login state; every outcome is recorded by MfaService as an explicit security event
        typeof(SsoPendingRequest), // short-lived sign-in state; outcomes are recorded as explicit security events
        typeof(SsoExchangeCode), // short-lived sign-in state; outcomes are recorded as explicit security events
        typeof(NotificationLog), // derived reminders and read state; not a GxP record
        typeof(EmailOutbox), // operational send queue; the notification itself is the record (approved 2026-11-11)
        typeof(EscalationEvent), // fire-once ledger for escalation rules; the rule is audited (approved 2026-11-11)
        typeof(InstrumentIngestPayload), // append-only by DB trigger; hashes carried by the explicit ingest audit event
        typeof(SecurityAuditEvent), // security evidence, not a GxP record; also prevents recursive audit
        typeof(SystemSetting), // audited explicitly (Configuration category, with reason and signature) by SystemSettingsService
        typeof(SystemSettingVersion), // append-only by DB trigger; is itself the change history
        typeof(AccessReview), // immutable snapshot (DB trigger); audited explicitly by AccessReviewService, which would otherwise copy the whole report into AuditLogs
        typeof(AccessReviewFinding), // immutable once signed (DB trigger); audited explicitly by AccessReviewService
        typeof(UserUiState), // per-user interface preferences; no laboratory data (approved 2026-11-11)
        typeof(RecentRecord), // convenience list, not an access log (approved 2026-11-11)
        typeof(IntegrationInboxMessage), // integration message log; business effects audited by their services
        typeof(IntegrationOutboxMessage), // integration message log; business effects audited by their services
        typeof(ScheduledReportSnapshot) // user-approved 2026-12-09; audited explicitly with summary metadata on creation and retention delete (AccessReview precedent; avoids copying compressed RowsJson into AuditLogs)
    };

    private List<PendingAuditEntry> CapturePendingAuditEntries()
    {
        var entries = ChangeTracker.Entries()
            // IsInstanceOfType, not an exact-type lookup: a subclass of an
            // excluded type stays excluded, as the original `is not` chain did.
            .Where(e => !AuditCaptureExcludedTypes.Any(t => t.IsInstanceOfType(e.Entity)) &&
                        (e.State == EntityState.Added || e.State == EntityState.Modified || e.State == EntityState.Deleted))
            .ToList();

        var pending = new List<PendingAuditEntry>(entries.Count);
        foreach (var entry in entries)
        {
            _nextAuditReasons.Remove(entry.Entity, out var reason);
            switch (entry.State)
            {
                case EntityState.Added:
                    pending.Add(new PendingAuditEntry(entry, "Create", null, reason, null));
                    break;
                case EntityState.Modified:
                    pending.Add(new PendingAuditEntry(entry, "Update", SerializeValues(entry.OriginalValues), reason, null));
                    break;
                case EntityState.Deleted:
                    // A deleted row already has its real key, and after the
                    // save the tracker lets go of it - finish it now.
                    var previousValue = SerializeValues(entry.OriginalValues);
                    pending.Add(new PendingAuditEntry(entry, "Delete", previousValue, reason, BuildAuditLog(entry, "Delete", previousValue, null, reason)));
                    break;
            }
        }
        return pending;
    }

    private void AddAuditLogs(List<PendingAuditEntry> pending)
    {
        foreach (var p in pending)
        {
            AuditLogs.Add(p.Completed ?? BuildAuditLog(p.Entry, p.Action, p.PreviousValue, SerializeValues(p.Entry.CurrentValues), p.Reason));
        }
    }

    // A credential hash (marked [AuditRedacted]) must never reach the
    // immutable audit table: the change is still recorded, the value is not.
    private static readonly ConcurrentDictionary<PropertyInfo, bool> RedactedProperties = new();

    private static bool IsAuditRedacted(IProperty property) =>
        // Shadow properties have no CLR member, so nothing can mark them.
        property.PropertyInfo is { } member &&
        RedactedProperties.GetOrAdd(member, m => m.IsDefined(typeof(AuditRedactedAttribute), inherit: true));

    private static string SerializeValues(Microsoft.EntityFrameworkCore.ChangeTracking.PropertyValues values) =>
        JsonSerializer.Serialize(values.Properties.ToDictionary(
            p => p.Name,
            p => IsAuditRedacted(p) ? AuditRedactedAttribute.RedactedValue : values[p]));

    private AuditLog BuildAuditLog(Microsoft.EntityFrameworkCore.ChangeTracking.EntityEntry entry, string action, string? previousValue, string? newValue, string? reasonOverride)
    {
        var auditReason = reasonOverride ?? CurrentReason;
        var idProperty = entry.Properties.FirstOrDefault(p => p.Metadata.Name == "Id");
        var entityId = idProperty?.CurrentValue?.ToString();
        if (entityId is null && entry.Metadata.FindPrimaryKey() is { Properties: { Count: > 0 } pk })
        {
            entityId = string.Join(":", pk.Select(p => entry.Property(p.Name).CurrentValue?.ToString()));
        }

        // An instrument agent has no user id: record it as the System actor
        // with the agent's code, and no user. If a user id is also present the
        // user wins and the agent code is ignored. A background worker (a
        // process name and neither of the above) is recorded the same way.
        var byAgent = CurrentUserId is null && !string.IsNullOrEmpty(CurrentAgentCode);
        var byProcess = CurrentUserId is null && !byAgent && !string.IsNullOrEmpty(CurrentSystemProcessName);
        var bySystem = byAgent || byProcess;

        var audit = new AuditLog
        {
            EntityName = entry.Entity.GetType().Name,
            EntityId = entityId ?? "unknown",
            Action = action,
            PreviousValue = previousValue,
            NewValue = newValue,
            UserId = bySystem ? null : CurrentUserId ?? 0,
            ActorType = bySystem ? Domain.Enums.ActorType.System : null,
            SystemProcessName = byAgent ? $"InstrumentAgent:{CurrentAgentCode}" : byProcess ? CurrentSystemProcessName : null,
            Timestamp = _clock.GetUtcNow().UtcDateTime,
            Reason = auditReason is { Length: > 2000 } ? "See the Reason audit detail." : auditReason,
            SourceContext = CurrentSourceContext,
            BatchNumber = GetPropertyAsString(entry, "BatchNumber"),
            ControlNumber = GetPropertyAsString(entry, "ControlNumber"),
            SampleReferenceNumber = GetPropertyAsString(entry, "ReferenceNumber"),
            MediaLotNumber = GetPropertyAsString(entry, "LotNumber"),
            ReferenceStrainCode = entry.Entity is Cryovial ? GetPropertyAsString(entry, "Code") : null,
            CryovialCode = entry.Entity is Cryovial ? GetPropertyAsString(entry, "Code") : null,
            SampleId = GetPropertyAsInt(entry, "SampleId") ?? (entry.Entity is Sample ? int.TryParse(idProperty?.CurrentValue?.ToString(), out var sid) ? sid : null : null),
            TestOrderId = GetPropertyAsInt(entry, "TestOrderId") ?? (entry.Entity is TestOrder ? int.TryParse(idProperty?.CurrentValue?.ToString(), out var tid) ? tid : null : null)
        };
        if (auditReason is { Length: > 2000 } reason)
            audit.Changes.Add(new AuditEventChange { FieldName = nameof(AuditLog.Reason), NewValue = reason });
        return audit;
    }

    // Reads a named property off the entity's current values, if it
    // exists, so the searchable AuditLog columns populate themselves
    // automatically without every service having to set them manually.
    private static string? GetPropertyAsString(Microsoft.EntityFrameworkCore.ChangeTracking.EntityEntry entry, string propertyName)
    {
        var prop = entry.Properties.FirstOrDefault(p => p.Metadata.Name == propertyName);
        return prop?.CurrentValue?.ToString();
    }

    private static int? GetPropertyAsInt(Microsoft.EntityFrameworkCore.ChangeTracking.EntityEntry entry, string propertyName)
    {
        var prop = entry.Properties.FirstOrDefault(p => p.Metadata.Name == propertyName);
        return prop?.CurrentValue is int i ? i : null;
    }
}
