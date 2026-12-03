import type { AxiosRequestConfig } from "axios";
import { apiClient } from "../../../../services/apiClient";
import type { CapturedValueInput } from "../../../../services/instrumentService";
import type { AdditivePayload } from "../components/mediaAdditives";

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

export const MediaPreparationService = {
  getAll: () => apiClient.get("/media").then((r) => r.data.data),
  prepare: (payload: PrepareMediaRequest, config?: AxiosRequestConfig) =>
    apiClient.post("/media", payload, config).then((r) => r.data.data),

  // Prepared solutions (Diluent / Reagent / Neutralizer) that can be picked as a media additive.
  getUsableSolutions: (sectionId?: number) =>
    apiClient.get("/solution-preparations/usable", { params: sectionId ? { sectionId } : {} }).then((r) => r.data.data),

  // Lots that passed evaluation and are waiting on a Section Head's
  // release signature.
  getAwaitingApproval: () => apiClient.get("/media/awaiting-approval").then((r) => r.data.data),

  decideRelease: (mediaId: number, password: string, approved: boolean, comment?: string) =>
    apiClient.post(`/media/${mediaId}/release`, { password, approved, comment }).then((r) => r.data.data),

  getStorage: (mediaId: number) => apiClient.get(`/media/${mediaId}/storage`).then((r) => r.data.data),
  addStorage: (mediaId: number, payload: any) => apiClient.post(`/media/${mediaId}/storage`, payload).then((r) => r.data.data),
  moveStorage: (mediaId: number, entryId: number, payload: any) =>
    apiClient.post(`/media/${mediaId}/storage/${entryId}/move`, payload).then((r) => r.data.data)
};
