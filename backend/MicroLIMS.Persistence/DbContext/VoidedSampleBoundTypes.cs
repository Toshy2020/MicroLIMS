using Microsoft.EntityFrameworkCore;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Entities.Erp;
using MicroLIMS.Domain.Entities.Identification;
using MicroLIMS.Domain.Entities.Instruments;
using MicroLIMS.Domain.Entities.Quality;
using MicroLIMS.Domain.Entities.Retention;
using MicroLIMS.Domain.Entities.Stability;

namespace MicroLIMS.Persistence.DbContext;

// How an entity reaches its sample: the foreign-key properties on the entity itself that lead to a sample, directly or
// through another bound type (whose own routes are then followed). An entity can have several; a write is refused when
// ANY of them ends at a voided sample, so a row that leaves one key empty (a photo of a reading with no location) is
// still found by another. The Sample itself is reached by its own Id. Allowed lists the states in which a write is
// still accepted on a voided sample (custody of the retained physical sample).
public sealed record SampleRoute(string[] Via, EntityState[]? Allowed = null);

// G88: a voided sample is read only. Every entity that can reach a Sample through foreign keys (or, for the
// signature, event and archive tables, through an (EntityType, EntityId) pair) is either bound here to its sample or
// exempt below with its reason. VoidedSampleBoundTypesTests fails for a type that is in neither list, and for a
// foreign key of a bound type that leads to a sample and is neither a route nor on the Ignored list with a reason.
public static class VoidedSampleBoundTypes
{
    private static SampleRoute Route(params string[] via) => new(via);

    public static readonly IReadOnlyDictionary<Type, SampleRoute> Bound = new Dictionary<Type, SampleRoute>
    {
        [typeof(Sample)] = Route("Id"),
        [typeof(TestOrder)] = Route("SampleId"),
        [typeof(SampleDocument)] = Route("SampleId", "TestOrderId"),
        [typeof(SampleLocation)] = Route("SampleId", "TestOrderId"),
        [typeof(SamplePreparation)] = Route("SampleId"),
        [typeof(SampleSectionSignoff)] = Route("SampleId"),
        [typeof(ResultRecord)] = Route("SampleId", "TestOrderId"),
        [typeof(CompetencyOverride)] = Route("SampleId", "TestOrderId"),
        [typeof(ReviewExceptionList)] = Route("SampleId"),
        [typeof(ReviewExceptionTick)] = Route("SampleId"),
        [typeof(ReviewExceptionRecord)] = Route("ReviewExceptionListId", "ReviewExceptionTickId", "TestOrderId"),
        // QA closes the manual correction task that the void of an ERP-linked sample itself opens; a new task is refused.
        [typeof(ErpManualCorrectionTask)] = new SampleRoute(["SampleId"], [EntityState.Modified]),
        // Voiding a sample marks sibling waiting signature requests Outdated (and flips their targets' IsWaiting false);
        // new requests on a voided sample are refused.
        [typeof(SignatureRequest)] = new SampleRoute(["SampleId"], [EntityState.Modified]),
        [typeof(SignatureRequestTarget)] = new SampleRoute(["SignatureRequestId"], [EntityState.Modified]),
        [typeof(ExpectedSample)] = Route("SampleId"),
        [typeof(StabilityPull)] = Route("SampleId"),

        [typeof(CountTestReading)] = Route("TestOrderId"),
        [typeof(Incubation)] = Route("TestOrderId"),
        [typeof(Isolate)] = Route("TestOrderId", "SampleLocationId", "WorkflowStepResultId"),
        [typeof(MediaUsage)] = Route("TestOrderId"),
        [typeof(ParameterResult)] = Route("TestOrderId", "TestAnalysisId"),
        [typeof(PathogenObservation)] = Route("TestOrderId"),
        [typeof(Result)] = Route("TestOrderId"),
        [typeof(RoomMonitoring)] = Route("TestOrderId"),
        [typeof(TestAnalysis)] = Route("TestOrderId"),
        [typeof(TestReturnEvent)] = Route("TestOrderId"),
        [typeof(WorkflowHistory)] = Route("TestOrderId"),
        [typeof(WorkflowStepResult)] = Route("TestOrderId", "IncubationId"),
        [typeof(HplcRunSample)] = Route("TestOrderId"),
        [typeof(IcpRunSample)] = Route("TestOrderId"),
        [typeof(ResultReading)] = Route("ParameterResultId"),

        [typeof(LocationPathogenObservation)] = Route("SampleLocationId", "TestOrderId"),
        [typeof(ConfirmatoryPlateObservation)] = Route("SampleLocationId", "WorkflowStepResultId", "LocationPathogenObservationId"),
        [typeof(EvidencePhoto)] = Route("SampleLocationId", "TestOrderId", "CountTestReadingId", "WorkflowStepResultId", "MediaEvaluationChallengeId"),
        [typeof(IncubationLocation)] = Route("SampleLocationId", "IncubationId"),
        [typeof(SampleLocationTrendFlag)] = Route("SampleLocationId"),
        [typeof(ConfirmatoryMediaSelection)] = Route("WorkflowStepResultId"),

        [typeof(IncubationMedium)] = Route("IncubationId"),
        [typeof(MediaEvaluationChallenge)] = Route("IncubationId"),

        [typeof(HplcSampleReplicate)] = Route("HplcRunSampleId"),
        [typeof(HplcEvidence)] = Route("HplcRunSampleId"),
        [typeof(HplcReplicatePeak)] = Route("HplcSampleReplicateId"),
        [typeof(HplcReplicateResponse)] = Route("HplcSampleReplicateId"),
        [typeof(IcpEvidence)] = Route("IcpRunSampleId"),
        [typeof(IcpSampleConcentration)] = Route("IcpRunSampleId"),

        [typeof(IdentificationAttempt)] = Route("IsolateId"),
        [typeof(KitIdentification)] = Route("IdentificationAttemptId"),
        [typeof(VitekIdentification)] = Route("IdentificationAttemptId"),
        [typeof(SimpleTestResult)] = Route("IdentificationAttemptId"),

        [typeof(OosInvestigation)] = Route("SampleId"),
        [typeof(OosRetestPlanSample)] = Route("SampleId", "PlanId"),
        [typeof(OosInvestigationEntry)] = Route("InvestigationId"),
        [typeof(OosInvestigationResult)] = Route("InvestigationId", "TestOrderId", "SampleLocationId"),
        [typeof(OosInvestigationReopening)] = Route("InvestigationId"),
        [typeof(OosDeviationRequest)] = Route("InvestigationId"),
        [typeof(OosRetestPlan)] = Route("InvestigationId"),

        // Custody of the retained physical sample stays possible (decision 2): the row may change, events may be
        // added and an item may be taken out of a draft disposal request, but a new retained sample is not
        // registered for a voided sample.
        [typeof(RetainedSample)] = new SampleRoute(["SampleId"], [EntityState.Modified]),
        [typeof(RetainedSampleEvent)] = new SampleRoute(["RetainedSampleId"], [EntityState.Added, EntityState.Modified]),
        [typeof(DisposalRequestItem)] = new SampleRoute(["RetainedSampleId"], [EntityState.Added, EntityState.Modified, EntityState.Deleted]),
    };

    // Foreign keys of a bound type that lead to a sample but are deliberately not followed. Each with its reason.
    public static readonly IReadOnlyDictionary<(Type Type, string Property), string> Ignored = new Dictionary<(Type, string), string>
    {
        [(typeof(Sample), "OriginSampleId")] = "a live retest of a voided origin goes on; the origin is only a reference",
        [(typeof(SampleLocation), "OriginLocationId")] = "the failed location a retest copies, read for its limit only; a live retest of a voided origin goes on",
        [(typeof(Sample), "StabilityPullId")] = "the pull a sample belongs to is bound by its own SampleId; this key only points back at it",
        [(typeof(Sample), "ExpectedSampleId")] = "the expected sample (ERP) the sample was received against; the expected sample is bound by its own SampleId",
        [(typeof(Sample), "OosGroupCode")] = "the sample's own group code; documents of a group are decided by VoidedSampleBackstop.GroupIsVoidedAsync",
        [(typeof(StabilityPull), "ReplacesPullId")] = "the earlier, voided pull this row replaces; it stays read only and is only named here, the new row is bound by its own SampleId",
        [(typeof(Incubation), "ParentIncubationId")] = "self reference; the same test order is followed",
        [(typeof(Isolate), "ParentIsolateId")] = "self reference; the same test order is followed",
        [(typeof(Isolate), "FinalAttemptId")] = "the isolate's own final attempt; the isolate is followed by its test order",
        [(typeof(HplcEvidence), "SupersededByEvidenceId")] = "self reference; the same run sample is followed",
        [(typeof(IcpEvidence), "SupersededByEvidenceId")] = "self reference; the same run sample is followed",
        [(typeof(OosInvestigationEntry), "ParentEntryId")] = "self reference; the same investigation is followed",
        [(typeof(RetainedSampleEvent), "CorrectsEventId")] = "self reference; the same retained sample is followed",
        [(typeof(RetainedSampleEvent), "OosInvestigationId")] = "custody of the physical sample continues while an investigation is only cited",
        [(typeof(HplcRunSample), "WorkingStandardQualificationId")] = "the standard's qualification record, whose sample is only its source material",
        [(typeof(SampleLocationTrendFlag), "FiringId")] = "the trend firing is a system record of the environmental trend worker",
        [(typeof(OosRetestPlan), "ReportableSampleId")] = "the retest sample named for reporting; the plan itself is decided by its investigation",
    };

    // Rows that name their record by (EntityType, EntityId): the entity type name is looked up in Bound, and the
    // id is that record's primary key. A name that is not bound (Media, Role, ...) is not sample-bound.
    public static readonly IReadOnlyDictionary<Type, Func<object, (string EntityType, int EntityId)>> ByEntityName =
        new Dictionary<Type, Func<object, (string, int)>>
        {
            [typeof(ElectronicSignature)] = e => (((ElectronicSignature)e).EntityType, ((ElectronicSignature)e).EntityId),
            [typeof(ReviewWorkflowEvent)] = e => (((ReviewWorkflowEvent)e).EntityType, ((ReviewWorkflowEvent)e).EntityId),
            [typeof(ArchivedRecord)] = e => (((ArchivedRecord)e).EntityType, ((ArchivedRecord)e).EntityId),
        };

    // A controlled document belongs to an OOS group code, shared by the investigations and retest samples of a chain.
    public static readonly IReadOnlySet<Type> ByGroupCode = new HashSet<Type> { typeof(OosInvestigationDocument) };

    // Entities that reach a sample but are not writes to the sample's record. Each with its reason.
    public static readonly IReadOnlyDictionary<Type, string> Exempt = new Dictionary<Type, string>
    {
        [typeof(AuditLog)] = "the audit trail is written by the system for every change, including the void",
        [typeof(NotificationLog)] = "derived reminders and read state, not a laboratory record",
        [typeof(IntegrationOutboxMessage)] = "delivery state of messages created before or by the void; new messages come only from writes that are refused",
        [typeof(SignatureRequestOutboxHold)] = "system delivery-hold ledger for outbox messages created before or by the void",
        [typeof(MasterDataImportRecord)] = "master data import ledger; its entity ids are master records, never samples",
        [typeof(LabelPrintLog)] = "printing a label is reading, the log is append only",
        [typeof(EmTrendEvaluationRequest)] = "written by the environmental trend worker, a system record",
        [typeof(EmTrendFiring)] = "written by the environmental trend worker, a system record",
        [typeof(EmTrendNotificationDelivery)] = "delivery state of a system notification",
        [typeof(AnalystQualification)] = "the analyst's qualification record; the sample is only the cited evidence",
        [typeof(QualificationAttachment)] = "attachment of the analyst's qualification record; the sample is only the cited evidence",
        [typeof(WorkingStandardQualification)] = "the standard's qualification record; the sample is only its source material",
        [typeof(WorkingStandardDocument)] = "document of the standard's qualification record; the sample is only its source material",
        [typeof(InstrumentReadingUse)] = "append-only link written in the same save as the record field that consumes the reading; that record is bound",
        [typeof(QualityRecordLink)] = "belongs to the quality record (deviation, CAPA, complaint), not to the sample; linking a voided sample stays possible",
    };
}
