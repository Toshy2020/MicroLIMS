import type { AxiosResponse } from "axios";
import { apiClient, ifMatch } from "./apiClient";
import type { ApiResponse } from "./apiTypes";

export type SignatureRequestKind =
  | "IdentificationReplacement"
  | "SampleVoid"
  | "SampleCustomerChange"
  | "SampleAddLaboratory"
  | "MonitoringWindowChange"
  | "MonitoringDeviationClose";

export type SignatureRequestStatus = "Waiting" | "Signed" | "Refused" | "Withdrawn" | "Outdated";

export type RequiredSigner = "Qa" | "MonitoringApprover";

export interface SignatureRequestChange {
  field: string;
  label: string;
  oldValue: string | null;
  newValue: string | null;
  items?: string[] | null;
}

export interface SignatureRequestSignature {
  printedName: string;
  roleName: string;
  signedAtUtc: string;
  meaning: string;
  meaningText: string;
  comment: string | null;
}

export interface SignatureRequestDto {
  id: number;
  version: number;
  kind: SignatureRequestKind;
  status: SignatureRequestStatus;
  entityType: string;
  entityId: number;
  sampleId: number | null;
  sectionId: number | null;
  expectedVersion: number;
  subjectSummary: string;
  reason: string;
  requiredPermission: string;
  requiredSigner: RequiredSigner;
  requestedByUserId: number;
  requestedByName: string | null;
  requestedAtUtc: string;
  firstSignatureId: number | null;
  decidedByUserId: number | null;
  decidedByName: string | null;
  decidedAtUtc: string | null;
  decisionReason: string | null;
  secondSignatureId: number | null;
  deliveryWarning: string | null;
  secondSignatureMeaning: string | null;
  secondSignatureMeaningText: string | null;
  firstSignature: SignatureRequestSignature | null;
  secondSignature: SignatureRequestSignature | null;
  canSign: boolean;
  canRefuse: boolean;
  canWithdraw: boolean;
  changes: SignatureRequestChange[];
}

export interface PendingSignatureRequest {
  requestId: number;
  kind: SignatureRequestKind;
  requestedByUserId: number;
  requestedBy: string;
  requestedAtUtc: string;
  entityType?: string;
  entityId?: number;
}

export interface SignatureRequestPagedResult {
  items: SignatureRequestDto[];
  page: number;
  pageSize: number;
  totalCount: number;
}

export interface WaitingResponseBody {
  status: "Waiting";
  requestId: number;
  deliveryWarning: string | null;
  request: SignatureRequestDto;
}

export type SignatureRequestOutcome<T> =
  | { kind: "done"; data: T }
  | { kind: "waiting"; requestId: number; deliveryWarning: string | null; request: SignatureRequestDto };

function requireData<T>(res: AxiosResponse<ApiResponse<T>>): T {
  const data = res.data.data;
  if (data === null || data === undefined) {
    throw new Error("The server returned an empty response.");
  }
  return data;
}

export function toOutcome<T>(response: AxiosResponse): SignatureRequestOutcome<T> {
  if (response.status === 202) {
    const body = requireData(response as AxiosResponse<ApiResponse<WaitingResponseBody>>);
    return {
      kind: "waiting",
      requestId: body.requestId,
      deliveryWarning: body.deliveryWarning ?? null,
      request: body.request
    };
  }
  return {
    kind: "done",
    data: (response.data as ApiResponse<T>).data as T
  };
}

export interface SignatureRequestListParams {
  status?: SignatureRequestStatus;
  search?: string;
  page?: number;
  pageSize?: number;
  signal?: AbortSignal;
}

export type PostDecisionChangeKind =
  | "ResultCorrection"
  | "Reopen"
  | "Void"
  | "CustomerChange"
  | "IdentificationChange";

export interface SampleChangeApprovalPreview {
  qaRequired: boolean;
  meaning: string | null;
  meaningText: string | null;
}

export const signatureRequestService = {
  async getSampleChangeApproval(
    sampleId: number,
    kind: PostDecisionChangeKind,
    sectionId?: number | null,
    signal?: AbortSignal
  ): Promise<SampleChangeApprovalPreview> {
    const res = await apiClient.get<ApiResponse<SampleChangeApprovalPreview>>(
      `/samples/${sampleId}/change-approval`,
      { params: { kind, ...(sectionId != null ? { sectionId } : {}) }, signal }
    );
    return requireData(res);
  },

  async list({ status, search, page = 1, pageSize = 25, signal }: SignatureRequestListParams = {}): Promise<SignatureRequestPagedResult> {
    const trimmed = search?.trim();
    const res = await apiClient.get<ApiResponse<SignatureRequestPagedResult>>("/signature-requests", {
      params: { ...(status ? { status } : {}), ...(trimmed ? { search: trimmed } : {}), page, pageSize },
      signal
    });
    return requireData(res);
  },

  async forRecord(entityType: string, entityId: number, signal?: AbortSignal): Promise<SignatureRequestDto[]> {
    const res = await apiClient.get<ApiResponse<SignatureRequestDto[]>>("/signature-requests/for-record", {
      params: { entityType, entityId },
      signal
    });
    return res.data.data ?? [];
  },

  async getById(id: number, signal?: AbortSignal): Promise<SignatureRequestDto> {
    const res = await apiClient.get<ApiResponse<SignatureRequestDto>>(`/signature-requests/${id}`, { signal });
    return requireData(res);
  },

  async sign(id: number, version: number, password: string, reason: string): Promise<SignatureRequestDto> {
    const res = await apiClient.post<ApiResponse<SignatureRequestDto>>(
      `/signature-requests/${id}/sign`,
      { password, reason },
      ifMatch(version)
    );
    return requireData(res);
  },

  async refuse(id: number, version: number, reason: string): Promise<SignatureRequestDto> {
    const res = await apiClient.post<ApiResponse<SignatureRequestDto>>(
      `/signature-requests/${id}/refuse`,
      { reason },
      ifMatch(version)
    );
    return requireData(res);
  },

  async withdraw(id: number, version: number, reason: string): Promise<SignatureRequestDto> {
    const res = await apiClient.post<ApiResponse<SignatureRequestDto>>(
      `/signature-requests/${id}/withdraw`,
      { reason },
      ifMatch(version)
    );
    return requireData(res);
  }
};
