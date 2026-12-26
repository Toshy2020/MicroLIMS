import { apiClient, ifMatch } from "./apiClient";
import type { ApiResponse } from "./apiTypes";
import { toOutcome, type PendingSignatureRequest, type SignatureRequestOutcome } from "./signatureRequestService";

export interface OpenIdentification {
  sampleId: number;
  testOrderId: number;
  source: string;
  sourceRef: number;
  requiredCount: number;
  identifiedCount: number;
  // Filled by the open-identifications register only.
  sampleReference?: string | null;
  testName?: string | null;
  placeName?: string | null;
  lab?: string | null;
}

// One page of a server list with the number of all its rows.
export interface Paged<T> {
  items: T[];
  totalCount: number;
}

export interface IdentificationManifestation {
  printedName: string;
  signedAtUtc: string;
  meaning: "IdentificationConfirmed";
  meaningText: string;
  signedAttemptVersion: number;
  decision: IdentificationDecision;
}

export type IdentificationDecision = "Confirm" | "Reject" | "ReplaceFinalIdentity";

// A QA approval of an identification change. It is signed against the sample, so the detail lists the
// sample's approvals rather than tying one to an attempt.
export interface QaApprovalManifestation {
  printedName: string;
  signedAtUtc: string;
  meaning: string;
  meaningText: string;
  reason: string | null;
}

export interface IsolateDto {
  finalIdentity: { choice: IdentificationChoice | null; organismOrGenus: string | null } | null;
  finalIdentitySignatures: IdentificationManifestation[] | null;
  pickedByName?: string | null;
  id: number;
  number: string;
  testOrderId: number;
  workflowStepResultId: number | null;
  sampleLocationId: number | null;
  parentIsolateId: number | null;
  medium: string | null;
  plateRef: string | null;
  colonyDescription: string;
  pickedByUserId: number;
  pickedAtUtc: string;
  voidedAtUtc: string | null;
  voidedByUserId: number | null;
  voidReason: string | null;
  finalAttemptId: number | null;
  version: number;
}

export interface IsolateDescription {
  medium: string | null;
  plateRef: string | null;
  colonyDescription: string;
}

export interface CreateIsolateRequest extends IsolateDescription {
  workflowStepResultId: number | null;
  sampleLocationId: number | null;
}

export type IdentificationMethod = "Vitek2" | "ManualKit" | "SimpleTests";
export type IdentificationStatus = "Pending" | "Proposed" | "AwaitingConfirmation" | "Accepted" | "Rejected" | "HeldUnmapped";
export type IdentificationChoice = "Accept" | "Repeat" | "OtherMethod" | "GenusOnly" | "NotIdentified" | "MorphologyOnly";

export interface IdentificationQueueItem {
  replacesFinalIdentity?: boolean;
  sampleId: number;
  sampleVersion: number;
  testOrderId: number;
  sectionId: number;
  isolateId: number;
  isolateNumber: string;
  attemptId: number;
  method: IdentificationMethod;
  status: IdentificationStatus;
  reportedName: string | null;
  signatureMeaning: string;
  rejectSignatureMeaning: string;
}

export interface MappingRequest {
  method: IdentificationMethod;
  reportedName: string;
  organismId: number | null;
  genusOnly: string | null;
}

export interface MappingDto extends MappingRequest { id: number; organismName?: string | null }

export interface ThresholdRequest {
  method: IdentificationMethod;
  cardType: string | null;
  minConfidence: number;
}

export interface ThresholdDto extends ThresholdRequest { id: number }

export interface IdentityReplacement {
  sectionHeadUsername: string;
  password: string;
  reason: string;
  sampleVersion: number | null;
}

export interface KitDetails {
  kitName: string;
  kitLot: string;
  profileNumber: string;
  percentId: number | null;
  kitComment: string | null;
}

export interface VitekDetails {
  cardType: string;
  bionumber: string | null;
  probability: number | null;
}

export interface AttemptDto {
  signatures: IdentificationManifestation[] | null;
  recordedByName?: string | null;
  chosenByName?: string | null;
  organismName?: string | null;
  // The identity this attempt names, worded by the server: what becomes final if it is accepted.
  identityText?: string | null;
  id: number;
  isolateId: number;
  method: IdentificationMethod;
  reportedName: string | null;
  organismId: number | null;
  genusOnly: string | null;
  confidence: number | null;
  confidenceText: string | null;
  status: IdentificationStatus;
  analystChoice: IdentificationChoice | null;
  choiceReason: string | null;
  confirmedByUserId: number | null;
  confirmedAtUtc: string | null;
  recordedByUserId: number;
  recordedAtUtc: string;
  rawSha256: string | null;
  ingestVersionId: number | null;
  entryReason: string | null;
  kit: KitDetails | null;
  vitek: VitekDetails | null;
  simpleTests: { testType: string; result: string; morphology: string | null }[];
  appliedMinConfidence: number | null;
  chosenByUserId: number | null;
  chosenGenus: string | null;
  version: number;
}

export interface IsolateDetails {
  isolate: IsolateDto;
  attempts: AttemptDto[];
  replacementContext: {
    signatureRequired: boolean;
    qaApprovalRequired: boolean;
    sampleVersion: number | null;
    signatureMeaningCode?: string;
    signatureMeaning: string;
  };
  sampleQaApprovals?: QaApprovalManifestation[];
  waitingRequests?: PendingSignatureRequest[];
}

export type SimpleTestType = "Gram" | "Catalase" | "Oxidase" | "Coagulase";

export interface SimpleTestInput {
  testType: SimpleTestType;
  result: string;
  morphology: string | null;
}

export const identificationService = {
  getAllowedSimpleTests: (id: number, signal: AbortSignal) =>
    apiClient.get<{ data: SimpleTestType[] }>(`/identification/isolates/${id}/allowed-simple-tests`, { signal })
      .then((r) => r.data.data),
  async recordSimpleTests(id: number, request: { tests: SimpleTestInput[]; reportedName: string | null }) {
    await apiClient.post(`/identification/isolates/${id}/attempts/simple-tests`, request);
  },
  async listForPlate(orderId: number, workflowStepResultId: number, page: number, pageSize: number, signal: AbortSignal) {
    const response = await apiClient.get<ApiResponse<IsolateDto[]>>(`/identification/test-orders/${orderId}/isolates`, {
      params: { workflowStepResultId, page, pageSize }, signal
    });
    return response.data.data ?? [];
  },
  listQueue: (page: number, pageSize: number, signal: AbortSignal) =>
    apiClient.get<{ data: Paged<IdentificationQueueItem> }>("/identification/queue", { params: { page, pageSize }, signal }).then((r) => r.data.data),
  listThresholds: (page: number, pageSize: number, signal: AbortSignal) =>
    apiClient.get<{ data: Paged<ThresholdDto> }>("/identification/thresholds", { params: { page, pageSize }, signal }).then((r) => r.data.data),
  listMappings: (page: number, pageSize: number, signal: AbortSignal) =>
    apiClient.get<{ data: Paged<MappingDto> }>("/identification/mappings", { params: { page, pageSize }, signal }).then((r) => r.data.data),
  setThreshold: (request: ThresholdRequest) =>
    apiClient.put<{ data: ThresholdDto }>("/identification/thresholds", request).then((r) => r.data.data),
  map: (request: MappingRequest) =>
    apiClient.put<{ data: MappingDto }>("/identification/mappings", request).then((r) => r.data.data),
  deleteThreshold: (id: number) => apiClient.delete(`/identification/thresholds/${id}`),
  async getIsolate(id: number, attemptPage: number, attemptPageSize: number, signal?: AbortSignal) {
    return (await apiClient.get<{ data: IsolateDetails }>(`/identification/isolates/${id}`, {
      params: { attemptPage, attemptPageSize }, signal
    })).data.data;
  },
  async recordKit(id: number, request: KitDetails & { reportedName: string }) {
    await apiClient.post(`/identification/isolates/${id}/attempts/kit`, request);
  },
  async recordTypedVitek(id: number, request: VitekDetails & { reportedName: string; confidenceText: string | null; reason: string }) {
    await apiClient.post(`/identification/isolates/${id}/attempts/vitek-manual`, request);
  },
  // A first identity only; replacing one is proposed with choose() and signed by a Section Head.
  async accept(id: number, version: number) {
    await apiClient.post(`/identification/attempts/${id}/accept`, {}, ifMatch(version));
  },
  async choose(id: number, version: number, request: { choice: IdentificationChoice; reason: string; genus: string | null }) {
    await apiClient.post(`/identification/attempts/${id}/choose`, request, ifMatch(version));
  },
  async confirm(id: number, version: number, request: {
    approve: boolean; password: string; comment: string | null; attemptVersion: number;
    replacement: IdentityReplacement | null; expectedMeaning?: string | null;
  }): Promise<SignatureRequestOutcome<void>> {
    const res = await apiClient.post(`/identification/attempts/${id}/confirm`, request, ifMatch(version));
    return toOutcome<void>(res);
  },
  async listForLocation(id: number, page: number, pageSize: number, signal?: AbortSignal) {
    const response = await apiClient.get<ApiResponse<IsolateDto[]>>(`/identification/sample-locations/${id}/isolates`, {
      params: { page, pageSize },
      signal
    });
    return response.data.data ?? [];
  },
  async createIsolate(request: CreateIsolateRequest) {
    await apiClient.post("/identification/isolates", request);
  },
  async subCulture(id: number, request: IsolateDescription) {
    await apiClient.post(`/identification/isolates/${id}/sub-cultures`, request);
  },
  async voidIsolate(id: number, version: number, reason: string) {
    await apiClient.post(`/identification/isolates/${id}/void`, { reason }, ifMatch(version));
  },
  async listOpen(page: number, pageSize: number, signal?: AbortSignal) {
    const response = await apiClient.get<ApiResponse<Paged<OpenIdentification>>>("/identification/open", {
      params: { page, pageSize },
      signal
    });
    return response.data.data ?? { items: [], totalCount: 0 };
  },
  async getRequirements(sampleId: number, signal?: AbortSignal) {
    const response = await apiClient.get<ApiResponse<OpenIdentification[]>>(
      `/identification/samples/${sampleId}/requirements`, { signal }
    );
    return response.data.data ?? [];
  }
};
