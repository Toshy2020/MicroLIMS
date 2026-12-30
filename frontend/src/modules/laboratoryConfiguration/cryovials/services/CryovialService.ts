import { apiClient, ifMatch } from "../../../../services/apiClient";
import type { CryovialItem, PrepareCryovialPayload } from "../types/cryovialTypes";

// Approve, reject, thaw, destroy and move send the row version the user was
// looking at; the server refuses (409) when the batch changed since.
export const CryovialService = {
  getAll: (signal?: AbortSignal): Promise<CryovialItem[]> => apiClient.get("/cryovials", { signal }).then((r) => r.data.data),
  prepare: (payload: PrepareCryovialPayload): Promise<CryovialItem> =>
    apiClient.post("/cryovials/prepare", payload).then((r) => r.data.data),
  approve: (id: number, approved: boolean, password: string, comment?: string, version?: number) =>
    apiClient.post(`/cryovials/${id}/approve`, { approved, password, comment }, ifMatch(version)).then((r) => r.data.data),
  destroy: (id: number, reason: string, password: string, version?: number) =>
    apiClient.post(`/cryovials/${id}/destroy`, { reason, password }, ifMatch(version)).then((r) => r.data.data),
  moveStorage: (id: number, payload: { equipmentId: number | null; locationText: string | null; reason: string }, version?: number) =>
    apiClient.post(`/cryovials/${id}/move-storage`, payload, ifMatch(version)).then((r) => r.data.data),
  thawVial: (id: number, notes?: string, version?: number) =>
    apiClient.post(`/cryovials/${id}/thaw`, { notes: notes || null }, ifMatch(version)).then((r) => r.data.data)
};
