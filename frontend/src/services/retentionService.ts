import { apiClient, ifMatch } from "./apiClient";
import type { LabelEntityType } from "./labelService";

export const storageLevels = ["Room", "Unit", "Shelf", "Box"] as const;
export type StorageLevel = (typeof storageLevels)[number];

export const retainedSampleStatuses = ["InStorage", "Out", "DisposalRequested", "Disposed"] as const;
export type RetainedSampleStatus = (typeof retainedSampleStatuses)[number];

export const retainedSampleEventKinds = [
  "Registered",
  "PutAway",
  "TakenOut",
  "Returned",
  "Transferred",
  "Withdrawn",
  "DisposalRequested",
  "Disposed",
  "Corrected"
] as const;
export type RetainedSampleEventKind = (typeof retainedSampleEventKinds)[number];

export const retentionBases = ["MonthsAfterReceipt", "MonthsAfterExpiry"] as const;
export type RetentionBasis = (typeof retentionBases)[number];

export const disposalRequestStatuses = ["Draft", "Requested", "Approved", "Closed", "Cancelled"] as const;
export type DisposalRequestStatus = (typeof disposalRequestStatuses)[number];

export const sampleCategories = [
  "FinishedProduct",
  "RawMaterial",
  "PackagingMaterial",
  "Water",
  "EnvironmentalMonitoring",
  "AfterCleaning",
  "GPT"
] as const;
export type RetentionSampleCategory = (typeof sampleCategories)[number];

export interface StorageLocationDto {
  id: number;
  code: string;
  name: string;
  level: StorageLevel;
  parentId: number | null;
  parentCode: string | null;
  parentName: string | null;
  equipmentId: number | null;
  equipmentCode: string | null;
  equipmentStatus: string | null;
  gridRows: number | null;
  gridColumns: number | null;
  sectionId: number;
  sectionName: string;
  isActive: boolean;
  notes: string | null;
  occupiedCount: number;
  version: number;
  storageCondition: string | null;
}

export interface CreateStorageLocationRequest {
  code: string;
  name: string;
  level: StorageLevel;
  parentId?: number | null;
  equipmentId?: number | null;
  gridRows?: number | null;
  gridColumns?: number | null;
  sectionId?: number | null;
  notes?: string | null;
  storageCondition?: string | null;
}

export interface UpdateStorageLocationRequest {
  code: string;
  name: string;
  equipmentId?: number | null;
  gridRows?: number | null;
  gridColumns?: number | null;
  notes?: string | null;
  storageCondition?: string | null;
}

export interface RetainedSampleSummaryDto {
  id: number;
  number: string;
  sampleId: number;
  sampleReferenceNumber: string;
  sampleCategory: RetentionSampleCategory;
  itemName: string | null;
  batchNumber: string | null;
  controlNumber: string | null;
  initialQuantity: number;
  remainingQuantity: number;
  unit: string;
  locationId: number | null;
  locationCode: string | null;
  locationName: string | null;
  position: string | null;
  status: RetainedSampleStatus;
  retentionEndDate: string | null;
  lastCheckedOutAtUtc: string | null;
  lastCheckedOutByUserId: number | null;
  lastCheckedOutByName: string | null;
  createdAtUtc: string;
  version: number;
  sectionId: number;
}

export interface RetainedSampleEventDto {
  id: number;
  kind: RetainedSampleEventKind;
  actorUserId: number;
  actorName: string;
  occurredAtUtc: string;
  fromLocationId: number | null;
  fromLocationCode: string | null;
  fromPosition: string | null;
  toLocationId: number | null;
  toLocationCode: string | null;
  toPosition: string | null;
  quantityDelta: number | null;
  reason: string | null;
  oosInvestigationId: number | null;
  oosNumber: string | null;
  fromUserId: number | null;
  toUserId: number | null;
  toSectionId: number | null;
  purpose: string | null;
  correctsEventId: number | null;
}

export interface RetainedSampleDetailDto {
  summary: RetainedSampleSummaryDto;
  events: RetainedSampleEventDto[];
}

export interface RegisterRetainedSampleRequest {
  sampleId: number;
  quantity: number;
  unit: string;
  locationId?: number | null;
  position?: string | null;
  sectionId?: number | null;
}

export interface MoveRetainedSampleRequest {
  toLocationId?: number | null;
  toPosition?: string | null;
  reason?: string | null;
  toSectionId?: number | null;
}

export interface WithdrawRetainedSampleRequest {
  quantity: number;
  reason: string;
  oosInvestigationId?: number | null;
}

export interface CorrectRetainedSampleQuantityRequest {
  newRemainingQuantity: number;
  reason: string;
  correctsEventId: number;
}

export interface RetentionScanMatchDto {
  entityType: LabelEntityType;
  id: number;
  code: string;
  displayName: string;
  status: string;
  usable: boolean;
  blockedReason: string | null;
  navigationTarget: string;
}

export interface PagedRetentionResult<T> {
  items: T[];
  totalCount: number;
  page: number;
  pageSize: number;
}

export interface RetentionRuleDto {
  id: number;
  sectionId: number;
  category: RetentionSampleCategory;
  itemId: number | null;
  basis: RetentionBasis;
  months: number;
  isActive: boolean;
  version: number;
}

export interface CreateRetentionRuleRequest {
  sectionId: number;
  category: RetentionSampleCategory;
  itemId: number | null;
  basis: RetentionBasis;
  months: number;
  isActive?: boolean;
}

export interface UpdateRetentionRuleRequest {
  basis: RetentionBasis;
  months: number;
  isActive: boolean;
}

export interface CreateDisposalRequest {
  sectionId: number;
  retainedSampleIds?: number[] | null;
}

export interface DisposalRemoval {
  retainedSampleId: number;
  reason: string;
}

export interface SignDisposalRequest {
  password: string;
  reason: string;
}

export interface ApproveDisposalRequest {
  password: string;
  reason: string;
  removals?: DisposalRemoval[] | null;
}

export interface DisposeRetainedSampleRequest {
  method: string;
  scan?: string | null;
  retainedSampleId?: number | null;
}

export interface DisposalRequestSummaryDto {
  id: number;
  number: string;
  sectionId: number;
  status: DisposalRequestStatus;
  requestedByUserId: number | null;
  approvedByUserId: number | null;
  version: number;
}

export interface DisposalItemDto {
  retainedSampleId: number;
  number: string;
  removedReason: string | null;
  disposedAtUtc: string | null;
  disposedByUserId: number | null;
  method: string | null;
  sampleReferenceNumber: string;
  itemName: string | null;
  batchNumber: string | null;
  remainingQuantity: number;
  unit: string;
  retentionEndDate: string | null;
  locationCode: string | null;
  position: string | null;
}

export interface DisposalSignatureDto {
  id: number;
  signer: string;
  signedAtUtc: string;
  meaning: "DisposalRequested" | "DisposalApproved" | string;
  meaningText: string;
  comment: string | null;
}

export interface DisposalRequestDetailDto {
  summary: DisposalRequestSummaryDto;
  items: DisposalItemDto[];
  signatures: DisposalSignatureDto[];
  signatureMeanings: Record<string, string>;
}

export interface RetentionSectionOptionDto {
  id: number;
  code: string;
  name: string;
}

export interface RetainedSampleFilter {
  status?: RetainedSampleStatus;
  locationId?: number;
  search?: string;
  page?: number;
  pageSize?: number;
}

const root = "/retention";
const rulesRoot = `${root}/rules`;
const disposalRoot = `${root}/disposal`;

async function get<T>(url: string, signal?: AbortSignal, params?: object): Promise<T> {
  return (await apiClient.get<{ data: T }>(url, { signal, params })).data.data;
}

async function post<T>(url: string, payload?: object, version?: number, signal?: AbortSignal): Promise<T> {
  const config = {
    ...(version === undefined ? undefined : ifMatch(version)),
    ...(signal ? { signal } : undefined)
  };
  return (
    await apiClient.post<{ data: T }>(url, payload, Object.keys(config).length ? config : undefined)
  ).data.data;
}

async function put<T>(url: string, payload: object, version: number): Promise<T> {
  return (await apiClient.put<{ data: T }>(url, payload, ifMatch(version))).data.data;
}

async function del<T>(url: string, version: number): Promise<T> {
  return (await apiClient.delete<{ data: T }>(url, ifMatch(version))).data.data;
}

export const retentionService = {
  // Locations
  listLocations: (params?: { sectionId?: number; includeInactive?: boolean }, signal?: AbortSignal) =>
    get<StorageLocationDto[]>(`${root}/locations`, signal, params),
  getLocation: (id: number, signal?: AbortSignal) => get<StorageLocationDto>(`${root}/locations/${id}`, signal),
  createLocation: (request: CreateStorageLocationRequest) =>
    post<StorageLocationDto>(`${root}/locations`, request),
  updateLocation: (id: number, version: number, request: UpdateStorageLocationRequest) =>
    put<StorageLocationDto>(`${root}/locations/${id}`, request, version),
  deactivateLocation: (id: number, version: number, reason?: string | null) =>
    post<StorageLocationDto>(`${root}/locations/${id}/deactivate`, reason ? { reason } : {}, version),
  reactivateLocation: (id: number, version: number) =>
    post<StorageLocationDto>(`${root}/locations/${id}/reactivate`, undefined, version),

  // Register & Custody
  listSamples: (filter: RetainedSampleFilter = {}, signal?: AbortSignal) =>
    get<PagedRetentionResult<RetainedSampleSummaryDto>>(`${root}/samples`, signal, filter),
  getSample: (id: number, signal?: AbortSignal) =>
    get<RetainedSampleDetailDto>(`${root}/samples/${id}`, signal),
  getSampleBySampleId: (sampleId: number, signal?: AbortSignal) =>
    get<RetainedSampleSummaryDto | null>(`${root}/samples/by-sample/${sampleId}`, signal),
  getWritableSectionsForSample: (sampleId: number, signal?: AbortSignal) =>
    get<RetentionSectionOptionDto[]>(`${root}/samples/writable-sections/${sampleId}`, signal),
  registerSample: (request: RegisterRetainedSampleRequest) =>
    post<RetainedSampleDetailDto>(`${root}/samples`, request),
  putAway: (id: number, version: number, request: MoveRetainedSampleRequest) =>
    post<RetainedSampleDetailDto>(`${root}/samples/${id}/put-away`, request, version),
  takeOut: (id: number, version: number, request?: MoveRetainedSampleRequest) =>
    post<RetainedSampleDetailDto>(`${root}/samples/${id}/take-out`, request ?? {}, version),
  returnSample: (id: number, version: number, request?: MoveRetainedSampleRequest) =>
    post<RetainedSampleDetailDto>(`${root}/samples/${id}/return`, request ?? {}, version),
  transfer: (id: number, version: number, request: MoveRetainedSampleRequest) =>
    post<RetainedSampleDetailDto>(`${root}/samples/${id}/transfer`, request, version),
  withdraw: (id: number, version: number, request: WithdrawRetainedSampleRequest) =>
    post<RetainedSampleDetailDto>(`${root}/samples/${id}/withdraw`, request, version),
  correct: (id: number, version: number, request: CorrectRetainedSampleQuantityRequest) =>
    post<RetainedSampleDetailDto>(`${root}/samples/${id}/correct`, request, version),
  listOutTooLong: (signal?: AbortSignal) =>
    get<RetainedSampleSummaryDto[]>(`${root}/samples/out-too-long`, signal),
  resolveScan: (value: string, signal?: AbortSignal) =>
    post<RetentionScanMatchDto>(`${root}/scan/resolve`, { value }, undefined, signal),

  // Rules
  listRules: (sectionId?: number, signal?: AbortSignal) =>
    get<RetentionRuleDto[]>(rulesRoot, signal, sectionId === undefined ? undefined : { sectionId }),
  getRule: (id: number, signal?: AbortSignal) => get<RetentionRuleDto>(`${rulesRoot}/${id}`, signal),
  createRule: (request: CreateRetentionRuleRequest) => post<RetentionRuleDto>(rulesRoot, request),
  updateRule: (id: number, version: number, request: UpdateRetentionRuleRequest) =>
    put<RetentionRuleDto>(`${rulesRoot}/${id}`, request, version),
  recalculateRule: (id: number, version: number, reason: string) =>
    post<number>(`${rulesRoot}/${id}/recalculate`, { reason }, version),

  // Disposal
  dueForDisposal: (signal?: AbortSignal) => get<RetainedSampleSummaryDto[]>(`${disposalRoot}/due`, signal),
  listDisposalRequests: (params: { page?: number; pageSize?: number } = {}, signal?: AbortSignal) =>
    get<PagedRetentionResult<DisposalRequestSummaryDto>>(`${disposalRoot}/requests`, signal, params),
  getDisposalRequest: (id: number, signal?: AbortSignal) =>
    get<DisposalRequestDetailDto>(`${disposalRoot}/requests/${id}`, signal),
  createDisposalRequest: (request: CreateDisposalRequest) =>
    post<DisposalRequestDetailDto>(`${disposalRoot}/requests`, request),
  addDisposalItems: (id: number, version: number, retainedSampleIds: number[]) =>
    post<DisposalRequestDetailDto>(`${disposalRoot}/requests/${id}/items`, { retainedSampleIds }, version),
  removeDisposalItem: (id: number, version: number, retainedSampleId: number) =>
    del<DisposalRequestDetailDto>(`${disposalRoot}/requests/${id}/items/${retainedSampleId}`, version),
  requestDisposal: (id: number, version: number, request: SignDisposalRequest) =>
    post<DisposalRequestDetailDto>(`${disposalRoot}/requests/${id}/request`, request, version),
  approveDisposal: (id: number, version: number, request: ApproveDisposalRequest) =>
    post<DisposalRequestDetailDto>(`${disposalRoot}/requests/${id}/approve`, request, version),
  disposeItem: (id: number, version: number, request: DisposeRetainedSampleRequest) =>
    post<DisposalRequestDetailDto>(`${disposalRoot}/requests/${id}/dispose-item`, request, version),
  cancelDisposal: (id: number, version: number, reason: string) =>
    post<DisposalRequestDetailDto>(`${disposalRoot}/requests/${id}/cancel`, { reason }, version)
};
