import { apiClient } from "./apiClient";

interface ApiResponse<T> {
  success: boolean;
  data: T;
  message?: string;
}

export type InstrumentIngestStatus =
  | "Quarantined"
  | "PendingReview"
  | "Adopted"
  | "Superseded"
  | "Dismissed";

export interface PendingIngestItemDto {
  ingestVersionId: number;
  ingestId: number;
  equipmentId: number;
  equipmentCode: string;
  sequenceName: string;
  injectionNumber: number;
  reportFileName: string;
  reportSha256: string;
  receivedAtUtc: string;
  acquiredAtLocalText: string;
  parserVersion: string;
  rowCount: number;
  status: InstrumentIngestStatus;
}

export interface ExportMatchCandidateDto {
  testOrderId: number;
  runSampleId: number;
  sampleNumber: string;
  batchNumber?: string | null;
  testCode: string;
  matchReason: string;
}

export interface ProposedExportRowDto {
  rowIndex: number;
  sampleName?: string | null;
  batch?: string | null;
  testOrderNumber?: string | null;
  analyte?: string | null;
  resultText?: string | null;
  result?: number | null;
  unit?: string | null;
  candidates: ExportMatchCandidateDto[];
}

export interface AdoptExportRowConfirmation {
  rowIndex: number;
  testOrderId: number;
  replicateNo: number;
}

export interface AdoptExportRequest {
  password: string;
  confirmations: AdoptExportRowConfirmation[];
}

export interface AdoptExportResultDto {
  ingestVersionId: number;
  adoptedRowCount: number;
  status: InstrumentIngestStatus;
  statusReason: string;
}

export type InstrumentRunKind = "hplc" | "icp";

export const instrumentDataService = {
  listPending: async (equipmentId: number, signal?: AbortSignal): Promise<PendingIngestItemDto[]> => {
    const res = await apiClient.get<ApiResponse<PendingIngestItemDto[]>>("/instrument-data/pending", {
      params: { equipmentId },
      signal
    });
    return Array.isArray(res.data?.data) ? res.data.data : [];
  },

  proposeForRun: async (
    runKind: InstrumentRunKind,
    ingestVersionId: number,
    runId: number,
    signal?: AbortSignal
  ): Promise<ProposedExportRowDto[]> => {
    const res = await apiClient.get<ApiResponse<ProposedExportRowDto[]>>(
      `/instrument-data/${ingestVersionId}/propose/${runKind}/${runId}`,
      { signal }
    );
    return Array.isArray(res.data?.data) ? res.data.data : [];
  },

  adoptToRun: async (
    runKind: InstrumentRunKind,
    ingestVersionId: number,
    runId: number,
    request: AdoptExportRequest
  ): Promise<AdoptExportResultDto> => {
    const res = await apiClient.post<ApiResponse<AdoptExportResultDto>>(
      `/instrument-data/${ingestVersionId}/adopt/${runKind}/${runId}`,
      request
    );
    return res.data.data;
  }
};
