import type {
  DosageForm,
  ExpectedPresence,
  LimitType,
  ProductionStageRole,
  RelatedSubstanceRow,
  ResultBasis,
  SpecificationDto,
  ToleranceMode
} from "../../specifications/services/SpecificationService";
import type { HplcResultMode } from "../../masterDataSimple/services/HplcMethodService";

export type SpecWizardStep = "test" | "method" | "limit" | "unit";

export const SPEC_WIZARD_STEP_ORDER: readonly SpecWizardStep[] = [
  "test",
  "method",
  "limit",
  "unit"
];

export interface SpecStageDraft {
  stageNumber: number;
  stageLabel: string;
  acceptanceCriteriaText: string;
}

export interface SpecTestSummary {
  workflowType?: string;
  equationType?: string;
  icpMode?: "Assay" | "Impurity" | null;
  uvCalculationMode?: string | null;
}

export interface SpecModelContext {
  itemId?: number;
  itemCategory?: string;
  workflowType?: string;
  testDef?: SpecTestSummary;
  hplcMethodResultMode?: HplcResultMode;
  defaultHplcAnalyteId?: number | null;
  existingSpecs?: ReadonlyArray<Pick<SpecificationDto, "id" | "testCode" | "limitType" | "displayOrder">>;
}

/**
 * Full form state + method/item context for a specification parameter.
 * Mirrors every state variable of SpecificationParameterDialog so validation
 * and payload shaping live in one place.
 */
export interface SpecFormModel {
  itemId?: number;
  editingId?: number | null;
  displayOrder?: number;
  itemCategory?: string;
  workflowType?: string;
  equationType?: string;
  uvCalculationMode?: string | null;
  hplcMethodResultMode?: HplcResultMode;
  icpMode?: "Assay" | "Impurity" | null;
  defaultHplcAnalyteId?: number | null;
  editingHasRelatedSubstanceRow?: boolean;
  editingResultBasis?: string | null;
  existingSpecs?: ReadonlyArray<Pick<SpecificationDto, "id" | "testCode" | "limitType" | "displayOrder">>;

  testCode: string;
  parameterName: string;
  productionStageRole: ProductionStageRole | "";
  grades: string[];

  resultBasis: ResultBasis | "";
  labelClaim: string;
  labelClaimUnit: string;
  hplcMethodAnalyteId: number | "";
  hplcMethodImpurityId: number | "";
  relatedSubstanceRow: RelatedSubstanceRow | "";
  icpTestElementId: number | "";

  limitType: LimitType;
  lowerLimit: string;
  upperLimit: string;
  lowerInclusive: boolean;
  upperInclusive: boolean;
  target: string;
  tolerance: string;
  toleranceMode: ToleranceMode;
  alertLimit: string;
  actionLimit: string;
  specLimit: string;
  expectedResultText: string;
  expectedState: ExpectedPresence;
  sampleQuantity: string;
  sampleQuantityUnit: string;
  stages: SpecStageDraft[];
  dosageForm: DosageForm | "";

  unit: string;
  referenceStandard: string;
  dilutionFactor: string;
}

export interface SpecMethodFlags {
  isHplcMethodAssay: boolean;
  isRelatedSubstances: boolean;
  isResidualSolvents: boolean;
  isIcpMethodAssay: boolean;
  isIcpElementalImpurities: boolean;
  isTitration: boolean;
  isUv: boolean;
  isUvLimit: boolean;
  supportsProductionStage: boolean;
  supportsGrade: boolean;
}

export function formatTrimmedDecimal(val: number | string | null | undefined): string {
  if (val == null || val === "") return "";
  const n = typeof val === "number" ? val : Number(val);
  if (Number.isNaN(n)) return String(val);
  return n.toString();
}

export function createEmptySpecFormModel(overrides: Partial<SpecFormModel> = {}): SpecFormModel {
  return {
    testCode: "",
    parameterName: "",
    productionStageRole: "",
    grades: [],
    resultBasis: "MgPerKg",
    labelClaim: "",
    labelClaimUnit: "",
    hplcMethodAnalyteId: "",
    hplcMethodImpurityId: "",
    relatedSubstanceRow: "",
    icpTestElementId: "",
    limitType: "Range",
    lowerLimit: "",
    upperLimit: "",
    lowerInclusive: true,
    upperInclusive: true,
    target: "",
    tolerance: "",
    toleranceMode: "Absolute",
    alertLimit: "",
    actionLimit: "",
    specLimit: "",
    expectedResultText: "",
    expectedState: "Absence",
    sampleQuantity: "",
    sampleQuantityUnit: "",
    stages: [],
    dosageForm: "",
    unit: "",
    referenceStandard: "",
    dilutionFactor: "",
    ...overrides
  };
}

export function resolveSpecMethodFlags(model: SpecFormModel): SpecMethodFlags {
  const isHplcMethodAssay =
    model.equationType === "HplcMethodAssay" ||
    model.workflowType === "HplcMethodAssay";
  const isRelatedSubstances =
    isHplcMethodAssay &&
    (model.hplcMethodResultMode === "RelatedSubstances" || Boolean(model.editingHasRelatedSubstanceRow));
  const isResidualSolvents =
    isHplcMethodAssay &&
    (model.hplcMethodResultMode === "ResidualSolvents" || model.editingResultBasis === "Ppm");
  const isIcpMethodAssay =
    model.equationType === "IcpMethodAssay" ||
    model.workflowType === "IcpMethodAssay";
  const isIcpElementalImpurities =
    isIcpMethodAssay && model.icpMode === "Impurity";
  const isTitration = model.workflowType === "Titration";
  const isUv = model.workflowType === "UvSpectrophotometry";
  const isUvLimit = isUv && model.uvCalculationMode === "AbsorbanceLimit";
  const supportsProductionStage = model.itemCategory === "FinishedProduct";
  const supportsGrade = model.itemCategory === "RawMaterial";

  return {
    isHplcMethodAssay,
    isRelatedSubstances,
    isResidualSolvents,
    isIcpMethodAssay,
    isIcpElementalImpurities,
    isTitration,
    isUv,
    isUvLimit,
    supportsProductionStage,
    supportsGrade
  };
}
