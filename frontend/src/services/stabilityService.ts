import { apiClient, ifMatch } from "./apiClient";
import type {
  DosageForm, ExpectedPresence, LimitType, ProductionStageRole, RelatedSubstanceRow, ResultBasis,
  ToleranceMode, UpdateSpecificationPayload
} from "../modules/laboratoryConfiguration/specifications/services/SpecificationService";
import type { OosConclusion, OosInvestigationStatus } from "./oosInvestigationService";

export const studyTypes = ["LongTerm", "Intermediate", "Accelerated", "Ongoing", "Other"] as const;
export const protocolStatuses = ["Draft", "Authored", "Approved", "Completed", "Discontinued"] as const;
export type StudyType = typeof studyTypes[number];
export type ProtocolStatus = typeof protocolStatuses[number];
export type PullStatus = "Scheduled" | "Pulled" | "Missed" | "Cancelled" | "LinkedTimeZero";
export type Meaning = "StabilityProtocolAuthored" | "StabilityProtocolApproved" | "StabilityAmendmentAuthored"
  | "StabilityAmendmentApproved" | "StabilityDiscontinued" | "StabilityTimeZeroLinked"
  | "StabilityPullJustified" | "StabilityPullReplacedLate" | "StabilityPullClosedMissed" | "StabilityConclusionSigned" | "StabilityReportApproved";

export interface SampleStability {
  protocolId: number; protocolNumber: string; conditionCode: string; conditionLabel: string;
  months: number; batchNumber: string; pullId: number;
}
export interface StudyRow {
  id: number; number: string; title: string; itemId: number; itemName: string; sectionId: number; sectionName: string;
  status: ProtocolStatus; batchesCount: number; conditions: string[]; nextDuePullDate: string | null; openPulls: number; missedPulls: number;
}
export interface StudyFilter { status?: ProtocolStatus; search?: string; page: number; pageSize: number }
export interface StudyPage { items: StudyRow[]; page: number; pageNumber: number; pageSize: number; totalCount: number; totalPages: number }
export interface CreateProtocol { title: string; itemId: number; sectionId: number; studyType: StudyType; reason: string }
export interface Protocol extends CreateProtocol {
  id: number; number: string; status: ProtocolStatus; version: number; authoredByUserId: number | null;
  authoredAtUtc: string | null; authorSignatureId: number | null; approvedByUserId: number | null;
  approvedAtUtc: string | null; approvalSignatureId: number | null; discontinuedReason: string | null;
}
export interface BatchDraft { batchNumber: string; mfgDate: string | null; expDate: string | null; batchSize: string | null; packagingDescription: string | null }
export interface TimePointDraft { months: number; windowDaysBefore: number; windowDaysAfter: number; unitsRequired: number; testCodes: string[] }
export interface ConditionFields { storageConditionId: number; pack: string; orientation: string | null; unitsPerPullSpare: number }
export interface ConditionDraft extends ConditionFields { timePoints: TimePointDraft[] }
export interface ProtocolDraft { batches: BatchDraft[]; conditions: ConditionDraft[] }
export interface Signature { id: number; entityType: string; entityId: number; signer: string; signedAtUtc: string; meaning: string; meaningText: string; comment: string | null }
export interface AmendmentChange {
  addTimePoints?: { studyConditionId: number; point: TimePointDraft }[] | null;
  addTests?: { timePointId: number; testCodes: string[] }[] | null;
  removeFutureTimePoints?: number[] | null;
  discontinueConditions?: number[] | null;
  limits?: { replacesSpecificationId: number | null; row: UpdateSpecificationPayload }[] | null;
}
export interface Amendment {
  id: number; protocolId: number; number: number; reason: string; change: AmendmentChange; status: "Draft" | "Authored" | "Approved";
  authoredByUserId: number | null; authoredAtUtc: string | null; authorSignatureId: number | null;
  approvedByUserId: number | null; approvedAtUtc: string | null; approvalSignatureId: number | null; version: number;
}
export interface Chamber {
  id: number; code: string; name: string; version: number; calibrationCurrent: boolean; storageConditionId: number | null;
}
export interface StabilitySpecification {
  id: number; version: number; itemId: number; testCode: string; alertLimit: string; actionLimit: string; specLimit: string; unit: string;
  dilutionFactor: number | null; parameterName: string; displayOrder: number; limitType: LimitType; referenceStandard: string | null;
  lowerLimit: number | null; upperLimit: number | null; lowerInclusive: boolean; upperInclusive: boolean;
  target: number | null; tolerance: number | null; toleranceMode: ToleranceMode | null;
  expectedResultText: string | null; expectedState: ExpectedPresence | null;
  sampleQuantity: number | null; sampleQuantityUnit: string | null; resultBasis: ResultBasis | null;
  labelClaim: number | null; labelClaimUnit: string | null; dosageForm: DosageForm | null;
  hplcMethodAnalyteId: number | null; icpTestElementId: number | null; hplcMethodImpurityId: number | null;
  productionStageRole: ProductionStageRole | null; grade: string | null; relatedSubstanceRow: RelatedSubstanceRow | null;
  isRetired: boolean; retiredAt: string | null; retiredByUserId: number | null;
  stages: { id: number; specificationId: number; stageNumber: number; stageLabel: string; acceptanceCriteriaText: string }[];
}
export interface Discontinuation {
  id: number; protocolId: number; batchId: number | null; studyConditionId: number | null;
  reason: string; signatureId: number; stoppedAtUtc: string;
}
export interface ProtocolDetail {
  protocol: Protocol; batches: (BatchDraft & { id: number })[];
  conditions: (ConditionFields & { id: number; conditionLabel: string | null })[];
  timePoints: (Omit<TimePointDraft, "testCodes"> & { id: number; studyConditionId: number; isRemoved: boolean })[];
  tests: { timePointId: number; testCode: string }[]; amendments: Amendment[];
  discontinuations: Discontinuation[];
  limitSets: { id: number; sequence: number; createdByAmendmentId: number | null; effectiveFromUtc: string }[];
  limits: { limitSetId: number; specification: StabilitySpecification }[];
  signatures: Signature[]; signatureMeanings: Record<Meaning, string>; chambers: Chamber[]; testCodes: string[];
}
export interface StorageConditionInput {
  code: string; name: string; temperatureC: number; temperatureToleranceC: number;
  relativeHumidityPct: number | null; relativeHumidityTolerancePct: number | null;
}
export interface StorageCondition extends StorageConditionInput { id: number; isActive: boolean; version: number }
export interface PlacementInput { batchId: number; studyConditionId: number; equipmentId: number; units: number; placementDate: string }
export interface Placement extends PlacementInput { id: number; protocolId: number; version: number }
export interface ChamberAssignment {
  id: number; equipmentId: number; storageConditionId: number; fromUtc: string; toUtc: string | null; equipmentVersion: number;
}
export interface MoveInput { fromEquipmentId: number; toEquipmentId: number; units: number; reason: string }
export interface UnitMove extends MoveInput { id: number; placementId: number; movedByUserId: number; movedAtUtc: string; placementVersion: number }
export interface PullInput { equipmentId: number; unitsTaken: number; justification?: string; password?: string }
export interface ReplaceVoidedInput extends PullInput { lateReason?: string }
export interface ExcursionInput { equipmentId: number; fromUtc: string; toUtc: string; extremeValue: number; description: string }
export interface Pull {
  id: number; placementId: number; timePointId: number; targetDate: string; windowStart: string; windowEnd: string;
  status: PullStatus; limitSetId: number | null; sampleId: number | null; pulledByUserId: number | null; pulledAtUtc: string | null;
  unitsTaken: number | null; equipmentId: number | null; calibrationJustification: string | null;
  justificationSignatureId: number | null; timeZeroSignatureId: number | null; deviationRecordId: number | null; version: number;
  canPullNow: boolean; pullBlockedReason: string | null;
  // Replacement of a voided sample (G89). The server decides every flag; the screen only shows what it is told.
  replacesPullId?: number | null; replacementReason?: string | null; replacementSignatureId?: number | null; replacedLate?: boolean;
  sampleReference?: string | null; sampleVoided?: boolean; isReplaced?: boolean; replacedByPullId?: number | null;
  retestSampleVoided?: boolean; voidedRetestReference?: string | null; replacesRetestReference?: string | null;
  replacesSampleId?: number | null; replacesSampleReference?: string | null;
  canReplaceVoided?: boolean; replaceNeedsLateReason?: boolean; canCloseMissed?: boolean; replaceBlockedReason?: string | null;
}
export interface Inventory {
  placementId: number; version: number; batchId: number; studyConditionId: number;
  placementDate: string | null;
  unitsPlaced: number; unitsPulled: number; unitsMoved: number; unitsLeft: number; unitsNeeded: number; shortfall: number;
  chambers: { equipmentId: number; unitsPlaced: number; unitsPulled: number; unitsMovedIn: number; unitsMovedOut: number; unitsLeft: number }[];
  pulls: Pull[]; signatures: Signature[];
}
export interface ReportedValue { parameter: string | null; value: string | null; unit: string | null; limitText: string | null; resultStatus: string | null; numericValue: number | null }
export interface ResultColumn { timePointId: number; months: number; pullId: number | null; pullStatus: PullStatus | null }
export interface ResultCell extends Omit<ResultColumn, "months"> {
  sampleId: number | null; limitSetId: number | null; resultStatus: string | null; oosNumber: string | null;
  oosUnderInvestigation: boolean; values: ReportedValue[]; reportableRetestSignature: Signature | null;
  oosId: number | null; oosConclusion: OosConclusion | null;
}
export interface ResultGrid {
  batchId: number; batch: string; studyConditionId: number; condition: string;
  columns: ResultColumn[]; rows: { testCode: string; testName: string; cells: ResultCell[] }[];
}
export interface Trend {
  points: { batch: string; condition: string; months: number; limitSetId: number | null; parameter: string | null; unit: string | null; value: number; resultStatus?: string | null }[];
  limits: { limitSetId: number; sequence: number; parameter: string; unit: string | null; limitText: string; limitType: LimitType; lower: number | null; upper: number | null }[];
}
export interface Attachment {
  id: number; fileName: string; contentType: string; sizeBytes: number; sha256: string; uploadedAtUtc: string;
}
export interface StabilityReport {
  id: number | null; version: number | null; conclusion: string | null; conclusionByUserId: number | null;
  issuedAtUtc: string | null; signatures: Signature[];
  snapshot: {
    protocol: ProtocolDetail; inventory: Inventory[]; results: ResultGrid[]; trends: Record<string, Trend>;
    deviations: { id: number; number: string; title: string }[];
    investigations: { id: number; number: string; status: OosInvestigationStatus; conclusion: OosConclusion | null }[];
    attachments: Attachment[];
  };
}

const root = "/stability/protocols";
const conditions = "/stability/storage-conditions";
const protocol = (id: number) => `${root}/${id}`;
const amendments = (id: number) => `${root}/amendments/${id}`;
const pull = (id: number) => `/stability/pulls/${id}`;
const report = (id: number) => `${protocol(id)}/report`;

async function get<T>(url: string, signal?: AbortSignal, params?: object): Promise<T> {
  return (await apiClient.get<{ data: T }>(url, { signal, params })).data.data;
}
async function post<T>(url: string, payload?: object, version?: number): Promise<T> {
  return (await apiClient.post<{ data: T }>(url, payload, version === undefined ? undefined : ifMatch(version))).data.data;
}
async function put<T>(url: string, payload: object, version: number): Promise<T> {
  return (await apiClient.put<{ data: T }>(url, payload, ifMatch(version))).data.data;
}
async function blob(url: string): Promise<Blob> {
  return (await apiClient.get<Blob>(url, { responseType: "blob" })).data;
}

export const stabilityService = {
  list: (filter: StudyFilter, signal?: AbortSignal) => get<StudyPage>(root, signal, filter),
  detail: (id: number, signal?: AbortSignal) => get<ProtocolDetail>(protocol(id), signal),
  create: (input: CreateProtocol) => post<Protocol>(root, input),
  saveDraft: (id: number, version: number, input: ProtocolDraft) => put<Protocol>(`${protocol(id)}/draft`, input, version),
  signProtocol: (id: number, version: number, action: "author" | "approve", password: string) =>
    post<Protocol>(`${protocol(id)}/${action}`, { password }, version),
  returnProtocol: (id: number, version: number, comment: string) => post<Protocol>(`${protocol(id)}/return`, { comment }, version),
  discontinue: (id: number, version: number, input: { reason: string; password: string; batchId: number | null; studyConditionId: number | null }) =>
    post<Discontinuation>(`${protocol(id)}/discontinue`, input, version),
  createAmendment: (id: number, reason: string) => post<Amendment>(`${protocol(id)}/amendments`, { reason }),
  saveAmendment: (id: number, version: number, change: AmendmentChange) => put<Amendment>(`${amendments(id)}/draft`, change, version),
  signAmendment: (id: number, version: number, action: "author" | "approve", password: string) =>
    post<Amendment>(`${amendments(id)}/${action}`, { password }, version),
  returnAmendment: (id: number, version: number, comment: string) => post<Amendment>(`${amendments(id)}/return`, { comment }, version),
  inventory: (id: number, signal?: AbortSignal) => get<Inventory[]>(`${protocol(id)}/inventory`, signal),
  place: (id: number, version: number, input: PlacementInput) => post<Placement>(`${protocol(id)}/placements`, input, version),
  assign: (id: number, version: number, storageConditionId: number) =>
    post<ChamberAssignment>(`/stability/chambers/${id}/assignment`, { storageConditionId }, version),
  move: (id: number, version: number, input: MoveInput) => post<UnitMove>(`/stability/placements/${id}/move`, input, version),
  pull: (id: number, version: number, input: PullInput) => post<Pull>(`${pull(id)}/pull`, input, version),
  linkTimeZero: (id: number, version: number, sampleId: number, password: string) =>
    post<Pull>(`${pull(id)}/link-time-zero`, { sampleId, password }, version),
  replaceVoided: (id: number, version: number, input: ReplaceVoidedInput) => post<Pull>(`${pull(id)}/replace-voided`, input, version),
  replaceTimeZero: (id: number, version: number, sampleId: number, password: string) =>
    post<Pull>(`${pull(id)}/replace-time-zero`, { sampleId, password }, version),
  closeMissed: (id: number, version: number, reason: string, password: string) =>
    post<Pull>(`${pull(id)}/close-missed`, { reason, password }, version),
  excursion: (input: ExcursionInput) => post<{ id: number; deviationRecordId: number; protocolIds: number[] }>("/stability/chambers/excursions", input),
  conditions: (signal?: AbortSignal) => get<StorageCondition[]>(conditions, signal),
  createCondition: (input: StorageConditionInput) => post<StorageCondition>(conditions, input),
  updateCondition: (id: number, version: number, input: StorageConditionInput) => put<StorageCondition>(`${conditions}/${id}`, input, version),
  setConditionActive: async (id: number, version: number, isActive: boolean) => {
    await apiClient.patch(`${conditions}/${id}/active`, { isActive }, ifMatch(version));
  },
  results: (id: number, signal?: AbortSignal) => get<ResultGrid[]>(`${protocol(id)}/results`, signal),
  trend: (id: number, testCode: string, signal?: AbortSignal) => get<Trend>(`${protocol(id)}/results/trend`, signal, { testCode }),
  csv: (id: number) => blob(`${protocol(id)}/results/csv`),
  report: (id: number, signal?: AbortSignal) => get<StabilityReport>(report(id), signal),
  createReport: (id: number, protocolVersion: number) => post<StabilityReport>(report(id), undefined, protocolVersion),
  signConclusion: (id: number, version: number, conclusion: string, password: string) =>
    post<StabilityReport>(`${report(id)}/conclusion`, { conclusion, password }, version),
  approveReport: (id: number, version: number, password: string) => post<StabilityReport>(`${report(id)}/approve`, { password }, version),
  pdf: (id: number) => blob(`${report(id)}/pdf`),
  attachment: (id: number, attachmentId: number) => blob(`${report(id)}/attachments/${attachmentId}`),
  upload: (id: number, version: number, file: File) => {
    const data = new FormData();
    data.append("file", file);
    return post<{ attachment: Attachment; reportVersion: number }>(`${report(id)}/attachments`, data, version);
  }
};
