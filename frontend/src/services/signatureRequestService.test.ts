import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AxiosResponse } from "axios";
import { apiClient } from "./apiClient";
import {
  signatureRequestService,
  toOutcome,
  type SignatureRequestDto
} from "./signatureRequestService";

vi.mock("./apiClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./apiClient")>();
  return {
    ...actual,
    apiClient: {
      get: vi.fn(),
      post: vi.fn()
    }
  };
});

const sampleRequest: SignatureRequestDto = {
  id: 42,
  version: 7,
  kind: "SampleVoid",
  status: "Waiting",
  entityType: "Sample",
  entityId: 100,
  sampleId: 100,
  sectionId: null,
  expectedVersion: 5,
  subjectSummary: "FP260001",
  reason: "Duplicate receipt",
  requiredPermission: "Erp.ApproveCorrection",
  requiredSigner: "Qa",
  requestedByUserId: 10,
  requestedByName: "Alice Head",
  requestedAtUtc: "2026-12-26T10:00:00Z",
  firstSignatureId: 99,
  decidedByUserId: null,
  decidedByName: null,
  decidedAtUtc: null,
  decisionReason: null,
  secondSignatureId: null,
  deliveryWarning: null,
  secondSignatureMeaning: "ErpCorrectionApproved",
  secondSignatureMeaningText: "I approve this change to the ERP-linked sample after its final decision.",
  firstSignature: {
    printedName: "Alice Head",
    roleName: "Section Head",
    signedAtUtc: "2026-12-26T10:00:00Z",
    meaning: "SampleVoidRequested",
    meaningText: "I request voiding this sample. It takes effect only after QA signs.",
    comment: "Duplicate receipt"
  },
  secondSignature: null,
  canSign: true,
  canRefuse: true,
  canWithdraw: false,
  changes: [
    { field: "sample", label: "Sample", oldValue: null, newValue: "FP260001", items: null },
    { field: "status", label: "Status", oldValue: "Approved", newValue: "Voided", items: null }
  ]
};

describe("toOutcome", () => {
  it("returns waiting on HTTP 202 with request details and delivery warning", () => {
    const response = {
      status: 202,
      data: {
        data: {
          status: "Waiting",
          requestId: 42,
          deliveryWarning: "Message 12 was sending and may already have been delivered.",
          request: sampleRequest
        }
      }
    } as AxiosResponse;

    expect(toOutcome<{ sampleId: number }>(response)).toEqual({
      kind: "waiting",
      requestId: 42,
      deliveryWarning: "Message 12 was sending and may already have been delivered.",
      request: sampleRequest
    });
  });

  it("returns done on HTTP 200 with payload data", () => {
    const response = {
      status: 200,
      data: { data: { sampleId: 100 } }
    } as AxiosResponse;

    expect(toOutcome<{ sampleId: number }>(response)).toEqual({
      kind: "done",
      data: { sampleId: 100 }
    });
  });
});

describe("signatureRequestService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("lists requests with optional status and paging", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: { data: { items: [sampleRequest], page: 2, pageSize: 25, totalCount: 1 } }
    });

    const page = await signatureRequestService.list({ status: "Waiting", page: 2, pageSize: 25 });

    expect(apiClient.get).toHaveBeenCalledWith("/signature-requests", {
      params: { status: "Waiting", page: 2, pageSize: 25 },
      signal: undefined
    });
    expect(page.items).toEqual([sampleRequest]);
  });

  it("reads requests for a record and by id with abort signal", async () => {
    const controller = new AbortController();
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ data: { data: [sampleRequest] } })
      .mockResolvedValueOnce({ data: { data: sampleRequest } });

    await signatureRequestService.forRecord("Sample", 100, controller.signal);
    await signatureRequestService.getById(42, controller.signal);

    expect(apiClient.get).toHaveBeenNthCalledWith(1, "/signature-requests/for-record", {
      params: { entityType: "Sample", entityId: 100 },
      signal: controller.signal
    });
    expect(apiClient.get).toHaveBeenNthCalledWith(2, "/signature-requests/42", {
      signal: controller.signal
    });
  });

  it("sends If-Match on sign, refuse, and withdraw", async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { data: sampleRequest } });

    await signatureRequestService.sign(42, 7, "secret-pw", "Reviewed and confirmed");
    await signatureRequestService.refuse(42, 7, "Incorrect lot");
    await signatureRequestService.withdraw(42, 7, "No longer needed");

    expect(apiClient.post).toHaveBeenNthCalledWith(
      1,
      "/signature-requests/42/sign",
      { password: "secret-pw", reason: "Reviewed and confirmed" },
      { headers: { "If-Match": '"7"' } }
    );
    expect(apiClient.post).toHaveBeenNthCalledWith(
      2,
      "/signature-requests/42/refuse",
      { reason: "Incorrect lot" },
      { headers: { "If-Match": '"7"' } }
    );
    expect(apiClient.post).toHaveBeenNthCalledWith(
      3,
      "/signature-requests/42/withdraw",
      { reason: "No longer needed" },
      { headers: { "If-Match": '"7"' } }
    );
  });
});
