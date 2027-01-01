import type { MonitoringChecklist } from "../../monitoringPlan/types";
import type { PreparationChoice, PreparationChoiceQuery } from "../types/receivingTypes";
import { toOutcome, type SignatureRequestOutcome } from "../../../services/signatureRequestService";
import { apiClient, ifMatch } from "../../../services/apiClient";
import {
  CreatedSampleRef,
  BatchReceiveRequest,
  BatchReceiveResult,
  ItemBasedReceiveRequest,
  WaterReceiveRequest,
  EMReceiveRequest,
  AfterCleaningReceiveRequest,
  SampleCorrectionPayload,
  SampleRecord,
  ReceiptLabOption,
  SampleAssignmentOptions,
  TestAnalystAssignment,
  BulkAssignRequest,
  BulkAssignResult,
  RetestEligibleTest,
  SampleDocument
} from "../types/receivingTypes";

export type { CreatedSampleRef };

export interface TestingWorkspaceFilter {
  search?: string;
  category?: string;
  status?: string;
  sampleStatus?: string;
  testStatus?: string;
  analystId?: number | null;
  urgency?: string;
  fromDate?: string;
  toDate?: string;
  workloadFilter?: string | null;
  page?: number;
  pageSize?: number;
  // Narrows the page to one laboratory's own test orders - set by a lab
  // workspace (ReceivingTestingWorkspacePage's `lab` prop); the backend
  // 403s a caller who isn't a member of that section.
  labSectionId?: number | null;
  area?: "fp" | "rmpm" | null;
  sortBy?: string;
  sortDir?: "asc" | "desc";
}

export interface PagedResult<T> {
  items: T[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

// The receiving register: filtered, counted, sorted and paged by the server.
export interface RegisterFilter {
  categories: string;
  search?: string;
  statusGroup?: string;
  laboratoryId?: number;
  page?: number;
  pageSize?: number;
  sortBy?: string;
  sortDir?: "asc" | "desc";
}

export interface RegisterStatusCounts {
  all: number;
  received: number;
  inTesting: number;
  underReview: number;
  underApproval: number;
  approved: number;
}

export interface RegisterPage extends PagedResult<SampleRecord> {
  // Every sample that matches; totalCount counts the rows pages are cut from (a retest travels with its original).
  matchingCount: number;
  statusCounts: RegisterStatusCounts;
}

export interface WorkspaceTileCounts {
  needsPreparation: number;
  readyToRead: number;
  awaitingReview: number;
  overdue: number;
  mine: number;
  unassigned: number;
}

// One receiving endpoint per category, matching the distinct backend receive shapes.
export const ReceiveService = {
  getPreparationChoices: (query: PreparationChoiceQuery, signal?: AbortSignal): Promise<PreparationChoice[]> =>
    apiClient.get("/samples/preparation-choices", { params: query, signal }).then((res) => res.data.data),

  // What the monitoring plan expects of this group, before the sample exists.
  getReceiptPlan: (
    query: Pick<PreparationChoiceQuery, "category" | "groupId" | "labSectionId">, signal?: AbortSignal
  ): Promise<MonitoringChecklist> =>
    apiClient.get("/monitoring-occurrences/for-receipt", { params: query, signal }).then((res) => res.data.data),

  receiveBatch: (r: BatchReceiveRequest): Promise<BatchReceiveResult> =>
    apiClient.post("/samples/receive-batch", r).then((res) => res.data.data),

  receiveItemBased: (r: ItemBasedReceiveRequest): Promise<SampleRecord> =>
    apiClient.post("/samples", r).then((res) => res.data.data),

  // ---- Sample documents (supplier CoA) ----
  getSampleDocuments: (sampleId: number): Promise<SampleDocument[]> =>
    apiClient.get(`/samples/${sampleId}/documents`).then((res) => res.data.data),

  uploadSampleDocument: (sampleId: number, file: File, documentType: SampleDocument["documentType"] = "SupplierCoa"): Promise<SampleDocument> => {
    const fd = new FormData();
    fd.append("documentType", documentType);
    fd.append("file", file);
    return apiClient
      .post(`/samples/${sampleId}/documents`, fd, { headers: { "Content-Type": "multipart/form-data" } })
      .then((res) => res.data.data);
  },

  getSampleDocumentContent: (documentId: number): Promise<Blob> =>
    apiClient.get(`/sample-documents/${documentId}/content`, { responseType: "blob" }).then((res) => res.data),

  voidSampleDocument: (documentId: number, reason: string): Promise<SampleDocument> =>
    apiClient.post(`/sample-documents/${documentId}/void`, { reason }).then((res) => res.data.data),

  // Which laboratories the item's assigned tests belong to, with each
  // lab's test count - feeds the Laboratories column and Add Laboratory dialog.
  async receiptLabs(itemId: number, signal?: AbortSignal): Promise<ReceiptLabOption[]> {
    const res = await apiClient.get("/samples/receipt-labs", { params: { itemId }, signal });
    return res.data.data;
  },

  // The grades the item has specifications for (empty = ungraded item).
  async itemGrades(itemId: number): Promise<string[]> {
    const res = await apiClient.get(`/items/${itemId}/grades`);
    return res.data.data;
  },

  // Signed: adds a second laboratory's tests to an already-received sample.
  // Returns waiting (202) when QA must sign on their own screen.
  async addLaboratory(
    sampleId: number,
    sectionId: number,
    reason: string,
    password: string,
    version?: number,
    expectedMeaning?: string | null
  ): Promise<SignatureRequestOutcome<void>> {
    const res = await apiClient.post(
      `/samples/${sampleId}/laboratories`,
      { sectionId, reason, password, ...(expectedMeaning ? { expectedMeaning } : {}) },
      ifMatch(version)
    );
    return toOutcome<void>(res);
  },

  receiveWater: (r: WaterReceiveRequest): Promise<SampleRecord> =>
    apiClient.post("/water/receive", r).then((res) => res.data.data),

  receiveEM: (r: EMReceiveRequest): Promise<SampleRecord> =>
    apiClient.post("/em/receive", r).then((res) => res.data.data),

  receiveAfterCleaning: (r: AfterCleaningReceiveRequest): Promise<SampleRecord> =>
    apiClient.post("/aftercleaning/receive", r).then((res) => res.data.data),

  async getRecordsPaged(filter: TestingWorkspaceFilter = {}, signal?: AbortSignal): Promise<PagedResult<SampleRecord>> {
    const params: Record<string, string | number> = {};
    if (filter.search?.trim()) params.search = filter.search.trim();
    if (filter.category && filter.category !== "ALL") params.category = filter.category;
    if (filter.status && filter.status !== "ALL") params.status = filter.status;
    if (filter.sampleStatus && filter.sampleStatus !== "ALL") params.sampleStatus = filter.sampleStatus;
    if (filter.testStatus && filter.testStatus !== "ALL") params.testStatus = filter.testStatus;
    if (filter.analystId != null) params.analystId = filter.analystId;
    if (filter.urgency) params.urgency = filter.urgency;
    if (filter.fromDate) params.fromDate = filter.fromDate;
    if (filter.toDate) params.toDate = filter.toDate;
    if (filter.workloadFilter) params.workloadFilter = filter.workloadFilter;
    if (filter.page != null) params.page = filter.page;
    if (filter.pageSize != null) params.pageSize = filter.pageSize;
    if (filter.labSectionId != null) params.labSectionId = filter.labSectionId;
    if (filter.area) params.area = filter.area;
    if (filter.sortBy) params.sortBy = filter.sortBy;
    if (filter.sortDir) params.sortDir = filter.sortDir;

    const res = await apiClient.get("/testorders/page", { params, signal });
    return res.data.data;
  },

  async getRegister(filter: RegisterFilter, signal?: AbortSignal): Promise<RegisterPage> {
    const params: Record<string, string | number | boolean> = { register: true, categories: filter.categories };
    if (filter.search?.trim()) params.search = filter.search.trim();
    if (filter.statusGroup) params.statusGroup = filter.statusGroup;
    if (filter.laboratoryId != null) params.laboratoryId = filter.laboratoryId;
    if (filter.page != null) params.page = filter.page;
    if (filter.pageSize != null) params.pageSize = filter.pageSize;
    if (filter.sortBy) params.sortBy = filter.sortBy;
    if (filter.sortDir) params.sortDir = filter.sortDir;

    const res = await apiClient.get("/testorders/page", { params, signal });
    return res.data.data;
  },

  async getWorkloadCounts(labSectionId?: number | null, area?: "fp" | "rmpm" | null): Promise<WorkspaceTileCounts> {
    const params: Record<string, string | number> = {};
    if (labSectionId != null) params.labSectionId = labSectionId;
    if (area) params.area = area;
    const res = await apiClient.get("/testorders/counts", {
      params: Object.keys(params).length > 0 ? params : undefined
    });
    return res.data.data;
  },

  // labSectionId narrows AssignedTests to that one lab, same as
  // getRecordsPaged/getWorkloadCounts - a lab workspace must pass its own
  // lab.sectionId here too, or a caller in both labs would see the other
  // lab's tests on a card refreshed through this single-sample fetch
  // (Task 13c).
  async getSample(sampleId: number, labSectionId?: number | null, area?: "fp" | "rmpm" | null): Promise<SampleRecord | null> {
    const params: Record<string, string | number> = {};
    if (labSectionId != null) params.labSectionId = labSectionId;
    if (area) params.area = area;
    const res = await apiClient.get(`/testorders/${sampleId}`, {
      params: Object.keys(params).length > 0 ? params : undefined
    });
    return res.data.data;
  },

  // Signed: the payload carries the reason and the signer's password.
  async correctSample(sampleId: number, payload: SampleCorrectionPayload, version?: number): Promise<SampleRecord> {
    const res = await apiClient.put(`/samples/${sampleId}/correct`, payload, ifMatch(version));
    return res.data.data;
  },

  async assignAnalyst(sampleId: number, analystUserId: number | null, reason?: string): Promise<SampleRecord> {
    const res = await apiClient.put(`/samples/${sampleId}/assign-analyst`, { analystUserId, reason });
    return res.data.data;
  },

  async getAssignmentOptions(sampleId: number): Promise<SampleAssignmentOptions> {
    const res = await apiClient.get(`/samples/${sampleId}/assignment-options`);
    return res.data.data;
  },

  // A different analyst per test, saved together in one request.
  async assignTestAnalysts(sampleId: number, assignments: TestAnalystAssignment[], reason?: string): Promise<SampleRecord> {
    const res = await apiClient.put(`/samples/${sampleId}/test-assignments`, { assignments, reason });
    return res.data.data;
  },

  async bulkAssign(request: BulkAssignRequest): Promise<BulkAssignResult> {
    const res = await apiClient.post("/samples/bulk-assign", request);
    return res.data.data;
  },

  async voidSample(
    sampleId: number,
    reason: string,
    password: string,
    version?: number,
    expectedMeaning?: string | null
  ): Promise<SignatureRequestOutcome<SampleRecord>> {
    const res = await apiClient.post(
      `/samples/${sampleId}/void`,
      { reason, password, ...(expectedMeaning ? { expectedMeaning } : {}) },
      ifMatch(version)
    );
    return toOutcome<SampleRecord>(res);
  },

  // Periodic retest: the tests that may be chosen, and the signed choice.
  async getTestSelection(sampleId: number): Promise<RetestEligibleTest[]> {
    const res = await apiClient.get(`/samples/${sampleId}/test-selection`);
    return res.data.data;
  },

  async selectTests(sampleId: number, testCodes: string[], password: string, comment?: string): Promise<void> {
    await apiClient.post(`/samples/${sampleId}/test-selection`, { testCodes, password, comment });
  }
};
