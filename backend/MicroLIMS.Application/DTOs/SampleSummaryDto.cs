using System.Text.Json.Serialization;
using MicroLIMS.Application.Helpers;
using MicroLIMS.Application.Services;
using MicroLIMS.Domain.Entities;
using MicroLIMS.Domain.Enums;

namespace MicroLIMS.Application.DTOs;

public sealed record SampleSignatureMeaning(string Meaning)
{
    public string MeaningText => ReportVocabulary.SignatureMeaning(Meaning);
}

// Everything the floating Sample Summary page (reviewer/Section Head)
// needs in one call: receiving data, preparation, every TestOrder's full
// step/result history (including superseded retest rounds), the
// sample-level lifecycle timeline, and its signature trail.
// A replacement of an isolate's final identity that waits for a Section Head's signature.
public sealed record PendingReplacementDto(int SectionId, string IsolateNumber, bool WaitingForQa = false);

public class SampleSummaryDto
{
    // Left out of the response when nothing is waiting.
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<PendingReplacementDto>? PendingReplacements { get; set; }
    // Changes to this sample waiting for a second signature. Left out of the response when nothing is waiting.
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<Services.SignatureRequests.PendingSignatureRequest>? WaitingRequests { get; set; }
    public SampleSignatureMeaning ReviewSignature { get; } = new(SampleReviewService.ReviewMeaning.ToString());
    public IReadOnlyDictionary<string, SampleSignatureMeaning> DecisionSignatures { get; } =
        new[] { Domain.Enums.ApprovalDecision.Approve, Domain.Enums.ApprovalDecision.Reject,
            Domain.Enums.ApprovalDecision.NewSampleRequest, Domain.Enums.ApprovalDecision.RetestRetainedSample }
        .ToDictionary(d => d.ToString(), d => new SampleSignatureMeaning(SampleApprovalService.MeaningFor(d).ToString()));

    public Services.Stability.StabilitySampleContext? Stability { get; set; }
    public string? CustomerName { get; set; }
    public int SampleId { get; set; }
    public string ReferenceNumber { get; set; } = string.Empty;
    public string Category { get; set; } = string.Empty;
    public string DisplayName { get; set; } = string.Empty;
    public string? ProductionStage { get; set; }
    public string CauseOfTesting { get; set; } = string.Empty;
    public string? BatchNumber { get; set; }
    // Grade stated on the supplier's CoA (raw materials); null when ungraded.
    public string? Grade { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public uint Version { get; set; }
    public decimal? RetentionQuantity { get; set; }
    public string? RetentionQuantityUnit { get; set; }
    public string ControlNumber { get; set; } = string.Empty;
    public string Status { get; set; } = string.Empty;
    // Status as a controlled record prints it ("In testing", not
    // "InTesting") - one label for the PDF and the print page alike.
    public string StatusDisplay => ReportVocabulary.Humanize(Status);
    public string ReceivedByName { get; set; } = string.Empty;
    public DateTime ReceivedAt { get; set; }
    public string SampledBy { get; set; } = string.Empty;
    public string? SampleQuantity { get; set; }
    public DateTime? MfgDate { get; set; }
    public DateTime? ExpDate { get; set; }
    public string? WaterSamplingPointCode { get; set; }
    public string? WaterSamplingPointLocation { get; set; }
    public string? StorageCondition { get; set; }
    public int? StorageTimeHours { get; set; }

    public int? AssignedAnalystId { get; set; }
    public string? AssignedAnalystName { get; set; }
    // Every analyst on the sample's tests - each test can have its own.
    public List<string> AssignedAnalystNames { get; set; } = new();

    public string? ReviewedByName { get; set; }
    public DateTime? ReviewedAt { get; set; }
    public string? ApprovedByName { get; set; }
    public DateTime? ApprovedAt { get; set; }
    public string? ApprovalDecision { get; set; }
    public string? CertificateRemarks { get; set; }

    // After Cleaning Previous Product Traceability (historical free text)
    public string? PreviousProductName { get; set; }
    public string? PreviousProductBatchNumber { get; set; }

    public SamplePreparationSummaryDto? Preparation { get; set; }
    public int? ItemId { get; set; }
    public string LabTimeZoneId { get; set; } = "UTC";
    public List<TestOrderSummaryDetailDto> TestOrders { get; set; } = new();
    public List<SampleWorkflowEventDto> Timeline { get; set; } = new();
    public List<SignatureDto> Signatures { get; set; } = new();
    // Server-side count of signatures withheld because the viewer cannot see
    // their laboratory section (G42). Null when all sections are visible
    // (omitted on JSON so full-viewer payloads stay byte-for-byte unchanged);
    // always populated (0, 1, ...) when any section is hidden so clients know
    // the server filtered the list.
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? HiddenSignatureCount { get; set; }
    // Server-side count of signatures not shown because they are not linked
    // to a laboratory section while any section is hidden (G42). Omitted on
    // JSON when null so full-viewer payloads stay unchanged.
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? HiddenUnlinkedSignatureCount { get; set; }
    // Distinct names of laboratory sections whose signatures were withheld.
    // Omitted on JSON when null so full-viewer payloads stay unchanged.
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public List<string>? HiddenSignatureSections { get; set; }

    // Every laboratory section with tests on this sample and its own
    // review/approval state. TestOrders only lists the tests of sections the
    // viewer can see (CanView); AllSectionsVisible says whether this summary
    // covers the whole sample (a combined Certificate of Analysis) or only
    // some of its sections.
    public List<SampleSectionSummaryDto> Sections { get; set; } = new();
    public bool AllSectionsVisible { get; set; } = true;

    // SampleSectionRollup.Overall(sample).ToString() - what this sample
    // reads as across every laboratory (a rejection by any lab wins at
    // once), distinct from Status which only follows the labs still open.
    public string OverallStatus { get; set; } = string.Empty;
    public DateTime? SopCaptureStartDateUtc { get; set; }

    // True once no lab is still open (Sample.Status is Approved or
    // Rejected) - a Certificate of Analysis can be generated/downloaded.
    public bool CombinedCoaAvailable { get; set; }

    // The Certificate of Analysis for the whole sample and for each
    // laboratory, verdicts included - built on the server by
    // CertificateOfAnalysisBuilder from the test orders above.
    public CertificateOfAnalysisDto Certificate { get; set; } = new();

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? ManualEntryCount { get; set; }
}

public class SampleSectionSummaryDto
{
    public int SectionId { get; set; }
    public string SectionCode { get; set; } = string.Empty;
    public string SectionName { get; set; } = string.Empty;
    public string Status { get; set; } = string.Empty;
    public bool CanView { get; set; }
    public string? ReviewedByName { get; set; }
    public DateTime? ReviewedAt { get; set; }
    public string? ApprovedByName { get; set; }
    public DateTime? ApprovedAt { get; set; }
    public string? ApprovalDecision { get; set; }
    public string? CertificateRemarks { get; set; }

    // True only when this section's own status is Approved - the
    // per-section counterpart to SampleSummaryDto.CombinedCoaAvailable.
    public bool CoaAvailable { get; set; }

    // Set only for a section closed without its own decision (Status ==
    // "Closed", i.e. SectionSignoffStatus.Cancelled) - another lab
    // rejected the sample and this one's still-open tests were closed
    // rather than judged. Follow the same canView rule as ReviewedByName.
    public string? ClosedByName { get; set; }
    public DateTime? ClosedAt { get; set; }
    public string? CloseReason { get; set; }

    // The signatures given for THIS laboratory only, in signing order: every
    // review (a repeated review included), the approval/rejection/retest
    // decision and the testing closure. Bound on the server through the
    // section sign-off and the signed review record; empty when the caller
    // cannot view the section. Another laboratory's signature never appears.
    public List<SignatureDto> Signatures { get; set; } = new();
}

public class SamplePreparationSummaryDto
{
    public decimal Amount { get; set; }
    public string Technique { get; set; } = string.Empty;
    public decimal? FiltrationVolume { get; set; }
    public decimal? WashingVolume { get; set; }
    public string Diluent { get; set; } = string.Empty;
    public string Neutralizer { get; set; } = string.Empty;
    // Lot used (Media lot number, solution preparation code or stock ID); null when none was recorded.
    public string? DiluentSource { get; set; }
    public string? DiluentLotCode { get; set; }
    public string? NeutralizerSource { get; set; }
    public string? NeutralizerLotCode { get; set; }
    public string PreparedByName { get; set; } = string.Empty;
    public DateTime PreparedAt { get; set; }
}

public sealed record CompetencyOverrideDto(string AnalystName, string GrantedByFullName, DateTime GrantedAtUtc,
    string Meaning, string Reason, DateTime? EndedAtUtc);

public sealed record ReportableRetestDto(string ReferenceNumber, int PlanRevision, int RetestNumber,
    string SignerFullName, DateTime SignedAtUtc, string MeaningText);

public class TestOrderSummaryDetailDto
{
    public SopCaptureDto? SopCapture { get; set; }
    public NewerSopRevisionDto? NewerSopRevision { get; set; }
    public IReadOnlyList<CompetencyOverrideDto> CompetencyOverrides { get; init; } = [];
    public int TestOrderId { get; set; }
    public int SectionId { get; set; }
    public string SectionName { get; set; } = string.Empty;
    // Section code and the test's configured workflow type and CoA order
    // drive the Certificate of Analysis row order (CoaTestOrdering).
    public string SectionCode { get; set; } = string.Empty;
    public WorkflowType? WorkflowType { get; set; }
    public int? CoaDisplayOrder { get; set; }
    public string TestCode { get; set; } = string.Empty;
    public string TestDisplayName { get; set; } = string.Empty;
    // Set only when this row was pulled in from a different Sample - the
    // reference number of a retest sample whose results were pulled
    // through onto an OOS origin/intermediate sample whose own TestOrders
    // were fully superseded (see SampleSummaryService.ResolveEffectiveTestOrdersAsync).
    // Null for every ordinarily-owned row.
    public string? SourceSampleReferenceNumber { get; set; }
    // Specification pass/fail text for this TestOrder's TestCode, resolved
    // from Test Master's per-Item Specifications (Item+TestCode keyed) -
    // covers both quantitative and qualitative tests generically. Null
    // when nobody has configured one for this Item/TestCode pair yet.
    public string? SpecificationText { get; set; }
    public string Status { get; set; } = string.Empty;
    public string CurrentStep { get; set; } = string.Empty;
    public string WorkflowState { get; set; } = string.Empty;
    public string WorkflowStateDisplay { get; set; } = string.Empty;
    public string WorkflowStatus { get; set; } = "Pending";
    public bool UsesSharedTsb { get; set; }
    public bool IsWorkflowLocked { get; set; }
    public bool IsResultEntryAllowed { get; set; }
    public string? ResultLockReason { get; set; }
    public bool IsSuperseded { get; set; }
    public string? OosInvestigationNumber { get; set; }
    public bool IsOosInvalidated { get; set; }
    public ReportableRetestDto? ReportableRetest { get; set; }
    public string? OutsourcedToLab { get; set; }

    // Set only when this section closed testing after another lab
    // rejected the sample: the step (and incubation stage, if any) this
    // TestOrder had reached at that point (TestOrder.CancelledAtStep/Stage).
    public string? CancelledAtStep { get; set; }
    public int? CancelledAtStage { get; set; }

    public List<IncubationDetailDto> Incubations { get; set; } = new();
    public List<ResultDetailDto> Results { get; set; } = new();
    public List<CountTestReadingDetailDto> CountTestReadings { get; set; } = new();
    // Shared Result Foundation - generic test analysis, null if not a TestAnalysis workflow
    public AnalysisDetailDto? Analysis { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public ProvenanceSummaryDto? ProvenanceSummary { get; set; }
    public List<PathogenObservationDetailDto> PathogenObservations { get; set; } = new();
    public List<BiochemicalResultDetailDto> BiochemicalResults { get; set; } = new();
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<string>? IdentifiedOrganisms { get; init; }
    public List<WorkflowHistoryDetailDto> WorkflowHistory { get; set; } = new();

    // EM/After Cleaning batch results - one row per location, populated
    // instead of CountTestReadings for these TestOrders.
    public List<SampleLocationDetailDto> Locations { get; set; } = new();
}

public class SampleLocationDetailDto
{
    public int? SampleLocationId { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<ReportIsolateDto>? Isolates { get; init; }
    // The underlying physical location's stable identity (Room/MachinePart/
    // WaterSamplingPoint id, or the raw SampleLocation id as a last
    // resort) - NOT the display name. LocationName is free text and not
    // guaranteed unique (e.g. multiple water sampling points can share
    // the same "WTU" label); a frontend matrix that groups rows across
    // test orders must key on this instead, or it silently merges
    // distinct locations the same way PathogenSessionService's
    // display-name grouping once did.
    public string LocationKey { get; set; } = string.Empty;
    public string LocationName { get; set; } = string.Empty;
    public string? GradeClassification { get; set; }
    public string? AlertLimit { get; set; }
    public string? ActionLimit { get; set; }
    public string? SpecLimit { get; set; }
    public decimal? CFUResult { get; set; }
    public decimal? CalculatedResult { get; set; }
    public string? ReportedResult { get; set; }
    public ResultStatus? Status { get; set; }

    // Populated at result-entry time (IncubationStepRecorder.DeriveBatchLocationUnit)
    // - null for qualitative (pathogen Detected/Absent) locations. Never
    // assume "CFU/Plate" - EM/After Cleaning mix CFU/plate/4 hours (passive
    // air), CFU/25 cm2 (surface air / swab), and CFU/mL (rinse / water).
    public string? Unit { get; set; }
    public string? EnteredByName { get; set; }
    public DateTime? EnteredAt { get; set; }
}

public sealed record ReportIsolateDto(string Number, string? FinalIdentity, string? VoidReason);

public class IncubationDetailDto
{
    public string StepName { get; set; } = string.Empty;
    public int StageNumber { get; set; } = 1;
    public string? MediaLotNumber { get; set; }
    public string? MediaMaterialName { get; set; }
    public string? IncubatorName { get; set; }
    public string? Temperature { get; set; }
    public string? Duration { get; set; }
    public DateTime StartedAt { get; set; }
    public DateTime? ExpectedReadingAt { get; set; }
    public DateTime? CompletedAt { get; set; }
    public string? Outcome { get; set; }
    public string? StartedByName { get; set; }
    public DateTime? TransferredAt { get; set; }
    public string? TransferredByName { get; set; }
    public string? CompletedByName { get; set; }

    // Set only on the StageNumber == 2 row of a two-stage transfer step:
    // true if the same analyst started both stages, false if different
    // analysts did, null everywhere else (including every
    // RequiresIncubationTransfer = false step's single row) - explicit
    // rather than making the frontend compare two user names itself.
    public bool? SameAnalystBothStages { get; set; }
}

public class ResultDetailDto
{
    public string RawValue { get; set; } = string.Empty;
    public string? InterpretedValue { get; set; }
    public string Type { get; set; } = string.Empty;
    public string EnteredByName { get; set; } = string.Empty;
    public DateTime EnteredAt { get; set; }
}

public class AnalysisDetailDto
{
    public int Id { get; set; }
    public int TestOrderId { get; set; }
    public WorkflowType AnalysisType { get; set; }
    public int? EquipmentId { get; set; }
    public string? EquipmentCode { get; set; }
    public string? EquipmentName { get; set; }
    public DateTime AnalysedAt { get; set; }
    public decimal? UnitAmount { get; set; }
    public string? ConditionsJson { get; set; }
    public string? ValidityRecordType { get; set; }
    public int? ValidityRecordId { get; set; }
    public string? EnteredByName { get; set; }
    public DateTime EnteredAt { get; set; }
    public string? Comment { get; set; }
    public List<ParameterResultDetailDto> ParameterResults { get; set; } = new();
}

public class ParameterResultDetailDto
{
    public int Id { get; set; }
    public int? SpecificationId { get; set; }
    public string ParameterName { get; set; } = string.Empty;
    public decimal? ReportedValue { get; set; }
    public string ReportedDisplay { get; set; } = string.Empty;
    public string? Unit { get; set; }
    public string? SpecLimit { get; set; }
    public ResultBasis? ResultBasis { get; set; }
    public ResultStatus ComparisonStatus { get; set; }
    public bool OverRange { get; set; }
    public bool BelowLoq { get; set; }
    public string? CalculationJson { get; set; }
    public int? StageReached { get; set; }
    public List<ResultReadingDetailDto> Readings { get; set; } = new();
}

public class ResultReadingDetailDto
{
    public int Id { get; set; }
    public ReadingKind Kind { get; set; }
    public int Index { get; set; }
    public int? Stage { get; set; }
    public decimal? TimePointMinutes { get; set; }
    public decimal? Value1 { get; set; }
    public decimal? Value2 { get; set; }
    public decimal? Value3 { get; set; }
    public string? Text { get; set; }
    public decimal? ComputedValue { get; set; }
    public bool? Passed { get; set; }
}

public class CountTestReadingDetailDto
{
    public int Id { get; set; }
    internal string? Unit { get; set; }
    public string? StepName { get; set; }
    public string PlateReadings { get; set; } = string.Empty;
    public decimal DilutionFactor { get; set; }
    public decimal? Average { get; set; }
    public decimal? CalculatedResult { get; set; }
    public string ReportedResult { get; set; } = string.Empty;
    public string? AlertLimit { get; set; }
    public string? ActionLimit { get; set; }
    public string? SpecLimit { get; set; }
    public ResultStatus Status { get; set; }
    public bool HasNonNumericReading { get; set; }
    public string? NonNumericValue { get; set; }
    public bool RequiresReview { get; set; }
    public string EnteredByName { get; set; } = string.Empty;
    public DateTime EnteredAt { get; set; }
}

public class BiochemicalResultDetailDto
{
    public int Id { get; set; }
    public string StepName { get; set; } = string.Empty;

    public string BiochemicalResultText { get; set; } = string.Empty;

    // The analyst's explicit interpretation - never inferred from the free
    // text. Null only for pre-this-field historical rows the backfill
    // migration couldn't confidently assign (see the migration for how it
    // was actually backfilled).
    public bool? OrganismDetected { get; set; }

    public string SubmittedByName { get; set; } = string.Empty;
    public DateTime SubmittedAt { get; set; }
}

public class PathogenObservationDetailDto
{
    public int? WorkflowStepResultId { get; set; }
    public string StepName { get; set; } = string.Empty;
    public int StepOrder { get; set; }

    // The GrowthObservation enum's own name (NoGrowth /
    // GrowthNonConforming / GrowthConforming). Deliberately not a
    // boolean: collapsing it to "growth yes/no" merges the two negative
    // states with the positive one, and a GrowthNonConforming chain (the
    // target organism is absent, something else grew) then reports as
    // Detected on the GMP summary and its archived PDF.
    public string Observation { get; set; } = string.Empty;

    public string ObservedByName { get; set; } = string.Empty;
    public DateTime ObservedAt { get; set; }
}

public class WorkflowHistoryDetailDto
{
    public string FromStep { get; set; } = string.Empty;
    public string ToStep { get; set; } = string.Empty;
    public string? Note { get; set; }
    public string PerformedByName { get; set; } = string.Empty;
    public DateTime Timestamp { get; set; }
}

public class SampleWorkflowEventDto
{
    public string EventType { get; set; } = string.Empty;
    public string PerformedByName { get; set; } = string.Empty;
    public DateTime Timestamp { get; set; }
    public string? Comment { get; set; }
    public string? Decision { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? SectionId { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? SectionName { get; set; }
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool DetailsHidden { get; set; }
}
