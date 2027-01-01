import { apiClient, ifMatch, withChangeControl, withChangeReason } from "./apiClient";
import type { FieldError } from "./apiTypes";
import type { TitrationDefinitionFields } from "../modules/laboratoryConfiguration/masterDataSimple/titrationConfig";
import type { PhyschemArea } from "../modules/laboratoryConfiguration/masterDataSimple/testMasterArea";

export type MediaProductOption = {
  id: number;
  // Row version, sent back as If-Match when this record is edited.
  version?: number;
  name: string;
  code: string;
  // Inactive products can't be chosen for new lots or configurations; existing data keeps working.
  isActive: boolean;
  // Any stock lot uses it.
  hasStock: boolean;
  configurationCount: number;
  batchCount: number;
  incubationConditionCount: number;
};

type IncubationConditionValues = {
  incubationMinHours: number;
  incubationMaxHours: number;
  temperatureMin: number;
  temperatureMax: number;
};

// A time + temperature pair a media product can be incubated at. The
// product's evaluation configuration and Test Master step media each pick
// one; the server locks a condition once either count is above zero.
export type MediaIncubationConditionOption = IncubationConditionValues & {
  id: number;
  // Row version, sent back as If-Match when this record is edited.
  version?: number;
  mediaProductId: number;
  configurationCount: number;
  stepMediaCount: number;
};

type MediaConfigurationPayload = {
  mediaProductId: number;
  evaluationType: string;
  mediaIncubationConditionId: number;
  recoveryPercentMin?: number | null;
  recoveryPercentMax?: number | null;
  challenges?: {
    organismId: number;
    challengeRole?: string | null;
    expectedDescription?: string | null;
    initialInoculum?: string | null;
  }[];
};

// Step media send only the chosen condition - the server copies its
// temperature and hours onto the step medium when it saves.
export type TestWorkflowStepPayload = {
  stepName: string; incubationMinHours: number; incubationMaxHours: number;
  temperatureMin: number; temperatureMax: number; isFinalStep: boolean; stepType: string;
  targetOrganismId: number | null; phenotypicTestType: string | null; phenotypicTestTypes?: string[];
  stepMedia: { mediaProductId: number; mediaIncubationConditionId: number | null; isRequired: boolean; displayOrder: number }[];
  requiresIncubationTransfer: boolean;
  photoRequired?: boolean;
  incubationStages: { stageNumber: number; tempMin: number; tempMax: number; incubationMinHours: number; incubationMaxHours: number }[];
};

export interface SaveTestWithStepsPayload {
  test: CreateTestDefinitionPayload;
  steps: TestWorkflowStepPayload[];
  stages: CreateTestDefinitionStageReplicateRequest[];
}

export interface EquationTypeDto {
  code: string;
  name: string;
  formulaText: string;
  requiredInputs: string[];
}

export type ProductionStageRole = "Other" | "Bulk" | "InProcess" | "Finished" | "Stability";

export interface ProductionStageOption {
  id: number;
  // Row version, sent back as If-Match when this record is edited.
  version?: number;
  name: string;
  isActive: boolean;
  role: ProductionStageRole;
}

export interface TestDefinitionStageReplicateDto {
  id: number;
  // Row version, sent back as If-Match when this record is edited.
  version?: number;
  testDefinitionId: number;
  role: ProductionStageRole;
  sampleReplicates: number;
}

export interface CreateTestDefinitionStageReplicateRequest {
  role: ProductionStageRole;
  sampleReplicates: number;
}

export interface UpdateTestDefinitionStageReplicateRequest {
  sampleReplicates?: number | null;
}

export type MoistureRole = "None" | "LossOnDrying" | "Water";

export type UvCalculationMode =
  | "StandardComparison"
  | "SpecificAbsorbanceAssay"
  | "SpecificAbsorbanceValue"
  | "AbsorbanceLimit";

export type CleaningGroup = "UvScan" | "OtherTest";

export interface CreateTestDefinitionPayload extends TitrationDefinitionFields {
  code: string;
  displayName: string;
  sectionId?: number | null;
  workflowType?: string;
  equationType?: string;
  requiresSystemSuitability?: boolean;
  methodAbbreviation?: string | null;
  sstMaxRsdPercent?: number | null;
  sstMinResolution?: number | null;
  sstMaxTailingFactor?: number | null;
  sstMinTheoreticalPlates?: number | null;
  replicateCount?: number | null;
  evaluationBasis?: "Mean" | "EachValue" | "Min" | "Max" | null;
  conditionFields?: string | null;
  usesTare?: boolean | null;
  dissolutionS1Offset?: number | null;
  dissolutionS2MinOffset?: number | null;
  dissolutionS3MinOffset?: number | null;
  dissolutionS3MaxBelowS2Min?: number | null;
  disintegrationStage1Units?: number | null;
  disintegrationStage2Units?: number | null;
  disintegrationMaxStage1Failures?: number | null;
  disintegrationMinPassTotal?: number | null;
  wvUnitCount?: number | null;
  wvTabletBand1MaxMg?: number | null;
  wvTabletBand1Percent?: number | null;
  wvTabletBand2MaxMg?: number | null;
  wvTabletBand2Percent?: number | null;
  wvTabletBand3Percent?: number | null;
  wvTabletMaxOutside?: number | null;
  wvCapsuleInnerPercent?: number | null;
  wvCapsuleOuterPercent?: number | null;
  wvCapsuleS1MaxOutside?: number | null;
  wvCapsuleS1MaxForRetest?: number | null;
  wvCapsuleS2ExtraUnits?: number | null;
  wvCapsuleS2MaxOutside?: number | null;
  hplcMethodId?: number | null;
  icpMode?: "Assay" | "Impurity" | null;
  icpSampleForm?: "Solid" | "Liquid" | null;
  icpTheoreticalAmount?: number | null;
  icpSpecificGravity?: number | null;
  icpElements?: { id: number | null; symbol: string; targetPpm: number | null }[] | null;
  physchemArea?: PhyschemArea | null;
  cleaningGroup?: CleaningGroup | null;
  perContainer?: boolean;
  moistureRole?: MoistureRole;
  coaDisplayOrder?: number | null;
  requalificationMonths?: number | null;
  uvCalculationMode?: UvCalculationMode | null;
  uvSpecificAbsorbance?: number | null;
  uvTotalVolumeMl?: number | null;
  uvStandardVolumeMl?: number | null;
  uvStandardEntryId?: number | null;
}

export interface UpdateTestDefinitionPayload extends TitrationDefinitionFields {
  code?: string;
  displayName?: string;
  sectionId?: number | null;
  workflowType?: string;
  equationType?: string;
  requiresSystemSuitability?: boolean;
  methodAbbreviation?: string | null;
  sstMaxRsdPercent?: number | null;
  sstMinResolution?: number | null;
  sstMaxTailingFactor?: number | null;
  sstMinTheoreticalPlates?: number | null;
  replicateCount?: number | null;
  evaluationBasis?: "Mean" | "EachValue" | "Min" | "Max" | null;
  conditionFields?: string | null;
  usesTare?: boolean | null;
  dissolutionS1Offset?: number | null;
  dissolutionS2MinOffset?: number | null;
  dissolutionS3MinOffset?: number | null;
  dissolutionS3MaxBelowS2Min?: number | null;
  disintegrationStage1Units?: number | null;
  disintegrationStage2Units?: number | null;
  disintegrationMaxStage1Failures?: number | null;
  disintegrationMinPassTotal?: number | null;
  wvUnitCount?: number | null;
  wvTabletBand1MaxMg?: number | null;
  wvTabletBand1Percent?: number | null;
  wvTabletBand2MaxMg?: number | null;
  wvTabletBand2Percent?: number | null;
  wvTabletBand3Percent?: number | null;
  wvTabletMaxOutside?: number | null;
  wvCapsuleInnerPercent?: number | null;
  wvCapsuleOuterPercent?: number | null;
  wvCapsuleS1MaxOutside?: number | null;
  wvCapsuleS1MaxForRetest?: number | null;
  wvCapsuleS2ExtraUnits?: number | null;
  wvCapsuleS2MaxOutside?: number | null;
  hplcMethodId?: number | null;
  icpMode?: "Assay" | "Impurity" | null;
  icpSampleForm?: "Solid" | "Liquid" | null;
  icpTheoreticalAmount?: number | null;
  icpSpecificGravity?: number | null;
  icpElements?: { id: number | null; symbol: string; targetPpm: number | null }[] | null;
  physchemArea?: PhyschemArea | null;
  cleaningGroup?: CleaningGroup | null;
  perContainer?: boolean;
  moistureRole?: MoistureRole;
  coaDisplayOrder?: number | null;
  requalificationMonths?: number | null;
  changeReason?: string | null;
  uvCalculationMode?: UvCalculationMode | null;
  uvSpecificAbsorbance?: number | null;
  uvTotalVolumeMl?: number | null;
  uvStandardVolumeMl?: number | null;
  uvStandardEntryId?: number | null;
}

// Shared lookup lists used across receiving, preparation, and master
// data screens. All hit /api/masterdata/*.
export const masterDataOptions = {
  getItems: (category?: string) =>
    apiClient.get("/items").then((r) => (category ? r.data.data.filter((i: { category?: string }) => i.category === category) : r.data.data)),
  getWaterSamplingPoints: () => apiClient.get("/masterdata/water-sampling-points").then((r) => r.data.data),
  getDepartments: () => apiClient.get("/masterdata/departments").then((r) => r.data.data),
  getWaterDepartments: () => apiClient.get("/masterdata/water-departments").then((r) => r.data.data),
  getRooms: () => apiClient.get("/masterdata/rooms").then((r) => r.data.data),
  getMachines: () => apiClient.get("/masterdata/machines").then((r) => r.data.data),
  getCausesOfTesting: (signal?: AbortSignal) => apiClient.get("/masterdata/causes-of-testing", signal ? { signal } : undefined).then((r) => r.data.data),
  createCauseOfTesting: (name: string) =>
    apiClient.post("/masterdata/causes-of-testing", JSON.stringify(name), { headers: { "Content-Type": "application/json" } }).then((r) => r.data.data),
  updateCauseOfTesting: (id: number, name: string, version?: number) =>
    apiClient.put(`/masterdata/causes-of-testing/${id}`, JSON.stringify(name), { headers: { "Content-Type": "application/json", ...ifMatch(version).headers } }).then((r) => r.data.data),
  deleteCauseOfTesting: (id: number) => apiClient.delete(`/masterdata/causes-of-testing/${id}`),
  getSamplers: (signal?: AbortSignal) => apiClient.get("/masterdata/samplers", signal ? { signal } : undefined).then((r) => r.data.data),
  createSampler: (name: string) =>
    apiClient.post("/masterdata/samplers", JSON.stringify(name), { headers: { "Content-Type": "application/json" } }).then((r) => r.data.data),
  updateSampler: (id: number, name: string, version?: number) =>
    apiClient.put(`/masterdata/samplers/${id}`, JSON.stringify(name), { headers: { "Content-Type": "application/json", ...ifMatch(version).headers } }).then((r) => r.data.data),
  deleteSampler: (id: number) => apiClient.delete(`/masterdata/samplers/${id}`),
  getProductionStages: (signal?: AbortSignal): Promise<ProductionStageOption[]> => apiClient.get("/masterdata/production-stages", signal ? { signal } : undefined).then((r) => r.data.data),
  // Role is always sent: the backend keys behaviour on it, so a caller must
  // choose one rather than falling back to Other by accident.
  createProductionStage: (payload: { name: string; role: ProductionStageRole }): Promise<ProductionStageOption> =>
    apiClient.post("/masterdata/production-stages", payload).then((r) => r.data.data),
  updateProductionStage: (
    id: number,
    payload: { name: string; role: ProductionStageRole },
    version?: number
  ): Promise<ProductionStageOption> =>
    apiClient.put(`/masterdata/production-stages/${id}`, payload, ifMatch(version)).then((r) => r.data.data),
  deleteProductionStage: (id: number) => apiClient.delete(`/masterdata/production-stages/${id}`),
  getNeutralizers: () => apiClient.get("/masterdata/neutralizers").then((r) => r.data.data),
  getEquipment: (type?: string, signal?: AbortSignal) =>
    apiClient.get("/masterdata/equipment", { params: type ? { type } : {}, signal }).then((r) => r.data.data),
  getReleasedMedia: (materialId?: number, opts?: { includeExpired?: boolean; excludeId?: number }, signal?: AbortSignal) =>
    apiClient.get("/media/released", { params: { ...(materialId ? { materialId } : {}), ...opts }, signal }).then((r) => r.data.data),
  getMediaProducts: (signal?: AbortSignal) =>
    apiClient.get("/masterdata/media-products", signal ? { signal } : undefined).then((r) => r.data.data),
  createMediaProduct: (name: string, code: string) =>
    apiClient.post("/masterdata/media-products", { name, code }).then((r) => r.data.data),
  renameMediaProduct: (id: number, name: string, version?: number) =>
    apiClient.put(`/masterdata/media-products/${id}`, { name }, ifMatch(version)).then((r) => r.data.data),
  changeMediaProductCode: (id: number, code: string, reason: string, password: string) =>
    apiClient.put(`/masterdata/media-products/${id}/code`, { code, reason, password }).then((r) => r.data.data),
  setMediaProductActive: (id: number, value: boolean) =>
    apiClient.put(`/masterdata/media-products/${id}/active`, null, { params: { value } }).then((r) => r.data.data),
  deleteMediaProduct: (id: number) => apiClient.delete(`/masterdata/media-products/${id}`),
  getMediaIncubationConditions: (mediaProductId?: number, signal?: AbortSignal): Promise<MediaIncubationConditionOption[]> =>
    apiClient.get("/masterdata/media-incubation-conditions", { params: mediaProductId ? { mediaProductId } : {}, signal }).then((r) => r.data.data),
  createMediaIncubationCondition: (payload: IncubationConditionValues & { mediaProductId: number }) =>
    apiClient.post("/masterdata/media-incubation-conditions", payload).then((r) => r.data.data),
  updateMediaIncubationCondition: (id: number, payload: IncubationConditionValues, version?: number) =>
    apiClient.put(`/masterdata/media-incubation-conditions/${id}`, payload, ifMatch(version)).then((r) => r.data.data),
  deleteMediaIncubationCondition: (id: number) => apiClient.delete(`/masterdata/media-incubation-conditions/${id}`),
  getMediaConfigurations: (signal?: AbortSignal) =>
    apiClient.get("/masterdata/media-configurations", signal ? { signal } : undefined).then((r) => r.data.data),
  createMediaConfiguration: (payload: MediaConfigurationPayload) =>
    apiClient.post("/masterdata/media-configurations", payload).then((r) => r.data.data),
  updateMediaConfiguration: (id: number, payload: MediaConfigurationPayload, version?: number) =>
    apiClient.put(`/masterdata/media-configurations/${id}`, payload, ifMatch(version)).then((r) => r.data.data),
  deleteMediaConfiguration: (id: number) => apiClient.delete(`/masterdata/media-configurations/${id}`),
  getOrganisms: (signal?: AbortSignal) => apiClient.get("/masterdata/organisms", signal ? { signal } : undefined).then((r) => r.data.data),
  createOrganism: (scientificName: string, atccNumber?: string | null, commonName?: string | null, description?: string | null, genus?: string | null) =>
    apiClient.post("/masterdata/organisms", { scientificName, atccNumber: atccNumber || null, commonName: commonName || null, description: description || null, genus: genus || null }).then((r) => r.data.data),
  updateOrganism: (id: number, scientificName: string, atccNumber?: string | null, commonName?: string | null, description?: string | null, version?: number, genus?: string | null) =>
    apiClient.put(`/masterdata/organisms/${id}`, { scientificName, atccNumber: atccNumber || null, commonName: commonName || null, description: description || null, genus: genus || null }, ifMatch(version)).then((r) => r.data.data),
  deleteOrganism: (id: number) => apiClient.delete(`/masterdata/organisms/${id}`),
  getEquationTypes: (signal?: AbortSignal): Promise<EquationTypeDto[]> =>
    apiClient.get("/masterdata/equation-types", signal ? { signal } : undefined).then((r) => r.data.data || []),
  getTestDefinitions: () => apiClient.get("/masterdata/test-definitions").then((r) => r.data.data),
  getEditableTestCodes: (): Promise<string[]> =>
    apiClient.get("/masterdata/test-definitions/editable-codes").then((r) => r.data.data || []),
  // Every write below that the change-control gate covers (CONF-227) takes a trailing optional
  // changeControl: the approved change control number, sent as X-Change-Control on that one request.
  createTestDefinition: (codeOrPayload: string | CreateTestDefinitionPayload, displayName?: string, sectionId?: number | null, changeControl?: string) => {
    const payload = typeof codeOrPayload === "string"
      ? { code: codeOrPayload, displayName: displayName ?? codeOrPayload, ...(sectionId != null ? { sectionId } : {}) }
      : codeOrPayload;
    return (changeControl
      ? apiClient.post("/masterdata/test-definitions", payload, withChangeControl(undefined, changeControl))
      : apiClient.post("/masterdata/test-definitions", payload)
    ).then((r) => r.data.data);
  },
  createTestWithSteps: (payload: SaveTestWithStepsPayload, changeControl?: string) =>
    (changeControl
      ? apiClient.post("/masterdata/test-definitions/with-steps", payload, withChangeControl(undefined, changeControl))
      : apiClient.post("/masterdata/test-definitions/with-steps", payload)
    ).then((r) => r.data.data),
  updateTestDefinition: (id: number, codeOrPayload: string | UpdateTestDefinitionPayload, displayName?: string, sectionId?: number | null, version?: number, reason?: string, changeControl?: string) => {
    const payload = typeof codeOrPayload === "string"
      ? { code: codeOrPayload, displayName: displayName ?? codeOrPayload, ...(sectionId != null ? { sectionId } : {}) }
      : codeOrPayload;
    return apiClient.put(`/masterdata/test-definitions/${id}`, payload, withChangeControl(withChangeReason(version, reason), changeControl)).then((r) => r.data.data);
  },
  freezeTestDefinition: (id: number, version?: number, reason?: string, changeControl?: string) =>
    apiClient.put(`/masterdata/test-definitions/${id}/freeze`, undefined, withChangeControl(withChangeReason(version, reason), changeControl)).then((r) => r.data.data),
  unfreezeTestDefinition: (id: number, version?: number, reason?: string, changeControl?: string) =>
    apiClient.put(`/masterdata/test-definitions/${id}/unfreeze`, undefined, withChangeControl(withChangeReason(version, reason), changeControl)).then((r) => r.data.data),
  validateTestDefinition: (payload: CreateTestDefinitionPayload | UpdateTestDefinitionPayload, id?: number): Promise<FieldError[]> =>
    apiClient
      .post(id != null ? `/masterdata/test-definitions/validate?id=${id}` : "/masterdata/test-definitions/validate", payload)
      .then((r) => r.data.data ?? []),
  updateWorkflowType: (testDefinitionId: number, workflowType: string, version?: number, changeControl?: string) =>
    apiClient.put(`/masterdata/test-definitions/${testDefinitionId}/workflow-type`, { workflowType }, withChangeControl(ifMatch(version), changeControl)).then((r) => r.data.data),
  getTestWorkflowSteps: (testDefinitionId: number) =>
    apiClient.get(`/masterdata/test-definitions/${testDefinitionId}/steps`).then((r) => r.data.data),
  getTestDefinitionStageReplicates: (testDefinitionId: number): Promise<TestDefinitionStageReplicateDto[]> =>
    apiClient.get(`/masterdata/test-definitions/${testDefinitionId}/stage-replicates`).then((r) => r.data.data),
  createTestDefinitionStageReplicate: (testDefinitionId: number, payload: CreateTestDefinitionStageReplicateRequest, changeControl?: string): Promise<TestDefinitionStageReplicateDto> =>
    (changeControl
      ? apiClient.post(`/masterdata/test-definitions/${testDefinitionId}/stage-replicates`, payload, withChangeControl(undefined, changeControl))
      : apiClient.post(`/masterdata/test-definitions/${testDefinitionId}/stage-replicates`, payload)
    ).then((r) => r.data.data),
  updateTestDefinitionStageReplicate: (testDefinitionId: number, replicateId: number, payload: UpdateTestDefinitionStageReplicateRequest, version?: number, changeControl?: string): Promise<TestDefinitionStageReplicateDto> =>
    apiClient.put(`/masterdata/test-definitions/${testDefinitionId}/stage-replicates/${replicateId}`, payload, withChangeControl(ifMatch(version), changeControl)).then((r) => r.data.data),
  deleteTestDefinitionStageReplicate: (testDefinitionId: number, replicateId: number, changeControl?: string): Promise<{ message?: string; deleted?: boolean }> =>
    (changeControl
      ? apiClient.delete(`/masterdata/test-definitions/${testDefinitionId}/stage-replicates/${replicateId}`, withChangeControl(undefined, changeControl))
      : apiClient.delete(`/masterdata/test-definitions/${testDefinitionId}/stage-replicates/${replicateId}`)
    ).then((r) => r.data.data),
  getMaterials: (type?: string) =>
    apiClient.get("/inventory/materials", { params: type ? { type } : {} }).then((r) => r.data.data),
  createTestWorkflowStep: (testDefinitionId: number, payload: TestWorkflowStepPayload, changeControl?: string) =>
    (changeControl
      ? apiClient.post(`/masterdata/test-definitions/${testDefinitionId}/steps`, payload, withChangeControl(undefined, changeControl))
      : apiClient.post(`/masterdata/test-definitions/${testDefinitionId}/steps`, payload)
    ).then((r) => r.data.data),
  updateTestWorkflowStep: (stepId: number, payload: TestWorkflowStepPayload, version?: number, changeControl?: string) =>
    apiClient.put(`/masterdata/test-definitions/steps/${stepId}`, payload, withChangeControl(ifMatch(version), changeControl)).then((r) => r.data.data),
  moveTestWorkflowStep: (stepId: number, direction: "up" | "down", version?: number, changeControl?: string) =>
    apiClient.put(`/masterdata/test-definitions/steps/${stepId}/move`, { direction }, withChangeControl(ifMatch(version), changeControl)).then((r) => r.data.data),
  deleteTestWorkflowStep: (stepId: number, version?: number, changeControl?: string) =>
    apiClient.delete(`/masterdata/test-definitions/steps/${stepId}`, withChangeControl(ifMatch(version), changeControl))
};

// "18–24 h at 35–37 °C" - how an incubation condition is shown everywhere.
export const incubationConditionLabel = (c: IncubationConditionValues) =>
  `${c.incubationMinHours}–${c.incubationMaxHours} h at ${c.temperatureMin}–${c.temperatureMax} °C`;

// MediaType is a fixed set of 4 rows, one per MediaClass - it no longer
// has a Name/Code, so this is the friendly label used everywhere a
// media type is shown in a dropdown or table.
const MEDIA_CLASS_LABELS: Record<string, string> = {
  GeneralAgar: "General Agar",
  GeneralBroth: "General Broth",
  SelectiveAgar: "Selective Agar",
  SelectiveBroth: "Selective Broth"
};
export const mediaClassLabel = (mediaClass?: string) => (mediaClass && MEDIA_CLASS_LABELS[mediaClass]) || mediaClass || "";

// Media Evaluation - the three named tests, one per MediaClass grouping.
const EVALUATION_TYPE_LABELS: Record<string, string> = {
  GrowthPromotion: "Growth Promotion",
  IndicationInhibition: "Indication / Inhibition",
  EnrichmentCharacteristics: "Enrichment Characteristics"
};
export const evaluationTypeLabel = (t?: string) => (t && EVALUATION_TYPE_LABELS[t]) || t || "";
