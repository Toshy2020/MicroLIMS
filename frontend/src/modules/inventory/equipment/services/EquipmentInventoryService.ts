import { apiClient, ifMatch } from "../../../../services/apiClient";
import type {
  CalibrationRecord,
  ChangeEquipmentStatusRequest,
  EquipmentActivity,
  EquipmentActivityHistory,
  EquipmentDocument,
  EquipmentDocumentType,
  EquipmentInUse,
  EquipmentItem,
  EquipmentStatusHistoryItem,
  RegisterEquipmentRecordRequest,
  UpdateEquipmentRecordRequest,
  WhereIsItResult
} from "../types/equipmentTypes";

export const EquipmentInventoryService = {
  getAll: (signal?: AbortSignal): Promise<EquipmentItem[]> =>
    apiClient.get("/inventory/equipment", { signal }).then((r) => r.data.data),
  getById: (id: number, signal?: AbortSignal): Promise<EquipmentItem> =>
    apiClient.get(`/inventory/equipment/${id}`, { signal }).then((r) => r.data.data),
  getForPrint: (signal?: AbortSignal): Promise<EquipmentItem[]> =>
    apiClient.get("/inventory/equipment/print", { signal }).then((r) => r.data.data),
  // Only instruments with something in use are listed.
  getInUse: (signal?: AbortSignal): Promise<EquipmentInUse[]> =>
    apiClient.get("/inventory/equipment/active", { signal }).then((r) => r.data.data),
  getActivities: (equipmentId: number, signal?: AbortSignal): Promise<EquipmentActivity[]> =>
    apiClient.get(`/inventory/equipment/${equipmentId}/activities`, { signal }).then((r) => r.data.data),
  getHistory: (
    equipmentId: number,
    params: { itemCode?: string; fromDate?: string; toDate?: string },
    signal?: AbortSignal
  ): Promise<EquipmentActivityHistory> =>
    apiClient.get(`/inventory/equipment/${equipmentId}/history`, { params, signal }).then((r) => r.data.data),
  whereIsIt: (query: string, signal?: AbortSignal): Promise<WhereIsItResult> =>
    apiClient.get("/inventory/equipment/where-is-it", { params: { query }, signal }).then((r) => r.data.data),
  create: (payload: RegisterEquipmentRecordRequest): Promise<EquipmentItem> =>
    apiClient.post("/inventory/equipment", payload).then((r) => r.data.data),
  update: (id: number, payload: UpdateEquipmentRecordRequest, version?: number): Promise<void> =>
    apiClient.put(`/inventory/equipment/${id}`, payload, ifMatch(version)).then(() => undefined),
  changeStatus: (id: number, payload: ChangeEquipmentStatusRequest, version?: number): Promise<EquipmentItem> =>
    apiClient.post(`/inventory/equipment/${id}/status`, payload, ifMatch(version)).then((r) => r.data.data),
  getCalibrations: (equipmentId: number, signal?: AbortSignal): Promise<CalibrationRecord[]> =>
    apiClient.get(`/inventory/equipment/${equipmentId}/calibrations`, { signal }).then((r) => r.data.data),

  getStatusHistory: (equipmentId: number, signal?: AbortSignal): Promise<EquipmentStatusHistoryItem[]> =>
    apiClient.get(`/inventory/equipment/${equipmentId}/status-history`, { signal }).then((r) => r.data.data),

  getDocuments: (equipmentId: number, signal?: AbortSignal): Promise<EquipmentDocument[]> =>
    apiClient.get(`/inventory/equipment/${equipmentId}/documents`, { signal }).then((r) => r.data.data),

  getDocumentContent: (documentId: number, equipmentId: number): Promise<Blob> =>
    apiClient
      .get(`/inventory/equipment-documents/${documentId}/content`, {
        params: { equipmentId },
        responseType: "blob"
      })
      .then((r) => r.data),

  uploadDocument: (equipmentId: number, documentType: EquipmentDocumentType, file: File): Promise<EquipmentDocument> => {
    const fd = new FormData();
    fd.append("documentType", documentType);
    fd.append("file", file);
    return apiClient
      .post(`/inventory/equipment/${equipmentId}/documents`, fd)
      .then((r) => r.data.data);
  },

  supersedeDocument: (
    documentId: number,
    equipmentId: number,
    file: File,
    reason: string
  ): Promise<EquipmentDocument> => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("reason", reason);
    return apiClient
      .post(`/inventory/equipment-documents/${documentId}/supersede`, fd, {
        params: { equipmentId }
      })
      .then((r) => r.data.data);
  },

  voidDocument: (documentId: number, equipmentId: number, reason: string): Promise<EquipmentDocument> =>
    apiClient
      .post(
        `/inventory/equipment-documents/${documentId}/void`,
        { reason },
        { params: { equipmentId } }
      )
      .then((r) => r.data.data)
};
