using MicroLIMS.Domain.Entities.Retention;
using MicroLIMS.Domain.Entities.Stability;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Entities.PublicApi;
using MicroLIMS.Domain.Entities.Instruments;
using MicroLIMS.Domain.Entities.Quality;
using MicroLIMS.Domain.Entities.Reports;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Infrastructure;

namespace MicroLIMS.Application.Abstractions.Persistence;

// The database as the Application layer sees it. IMicroLimsDbContext
// (Persistence) implements it; Application depends only on this, so the
// provider, the model configuration and the audit-trail machinery stay in
// Persistence.
public interface IMicroLimsDbContext
{
    // Who is making the change, for the audit trail. Set per request.
    int? CurrentUserId { get; set; }

    // The instrument agent making the change, when there is no user. Ignored
    // if CurrentUserId is set.
    string? CurrentAgentCode { get; set; }

    // The hosted worker making the change, when there is no user or agent.
    // Audit rows then name the System actor and this process.
    string? CurrentSystemProcessName { get; set; }

    // The Version of the record the client's form was loaded with, from the
    // request's If-Match header. Null when the client sent none. Checked by
    // RecordVersion.EnsureCurrent.
    uint? ExpectedVersion { get; set; }

    // Why the change in progress is being made (an administrator's stated
    // reason). The automatic audit capture copies it into AuditLog.Reason
    // for every row the save produces. Set per operation, never from JSON.
    string? CurrentReason { get; set; }
    void SetNextAuditReason(object entity, string reason);
    // G88: opened only by the void of a sample, so the writes it makes after the sample holds Voided are accepted.
    IDisposable OpenVoidedSampleScope(int sampleId);

    // Exclusive per-sample lock of the void (G88); first statement of the void's transaction.
    Task LockSampleForVoidAsync(int sampleId, CancellationToken cancellationToken = default);

    // Where the change came from, when the request says so (today: the start
    // time a bench tablet reports for its local draft). The automatic audit
    // capture copies it into AuditLog.SourceContext for rows that have none.
    // Set per request by DraftContextMiddleware; never from JSON.
    string? CurrentSourceContext { get; set; }

    DbSet<User> Users { get; }
    DbSet<Role> Roles { get; }
    DbSet<Permission> Permissions { get; }
    DbSet<RolePermission> RolePermissions { get; }
    DbSet<LoginHistory> LoginHistories { get; }
    DbSet<RefreshToken> RefreshTokens { get; }
    DbSet<SecurityAuditEvent> SecurityAuditEvents { get; }
    DbSet<PasswordResetToken> PasswordResetTokens { get; }
    DbSet<PasswordHistory> PasswordHistories { get; }
    DbSet<AdminPasswordRecovery> AdminPasswordRecoveries { get; }
    DbSet<UserMfaCredential> UserMfaCredentials { get; }
    DbSet<MfaRecoveryCode> MfaRecoveryCodes { get; }
    DbSet<MfaChallenge> MfaChallenges { get; }
    DbSet<UserUiState> UserUiStates { get; }
    DbSet<RecentRecord> RecentRecords { get; }
    DbSet<TableView> TableViews { get; }
    DbSet<UserTableDefault> UserTableDefaults { get; }
    DbSet<TrustedDevice> TrustedDevices { get; }
    DbSet<SsoPendingRequest> SsoPendingRequests { get; }
    DbSet<SsoExchangeCode> SsoExchangeCodes { get; }
    DbSet<ElectronicSignature> ElectronicSignatures { get; }
    DbSet<Item> Items { get; }
    DbSet<Specification> Specifications { get; }
    DbSet<StabilityProtocol> StabilityProtocols { get; }
    DbSet<StabilityBatch> StabilityBatches { get; }
    DbSet<StabilityStudyCondition> StabilityStudyConditions { get; }
    DbSet<StabilityTimePoint> StabilityTimePoints { get; }
    DbSet<StabilityTimePointTest> StabilityTimePointTests { get; }
    DbSet<StabilityLimitSet> StabilityLimitSets { get; }
    DbSet<StabilityAmendment> StabilityAmendments { get; }
    DbSet<StorageCondition> StorageConditions { get; }
    DbSet<StabilityPlacement> StabilityPlacements { get; }
    DbSet<ChamberConditionAssignment> ChamberConditionAssignments { get; }
    DbSet<StabilityUnitMove> StabilityUnitMoves { get; }
    DbSet<StabilityDiscontinuation> StabilityDiscontinuations { get; }
    DbSet<StabilityPull> StabilityPulls { get; }
    DbSet<ChamberExcursion> ChamberExcursions { get; }
    DbSet<StabilitySectionSetting> StabilitySectionSettings { get; }
    DbSet<StabilityReport> StabilityReports { get; }
    DbSet<StabilityReportAttachment> StabilityReportAttachments { get; }
    DbSet<StorageLocation> StorageLocations { get; }
    DbSet<RetainedSample> RetainedSamples { get; }
    DbSet<RetentionRule> RetentionRules { get; }
    DbSet<DisposalRequest> DisposalRequests { get; }
    DbSet<DisposalRequestItem> DisposalRequestItems { get; }
    DbSet<RetainedSampleEvent> RetainedSampleEvents { get; }
    DbSet<SpecificationStage> SpecificationStages { get; }
    DbSet<SupplierStatedAttribute> SupplierStatedAttributes { get; }
    DbSet<Media> Media { get; }
    DbSet<MediaEvaluation> MediaEvaluations { get; }
    DbSet<MediaEvaluationChallenge> MediaEvaluationChallenges { get; }
    DbSet<MediaEvaluationPhotoSetting> MediaEvaluationPhotoSettings { get; }
    DbSet<EvidencePhoto> EvidencePhotos { get; }
    DbSet<MediaStorageEntry> MediaStorageEntries { get; }
    DbSet<MediaAdditive> MediaAdditives { get; }
    DbSet<Cryovial> Cryovials { get; }
    DbSet<IdentityConfirmationEntry> IdentityConfirmationEntries { get; }
    DbSet<ThawEvent> ThawEvents { get; }
    DbSet<BiologicalWasteDestruction> BiologicalWasteDestructions { get; }
    DbSet<BiologicalWasteDestructionItem> BiologicalWasteDestructionItems { get; }
    DbSet<NotificationLog> NotificationLogs { get; }
    DbSet<EmailOutbox> EmailOutbox { get; }
    DbSet<UserNotificationPreference> UserNotificationPreferences { get; }
    DbSet<MandatoryNotificationType> MandatoryNotificationTypes { get; }
    DbSet<EscalationRule> EscalationRules { get; }
    DbSet<EscalationEvent> EscalationEvents { get; }
    DbSet<LabWorkingHours> LabWorkingHours { get; }
    DbSet<Sample> Samples { get; }
    DbSet<SampleSectionSignoff> SampleSectionSignoffs { get; }
    DbSet<SampleTest> SampleTests { get; }
    DbSet<TestOrder> TestOrders { get; }
    DbSet<Result> Results { get; }
    DbSet<Incubation> Incubations { get; }
    DbSet<CountTestReading> CountTestReadings { get; }
    DbSet<Department> Departments { get; }
    DbSet<Room> Rooms { get; }
    DbSet<LabCalendarDate> LabCalendarDates { get; }
    DbSet<MonitoringSettings> MonitoringSettings { get; }
    DbSet<MonitoringPlanRevision> MonitoringPlanRevisions { get; }
    DbSet<MonitoringOccurrence> MonitoringOccurrences { get; }
    DbSet<MonitoringOccurrenceItem> MonitoringOccurrenceItems { get; }
    DbSet<MonitoringOccurrenceEvent> MonitoringOccurrenceEvents { get; }
    DbSet<MonitoringDeviation> MonitoringDeviations { get; }
    DbSet<EquipmentPlanRevision> EquipmentPlanRevisions { get; }
    DbSet<EquipmentTask> EquipmentTasks { get; }
    DbSet<EquipmentTaskEvent> EquipmentTaskEvents { get; }
    DbSet<MaintenanceLogEntry> MaintenanceLogEntries { get; }
    DbSet<CalendarEvent> CalendarEvents { get; }
    DbSet<CalendarEventDocument> CalendarEventDocuments { get; }
    DbSet<Machine> Machines { get; }
    DbSet<MachinePart> MachineParts { get; }
    DbSet<WaterSamplingPoint> WaterSamplingPoints { get; }
    DbSet<WaterPointLabFrequency> WaterPointLabFrequencies { get; }
    DbSet<WaterDepartment> WaterDepartments { get; }
    DbSet<EMRoom> EMRooms { get; }
    DbSet<AuditLog> AuditLogs { get; }
    DbSet<AuditEventChange> AuditEventChanges { get; }
    DbSet<Report> Reports { get; }
    DbSet<WorkflowHistory> WorkflowHistories { get; }
    DbSet<ReviewWorkflowEvent> ReviewWorkflowEvents { get; }
    DbSet<TestReturnEvent> TestReturnEvents { get; }
    DbSet<ArchivedRecord> ArchivedRecords { get; }
    DbSet<MediaUsage> MediaUsages { get; }
    DbSet<RoomMonitoring> RoomMonitorings { get; }
    DbSet<SampleLocation> SampleLocations { get; }
    DbSet<MachinePartConfiguration> MachinePartConfigurations { get; }
    DbSet<SamplingConfiguration> SamplingConfigurations { get; }
    DbSet<PathogenObservation> PathogenObservations { get; }
    DbSet<ReportSnapshot> ReportSnapshots { get; }
    DbSet<SavedReport> SavedReports { get; }
    DbSet<ReportShare> ReportShares { get; }
    DbSet<ReportSchedule> ReportSchedules { get; }
    DbSet<ReportScheduleRecipient> ReportScheduleRecipients { get; }
    DbSet<ScheduledReportSnapshot> ScheduledReportSnapshots { get; }
    DbSet<ResultRecord> ResultRecords { get; }
    DbSet<DataExportLog> DataExportLogs { get; }
    DbSet<MasterDataImport> MasterDataImports { get; }
    DbSet<MasterDataImportRecord> MasterDataImportRecords { get; }
    DbSet<CauseOfTesting> CausesOfTesting { get; }
    DbSet<Neutralizer> Neutralizers { get; }
    DbSet<Sampler> Samplers { get; }
    DbSet<ProductionStage> ProductionStages { get; }
    DbSet<Equipment> Equipment { get; }
    DbSet<ChromatographyColumn> ChromatographyColumns { get; }
    DbSet<TestDefinitionStageReplicate> TestDefinitionStageReplicates { get; }
    DbSet<TestAnalysis> TestAnalyses { get; }
    DbSet<ParameterResult> ParameterResults { get; }
    DbSet<ResultReading> ResultReadings { get; }
    DbSet<IncubatorSetPointHistory> IncubatorSetPointHistories { get; }
    DbSet<AutoclaveProgram> AutoclavePrograms { get; }
    DbSet<AutoclaveProgramHistory> AutoclaveProgramHistories { get; }
    DbSet<RoomTestConfiguration> RoomTestConfigurations { get; }
    DbSet<SamplePreparation> SamplePreparations { get; }
    DbSet<ItemPreparationConfiguration> ItemPreparationConfigurations { get; }
    DbSet<Organism> Organisms { get; }
    DbSet<WorkloadWeight> WorkloadWeights { get; }
    DbSet<WorkloadWeightHistory> WorkloadWeightHistories { get; }
    DbSet<WorkflowProfileVersion> WorkflowProfileVersions { get; }
    DbSet<KpiSetting> KpiSettings { get; }
    DbSet<AnalystAvailability> AnalystAvailabilities { get; }
    DbSet<MediaProduct> MediaProducts { get; }
    DbSet<MediaIncubationCondition> MediaIncubationConditions { get; }
    DbSet<MediaConfiguration> MediaConfigurations { get; }
    DbSet<MediaConfigurationChallenge> MediaConfigurationChallenges { get; }
    DbSet<Material> Materials { get; }
    DbSet<MaterialMasterEntry> MaterialMasterEntries { get; }
    DbSet<ReferenceOrganism> ReferenceOrganisms { get; }
    DbSet<MaterialCategory> MaterialCategories { get; }
    DbSet<MaterialCategorySection> MaterialCategorySections { get; }
    DbSet<SolutionMaster> SolutionMasters { get; }
    DbSet<SolutionComponent> SolutionComponents { get; }
    DbSet<HplcMethod> HplcMethods { get; }
    DbSet<HplcMethodAnalyte> HplcMethodAnalytes { get; }
    DbSet<TestDefinitionIcpElement> TestDefinitionIcpElements { get; }
    DbSet<HplcMethodMobilePhase> HplcMethodMobilePhases { get; }
    DbSet<HplcMethodGradientStep> HplcMethodGradientSteps { get; }
    DbSet<HplcMethodOvenStep> HplcMethodOvenSteps { get; }
    DbSet<HplcMethodImpurity> HplcMethodImpurities { get; }
    DbSet<SolutionPreparation> SolutionPreparations { get; }
    DbSet<SolutionPreparationComponent> SolutionPreparationComponents { get; }
    DbSet<SolutionPreparationStatusHistory> SolutionPreparationStatusHistories { get; }
    DbSet<TitrantStandardization> TitrantStandardizations { get; }
    DbSet<TitrantStandardizationReplicate> TitrantStandardizationReplicates { get; }
    DbSet<HplcRun> HplcRuns { get; }
    DbSet<HplcRunMobilePhase> HplcRunMobilePhases { get; }
    DbSet<HplcSstRecord> HplcSstRecords { get; }
    DbSet<HplcSstAnalyte> HplcSstAnalytes { get; }
    DbSet<HplcSstInjection> HplcSstInjections { get; }
    DbSet<HplcRunSample> HplcRunSamples { get; }
    DbSet<WorkingStandardQualification> WorkingStandardQualifications { get; }
    DbSet<WorkingStandardDocument> WorkingStandardDocuments { get; }
    DbSet<InstrumentAgent> InstrumentAgents { get; }
    DbSet<InstrumentAgentEquipment> InstrumentAgentEquipments { get; }
    DbSet<InstrumentFormat> InstrumentFormats { get; }
    DbSet<InstrumentFormatVersion> InstrumentFormatVersions { get; }
    DbSet<InstrumentReading> InstrumentReadings { get; }
    DbSet<InstrumentReadingUse> InstrumentReadingUses { get; }
    DbSet<BalanceCheckConfig> BalanceCheckConfigs { get; }
    DbSet<BalanceCheckWeight> BalanceCheckWeights { get; }
    DbSet<BalanceCheckRecord> BalanceCheckRecords { get; }
    DbSet<BalanceCheckResult> BalanceCheckResults { get; }
    DbSet<InstrumentIngest> InstrumentIngests { get; }
    DbSet<InstrumentIngestVersion> InstrumentIngestVersions { get; }
    DbSet<InstrumentIngestPayload> InstrumentIngestPayloads { get; }
    DbSet<HplcSampleReplicate> HplcSampleReplicates { get; }
    DbSet<HplcReplicateResponse> HplcReplicateResponses { get; }
    DbSet<HplcReplicatePeak> HplcReplicatePeaks { get; }
    DbSet<HplcEvidence> HplcEvidences { get; }
    DbSet<IcpRun> IcpRuns { get; }
    DbSet<IcpCalibration> IcpCalibrations { get; }
    DbSet<IcpCalibrationElement> IcpCalibrationElements { get; }
    DbSet<IcpRunSample> IcpRunSamples { get; }
    DbSet<IcpSampleConcentration> IcpSampleConcentrations { get; }
    DbSet<IcpEvidence> IcpEvidences { get; }
    DbSet<EquipmentInventory> EquipmentInventories { get; }
    DbSet<EquipmentStatusHistory> EquipmentStatusHistories { get; }
    DbSet<MaterialDocument> MaterialDocuments { get; }
    DbSet<SampleDocument> SampleDocuments { get; }
    DbSet<MaterialDocumentAccessLog> MaterialDocumentAccessLogs { get; }
    DbSet<EquipmentDocument> EquipmentDocuments { get; }
    DbSet<EquipmentDocumentAccessLog> EquipmentDocumentAccessLogs { get; }
    DbSet<ItemDocument> ItemDocuments { get; }
    DbSet<ItemDocumentAccessLog> ItemDocumentAccessLogs { get; }
    DbSet<OosInvestigationDocument> OosInvestigationDocuments { get; }
    DbSet<EmTrendNotificationDelivery> EmTrendNotificationDeliveries { get; }
    DbSet<EmSeason> EmSeasons { get; }
    DbSet<EmTrendRule> EmTrendRules { get; }
    DbSet<EmTrendRuleVersion> EmTrendRuleVersions { get; }
    DbSet<EmTrendFiring> EmTrendFirings { get; }
    DbSet<SampleLocationTrendFlag> SampleLocationTrendFlags { get; }
    DbSet<EmTrendEvaluationRequest> EmTrendEvaluationRequests { get; }
    DbSet<EmGrade> EmGrades { get; }
    DbSet<EmGradeMapping> EmGradeMappings { get; }
    DbSet<EmGradeMappingCompletion> EmGradeMappingCompletions { get; }
    DbSet<EmArea> EmAreas { get; }
    DbSet<EmAreaDrawing> EmAreaDrawings { get; }
    DbSet<EmMarker> EmMarkers { get; }
    DbSet<OosInvestigation> OosInvestigations { get; }
    DbSet<OosInvestigationResult> OosInvestigationResults { get; }
    DbSet<OosInvestigationEntry> OosInvestigationEntrys { get; }
    DbSet<OosRetestPlan> OosRetestPlans { get; }
    DbSet<OosRetestPlanSample> OosRetestPlanSamples { get; }
    DbSet<OosDeviationRequest> OosDeviationRequests { get; }
    DbSet<OosInvestigationReopening> OosInvestigationReopenings { get; }
    DbSet<OosInvestigationTemplate> OosInvestigationTemplates { get; }
    DbSet<OosChecklistItem> OosChecklistItems { get; }
    DbSet<OosCauseCategory> OosCauseCategories { get; }
    DbSet<QualityRecord> QualityRecords { get; }
    DbSet<DeviationDetail> DeviationDetails { get; }
    DbSet<CapaDetail> CapaDetails { get; }
    DbSet<ChangeControlDetail> ChangeControlDetails { get; }
    DbSet<ComplaintDetail> ComplaintDetails { get; }
    DbSet<QualityRecordStep> QualityRecordSteps { get; }
    DbSet<QualityAction> QualityActions { get; }
    DbSet<QualityRecordLink> QualityRecordLinks { get; }
    DbSet<QualityAttachment> QualityAttachments { get; }
    DbSet<QualityComment> QualityComments { get; }
    DbSet<QualityExtensionRequest> QualityExtensionRequests { get; }
    DbSet<QualityChecklistAnswer> QualityChecklistAnswers { get; }
    DbSet<QualityChecklistTemplate> QualityChecklistTemplates { get; }
    DbSet<QualityChecklistItem> QualityChecklistItems { get; }
    DbSet<QualityClassification> QualityClassifications { get; }
    DbSet<QualityDueRule> QualityDueRules { get; }
    DbSet<QualitySectionSetting> QualitySectionSettings { get; }
    DbSet<CompetencyOverride> CompetencyOverrides { get; }
    DbSet<AnalystQualification> AnalystQualifications { get; }
    DbSet<QualificationAttachment> QualificationAttachments { get; }
    DbSet<TestDefinition> TestDefinitions { get; }
    DbSet<TestWorkflowStep> TestWorkflowSteps { get; }
    DbSet<TestWorkflowStepMedia> TestWorkflowStepMedias { get; }
    DbSet<TestWorkflowStepIncubationStage> TestWorkflowStepIncubationStages { get; }
    DbSet<TestWorkflowStepPhenotypicTest> TestWorkflowStepPhenotypicTests { get; }
    DbSet<WorkflowStepResult> WorkflowStepResults { get; }
    DbSet<ConfirmatoryMediaSelection> ConfirmatoryMediaSelections { get; }
    DbSet<ConfirmatoryPlateObservation> ConfirmatoryPlateObservations { get; }
    DbSet<IncubationLocation> IncubationLocations { get; }
    DbSet<IncubationMedium> IncubationMedia { get; }
    DbSet<LocationPathogenObservation> LocationPathogenObservations { get; }
    DbSet<DiscussionPost> DiscussionPosts { get; }
    DbSet<DiscussionPostVersion> DiscussionPostVersions { get; }
    DbSet<DiscussionComment> DiscussionComments { get; }
    DbSet<DiscussionAttachment> DiscussionAttachments { get; }
    DbSet<Conversation> Conversations { get; }
    DbSet<ConversationParticipant> ConversationParticipants { get; }
    DbSet<DirectMessage> DirectMessages { get; }
    DbSet<DocumentMaster> DocumentMasters { get; }
    DbSet<DocumentRevision> DocumentRevisions { get; }
    DbSet<DocumentMasterAssignment> DocumentMasterAssignments { get; }
    DbSet<DocumentKeyword> DocumentKeywords { get; }
    DbSet<DocumentMasterSection> DocumentMasterSections { get; }
    DbSet<RevisionFile> RevisionFiles { get; }
    DbSet<DocumentType> DocumentTypes { get; }
    DbSet<DocumentDepartment> DocumentDepartments { get; }
    DbSet<DocumentSection> DocumentSections { get; }
    DbSet<SectionSelfAssignmentSetting> SectionSelfAssignmentSettings { get; }
    DbSet<CompetencySectionSetting> CompetencySectionSettings { get; }
    DbSet<ReviewSectionSetting> ReviewSectionSettings { get; }
    DbSet<ReviewExceptionTick> ReviewExceptionTicks { get; }
    DbSet<ReviewExceptionList> ReviewExceptionLists { get; }
    DbSet<ReviewExceptionRecord> ReviewExceptionRecords { get; }
    DbSet<UserOrgMembership> UserOrgMemberships { get; }
    DbSet<DocumentNumberingConfiguration> DocumentNumberingConfigurations { get; }
    DbSet<ConfigurationSetting> ConfigurationSettings { get; }
    DbSet<SystemSetting> SystemSettings { get; }
    DbSet<SystemSettingVersion> SystemSettingVersions { get; }
    DbSet<AccessReview> AccessReviews { get; }
    DbSet<AccessReviewFinding> AccessReviewFindings { get; }
    DbSet<AuditTrailReview> AuditTrailReviews { get; }
    DbSet<AuditTrailReviewFinding> AuditTrailReviewFindings { get; }
    DbSet<DocumentReviewTask> DocumentReviewTasks { get; }
    DbSet<DocumentReviewFinding> DocumentReviewFindings { get; }
    DbSet<RevisionChangeItem> RevisionChangeItems { get; }
    DbSet<RevisionImpactAssessment> RevisionImpactAssessments { get; }
    DbSet<DocumentApprovalTask> DocumentApprovalTasks { get; }
    DbSet<PeriodicReviewTask> PeriodicReviewTasks { get; }
    DbSet<PeriodicReviewFinding> PeriodicReviewFindings { get; }
    DbSet<DocumentTrainingAssignment> DocumentTrainingAssignments { get; }
    DbSet<DocumentTrainingConfiguration> DocumentTrainingConfigurations { get; }
    DbSet<DocumentRoleCurriculum> DocumentRoleCurricula { get; }
    DbSet<DocumentRoleCurriculumItem> DocumentRoleCurriculumItems { get; }
    DbSet<DocumentAcknowledgementRecord> DocumentAcknowledgementRecords { get; }
    DbSet<DocumentEscalationRecord> DocumentEscalationRecords { get; }
    DbSet<Incident> Incidents { get; }
    DbSet<ErrorLog> ErrorLogs { get; }
    DbSet<NotApplicableTest> NotApplicableTests { get; }
    DbSet<BackgroundJobRun> BackgroundJobRuns { get; }
    DbSet<BackupRun> BackupRuns { get; }
    DbSet<LabelPrintLog> LabelPrintLogs { get; }
    DbSet<LabelFormat> LabelFormats { get; }

    // Integration / ERP (E2)
    DbSet<Customer> Customers { get; }
    DbSet<ServiceAccountScope> ServiceAccountScopes { get; }
    DbSet<ApiAccessLogEntry> ApiAccessLogEntries { get; }
    DbSet<IntegrationClient> IntegrationClients { get; }
    DbSet<IntegrationClientKey> IntegrationClientKeys { get; }
    DbSet<IntegrationInboxMessage> IntegrationInboxMessages { get; }
    DbSet<IntegrationOutboxMessage> IntegrationOutboxMessages { get; }
    DbSet<WebhookSubscription> WebhookSubscriptions { get; }
    DbSet<ErpPlantMapping> ErpPlantMappings { get; }
    DbSet<ErpCategoryMapping> ErpCategoryMappings { get; }
    DbSet<ErpDecisionMapping> ErpDecisionMappings { get; }
    DbSet<ErpCharacteristicMapping> ErpCharacteristicMappings { get; }
    DbSet<ExpectedSample> ExpectedSamples { get; }
    DbSet<ErpManualCorrectionTask> ErpManualCorrectionTasks { get; }
    DbSet<SignatureRequest> SignatureRequests { get; }
    DbSet<SignatureRequestTarget> SignatureRequestTargets { get; }
    DbSet<SignatureRequestOutboxHold> SignatureRequestOutboxHolds { get; }

    DbSet<TEntity> Set<TEntity>() where TEntity : class;
    DatabaseFacade Database { get; }
    ChangeTracker ChangeTracker { get; }
    EntityEntry<TEntity> Entry<TEntity>(TEntity entity) where TEntity : class;
    EntityEntry Entry(object entity);
    EntityEntry<TEntity> Add<TEntity>(TEntity entity) where TEntity : class;
    EntityEntry<TEntity> Remove<TEntity>(TEntity entity) where TEntity : class;
    EntityEntry<TEntity> Update<TEntity>(TEntity entity) where TEntity : class;
    EntityEntry<TEntity> Attach<TEntity>(TEntity entity) where TEntity : class;
    // Both overloads, as on DbContext: with only the params one, passing a
    // List<T> would compile and try to track the list itself as an entity.
    void AddRange(params object[] entities);
    void AddRange(IEnumerable<object> entities);
    void RemoveRange(params object[] entities);
    void RemoveRange(IEnumerable<object> entities);
    int SaveChanges();
    Task<int> SaveChangesAsync(CancellationToken cancellationToken = default);

    // Saves a record whose generated identifier is guarded by the named
    // unique index(es) (see UniqueIndexNames). False when another user took the
    // same identifier first, so the caller can pick a fresh one and retry.
    Task<bool> TrySaveChangesAsync(params string[] uniqueIndexNames);
    Task<bool> TrySaveChangesAsync(CancellationToken ct, params string[] uniqueIndexNames);

    // Queues a live invalidation signal for the current unit of work.
    // Signals are deduplicated per DbContext, flushed once after the outermost
    // transaction commits, and discarded on rollback.
    void QueueSignal(string kind, string key);
    void QueueSignal(string kind, string key, int? actorUserId);
    void AfterCommit(Func<Task> callback);
    Task FlushSignalsAsync(CancellationToken cancellationToken = default);
    void DiscardSignals();
}
