import { apiClient, ifMatch, withChangeReason } from "../../../../services/apiClient";
import type { MaterialDocumentType, MaterialItem, MaterialType } from "../types/materialTypes";

export interface SaveMaterialPayload {
  materialType: string;
  customType?: string | null;
  materialName: string;
  manufacturerName: string;
  batchNumber: string;
  receivingDate: string;
  expiryDate: string | null;
  code: string | null;
  location: string;
  quantityReceived: number;
  unit: string;
  minimumStockLevel: number | null;
  atccNumber: string | null;
  organismId: number | null;
  // Required for new lyophilized lots; the server derives organism, ATCC number, name and code from it.
  referenceOrganismId?: number | null;
  mediaProductId: number | null;
  sectionId?: number | null;
  purity?: number | null;
  materialMasterEntryId?: number | null;
  moisturePercent?: number | null;
  storageCondition?: string | null;
}

export const MaterialService = {
  // ---- Materials Stock ----
  getAll: (materialType?: string, signal?: AbortSignal) =>
    apiClient.get("/inventory/materials", { params: materialType ? { type: materialType } : {}, signal }).then((r) => r.data.data),
  getById: (id: number, signal?: AbortSignal) =>
    apiClient.get(`/inventory/materials/${id}`, { signal }).then((r) => r.data.data as MaterialItem),
  getTypeOptions: (sectionId?: number) =>
    apiClient
      .get("/inventory/materials/type-options", { params: sectionId ? { sectionId } : {} })
      .then((r) => r.data.data as { builtIn: MaterialType[]; custom: string[] }),
  getUsableReferenceStandards: () =>
    apiClient.get("/inventory/materials/usable-reference-standards").then((r) => r.data.data),
  // Without includeHeld the server lists only the lots that may be used.
  getForPrint: (includeHeld = false) =>
    apiClient.get("/inventory/materials/print", includeHeld ? { params: { includeHeld } } : undefined).then((r) => r.data.data),
  getDefaultUnit: (materialType: string) =>
    apiClient.get("/inventory/materials/default-unit", { params: { materialType } }).then((r) => r.data.data.unit),
  create: (payload: SaveMaterialPayload) => apiClient.post("/inventory/materials", payload).then((r) => r.data.data),
  update: (id: number, payload: SaveMaterialPayload, version: number | undefined, reason: string) =>
    apiClient.put(`/inventory/materials/${id}`, payload, withChangeReason(version, reason)).then((r) => r.data.data),

  // Release gate for lots in categories that need approval before use. The server refuses the
  // lot's receiver and requires a comment to reject; the signature is the password.
  // version: of the lot whose facts the signer was shown; the server refuses a newer record (409).
  release: (id: number, payload: { password: string; approved: boolean; comment: string | null }, version: number | undefined) =>
    apiClient.post(`/materials/${id}/release`, payload, ifMatch(version)).then((r) => r.data.data),

  // ---- Lot Documents ----
  getDocuments: (materialId: number) =>
    apiClient.get(`/inventory/materials/${materialId}/documents`).then((r) => r.data.data),

  uploadDocument: (materialId: number, documentType: MaterialDocumentType, file: File) => {
    const fd = new FormData();
    fd.append("documentType", documentType);
    fd.append("file", file);
    return apiClient.post(`/inventory/materials/${materialId}/documents`, fd, {
      headers: { "Content-Type": "multipart/form-data" }
    }).then((r) => r.data.data);
  },

  getDocumentContent: (documentId: number, materialId: number) =>
    apiClient.get(`/inventory/material-documents/${documentId}/content`, {
      params: { materialId },
      responseType: "blob"
    }).then((r) => r.data),

  supersedeDocument: (documentId: number, materialId: number, file: File, reason: string) => {
    const fd = new FormData();
    fd.append("materialId", String(materialId));
    fd.append("reason", reason);
    fd.append("file", file);
    return apiClient.post(`/inventory/material-documents/${documentId}/supersede`, fd, {
      headers: { "Content-Type": "multipart/form-data" }
    }).then((r) => r.data.data);
  },

  voidDocument: (documentId: number, materialId: number, reason: string) =>
    apiClient.post(
      `/inventory/material-documents/${documentId}/void`,
      { reason },
      { params: { materialId } }
    ).then((r) => r.data.data),

  getCOAEligibility: (materialId: number) =>
    apiClient.get(`/inventory/materials/${materialId}/coa-eligibility`).then((r) => r.data.data)
};

