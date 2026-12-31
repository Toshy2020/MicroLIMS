import { apiClient, ifMatch } from "./apiClient";
import type { ApiResponse } from "./apiTypes";

type ErpResponse<T> = ApiResponse<T> & { data: T };

export type ErpDirection = "inbox" | "outbox";
export interface ErpFilter {
  status?: string;
  type?: string;
  inspectionLotNumber?: string;
  sampleId?: number;
  from?: string;
  to?: string;
  page: number;
  pageSize: number;
}
export interface ErpMessage {
  id: number;
  type: string;
  status: string;
  inspectionLotNumber: string | null;
  sampleId: number | null;
  timestampUtc: string;
  detail: string | null;
  externalMessageId: string | null;
  attempts: number | null;
}
export interface ErpPage {
  items: ErpMessage[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}
export interface UnmappedErpResult {
  testOrderId: number;
  testCode: string;
  parameterName: string;
}
export interface QaApproval {
  qaUsername: string;
  qaPassword: string;
  reason: string;
}
interface MappingVersion { id: number; version: number; isActive: boolean }
interface PlantFields { plant: string; sectionId: number }
interface CategoryFields { sapCategory: string; sampleCategory: string }
interface DecisionFields { decision: string; sapCode: string }
interface CharacteristicFields { testCode: string; parameterName: string | null; characteristic: string }
export interface ErpMappings {
  plants: (MappingVersion & PlantFields & { sectionCode: string; sectionName: string })[];
  categories: (MappingVersion & CategoryFields)[];
  decisions: (MappingVersion & DecisionFields)[];
  characteristics: (MappingVersion & CharacteristicFields)[];
}
export interface MappingFields {
  plants: PlantFields;
  categories: CategoryFields;
  decisions: DecisionFields;
  characteristics: CharacteristicFields;
}
export interface IntegrationClientKey {
  id: number;
  keyPrefix: string;
  createdAtUtc: string;
  createdByUserId: number;
  expiresAtUtc: string | null;
  validUntilUtc: string | null;
  revokedAtUtc: string | null;
  revokedByUserId: number | null;
  revokeReason: string | null;
}
export interface IntegrationClient {
  id: number;
  version: number;
  code: string;
  name: string;
  kind: "Erp" | "ServiceAccount";
  isActive: boolean;
  createdAtUtc: string;
  createdByUserId: number;
  revokedAtUtc: string | null;
  revokedByUserId: number | null;
  revokeReason: string | null;
  lastSeenAtUtc: string | null;
  keys: IntegrationClientKey[];
}
interface IssuedKey { client: IntegrationClient; plainKey: string }
export interface CorrectionTask {
  id: number;
  version: number;
  sampleId: number;
  inspectionLotNumber: string;
  createdAtUtc: string;
  createdByUserId: number;
  reason: string;
  closedByUserId: number | null;
  closedAtUtc: string | null;
  closedComment: string | null;
}
export interface ExpectedSample {
  id: number;
  inspectionLotNumber: string;
  itemId: number;
  itemCode: string;
  itemName: string;
  batchNumber: string;
  controlNumber: string | null;
  mfgDate: string | null;
  expDate: string | null;
  quantity: number | null;
  unit: string | null;
  supplier: string | null;
  supplierBatch: string | null;
  sectionIds: number[];
  customerId?: number | null;
}
export interface ExpectedSamplePage {
  items: ExpectedSample[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}
interface ExpectedReceipt {
  sampleQuantity: string;
  sampledBy: string;
  causeOfTestingId: number;
  targetSectionIds?: number[];
  productionStage?: string;
  grade?: string;
  controlNumber?: string;
  customerId?: number | null;
  // Sent only when the receiver corrects what SAP sent, with the reason.
  mfgDate?: string;
  expDate?: string;
  dateCorrectionReason?: string;
}
export const erpService = {
  async messages(direction: ErpDirection, params: ErpFilter, signal: AbortSignal) {
    return (await apiClient.get<ErpResponse<ErpPage>>(`/erp/${direction}`, { params, signal })).data.data;
  },
  async payload(direction: ErpDirection, id: number, signal: AbortSignal) {
    return (await apiClient.get<ErpResponse<{ payloadJson: string }>>(`/erp/${direction}/${id}/payload`, { signal })).data.data.payloadJson;
  },
  async unmappedResults(sampleId: number, signal: AbortSignal) {
    return (await apiClient.get<ErpResponse<UnmappedErpResult[]>>(`/erp/samples/${sampleId}/unmapped-results`, { signal })).data.data;
  },
  async retry(id: number) { await apiClient.post(`/erp/outbox/${id}/retry`); },
  async reprocess(id: number) {
    return (await apiClient.post<ErpResponse<{ accepted: boolean; reasons: string[] }>>(`/erp/inbox/${id}/reprocess`)).data.data;
  },
  async release(id: number, approval: QaApproval) { await apiClient.post(`/erp/outbox/${id}/release-hold`, approval); },
  async mappings(signal: AbortSignal) {
    return (await apiClient.get<ErpResponse<ErpMappings>>("/erp/mappings", { signal })).data.data;
  },
  async saveMapping<K extends keyof MappingFields>(kind: K, fields: MappingFields[K], row?: MappingVersion) {
    const path = `/erp/mappings/${kind}`;
    if (row) await apiClient.put(`${path}/${row.id}`, fields, ifMatch(row.version));
    else await apiClient.post(path, fields);
  },
  async setMappingActive(kind: keyof MappingFields, row: MappingVersion, isActive: boolean) {
    await apiClient.post(`/erp/mappings/${kind}/${row.id}/${isActive ? "reactivate" : "deactivate"}`, undefined, ifMatch(row.version));
  },
  async clients(signal: AbortSignal) {
    return (await apiClient.get<ErpResponse<IntegrationClient[]>>("/integration-clients", { signal })).data.data;
  },
  async createClient(code: string, name: string) {
    return (await apiClient.post<ErpResponse<IssuedKey>>("/integration-clients", { code, name, kind: "Erp" })).data.data;
  },
  async rotateKey(id: number) {
    return (await apiClient.post<ErpResponse<IssuedKey>>(`/integration-clients/${id}/rotate-key`, { overlapMinutes: 0 })).data.data;
  },
  async revokeClient(id: number, reason: string) {
    await apiClient.post(`/integration-clients/${id}/revoke`, { reason });
  },
  async revokeKey(clientId: number, keyId: number, reason: string) {
    await apiClient.post(`/integration-clients/${clientId}/keys/${keyId}/revoke`, { reason });
  },
  async tasks(page: number, signal: AbortSignal) {
    return (await apiClient.get<ErpResponse<CorrectionTask[]>>("/erp/manual-correction-tasks", {
      params: { openOnly: true, page, pageSize: 25 }, signal
    })).data.data;
  },
  async closeTask(task: CorrectionTask, comment: string) {
    await apiClient.post(`/erp/manual-correction-tasks/${task.id}/close`, { comment }, ifMatch(task.version));
  },
  async expectedSamples(page: number, pageSize: number, signal: AbortSignal) {
    return (await apiClient.get<ErpResponse<ExpectedSamplePage>>("/erp/expected-samples", {
      params: { page, pageSize }, signal
    })).data.data;
  },
  async receiveExpected(id: number, request: ExpectedReceipt) {
    return (await apiClient.post<ErpResponse<{ id: number; referenceNumber: string }>>(`/erp/expected-samples/${id}/receive`, request)).data.data;
  },
};
