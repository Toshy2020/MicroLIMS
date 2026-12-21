import { AxiosHeaders } from "axios";
import { act, cleanup, isInaccessible, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { LiveProvider } from "../../contexts/LiveContext";
import { createFakeLiveConnection } from "../../contexts/testing/fakeLiveConnection";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { SampleSummaryDialog } from "./SampleSummaryDialog";
import type { SampleSectionSummaryDetail, SampleSummary } from "./types/sampleSummaryTypes";

const adapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  apiClient.defaults.adapter = adapter;
});

const section: SampleSectionSummaryDetail = {
  sectionId: 10, sectionCode: "FP", sectionName: "Physicochemical", status: "UnderReview",
  canView: true, reviewedByName: null, reviewedAt: null, approvedByName: null, approvedAt: null,
  approvalDecision: null, certificateRemarks: null, coaAvailable: false, closedByName: null,
  closedAt: null, closeReason: null, signatures: []
};
const sample: SampleSummary = {
  sampleId: 87, version: 41, referenceNumber: "RM-87", category: "FinishedProduct",
  displayName: "Sample for review", productionStage: null, causeOfTesting: "Routine",
  batchNumber: "LOT-87", grade: null, retentionQuantity: null, retentionQuantityUnit: null,
  controlNumber: "CTRL-87", status: "UnderReview", statusDisplay: "Under review",
  receivedByName: "Receiver", receivedAt: "2026-11-01T09:00:00Z", sampledBy: "Analyst",
  sampleQuantity: "500 g", mfgDate: null, expDate: null, waterSamplingPointCode: null,
  waterSamplingPointLocation: null, storageCondition: null, storageTimeHours: null,
  reviewedByName: null, reviewedAt: null, approvedByName: null, approvedAt: null,
  approvalDecision: null, certificateRemarks: null, preparation: null, signatures: [],
  testOrders: [], timeline: [], sections: [section], overallStatus: "InProgress",
  combinedCoaAvailable: false, allSectionsVisible: true,
  certificate: {
    sample: { matrix: null, simple: null, supportingRows: [], complies: false, conclusionText: "", resultDate: null },
    sections: []
  },
  reviewSignature: { meaning: "Reviewed", meaningText: "Server statement for technical review." },
  decisionSignatures: {
    Approve: { meaning: "Approved", meaningText: "Server statement for release." },
    Reject: { meaning: "Rejected", meaningText: "Server statement for final rejection." },
    RetestRetainedSample: { meaning: "RetestRetainedSample", meaningText: "Server statement for retesting the retained sample." },
    NewSampleRequest: { meaning: "NewSampleRequested", meaningText: "Server statement for requesting two new samples." }
  }
};
it("GMP RISK: sample summary stays stale on reconnect and confirms before discarding dirty edits on signal reload", async () => {
  const user = userEvent.setup();
  const connection = createFakeLiveConnection();
  const summaryReads: unknown[] = [];
  let current = sample;
  apiClient.defaults.adapter = async config => {
    const isSummary = config.method === "get" && config.url === "/samples/87/summary";
    if (isSummary) summaryReads.push({ method: config.method, url: config.url, headers: { ...config.headers.toJSON() } });
    const data = isSummary ? current : config.url === "/samples/87/review/exceptions" ? { exceptions: [], total: 0, seen: 0 } : [];
    return { config, status: 200, statusText: "OK", headers: new AxiosHeaders(), data: { data } };
  };
  signInForTest(7);
  localStorage.setItem("microlims_permissions", JSON.stringify(["Samples.Review"]));
  render(<PinnedLightTheme><MemoryRouter><AuthProvider><LiveProvider connection={connection}>
    <SampleSummaryDialog open sampleId={87} onClose={vi.fn()} />
  </LiveProvider></AuthProvider></MemoryRouter></PinnedLightTheme>);
  const comment = () => screen.getByRole("textbox", { name: "Comment (optional)" });
  await user.type(await screen.findByRole("textbox", { name: "Comment (optional)" }), "Unsaved review");
  await waitFor(() => expect(connection.invoke).toHaveBeenCalledWith("WatchRecord", "sample", 87));
  const expectedGet = { method: "get", url: "/samples/87/summary",
    headers: { Accept: "application/json, text/plain, */*", Authorization: "Bearer h.e30=.s" } };
  expect(summaryReads).toStrictEqual([expectedGet]);
  current = { ...sample, version: 42, referenceNumber: "RM-87-UPDATED" };
  await act(async () => connection.triggerClose());
  await act(async () => connection.triggerReconnecting());
  await act(async () => connection.triggerReconnected());
  expect(summaryReads).toStrictEqual([expectedGet]);
  expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
  expect(screen.queryByText("RM-87-UPDATED")).toBeNull();

  act(() => connection.emitSignal({ kind: "record", key: "sample:87", actorUserId: 9 }));
  await user.click(await screen.findByRole("button", { name: "Reload" }));
  const confirm = () => within(screen.getByRole("alertdialog"));
  await user.click(confirm().getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(comment()).toHaveProperty("value", "Unsaved review");
  expect(summaryReads).toStrictEqual([expectedGet]);
  await user.click(await screen.findByRole("button", { name: "Reload" }));
  await user.click(confirm().getByRole("button", { name: "Discard and reload" }));
  await waitFor(() => expect(summaryReads).toStrictEqual([expectedGet, expectedGet]));
  expect((await screen.findAllByText("RM-87-UPDATED")).some(element => !isInaccessible(element))).toBe(true);
  expect(comment()).toHaveProperty("value", "");
});
