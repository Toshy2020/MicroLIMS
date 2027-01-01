import type { AxiosRequestConfig } from "axios";
import { apiClient } from "../../../../services/apiClient";
import type { CapturedValueInput } from "../../../../services/instrumentService";
import type { MediaLot } from "../../mediaEvaluation/types/mediaEvaluationTypes";
import type { AdditivePayload } from "../components/mediaAdditives";
import type { MediaSummary } from "../types/mediaSummaryTypes";

export interface PrepareMediaRequest {
  materialId: number;
  totalWeight: number;
  totalVolume: string;
  autoclaveEquipmentId: number;
  autoclaveProgram: string;
  loadType: string;
  temperature: number;
  cycleTime: number;
  cycleNumber: number;
  ph: number;
  expiryDate: string;
  additives: AdditivePayload[];
  totalWeightCapture?: CapturedValueInput | null;
  phCapture?: CapturedValueInput | null;
}

export interface MediaStorageEntry {
  id: number;
  form: string;
  quantity: number;
  equipmentCode?: string | null;
  equipmentName?: string | null;
  equipmentLocation?: string | null;
  locationText?: string | null;
}

export interface AddMediaStoragePayload {
  form: string;
  quantity: number;
  equipmentId: number | null;
  locationText: string | null;
}

export interface MoveMediaStoragePayload {
  quantity: number;
  equipmentId: number | null;
  locationText: string | null;
  reason: string;
}

export interface UsableSolutionOption {
  id: number;
  lotNumber: string;
  name: string;
  expiresAt?: string | null;
  expiryDate?: string | null;
  sectionId?: number | null;
}

export const MediaPreparationService = {
  getAll: (signal?: AbortSignal): Promise<MediaLot[]> =>
    apiClient.get("/media", { signal }).then((r) => r.data.data),
  getSummary: (mediaId: number, signal?: AbortSignal): Promise<MediaSummary> =>
    apiClient.get(`/media/${mediaId}/summary`, { signal }).then((r) => r.data.data),
  prepare: (payload: PrepareMediaRequest, config?: AxiosRequestConfig): Promise<MediaLot> =>
    apiClient.post("/media", payload, config).then((r) => r.data.data),

  // Prepared solutions (Diluent / Reagent / Neutralizer) that can be picked as a media additive.
  getUsableSolutions: (sectionId?: number, signal?: AbortSignal): Promise<UsableSolutionOption[]> =>
    apiClient.get("/solution-preparations/usable", { params: sectionId ? { sectionId } : {}, signal }).then((r) => r.data.data),

  // Lots that passed evaluation and are waiting on a Section Head's release signature.
  getAwaitingApproval: (signal?: AbortSignal): Promise<Array<{ id: number }>> =>
    apiClient.get("/media/awaiting-approval", { signal }).then((r) => r.data.data),

  decideRelease: (
    mediaId: number,
    password: string,
    approved: boolean,
    comment?: string,
    config?: AxiosRequestConfig
  ): Promise<Record<string, unknown>> =>
    apiClient.post(`/media/${mediaId}/release`, { password, approved, comment }, config).then((r) => r.data.data),

  markOutOfStock: (mediaId: number, comment: string | null): Promise<Record<string, unknown>> =>
    apiClient.post(`/media/${mediaId}/mark-out-of-stock`, { comment }).then((r) => r.data.data),

  getStorage: (mediaId: number, signal?: AbortSignal): Promise<MediaStorageEntry[]> =>
    apiClient.get(`/media/${mediaId}/storage`, { signal }).then((r) => r.data.data),
  addStorage: (mediaId: number, payload: AddMediaStoragePayload): Promise<MediaStorageEntry> =>
    apiClient.post(`/media/${mediaId}/storage`, payload).then((r) => r.data.data),
  moveStorage: (mediaId: number, entryId: number, payload: MoveMediaStoragePayload): Promise<MediaStorageEntry> =>
    apiClient.post(`/media/${mediaId}/storage/${entryId}/move`, payload).then((r) => r.data.data)
};
