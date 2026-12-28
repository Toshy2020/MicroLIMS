// Coverage map for matrix rows 21–24 (08 §3 applies to rows 21–23).
// Baseline means SampleSummaryDialog.requestBaseline.test.tsx.
// 21 server SoD: baseline "review.return displays the server availability reason and sends no write";
//    keyboard and transport: "exposes the return refusal to keyboard users via the test-order read" below.
// 22 server SoD: baseline "review.complete displays the server availability reason and sends no write";
//    meaning and retention version: baseline "completes technical review with $scenario";
//    keyboard and exceptions: "stops review exception loading once the section-scoped review is refused" below.
// 23 server SoD: baseline "approval.approve displays the server availability reason and sends no write";
//    decision and server meaning: baseline "submits $scenario with its own server meaning and fields";
//    Reject, retest and OOS: the decision, retest and investigation tests below.
// 24 matrix: "hides Close Testing for $caseName" and "signs the selected laboratory closure, keeps a refusal,
//    and shows the closure only after reloading the summary" below.

import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, isInaccessible, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { LiveProvider } from "../../contexts/LiveContext";
import { createFakeLiveConnection } from "../../contexts/testing/fakeLiveConnection";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import type { ActionAvailabilityDto } from "../../services/actionAvailabilityService";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import type { OosInvestigationListItemDto } from "../../services/oosInvestigationService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { SampleSummaryDialog } from "./SampleSummaryDialog";
import type { SampleSectionSummaryDetail, SampleSummary, TestOrderSummaryDetail } from "./types/sampleSummaryTypes";

const originalAdapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  apiClient.defaults.adapter = originalAdapter;
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const order: TestOrderSummaryDetail = {
  testOrderId: 164, testCode: "CT", testDisplayName: "Count test", specificationText: null,
  status: "ResultEntered", currentStep: "Result", isSuperseded: false, sectionId: 10,
  sectionName: "Chemistry", cancelledAtStep: null, cancelledAtStage: null, incubations: [],
  countTestReadings: [], pathogenObservations: [], biochemicalResults: [], workflowHistory: [], locations: [],
  results: [{ rawValue: "12", interpretedValue: null, type: "Count", enteredByName: "Analyst", enteredAt: "2026-11-01T09:00:00Z" }]
};
const chemistry: SampleSectionSummaryDetail = {
  sectionId: 10, sectionCode: "CHEM", sectionName: "Chemistry", status: "InTesting",
  canView: true, reviewedByName: null, reviewedAt: null, approvedByName: null, approvedAt: null,
  approvalDecision: null, certificateRemarks: null, coaAvailable: false, closedByName: null,
  closedAt: null, closeReason: null, signatures: []
};
const biology: SampleSectionSummaryDetail = {
  ...chemistry, sectionId: 20, sectionCode: "BIO", sectionName: "Biology"
};
const rejectingLab: SampleSectionSummaryDetail = {
  ...chemistry, sectionId: 30, sectionCode: "QA", sectionName: "Quality Control", status: "Rejected"
};

function makeSummary(sampleId: number, section: SampleSectionSummaryDetail = chemistry): SampleSummary {
  return {
    sampleId, version: 51, referenceNumber: `RM-${sampleId}`, category: "FinishedProduct",
    displayName: "Sample for disposition", productionStage: null, causeOfTesting: "Routine",
    batchNumber: "LOT-412", grade: null, retentionQuantity: null, retentionQuantityUnit: null,
    controlNumber: "CTRL-412", status: section.status, statusDisplay: "In progress",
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
    }
  };
}

const approvalSummary = (id: number) => makeSummary(id, { ...chemistry, status: "UnderApproval" });
const approve = "Approve: Results conform to specifications";
const reject = "Not Conform (Final Conclusion): Close this sample";
const retest = "Retest Retained Sample: Return to testing";
const newSample = "New Sample Required: Close and request new sample";
const closeMeaning = "Recorded server statement for closing testing.";
const headers = { Accept: "application/json, text/plain, */*", Authorization: "Bearer h.e30=.s" };

interface Read {
  method: string | undefined;
  url: string;
  headers: Record<string, unknown>;
}
interface Options {
  permissions?: string[];
  availability?: ActionAvailabilityDto[];
  orderAvailability?: ActionAvailabilityDto[];
  investigations?: OosInvestigationListItemDto[];
  holdAvailability?: boolean;
  holdExceptions?: boolean;
  holdInvestigations?: boolean;
}

function mount(summary: SampleSummary, options: Options = {}) {
  const samplePath = `/samples/${summary.sampleId}`;
  const reads: Read[] = [];
  const writes: (Read & { body: unknown })[] = [];
  const pendingWrites: ((status: number, body?: object) => void)[] = [];
  const pendingAvailability: ((data: ActionAvailabilityDto[]) => void)[] = [];
  const pendingInvestigations: ((data: OosInvestigationListItemDto[]) => void)[] = [];
  const pendingSummaries: ((data: SampleSummary) => void)[] = [];
  const exceptions: { resolve: () => void; signal: AxiosResponse["config"]["signal"] }[] = [];
  const unexpected: string[] = [];
  const connection = createFakeLiveConnection();
  const onClose = vi.fn();
  const user = vi.isFakeTimers() ? userEvent.setup({ advanceTimers: vi.advanceTimersByTime }) : userEvent.setup();
  let summaryLoads = 0;

  signInForTest(7);
  localStorage.setItem("microlims_permissions", JSON.stringify(options.permissions ?? ["Samples.Review", "Samples.Approve"]));
  apiClient.defaults.adapter = config => {
    const reply = (status: number, data: object): AxiosResponse => ({
      config, data, status, statusText: String(status), headers: new AxiosHeaders()
    });
    const url = config.url ?? "";
    const request = {
      method: config.method, url: apiClient.getUri({ ...config, baseURL: "" }), headers: { ...config.headers.toJSON() }
    };
    // This POST looks up label status and does not modify the record.
    if (config.method === "post" && url === "/labels/status") return Promise.resolve(reply(200, { data: [] }));
    if (config.method !== "get") {
      writes.push({ ...request, body: typeof config.data === "string" ? JSON.parse(config.data) : config.data });
      return new Promise((resolve, reject) => {
        pendingWrites.push((status, body = {}) => {
          const response = reply(status, body);
          if (status < 400) resolve(response);
          else reject(new AxiosError("Request failed", undefined, config, undefined, response));
        });
      });
    }
    reads.push(request);
    if (url === `${samplePath}/summary`) {
      if (summaryLoads++ === 0) return Promise.resolve(reply(200, { data: summary }));
      return new Promise(resolve => { pendingSummaries.push(data => resolve(reply(200, { data }))); });
    }
    if (url === `/actions/sample/${summary.sampleId}` && options.holdAvailability) {
      return new Promise(resolve => { pendingAvailability.push(data => resolve(reply(200, { data }))); });
    }
    if (url === `/oos-investigations/for-sample/${summary.sampleId}` && options.holdInvestigations) {
      return new Promise(resolve => { pendingInvestigations.push(data => resolve(reply(200, { data }))); });
    }
    if (url === `${samplePath}/review/exceptions`) {
      const response = reply(200, { data: { exceptions: [], total: 0, seen: 0 } });
      if (!options.holdExceptions) return Promise.resolve(response);
      return new Promise(resolve => { exceptions.push({ resolve: () => resolve(response), signal: config.signal }); });
    }
    const fixtures: Record<string, object> = {
      [`/actions/sample/${summary.sampleId}`]: options.availability ?? [],
      "/actions/test-order/164": options.orderAvailability ?? [],
      [`/oos-investigations/for-sample/${summary.sampleId}`]: options.investigations ?? [],
      [`/evidence-photos/sample/${summary.sampleId}`]: [],
      [`/identification/samples/${summary.sampleId}/requirements`]: [],
      "/signature-meanings": { TestingClosed: closeMeaning, Reviewed: "A different recorded statement." }
    };
    if (!(url in fixtures)) {
      unexpected.push(request.url);
      return Promise.reject(new Error(`Unexpected GET ${request.url}`));
    }
    return Promise.resolve(reply(200, { data: fixtures[url] }));
  };

  render(<PinnedLightTheme><MemoryRouter><AuthProvider><LiveProvider connection={connection}>
    <SampleSummaryDialog open sampleId={summary.sampleId} onClose={onClose} />
  </LiveProvider></AuthProvider></MemoryRouter></PinnedLightTheme>);
  return {
    user, reads, writes, pendingWrites, pendingAvailability, pendingInvestigations, pendingSummaries, exceptions, onClose, unexpected,
    refreshAvailability: () => act(() => connection.emitSignal({ kind: "record", key: `sample:${summary.sampleId}`, actorUserId: 9 }))
  };
}

function useRefusalClock() {
  vi.useFakeTimers();
  vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
}

async function advancePastDismissal() {
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
}

function button(name: string) {
  return screen.getByRole("button", { name });
}

function expectGate(name: string, reason: string, copies = 1) {
  const control = button(name);
  expect(control.getAttribute("aria-disabled")).toBe("true");
  const ids = control.getAttribute("aria-describedby")?.split(/\s+/) ?? [];
  expect(ids).toHaveLength(copies);
  for (const id of ids) {
    const description = document.getElementById(id);
    expect(description && !isInaccessible(description)).toBe(true);
    expect(description?.textContent).toBe(reason);
  }
}

async function tabTo(user: ReturnType<typeof userEvent.setup>, name: string) {
  for (let i = 0; i < 30 && document.activeElement !== button(name); i++) await user.tab();
  expect(document.activeElement).toBe(button(name));
}

it("exposes the return refusal to keyboard users via the test-order read", async () => {
  useRefusalClock();
  const reason = "The person who performed this test cannot return it.";
  const { user, reads, writes, unexpected } = mount({
    ...makeSummary(411, { ...chemistry, status: "UnderReview" }), testOrders: [order]
  }, { orderAvailability: [{ action: "review.return", allowed: false, reason }] });
  const accordion = await screen.findByRole("button", { name: /Count test/ });
  if (accordion.getAttribute("aria-expanded") === "false") await user.click(accordion);
  await waitFor(() => expectGate("Return to Analyst", reason));
  expect(reads.filter(request => request.url.startsWith("/actions/test-order/"))).toStrictEqual([
    { method: "get", url: "/actions/test-order/164", headers }
  ]);
  await tabTo(user, "Return to Analyst");
  await user.keyboard("{Enter} ");
  await advancePastDismissal();
  expectGate("Return to Analyst", reason);
  expect(screen.queryByRole("dialog", { name: /Return Test to Analyst/ })).toBeNull();
  expect(writes).toStrictEqual([]);
  expect(unexpected).toStrictEqual([]);
});

it("stops review exception loading once the section-scoped review is refused", async () => {
  useRefusalClock();
  const reason = "The analyst who granted the override cannot review this section.";
  const denied = [{ action: "review.complete", allowed: false, reason }];
  const { user, reads, writes, pendingAvailability, exceptions, refreshAvailability, unexpected } = mount(
    makeSummary(412, { ...chemistry, status: "UnderReview" }), { holdAvailability: true, holdExceptions: true }
  );
  await waitFor(() => expect(pendingAvailability).toHaveLength(1));
  await waitFor(() => expect(exceptions).toHaveLength(1));
  expect(exceptions[0].signal?.aborted).toBe(false);
  expect(reads.filter(request => request.url.startsWith("/actions/sample/"))).toStrictEqual([
    { method: "get", url: "/actions/sample/412?sectionId=10", headers }
  ]);
  expect(reads.filter(request => request.url.includes("/review/exceptions"))).toStrictEqual([
    { method: "get", url: "/samples/412/review/exceptions?sectionId=10", headers }
  ]);
  await act(async () => { pendingAvailability[0](denied); });
  expect(exceptions[0].signal?.aborted).toBe(true);
  await act(async () => { exceptions[0].resolve(); });
  expect(screen.queryByText("Review exceptions")).toBeNull();
  await refreshAvailability();
  await waitFor(() => expect(pendingAvailability).toHaveLength(2));
  await act(async () => { pendingAvailability[1](denied); });
  await tabTo(user, "Submit Review");
  await user.keyboard("{Enter} ");
  await advancePastDismissal();
  expectGate("Submit Review", reason);
  expect(exceptions).toHaveLength(1);
  expect(screen.queryByRole("dialog", { name: /Electronic signature/ })).toBeNull();
  expect(writes).toStrictEqual([]);
  expect(unexpected).toStrictEqual([]);
});

it("rebinds the decision gate and keyboard description when Reject is selected", async () => {
  useRefusalClock();
  const reason = "The reviewer cannot reject this sample.";
  const { user, reads, pendingAvailability, writes, unexpected } = mount(approvalSummary(413), { holdAvailability: true });
  await waitFor(() => expect(pendingAvailability).toHaveLength(1));
  await act(async () => {
    pendingAvailability[0]([
      { action: "approval.approve", allowed: true },
      { action: "approval.reject", allowed: false, reason }
    ]);
  });
  expect(reads.filter(request => request.url.startsWith("/actions/sample/"))).toStrictEqual([
    { method: "get", url: "/actions/sample/413?sectionId=10", headers }
  ]);
  expect(screen.getByRole("radio", { name: approve })).toHaveProperty("checked", true);
  expect(button("Submit Decision").getAttribute("aria-disabled")).toBeNull();
  await user.click(screen.getByRole("radio", { name: reject }));
  expect(screen.getByRole("radio", { name: reject })).toHaveProperty("checked", true);
  await tabTo(user, "Submit Decision");
  await user.keyboard("{Enter} ");
  await advancePastDismissal();
  expectGate("Submit Decision", reason);
  expect(screen.queryByRole("dialog", { name: /Electronic signature/ })).toBeNull();
  await user.click(screen.getByRole("radio", { name: approve }));
  expect(button("Submit Decision").getAttribute("aria-disabled")).toBeNull();
  expect(button("Submit Decision").getAttribute("aria-describedby")).toBeNull();
  expect(writes).toStrictEqual([]);
  expect(unexpected).toStrictEqual([]);
});

it.each([
  { choice: retest, action: "approval.retestRetainedSample", other: newSample, sampleId: 414, url: "/actions/sample/414?sectionId=10" },
  { choice: newSample, action: "approval.newSampleRequest", other: retest, sampleId: 415, url: "/actions/sample/415?sectionId=10" }
])("hides $action and clears selection instead of silently selecting Approve", async ({ choice, action, other, sampleId, url }) => {
  const { user, reads, pendingAvailability, writes, unexpected, refreshAvailability } = mount(approvalSummary(sampleId), { holdAvailability: true });
  await waitFor(() => expect(pendingAvailability).toHaveLength(1));
  await act(async () => { pendingAvailability[0]([{ action, allowed: true }]); });
  await user.click(screen.getByRole("radio", { name: choice }));
  expect(screen.getByRole("radio", { name: choice })).toHaveProperty("checked", true);
  await refreshAvailability();
  await waitFor(() => expect(pendingAvailability).toHaveLength(2));
  await act(async () => { pendingAvailability[1]([{ action, allowed: false }]); });
  expect(screen.queryByRole("radio", { name: choice })).toBeNull();
  expect(isInaccessible(screen.getByRole("radio", { name: other }))).toBe(false);
  // M3: never silently fall back to Approve when the chosen decision becomes unavailable.
  expect(screen.getByRole("radio", { name: approve })).toHaveProperty("checked", false);
  expect(screen.getByRole("radio", { name: reject })).toHaveProperty("checked", false);
  expect(screen.getByRole("radio", { name: other })).toHaveProperty("checked", false);
  expect(reads.filter(request => request.url.startsWith("/actions/sample/"))).toStrictEqual([
    { method: "get", url, headers }, { method: "get", url, headers }
  ]);
  expect(writes).toStrictEqual([]);
  expect(unexpected).toStrictEqual([]);
});

it("freezes decision facts and meaning while signature dialog is open even after refusal and availability loss (M3)", async () => {
  const retestMeaning = "I am ordering a retest of the retained sample.";
  const summary: SampleSummary = {
    ...approvalSummary(499),
    testOrders: [order],
    decisionSignatures: {
      Approve: { meaning: "Approved", meaningText: "I approve the release of this record for its intended use." },
      RetestRetainedSample: { meaning: "RetestRequested", meaningText: retestMeaning }
    }
  };
  const { user, writes, pendingWrites, pendingAvailability } = mount(summary, { holdAvailability: true });
  await waitFor(() => expect(pendingAvailability).toHaveLength(1));
  await act(async () => {
    pendingAvailability[0]([{ action: "approval.retestRetainedSample", allowed: true }]);
  });

  await user.click(screen.getByRole("radio", { name: retest }));
  await user.click(await screen.findByRole("checkbox", { name: /Count test/ }));
  await user.type(screen.getByLabelText(/Comment/i), "  Retest reason  ");
  await user.click(button("Submit Decision"));

  const dialog = await screen.findByRole("dialog", { name: /Electronic signature/ });
  const modal = within(dialog);
  expect(modal.getByText(retest)).toBeTruthy();
  expect(modal.getByText(retestMeaning)).toBeTruthy();

  await user.type(modal.getByLabelText(/^Password/), "wrong-pass");
  await user.click(modal.getByRole("button", { name: "Sign decision" }));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0].body).toMatchObject({
    decision: "RetestRetainedSample",
    comment: "Retest reason",
    selectedTestOrderIds: [164]
  });

  // Refuse the signature; then availability flips RetestRetainedSample to false while the window stays open.
  await act(async () => { pendingWrites[0](400, { message: "Incorrect password." }); });
  await waitFor(() => expect(pendingAvailability).toHaveLength(2));
  await act(async () => {
    pendingAvailability[1]([{ action: "approval.retestRetainedSample", allowed: false }]);
  });

  // Window MUST still show the frozen decision and sentence, never Approve.
  const openModal = within(screen.getByRole("dialog", { name: /Electronic signature/ }));
  expect(openModal.getByText("Incorrect password.")).toBeTruthy();
  expect(openModal.getByText(retest)).toBeTruthy();
  expect(openModal.getByText(retestMeaning)).toBeTruthy();
  expect(openModal.queryByText("I approve the release of this record for its intended use.")).toBeNull();

  // Next submission MUST still send the original decision and trimmed comment.
  await user.type(openModal.getByLabelText(/^Password/), "right-pass");
  await user.click(openModal.getByRole("button", { name: "Sign decision" }));
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(writes[1].body).toMatchObject({
    decision: "RetestRetainedSample",
    comment: "Retest reason",
    selectedTestOrderIds: [164]
  });

  // Wait for refusal and cancel: selection is now cleared, NOT silently Approve.
  await act(async () => { pendingWrites[1](400, { message: "Still refused." }); });
  await user.click(within(screen.getByRole("dialog", { name: /Electronic signature/ })).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: /Electronic signature/ })).toBeNull());
  expect(screen.getByRole("radio", { name: approve })).toHaveProperty("checked", false);
  expect(screen.queryByRole("radio", { name: retest })).toBeNull();
});

const investigation: OosInvestigationListItemDto = {
  id: 619, number: "OOS-619", kind: "Oos", status: "PhaseOne", sampleId: 416,
  sampleReferenceNumber: "RM-416", sampleDisplayName: "Sample for disposition", batchNumber: null,
  sectionId: 10, sectionName: "Chemistry", openedAtUtc: "2026-11-01T09:00:00Z", openedByName: "Investigator",
  phaseOneDueDate: null, dueDate: null, isOverdue: false, conclusion: null, concludedAtUtc: null,
  rootCauseCategoryName: null, testCodes: [], version: 1
};

it("gates both decisions and links the open OOS investigation with the server block reason", async () => {
  useRefusalClock();
  const approveReason = "Investigation OOS-619 is still open; release is blocked.";
  const rejectReason = "Investigation OOS-619 must be concluded before rejection.";
  const { user, reads, writes, pendingAvailability, refreshAvailability, unexpected } = mount(approvalSummary(416), {
    permissions: ["Samples.Approve", "Oos.Manage"],
    investigations: [investigation, { ...investigation, id: 620, number: "OOS-620", status: "PhaseTwo" }],
    holdAvailability: true
  });
  await waitFor(() => expect(pendingAvailability).toHaveLength(1));
  await act(async () => {
    pendingAvailability[0]([
      { action: "approval.approve", allowed: false, reason: approveReason },
      { action: "approval.reject", allowed: false, reason: rejectReason },
      { action: "approval.retestRetainedSample", allowed: false, reasonCode: "Oos.RetestNeedsApprovedPlan" },
      { action: "approval.newSampleRequest", allowed: false, reasonCode: "Oos.RetestNeedsApprovedPlan" }
    ]);
  });
  await screen.findByRole("link", { name: "OOS-619" });
  const banner = () => within(screen.getByRole("link", { name: "OOS-619" }).closest('[role="alert"]') as HTMLElement);
  await waitFor(() => expect(isInaccessible(banner().getByText(approveReason))).toBe(false));
  expect(banner().getByRole("link", { name: "OOS-619" }).getAttribute("href")).toBe("/oos-tracking/619");
  expect(banner().getByRole("link", { name: "OOS-620" }).getAttribute("href")).toBe("/oos-tracking/620");
  expect(isInaccessible(banner().getByText("Chemistry · PhaseOne"))).toBe(false);
  expect(screen.queryByRole("radio", { name: retest })).toBeNull();
  expect(screen.queryByRole("radio", { name: newSample })).toBeNull();
  expect(screen.queryByRole("button", { name: "Open investigation" })).toBeNull();
  expectGate("Submit Decision", approveReason);
  await user.click(button("Submit Decision"));
  await advancePastDismissal();
  expect(isInaccessible(banner().getByText(approveReason))).toBe(false);
  expectGate("Submit Decision", approveReason);
  await user.click(screen.getByRole("radio", { name: reject }));
  expect(isInaccessible(banner().getByText(rejectReason))).toBe(false);
  expect(banner().queryByText(approveReason)).toBeNull();
  expectGate("Submit Decision", rejectReason);
  await user.click(button("Submit Decision"));
  await advancePastDismissal();
  expect(isInaccessible(banner().getByText(rejectReason))).toBe(false);
  expect(banner().queryByText(approveReason)).toBeNull();
  expectGate("Submit Decision", rejectReason);
  expect(screen.queryByRole("dialog", { name: /Electronic signature/ })).toBeNull();

  await refreshAvailability();
  await waitFor(() => expect(pendingAvailability).toHaveLength(2));
  await act(async () => {
    pendingAvailability[1]([
      { action: "approval.approve", allowed: false, reason: approveReason },
      { action: "approval.reject", allowed: true },
      { action: "approval.retestRetainedSample", allowed: false, reasonCode: "Oos.RetestNeedsApprovedPlan" },
      { action: "approval.newSampleRequest", allowed: false, reasonCode: "Oos.RetestNeedsApprovedPlan" }
    ]);
  });
  expect(isInaccessible(banner().getByRole("link", { name: "OOS-619" }))).toBe(false);
  expect(isInaccessible(banner().getByRole("link", { name: "OOS-620" }))).toBe(false);
  expect(banner().queryByText(rejectReason)).toBeNull();
  expect(button("Submit Decision").getAttribute("aria-disabled")).toBeNull();
  expect(button("Submit Decision").getAttribute("aria-describedby")).toBeNull();
  await user.click(screen.getByRole("radio", { name: approve }));
  expect(isInaccessible(banner().getByText(approveReason))).toBe(false);
  expectGate("Submit Decision", approveReason);
  await user.click(screen.getByRole("radio", { name: reject }));
  expect(banner().queryByText(approveReason)).toBeNull();
  expect(button("Submit Decision").getAttribute("aria-disabled")).toBeNull();
  await user.click(button("Submit Decision"));
  expect(isInaccessible(screen.getByRole("dialog", { name: /Electronic signature/ }))).toBe(false);

  expect(reads.filter(request => request.url.startsWith("/actions/") || request.url.startsWith("/oos-investigations/"))).toStrictEqual([
    { method: "get", url: "/oos-investigations/for-sample/416", headers },
    { method: "get", url: "/actions/sample/416?sectionId=10", headers },
    { method: "get", url: "/actions/sample/416?sectionId=10", headers }
  ]);
  expect(writes).toStrictEqual([]);
  expect(unexpected).toStrictEqual([]);
});

it("shows the top investigation banner when the sample has no approval form", async () => {
  const { reads, writes, unexpected } = mount(makeSummary(417), {
    investigations: [{ ...investigation, sampleId: 417, sampleReferenceNumber: "RM-417" }]
  });
  const link = await screen.findByRole("link", { name: "OOS-619" });
  expect(link.getAttribute("href")).toBe("/oos-tracking/619");
  expect(link.compareDocumentPosition(screen.getByText("Sample for disposition")) & Node.DOCUMENT_POSITION_FOLLOWING)
    .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(screen.queryByRole("button", { name: "Submit Decision" })).toBeNull();
  expect(reads.filter(request => request.url.startsWith("/oos-investigations/"))).toStrictEqual([
    { method: "get", url: "/oos-investigations/for-sample/417", headers }
  ]);
  expect(writes).toStrictEqual([]);
  expect(unexpected).toStrictEqual([]);
});

it("GMP QUESTION: hides an open OOS investigation on another section above Sample Identity when approval is allowed", async () => {
  const { reads, pendingAvailability, pendingInvestigations, writes, unexpected } = mount({
    ...makeSummary(425),
    sections: [{ ...chemistry, status: "UnderApproval" }, biology]
  }, {
    holdAvailability: true,
    holdInvestigations: true
  });
  await waitFor(() => expect(pendingInvestigations).toHaveLength(1));
  await waitFor(() => expect(pendingAvailability).toHaveLength(1));
  await act(async () => {
    pendingInvestigations[0]([{
      ...investigation, id: 621, number: "OOS-621", sampleId: 425, sampleReferenceNumber: "RM-425",
      sectionId: 20, sectionName: "Biology"
    }]);
    pendingAvailability[0]([{ action: "approval.approve", allowed: true }]);
  });
  expect(button("Submit Decision").getAttribute("aria-disabled")).toBeNull();
  expect(screen.queryByRole("link", { name: "OOS-621" })).toBeNull();
  expect(screen.queryByTestId("oos-banner")).toBeNull();
  expect(reads.filter(request => request.url.startsWith("/actions/") || request.url.startsWith("/oos-investigations/"))).toStrictEqual([
    { method: "get", url: "/oos-investigations/for-sample/425", headers },
    { method: "get", url: "/actions/sample/425?sectionId=10", headers }
  ]);
  expect(writes).toStrictEqual([]);
  expect(unexpected).toStrictEqual([]);
});

it.each([
  {
    caseName: "matching server code and OOS permission", sampleId: 418, manage: true,
    reasonCode: "Oos.FailingResultWithoutInvestigation", canOpen: true,
    expectedReason: "This sample has an out-of-specification result without an investigation."
  },
  {
    caseName: "matching server code without OOS permission", sampleId: 419, manage: false,
    reasonCode: "Oos.FailingResultWithoutInvestigation", canOpen: false,
    expectedReason: "This sample has an out-of-specification result without an investigation."
  },
  {
    caseName: "a refusal with a different untranslated server code", sampleId: 420, manage: true,
    reasonCode: "Approval.OtherServerRefusal", canOpen: false,
    expectedReason: undefined
  }
])("limits Open investigation to the required reason and permission: $caseName", async ({
  sampleId, manage, reasonCode, canOpen, expectedReason
}) => {
  useRefusalClock();
  const fallback = "The server found a failing result with no investigation.";
  const visibleReason = expectedReason ?? fallback;
  const { pendingAvailability, writes, unexpected } = mount(approvalSummary(sampleId), {
    permissions: manage ? ["Samples.Approve", "Oos.Manage"] : ["Samples.Approve"], holdAvailability: true
  });
  const banner = () => within(screen.getByRole("alert"));
  await waitFor(() => expect(pendingAvailability).toHaveLength(1));
  await act(async () => { pendingAvailability[0]([{ action: "approval.approve", allowed: false, reason: fallback, reasonCode }]); });
  expect(button("Submit Decision").getAttribute("aria-disabled")).toBe("true");
  if (expectedReason) {
    await waitFor(() => expectGate("Submit Decision", visibleReason));
    expect(screen.queryByText(fallback)).toBeNull();
  } else {
    expectGate("Submit Decision", visibleReason);
  }
  expect(isInaccessible(banner().getByText(visibleReason))).toBe(false);
  if (canOpen) expect(isInaccessible(button("Open investigation"))).toBe(false);
  else expect(screen.queryByRole("button", { name: "Open investigation" })).toBeNull();
  await advancePastDismissal();
  expect(isInaccessible(banner().getByText(visibleReason))).toBe(false);
  expectGate("Submit Decision", visibleReason);
  if (canOpen) expect(isInaccessible(button("Open investigation"))).toBe(false);
  else expect(screen.queryByRole("button", { name: "Open investigation" })).toBeNull();
  expect(writes).toStrictEqual([]);
  expect(unexpected).toStrictEqual([]);
});

it.each([
  { caseName: "an actor without Samples.Approve", id: 421, sections: [chemistry, rejectingLab], rejected: true, permissions: ["Samples.Review"] },
  { caseName: "a sample whose overall status is still InProgress", id: 422, sections: [chemistry, rejectingLab], rejected: false, permissions: ["Samples.Approve"] },
  { caseName: "a rejected sample without a visible open laboratory", id: 423, sections: [{ ...chemistry, canView: false }, rejectingLab], rejected: true, permissions: ["Samples.Approve"] }
])("hides Close Testing for $caseName", async ({ id, sections, rejected, permissions }) => {
  const { writes, unexpected } = mount({
    ...makeSummary(id), overallStatus: rejected ? "Rejected" : "InProgress", sections
  }, { permissions });
  expect(isInaccessible(await screen.findByText("Quality Control: Rejected"))).toBe(false);
  expect(screen.queryByRole("button", { name: "Close Testing" })).toBeNull();
  expect(writes).toStrictEqual([]);
  expect(unexpected).toStrictEqual([]);
});

it("signs the selected laboratory closure, keeps a refusal, and shows the closure only after reloading the summary", async () => {
  useRefusalClock();
  const summary: SampleSummary = {
    ...makeSummary(424), overallStatus: "Rejected", sections: [chemistry, biology, rejectingLab]
  };
  const { user, reads, writes, pendingWrites, pendingSummaries, onClose, unexpected } = mount(summary);
  const close = await screen.findByRole("button", { name: "Close Testing" });
  expect(close).toHaveProperty("disabled", true);
  await user.click(screen.getByRole("combobox", { name: /Laboratory Section/i }));
  expect(screen.queryByRole("option", { name: "Quality Control" })).toBeNull();
  await user.click(screen.getByRole("option", { name: "Biology" }));
  expect(button("Close Testing")).toHaveProperty("disabled", false);
  await user.click(button("Close Testing"));

  const closeDialog = () => within(screen.getByRole("dialog", { name: /^Close Testing: Biology/ }));
  const reason = () => closeDialog().getByRole("textbox", { name: "Reason" });
  const confirm = () => closeDialog().getByRole("button", { name: "Sign & Close" });
  expect(reason()).toHaveProperty("value", "Sample rejected by Quality Control");
  await user.clear(reason());
  expect(confirm()).toHaveProperty("disabled", true);
  await user.type(reason(), "   ");
  expect(confirm()).toHaveProperty("disabled", true);
  expect(screen.queryByRole("dialog", { name: /Electronic signature/ })).toBeNull();
  expect(writes).toStrictEqual([]);
  await user.type(reason(), "Lab review is complete.  ");
  const signature = () => within(screen.getByRole("dialog", { name: /Electronic signature/ }));
  const openSignature = async (cached: boolean) => {
    await user.click(confirm());
    if (cached) expect(signature().getByText(closeMeaning)).toBeTruthy();
    else await waitFor(() => expect(signature().getByText(closeMeaning)).toBeTruthy());
    expect(signature().queryByText("I am closing this laboratory's testing; it will not be resumed on this sample.")).toBeNull();
    expect(signature().getByText(/It cannot be resumed/)).toBeTruthy();
    expect(signature().getByText("Lab review is complete.")).toBeTruthy();
  };
  const submitPassword = async (password: string) => {
    await user.type(signature().getByLabelText(/^Password/), password);
    await user.click(signature().getByRole("button", { name: "Sign and close" }));
  };
  const assertPending = () => {
    expect(signature().getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
    expect(screen.getByText("Biology: In testing").isConnected).toBe(true);
    expect(screen.queryByText("Biology: Closed")).toBeNull();
    expect(pendingSummaries).toHaveLength(0);
    expect(onClose).not.toHaveBeenCalled();
  };
  const firstRequest = {
    method: "post", url: "/samples/424/approval/sections/20/close",
    headers: { Accept: "application/json, text/plain, */*", "Content-Type": "application/json", Authorization: "Bearer h.e30=.s" },
    body: { reason: "Lab review is complete.", password: "first-close-password" }
  };
  const secondRequest = { ...firstRequest, body: { reason: "Lab review is complete.", password: "second-close-password" } };
  const thirdRequest = { ...firstRequest, body: { reason: "Lab review is complete.", password: "third-close-password" } };

  await openSignature(false);
  await submitPassword("first-close-password");
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes).toStrictEqual([firstRequest]);
  assertPending();

  const refusal = "The server requires the section head to resolve the remaining work first.";
  await act(async () => { pendingWrites[0](403, { message: refusal }); });
  expect(isInaccessible(signature().getByText(refusal))).toBe(false);
  expect(signature().getByLabelText(/^Password/)).toHaveProperty("value", "");
  await advancePastDismissal();
  expect(isInaccessible(signature().getByText(refusal))).toBe(false);
  expect(writes).toHaveLength(1);
  expect(pendingSummaries).toHaveLength(0);
  expect(onClose).not.toHaveBeenCalled();

  await submitPassword("second-close-password");
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(writes).toStrictEqual([firstRequest, secondRequest]);
  assertPending();

  const secondRefusal = "The server still requires the section head to resolve the remaining work.";
  await act(async () => { pendingWrites[1](403, { message: secondRefusal }); });
  expect(isInaccessible(signature().getByText(secondRefusal))).toBe(false);
  expect(signature().getByLabelText(/^Password/)).toHaveProperty("value", "");
  await user.click(signature().getByRole("button", { name: "Cancel" }));
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(reason()).toHaveProperty("value", "   Lab review is complete.  ");

  await openSignature(true);
  await submitPassword("third-close-password");
  await waitFor(() => expect(writes).toHaveLength(3));
  expect(writes).toStrictEqual([firstRequest, secondRequest, thirdRequest]);
  assertPending();
  await act(async () => { pendingWrites[2](200); });
  await waitFor(() => expect(pendingSummaries).toHaveLength(1));
  await screen.findByRole("dialog", { name: "Sample Summary" });
  expect(isInaccessible(screen.getByRole("dialog", { name: "Sample Summary" }))).toBe(false);
  expect(isInaccessible(screen.getByText("Biology: In testing"))).toBe(false);
  expect(screen.queryByText("Biology: Closed")).toBeNull();
  await act(async () => {
    pendingSummaries[0]({
      ...summary, sections: [chemistry, {
        ...biology, status: "Closed", closedByName: "Server Closer", closedAt: "2026-11-03T09:00:00Z",
        closeReason: "Recorded reason from the server.", signatures: []
      }, rejectingLab]
    });
  });
  expect(screen.queryByText("Biology: In testing")).toBeNull();
  expect(isInaccessible(screen.getByText("Biology: Closed"))).toBe(false);
  expect(screen.getByText("Server Closer").parentElement?.textContent).toMatch(
    /^Biology closed by Server Closer on .+: Recorded reason from the server\.$/
  );
  expect(isInaccessible(screen.getByText("Chemistry: In testing"))).toBe(false);
  expect(screen.queryByRole("dialog", { name: /^Close Testing/ })).toBeNull();
  expect(screen.queryByRole("dialog", { name: /Electronic signature/ })).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  expect(reads.filter(request => request.url === "/samples/424/summary" || request.url === "/signature-meanings")).toStrictEqual([
    { method: "get", url: "/samples/424/summary", headers },
    { method: "get", url: "/signature-meanings", headers },
    { method: "get", url: "/samples/424/summary", headers }
  ]);
  expect(writes).toHaveLength(3);
  expect(unexpected).toStrictEqual([]);
});

const waiting = [{ sectionId: 10, isolateNumber: "ISO-2026-00007" }, { sectionId: 20, isolateNumber: "ISO-2026-00009" }];

const statement = { meaning: "Reviewed", meaningText: "I reviewed these results." };
it.each([
  { window: "section review", status: "UnderReview" as const, button: "Submit Review", sign: "Sign review",
    shown: "A replacement identity is waiting for a Section Head's signature: ISO-2026-00007" },
  // The final approver sees every isolate of the sample that the server returned.
  { window: "final approval", status: "UnderApproval" as const, button: "Submit Decision", sign: "Sign decision",
    shown: "A replacement identity is waiting for a Section Head's signature: ISO-2026-00007, ISO-2026-00009" }
])("warns in the $window window about a waiting replacement identity and still lets it be signed", async entry => {
  const { user, writes } = mount({
    ...makeSummary(450, { ...chemistry, status: entry.status }), testOrders: [order], pendingReplacements: waiting,
    // The server supplies the sentence being signed; without it the window cannot sign.
    reviewSignature: statement, decisionSignatures: { Approve: statement }
  });
  await user.click(await screen.findByRole("button", { name: entry.button }));
  const window = within(await screen.findByRole("dialog", { name: /^Electronic signature/ }));
  expect(window.getByText(entry.shown)).toBeTruthy();
  await user.type(window.getByLabelText(/^Password/), "signer password");
  await user.click(window.getByRole("button", { name: entry.sign }));
  await waitFor(() => expect(writes).toHaveLength(1));
});

it("shows no replacement warning when the server reports none for the section under review", async () => {
  const { user } = mount({
    ...makeSummary(451, { ...chemistry, status: "UnderReview" }), testOrders: [order],
    pendingReplacements: [waiting[1]]
  });
  await user.click(await screen.findByRole("button", { name: "Submit Review" }));
  const window = within(await screen.findByRole("dialog", { name: /^Electronic signature/ }));
  expect(window.queryByText(/replacement identity is waiting/)).toBeNull();
});

it("warns separately when a replacement identity is waiting for QA", async () => {
  const { user } = mount({
    ...makeSummary(452, { ...chemistry, status: "UnderApproval" }),
    testOrders: [order],
    pendingReplacements: [
      { sectionId: chemistry.sectionId, isolateNumber: "ISO-2026-00010", waitingForQa: true },
      waiting[0]
    ],
    decisionSignatures: { Approve: statement }
  });
  await user.click(await screen.findByRole("button", { name: "Submit Decision" }));
  const window = within(await screen.findByRole("dialog", { name: /^Electronic signature/ }));
  expect(window.getByText(/A replacement identity is waiting for QA: ISO-2026-00010/)).toBeTruthy();
  expect(window.getByText(/A replacement identity is waiting for a Section Head's signature: ISO-2026-00007/)).toBeTruthy();
});
