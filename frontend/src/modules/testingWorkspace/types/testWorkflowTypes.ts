import type { TestDefinitionOption } from "../../../hooks/useTestDefinitions";
import type { TestOrderSop } from "./sopCaptureTypes";
// Mirrors backend/MicroLIMS.API/Controllers/TestWorkflowController.cs and
// TestWorkflowEngine.cs record types. StepType/GrowthObservation/WorkflowType
// are sent and received as their C# enum's string name, never an ordinal.

export type StepType =
  | "PlateCount"
  | "BrothEnrichment"
  | "SelectiveBroth"
  | "SelectivePlating"
  | "ConfirmatoryPlating"
  | "BiochemicalTest";

export type GrowthObservation = "NoGrowth" | "GrowthNonConforming" | "GrowthConforming";

export type WorkflowType =
  | "CountTest"
  | "Observation"
  | "Measurement"
  | "Gravimetric"
  | "Qualitative"
  | "Dissolution"
  | "Disintegration"
  | "WeightVariation"
  | "Titration"
  | "HplcMethodAssay"
  | "IcpMethodAssay"
  | "UvSpectrophotometry";

export interface TestWorkflowResult {
  outcomeSummary: string;
  isDefinitive: boolean;
  allStepsComplete: boolean;
  finalResult: string | null;
  average?: number | null;
  calculatedResult?: number | null;
  status: "NextStageRequired" | "WithinLimits" | "OutOfSpecification" | string | null;
}

export type ConfirmatoryResult = "AllConforming" | "Inconclusive";

export interface SubmitBiochemicalRequest {
  stepName: string;
  biochemicalResultText: string | null;
  attachmentId: number | null;
  organismDetected: boolean;
  detectionReason?: string | null;
}

export type AnalystDecision = "SubmitAsDetected" | "ProceedToBiochemical";

export interface TestWorkflowStepDto {
  id: number;
  stepOrder: number;
  stepName: string;
  stepType: StepType;
  targetOrganismId: number | null;
  phenotypicTestType?: string | null;
  // A biochemical step can bundle more than one phenotypic test (e.g.
  // Gram Stain + Oxidase + Identification Kit) instead of chaining
  // separate steps - the analyst still submits one combined result.
  phenotypicTestTypes?: string[];
  stepMedia: { id?: number; mediaProductId: number; mediaProductName: string; tempMin: number; tempMax: number; incubationMinHours?: number; incubationMaxHours?: number; isRequired: boolean }[];
  incubationMinHours: number;
  incubationMaxHours: number;
  temperatureMin: number;
  temperatureMax: number;
  isFinalStep: boolean;
  photoRequired?: boolean;
  requiresIncubationTransfer?: boolean;
  incubationStages?: {
    stageNumber: number;
    tempMin: number;
    tempMax: number;
    incubationMinHours: number;
    incubationMaxHours: number;
  }[];
}

export interface IncubationLock {
  isLocked: boolean;
  // The open incubation's medium has no window in Test Master - locked, with no readiness time.
  windowNotConfigured?: boolean;
  incubationEndUtc: string;
  remainingSeconds: number;
  minReadyAt?: string | null;
  remainingMinimumSeconds?: number;
  stageNumber?: number;
  minimumDurationOverridden?: boolean;
  minimumDurationOverriddenAt?: string | null;
}

export interface SampleContext {
  sampleName: string;
  batchNumber: string | null;
  controlNumber: string | null;
  reason: string | null;
  systemReferenceNumber: string | null;
  sampleType: string;
  stage?: string; // present only when sampleType === "FinishedProduct" - omitted entirely otherwise, never null
  cfuUnit?: string | null;
  // Configured on the item's Specifications tab. Null means: direct-count
  // sample type (Water/EM/AfterCleaning, always forced to 1 server-side),
  // a pathogen/observation test (DF not applicable), or an item-based
  // count test with nothing configured yet.
  configuredDilutionFactor?: number | null;
}

export interface SiblingPathogenOrder {
  testOrderId: number;
  pathogenName: string;
  testCode: string;
}

export interface SharedTsbSummary {
  mediaLotNumber: string | null;
  incubatorCode: string | null;
  incubationStartUtc: string | null;
  incubationEndUtc: string | null;
  minReadyAt: string | null;
  remainingMinimumSeconds?: number;
  minimumDurationOverridden?: boolean;
  isLocked?: boolean;
  windowNotConfigured?: boolean;
  startedByUserName: string;
  isCompleted: boolean;
}

export interface PreviousStepDetail {
  stepNumber: number;
  stepName: string;
  status: "Incubating" | "Complete";
  mediaName: string | null;
  lotNumber: string | null;
  incubatorName: string | null;
  incubatorSetTemp: number | null;
  incubationStartUtc: string | null;
  incubationEndUtc: string | null;
  observation: string | null;
  isSharedSessionStep?: boolean;
}

export interface CompletedStepSummary {
  countReadingId?: number | null;
  workflowStepResultId?: number | null;
  stepOrder: number;
  stepName: string;
  stepType: StepType;
  isFinalStep: boolean;
  outcome: string | null;
  observedAt: string | null;
  reportedResult: string | null;
  calculatedResult: number | null;
  status: string | null;
}

export interface CurrentStepLocationItem {
  sampleLocationId: number;
  name: string;
  limitType: "Range" | "NotMoreThan" | "NotLessThan" | "Qualitative" | string;
  lowerLimit: number | null;
  upperLimit: number | null;
  expectedResultText: string | null;
  unit: string | null;
  specLimit: string | null;
  /** A retest judged against the limit of the first result, not the limit configured now. */
  limitOfFirstResult?: boolean;
  value: number | null;
  text: string | null;
}

export interface TestOrderLocationResponse {
  id: number;
  locationType: string;
  locationName: string;
  gradeClassification: string | null;
  alertLimit: string | null;
  actionLimit: string | null;
  specLimit: string | null;
  cfuResult: number | null;
  calculatedResult: number | null;
  reportedResult: string | null;
  rawReadings: string | null;
  status: string | null;
  enteredAt: string | null;
  limitOfFirstResult?: boolean;
}

export interface FirstResultLimitRow {
  parameterName: string | null;
  alertLimit: string | null;
  actionLimit: string | null;
  specification: string | null;
}

// The test definition's settings that decide pass or fail. A null means the engine default applied.
export type FirstResultSettings = Pick<
  TestDefinitionOption,
  | "dissolutionS1Offset" | "dissolutionS2MinOffset" | "dissolutionS3MinOffset" | "dissolutionS3MaxBelowS2Min"
  | "disintegrationStage1Units" | "disintegrationStage2Units" | "disintegrationMaxStage1Failures" | "disintegrationMinPassTotal"
  | "wvUnitCount" | "wvCapsuleS2ExtraUnits" | "evaluationBasis"
>;

export interface CurrentStepResponse extends TestOrderSop {
  biochemicalSourcePlateResultId: number | null;
  testOrderId: number;
  outsourcedToLab?: string | null;
  status?: string;
  step: TestWorkflowStepDto | null;
  stepNumber: number | null;
  totalSteps: number;
  testName: string;
  workflowType: WorkflowType;
  perContainer?: boolean;
  sampleContext: SampleContext;
  /** Set on a retest: the limit kept with the first result, which this result is judged against. */
  firstResultLimits?: FirstResultLimitRow[] | null;
  /** Set on a retest: the acceptance settings kept with the first result. */
  firstResultSettings?: FirstResultSettings | null;
  incubationLock: IncubationLock | null;
  previousSteps: PreviousStepDetail[];
  sharedTsbSummary?: SharedTsbSummary | null;
  allStepsComplete: boolean;
  finalResult: string | null;
  allSteps: { stepOrder: number; stepName: string }[];
  completedSteps: CompletedStepSummary[];
  locationEntry?: boolean;
  locations?: CurrentStepLocationItem[];
  // Legacy CountTest/EM fields, still present on the same response for those workflow types:
  incubation?: {
    id: number; mediaId?: number; equipmentId?: number;
    temperature: string; duration: string; startedAt: string; expectedReadingAt: string;
  } | null;
}

export interface StepResultDto {
  stepInstanceId: number;
  stepType: string;
  status: string;
  submittedByUserId: number;
  submittedAtUtc: string;
  nextStepUnlocked: boolean;
  workflowFinalResult: string | null;
  flags: string[];
}

export interface ConfirmatoryOutcomeDto {
  stepInstanceId: number;
  confirmatoryResult: ConfirmatoryResult;
  analystDecisionRequired: boolean;
  flags: string[];
}

export interface PermittedConfirmatoryMediaEntry {
  stepMediaId: number;
  mediaProductId: number;
  // The product's name.
  mediaName: string;
  expectedAppearance: string | null;
  tempMin: number;
  tempMax: number;
  // Every lot of the product; the analyst picks a real lot.
  availableLots: { id: number; lotNumber: string; expiryDate: string; materialId: number }[];
  // The lot recorded when plating started (null before that); observations are recorded against its material.
  selection: { materialId: number; mediaId: number; lotNumber: string; equipmentId: number } | null;
}

export interface PermittedConfirmatoryMediaResponse {
  testOrderId: number;
  stepName: string;
  organism: { id: number; name: string } | null;
  permittedMedia: PermittedConfirmatoryMediaEntry[];
}

export interface EligibleIncubatorsResponse {
  stepMediaId: number;
  tempMin: number;
  tempMax: number;
  eligibleIncubators: { id: number; name: string; code: string; setTemperature: number; calibrationStatus: string }[];
}

export interface ActionableTestOrderSummary {
  testOrderId: number;
  sampleId: number;
  sampleReference: string;
  displayName: string;
  testCode: string;
  batchNumber?: string | null;
  assignedAnalystId?: number | null;
  assignedAnalystName?: string | null;
}

export interface ExcludedResultEntryTestOrder {
  testOrderId: number;
  sampleId: number;
  sampleReference: string;
  displayName: string;
  testCode: string;
  stepName: string;
  reason: string;
}

export interface ActionableGroup {
  groupKey: string;
  actionType: string;
  stepType: string;
  stepName: string;
  testCode: string;
  sampleCount: number;
  testOrderCount: number;
  tempMin: number;
  tempMax: number;
  incubationMinHours: number;
  incubationMaxHours: number;
  permittedMaterialIds: number[];
  permittedMaterialNames: string;
  urgency: string;
  testOrders: ActionableTestOrderSummary[];
  transitionType?: string;
  transitionLabel?: string;
  targetStepName?: string;
  predecessorStepName?: string;
}

export interface ActionableGroupsResponse {
  groups: ActionableGroup[];
  excludedResultEntryCount?: number;
  excludedResultEntryTestOrders?: ExcludedResultEntryTestOrder[];
}

export interface BatchSelectMediaRequest {
  testOrderIds: number[];
  stepName: string;
  mediaLotId?: number;
  incubatorEquipmentId: number;
  incubationStartUtc?: string;
  transitionType?: string;
  targetStepName?: string;
  predecessorStepName?: string;
}

export interface BatchActionSuccessItem {
  testOrderId: number;
  sampleReference: string;
  incubationId: number;
  expectedReadingAt: string;
  message: string;
}

export interface BatchActionSkippedItem {
  testOrderId: number;
  sampleReference: string;
  reason: string;
}

export interface BatchSelectMediaResponse {
  totalRequested: number;
  succeededCount: number;
  skippedCount: number;
  succeeded: BatchActionSuccessItem[];
  skipped: BatchActionSkippedItem[];
}


// ---- Titration (spec 2026-10-03, section 5 + amendments) ----
export type TitrationType = "AcidBase" | "Redox" | "Complexometric" | "Precipitation" | "KarlFischer";
export type TitrantStrengthUnit = "Normal" | "Molar" | "MgWaterPerMl";
export type TitrantFactorState = "Valid" | "BeforeEachUse" | "Due" | "NotStandardized";

export interface TitrationTitrantInfo {
  solutionMasterId: number;
  name: string;
  nominalStrength: number;
  strengthUnit: TitrantStrengthUnit;
}

export interface TitrantPreparationOption {
  preparationId: number;
  code: string;
  expiresAt: string | null;
  factor: number | null;
  factorState: TitrantFactorState;
  standardizedAt: string | null;
  validUntil: string | null;
  standardizationId: number | null;
  standardizationTemperatureC: number | null;
  usable: boolean;
  warning: string | null;
  blockReason: string | null;
}

export interface TitrationStandardLotOption {
  materialId: number;
  lotLabel: string;
  kind: "ReferenceStandard" | "WorkingStandard";
  purityPercent: number;
  moisturePercent: number | null;
  expiryDate: string | null;
  quantityRemaining: number;
  unit: string;
}

export interface TitrationSpecInfo {
  specificationId: number;
  parameterName: string;
  resultBasis: string;
  unit: string | null;
  specLimit: string | null;
  labelClaim: number | null;
  labelClaimUnit: string | null;
}

export interface TitrationContext {
  testOrderId: number;
  testCode: string;
  displayName: string;
  titrationType: TitrationType;
  nonAqueous: boolean;
  mode: "Direct" | "Residual";
  calculation: "UspFactor" | "Relative";
  endpoint: "Visual" | "Potentiometric";
  indicator: string | null;
  equivalencyFactor: number | null;
  blankRequired: boolean;
  replicateCount: number;
  maxRsdPercent: number | null;
  tempCorrection: boolean;
  expansionCoefficient: number | null;
  excessVolumeMl: number | null;
  titrant: TitrationTitrantInfo;
  excessTitrant: TitrationTitrantInfo | null;
  titrantPreparations: TitrantPreparationOption[];
  excessPreparations: TitrantPreparationOption[];
  standardLots: TitrationStandardLotOption[];
  specifications: TitrationSpecInfo[];
}

export interface SampleMoistureResult {
  role: "LossOnDrying" | "Water";
  percent: number;
  testCode: string;
}

import type { CapturedValueInput } from "../../../services/instrumentService";

export interface RecordTitrationResultRequest {
  analysedAt: string;
  equipmentId: number | null;
  titrantPreparationId: number;
  excessPreparationId: number | null;
  blankVolumeMl: number | null;
  titrationTemperatureC: number | null;
  lossOnDryingPercent?: number | null;
  averageUnitWeightMg: number | null;
  standards: { materialId: number; weightMg: number; titreMl: number; weightCapture?: CapturedValueInput | null }[] | null;
  specificationIds: number[];
  replicates: { sampleWeightMg: number; titrantVolumeMl: number; weightCapture?: CapturedValueInput | null }[];
  dueTitrantAcknowledged?: boolean | null;
  dueTitrantJustification?: string | null;
  password: string;
  comment: string | null;
}

// ---- UV Spectrophotometry (Plan 4) ----
import type { UvCalculationMode } from "../../../services/masterDataOptions";
export type { UvCalculationMode };

export interface UvReplicateRequest {
  weightG?: number | null;
  absorbance: number;
  weightCapture?: CapturedValueInput | null;
}

export interface RecordUvParameterRequest {
  specificationId: number;
  wavelengthNm: number;
  referenceAbsorbance?: number | null;
  replicates: UvReplicateRequest[];
}

export interface RecordUvResultRequest {
  analysedAt: string;
  equipmentId: number;
  standardMaterialId?: number | null;
  standardWeightG?: number | null;
  standardAbsorbance?: number | null;
  parameters: RecordUvParameterRequest[];
  password: string;
  comment?: string | null;
  standardWeightCapture?: CapturedValueInput | null;
}

export interface ExternalReportDocument {
  id: number;
  originalFileName: string;
}

// Numeric specs (Range, NMT, NLT) send value; Qualitative and PresenceAbsence send conforms (+ observation).
export interface RecordOutsourcedParameterRequest {
  specificationId: number;
  value?: number | null;
  conforms?: boolean | null;
  observation?: string | null;
}

export interface RecordOutsourcedResultRequest {
  reportedAt: string;
  externalReportNumber: string;
  reportDocumentId: number;
  parameters: RecordOutsourcedParameterRequest[];
  password: string;
  comment?: string | null;
}

export interface CountResultRequest {
  stepName: string;
  rawPlateReadings: string[];
  dilutionFactor: number;
  dilutionFactorOverrideNote?: string;
}

export interface CountPreviewResult {
  reported: string;
  average: number | null;
  calculated: number | null;
  status: string;
  messages: string[];
}
