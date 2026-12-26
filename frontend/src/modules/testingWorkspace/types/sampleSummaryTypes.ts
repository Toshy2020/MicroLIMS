import type { SampleApprovalDecision, SampleSignatureMeaning } from "../services/SampleSummaryService";
// Mirrors backend MicroLIMS.Application.DTOs.SampleSummaryDto and friends.

import type { CertificateOfAnalysis } from "../coaAggregation";
import type { TestOrderSop } from "./sopCaptureTypes";
import type { ProvenanceSummaryDto } from "../../../services/instrumentService";

export interface IncubationDetail {
  stepName: string;
  stageNumber: number;
  mediaLotNumber: string | null;
  mediaMaterialName: string | null;
  incubatorName: string | null;
  temperature: string | null;
  duration: string | null;
  startedAt: string;
  expectedReadingAt: string | null;
  completedAt: string | null;
  outcome: string | null;
  startedByName: string | null;
  transferredAt: string | null;
  transferredByName: string | null;
  completedByName: string | null;
  sameAnalystBothStages: boolean | null;
}

export interface ResultDetail {
  rawValue: string;
  interpretedValue: string | null;
  type: string;
  enteredByName: string;
  enteredAt: string;
}

export interface CountTestReadingDetail {
  id?: number;
  stepName: string | null;
  plateReadings: string;
  dilutionFactor: number;
  average: number;
  calculatedResult: number;
  reportedResult: string;
  alertLimit: string | null;
  actionLimit: string | null;
  specLimit: string | null;
  status: string;
  enteredByName: string;
  enteredAt: string;
}

export interface PathogenObservationDetail {
  workflowStepResultId?: number | null;
  stepName: string;
  stepOrder: number;
  observation: "NoGrowth" | "GrowthNonConforming" | "GrowthConforming";
  observedByName: string;
  observedAt: string;
}

export interface BiochemicalResultDetail {
  id?: number;
  stepName: string;
  biochemicalResultText: string;
  // The analyst's explicit interpretation - never inferred from the free
  // text. Null only for historical rows the backfill couldn't confidently
  // assign.
  organismDetected: boolean | null;
  submittedByName: string;
  submittedAt: string;
}

export interface WorkflowHistoryDetail {
  fromStep: string;
  toStep: string;
  note: string | null;
  performedByName: string;
  timestamp: string;
}

export interface SampleLocationDetail {
  sampleLocationId?: number | null;
  isolates?: { number: string; finalIdentity: string | null; voidReason: string | null }[];
  // Stable identity of the physical location (Room/MachinePart/
  // WaterSamplingPoint id) - use this to group/match rows across test
  // orders (e.g. building the Summary Matrix). locationName is a display
  // string and is NOT guaranteed unique (multiple water sampling points
  // can share the same label).
  locationKey: string;
  locationName: string;
  gradeClassification: string | null;
  alertLimit: string | null;
  actionLimit: string | null;
  specLimit: string | null;
  cfuResult: number | null;
  calculatedResult: number | null;
  reportedResult: string | null;
  status: string | null;
  // Populated at result-entry time - null for qualitative (Detected/Absent)
  // locations. Never assume "CFU" or "CFU/Plate": EM/After Cleaning/Water
  // mix CFU/plate/4 hours, CFU/25 cm2, and CFU/mL depending on sampling
  // method.
  unit: string | null;
  enteredByName: string | null;
  enteredAt: string | null;
}

export interface CompetencyOverrideManifestation {
  analystName: string;
  grantedByFullName: string;
  grantedAtUtc: string;
  meaning: string;
  reason: string;
  endedAtUtc: string | null;
}

export interface ReportableRetest {
  referenceNumber: string;
  planRevision: number;
  retestNumber: number;
  signerFullName: string;
  signedAtUtc: string;
  meaningText: string;
}

export interface TestOrderSummaryDetail extends TestOrderSop {
  isOosInvalidated?: boolean;
  competencyOverrides?: CompetencyOverrideManifestation[];
  testOrderId: number;
  testCode: string;
  testDisplayName: string;
  // Specification pass/fail text from Test Master's per-Item Specifications
  // (Item+TestCode keyed) - covers quantitative and qualitative tests
  // alike. Null when nobody has configured one for this Item/TestCode yet.
  specificationText: string | null;
  // Set only when this row was pulled in from a different (retest) sample
  // whose results resolved an OOS chain this sample's own tests were fully
  // superseded into. Null for every ordinarily-owned row.
  sourceSampleReferenceNumber?: string | null;
  status: string;
  currentStep: string;
  workflowState?: string;
  workflowStateDisplay?: string;
  usesSharedTsb?: boolean;
  isWorkflowLocked?: boolean;
  isResultEntryAllowed?: boolean;
  resultLockReason?: string | null;
  isSuperseded: boolean;
  oosInvestigationNumber?: string | null;
  reportableRetest?: ReportableRetest | null;
  // Set when an outside laboratory ran this test; the result comes from its report.
  outsourcedToLab?: string | null;
  sectionId?: number;
  sectionName?: string;
  // Set only when this TestOrder's section closed testing after another
  // lab rejected the sample (design.md §5.3) - the step (and incubation
  // stage, if any) it had reached at closure. Null for every other
  // TestOrder, including ones cancelled for unrelated reasons.
  cancelledAtStep: string | null;
  cancelledAtStage: number | null;
  incubations: IncubationDetail[];
  results: ResultDetail[];
  countTestReadings: CountTestReadingDetail[];
  // Generic TestAnalysis workflow result, null for other tests.
  analysis?: AnalysisDetail | null;
  provenanceSummary?: ProvenanceSummaryDto | null;
  pathogenObservations: PathogenObservationDetail[];
  biochemicalResults: BiochemicalResultDetail[];
  identifiedOrganisms?: string[];
  workflowHistory: WorkflowHistoryDetail[];
  locations: SampleLocationDetail[];
}

export type LaboratorySectionStatus =
  | "InTesting"
  | "UnderReview"
  | "UnderApproval"
  | "Approved"
  | "Rejected"
  | "RetestRequested"
  | "Cancelled"
  // A lab whose own open tests were closed via CloseTestingDialog after
  // another lab rejected the sample (design.md §5.3) - the backend reports
  // this section's Status as "Closed" rather than "Cancelled", which is
  // reserved for a single superseded TestOrder inside a still-open section.
  | "Closed"
  | "Voided";

export interface SampleSectionSummaryDetail {
  sectionId: number;
  sectionCode: string;
  sectionName: string;
  status: LaboratorySectionStatus;
  canView: boolean;
  reviewedByName: string | null;
  reviewedAt: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  approvalDecision: string | null;
  certificateRemarks: string | null;
  // True only when this section's own status is Approved - the
  // per-section counterpart to SampleSummary.combinedCoaAvailable.
  coaAvailable: boolean;
  // Set only for a section closed without its own decision (status ==
  // "Closed") - another lab rejected the sample and this one's
  // still-open tests were closed rather than judged.
  closedByName: string | null;
  closedAt: string | null;
  closeReason: string | null;
  // The signatures given for this laboratory only, in signing order, as the
  // server bound them to the section sign-off (every review, the decision,
  // the testing closure). Empty when the viewer cannot see the section.
  // Never match a signature to a section by name, role, position or time.
  signatures: SignatureTrailItem[];
}

export interface SamplePreparationSummary {
  amount: number;
  technique: string;
  filtrationVolume: number | null;
  washingVolume: number | null;
  diluent: string;
  neutralizer: string;
  diluentSource?: string | null;
  diluentLotCode?: string | null;
  neutralizerSource?: string | null;
  neutralizerLotCode?: string | null;
  preparedByName: string;
  preparedAt: string;
}

export interface SampleWorkflowEvent {
  eventType: string;
  performedByName: string;
  timestamp: string;
  comment: string | null;
  decision: string | null;
  sectionId?: number | null;
  sectionName?: string | null;
  detailsHidden?: boolean;
}

export interface SignatureTrailItem {
  printedName: string;
  // Full names collide across accounts, so this is what actually proves
  // two signatures came from different people on a printed record.
  username: string;
  role: string;
  meaning: string;
  // The sentence the signer attested to (21 CFR 11.50(b)), worded once on
  // the server - render this, never a local copy of the wording.
  meaningText: string;
  signedAt: string;
  comment: string | null;
}

// SampleSectionRollup.Overall(sample).ToString() - what this sample reads
// as across every laboratory once any one of them rejects, distinct from
// `status` which only follows the labs still open (design.md §5.1).
export type OverallSampleStatus =
  | "InProgress"
  | "Approved"
  | "Rejected"
  | "RetestRequested"
  | "Voided"
  | "Cancelled";

export interface SampleSummary {
  // Replacements of a final identity waiting for a Section Head or QA; the signing windows warn, never block.
  pendingReplacements?: { sectionId: number; isolateNumber: string; waitingForQa?: boolean }[];
  waitingRequests?: import("../../../services/signatureRequestService").PendingSignatureRequest[];
  reviewSignature?: SampleSignatureMeaning;
  decisionSignatures?: Partial<Record<SampleApprovalDecision, SampleSignatureMeaning>>;
  stability?: import("../../../services/stabilityService").SampleStability | null;
  labTimeZoneId?: string;
  sopCaptureStartDateUtc?: string | null;
  sampleId: number;
  referenceNumber: string;
  category: string;
  displayName: string;
  productionStage: string | null;
  causeOfTesting: string;
  batchNumber: string | null;
  grade?: string | null;
  version?: number;
  retentionQuantity?: number | null;
  retentionQuantityUnit?: string | null;
  controlNumber: string;
  status: string;
  // Status as the controlled record prints it ("In testing"), worded on
  // the server (ReportVocabulary) so the PDF and the print page agree.
  statusDisplay: string;
  receivedByName: string;
  receivedAt: string;
  sampledBy: string;
  sampleQuantity: string | null;
  mfgDate: string | null;
  expDate: string | null;
  waterSamplingPointCode: string | null;
  waterSamplingPointLocation: string | null;
  storageCondition: string | null;
  storageTimeHours: number | null;
  assignedAnalystId?: number | null;
  assignedAnalystName?: string | null;
  // Every analyst on the sample's tests - each test can have its own.
  assignedAnalystNames?: string[];
  reviewedByName: string | null;
  reviewedAt: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  approvalDecision: string | null;
  // Customer-facing remark typed by the Approver at approval only - never
  // derived from any internal review/approval comment. Null/empty renders
  // as "No remarks." wherever printed (the Product/RM/PM COA).
  certificateRemarks: string | null;
  previousProductName?: string | null;
  previousProductBatchNumber?: string | null;
  itemId?: number | null;
  previousProductItemId?: number | null;
  cleaningTechniques?: string[] | null;
  preparation: SamplePreparationSummary | null;
  testOrders: TestOrderSummaryDetail[];
  timeline: SampleWorkflowEvent[];
  signatures: SignatureTrailItem[];
  hiddenSignatureCount?: number | null;
  hiddenUnlinkedSignatureCount?: number | null;
  hiddenSignatureSections?: string[] | null;
  sections?: SampleSectionSummaryDetail[];
  allSectionsVisible?: boolean;
  // SampleSectionRollup.Overall(sample) from the backend - see
  // OverallSampleStatus above. Every backend response carries this field
  // now, so it's non-optional. Drives CloseTestingDialog's visibility,
  // the summary header badge, and the CoA "Rejected" conclusion override.
  overallStatus: OverallSampleStatus;
  // True once no lab is still open (Sample.Status is Approved or
  // Rejected) - a combined Certificate of Analysis can be generated. See
  // sections[].coaAvailable for the single-lab counterpart.
  combinedCoaAvailable: boolean;
  // The Certificate of Analysis for the whole sample and each lab, with
  // every verdict decided on the server (CertificateOfAnalysisBuilder).
  certificate: CertificateOfAnalysis;
  manualEntryCount?: number | null;
}

export type ReadingKind =
  | "Replicate"
  | "Unit"
  | "Vessel"
  | "TimePoint"
  | "Weight"
  | "Titration"
  | "Absorbance";

export type ResultBasis =
  | "MgPerKg"
  | "MgPerUnit"
  | "PercentLabelClaim"
  | "PercentAsIs"
  | "PercentDriedBasis"
  | "PercentAnhydrousBasis";


export interface ResultReadingDetail {
  id: number;
  kind: ReadingKind;
  index: number;
  stage: number | null;
  timePointMinutes: number | null;
  value1: number | null;
  value2: number | null;
  value3: number | null;
  text: string | null;
  computedValue: number | null;
  passed: boolean | null;
}

export interface ParameterResultDetail {
  id: number;
  specificationId: number;
  parameterName: string;
  reportedValue: number | null;
  reportedDisplay: string;
  unit: string | null;
  specLimit: string | null;
  resultBasis: ResultBasis | null;
  comparisonStatus: string;
  overRange: boolean;
  belowLoq: boolean;
  calculationJson: string | null;
  stageReached: number | null;
  readings: ResultReadingDetail[];
}

export interface AnalysisDetail {
  id: number;
  testOrderId: number;
  analysisType: "CountTest" | "Observation" | "Disintegration" | "WeightVariation" | "HplcMethodAssay" | "IcpMethodAssay" | string;
  equipmentId: number | null;
  equipmentCode: string | null;
  equipmentName: string | null;
  analysedAt: string;
  unitAmount: number | null;
  conditionsJson: string | null;
  validityRecordType: string | null;
  validityRecordId: number | null;
  enteredByName: string | null;
  enteredAt: string;
  comment: string | null;
  parameterResults: ParameterResultDetail[];
}

