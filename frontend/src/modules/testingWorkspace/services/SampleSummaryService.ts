import { apiClient } from "../../../services/apiClient";
import { SampleSummary } from "../types/sampleSummaryTypes";

// Only 4 of the backend's 6 ApprovalDecision values are reachable from
// the sample-level flow - Investigation/OOSInvestigation stay
// TestOrder-level-only (the old ApprovalService/DecisionDialog).
export type SampleApprovalDecision = "Approve" | "Reject" | "NewSampleRequest" | "RetestRetainedSample";

export interface SampleSignatureMeaning {
  meaning: string;
  meaningText: string;
}

// Downloads a blob response as a file - same pattern as ReportsPage's
// existing report downloads (apiClient with responseType "blob" so the
// Authorization header still attaches, then an object URL + temp <a>).
async function downloadBlob(url: string, fileName: string): Promise<void> {
  const res = await apiClient.get(url, { responseType: "blob" });
  const objectUrl = window.URL.createObjectURL(res.data);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = fileName;
  a.click();
  window.URL.revokeObjectURL(objectUrl);
}

export const SampleSummaryService = {
  async getSummary(sampleId: number, opts?: { forCertificate?: boolean; signal?: AbortSignal }): Promise<SampleSummary> {
    const params = opts?.forCertificate ? { forCertificate: true } : undefined;
    return (await apiClient.get(`/samples/${sampleId}/summary`, { params, signal: opts?.signal })).data.data;
  },
  async getSampleVersion(sampleId: number): Promise<number | null> {
    const data = (await apiClient.get(`/testorders/${sampleId}`)).data?.data as { version?: number } | undefined;
    return typeof data?.version === "number" ? data.version : null;
  },
  exportPdf(sampleId: number, referenceNumber: string, includePhotos = false): Promise<void> {
    const query = includePhotos ? "?includePhotos=true" : "";
    return downloadBlob(`/samples/${sampleId}/summary/pdf${query}`, `SampleSummary_${referenceNumber}.pdf`);
  },
  exportWord(sampleId: number, referenceNumber: string): Promise<void> {
    return downloadBlob(`/samples/${sampleId}/summary/word`, `SampleSummary_${referenceNumber}.docx`);
  },
  async completeReview(
    sampleId: number,
    password: string,
    comment: string | undefined,
    sectionId?: number,
    retentionQuantity?: number,
    retentionQuantityUnit?: string,
    version?: number
  ): Promise<void> {
    await apiClient.post(`/samples/${sampleId}/review/complete`, {
      password,
      comment,
      ...(sectionId !== undefined ? { sectionId } : {}),
      ...(retentionQuantity !== undefined ? { retentionQuantity } : {}),
      ...(retentionQuantityUnit !== undefined ? { retentionQuantityUnit } : {})
    }, version === undefined ? undefined : { headers: { "If-Match": String(version) } });
  },
  async returnTestToAnalyst(sampleId: number, testOrderId: number, reason?: string): Promise<void> {
    const trimmedReason = reason?.trim();
    await apiClient.post(`/samples/${sampleId}/review/return-test`, {
      testOrderId,
      reason: trimmedReason ? trimmedReason : undefined
    });
  },
  // certificateRemarks is only meaningful when decision === "Approve" (the
  // backend ignores it otherwise) - a separate, explicitly-named field from
  // comment, never derived from it. selectedTestOrderIds is required for
  // NewSampleRequest/RetestRetainedSample only - the tests the Section Head
  // chose to retest. newSampleAnalystOneId/TwoId are required for
  // NewSampleRequest only - the two analysts for the two new samples.
  async decideApproval(
    sampleId: number, password: string, decision: SampleApprovalDecision,
    comment: string | undefined, certificateRemarks?: string,
    selectedTestOrderIds?: number[], newSampleAnalystOneId?: number, newSampleAnalystTwoId?: number,
    sectionId?: number
  ): Promise<void> {
    await apiClient.post(`/samples/${sampleId}/approval/decide`, {
      password, decision, comment, certificateRemarks,
      selectedTestOrderIds, newSampleAnalystOneId, newSampleAnalystTwoId,
      ...(sectionId !== undefined ? { sectionId } : {})
    });
  },
  // Closes the caller's own laboratory's still-open tests after another
  // lab has already rejected the sample (design.md §5.3) - Section
  // Head/System Administrator only, enforced server-side.
  async closeTesting(sampleId: number, sectionId: number, password: string, reason: string): Promise<void> {
    await apiClient.post(`/samples/${sampleId}/approval/sections/${sectionId}/close`, { password, reason });
  }
};
