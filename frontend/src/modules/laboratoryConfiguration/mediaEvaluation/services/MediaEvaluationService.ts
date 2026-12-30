import type { AxiosRequestConfig } from "axios";
import { apiClient } from "../../../../services/apiClient";
import type {
  MediaEvaluationChallenge,
  MediaEvaluationDetail,
  RecordResultPayload,
  ThawedVialOption
} from "../types/mediaEvaluationTypes";

export const MediaEvaluationService = {
  getAll: (status?: string, signal?: AbortSignal): Promise<MediaEvaluationDetail[]> =>
    apiClient.get("/media-evaluations", { params: status ? { status } : {}, signal }).then((r) => r.data.data),
  getById: (id: number, signal?: AbortSignal): Promise<MediaEvaluationDetail> =>
    apiClient.get(`/media-evaluations/${id}`, { signal }).then((r) => r.data.data),
  getThawedVials: (challengeId: number, signal?: AbortSignal): Promise<ThawedVialOption[]> =>
    apiClient.get(`/media-evaluations/challenges/${challengeId}/thawed-vials`, { signal }).then((r) => r.data.data),
  selectThawedVial: (challengeId: number, thawEventId: number, config?: AxiosRequestConfig) =>
    apiClient.post(`/media-evaluations/challenges/${challengeId}/thawed-vial`, { thawEventId }, config).then((r) => r.data.data),
  thawAndSelectVial: (challengeId: number, cryovialId: number, notes?: string, config?: AxiosRequestConfig) =>
    apiClient.post(`/media-evaluations/challenges/${challengeId}/thaw-vial`, { cryovialId, notes: notes || null }, config).then((r) => r.data.data),
  selectLyophilizedDisk: (challengeId: number, materialId: number, config?: AxiosRequestConfig) =>
    apiClient.post(`/media-evaluations/challenges/${challengeId}/lyophilized-disk`, { materialId }, config).then((r) => r.data.data),
  recordIncubation: (challengeId: number, incubatorEquipmentId: number, config?: AxiosRequestConfig) =>
    apiClient.post(`/media-evaluations/challenges/${challengeId}/incubation`, { incubatorEquipmentId }, config).then((r) => r.data.data),
  recordResult: (challengeId: number, payload: RecordResultPayload, config?: AxiosRequestConfig): Promise<MediaEvaluationChallenge> =>
    apiClient.post(`/media-evaluations/challenges/${challengeId}/result`, payload, config).then((r) => r.data.data)
};
