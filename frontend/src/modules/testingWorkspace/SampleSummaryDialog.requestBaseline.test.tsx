import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, isInaccessible, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { LiveProvider } from "../../contexts/LiveContext";
import { createFakeLiveConnection } from "../../contexts/testing/fakeLiveConnection";
import type { ActionAvailabilityDto } from "../../services/actionAvailabilityService";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { SampleSummaryDialog } from "./SampleSummaryDialog";
import type { SampleSectionSummaryDetail, SampleSummary, TestOrderSummaryDetail } from "./types/sampleSummaryTypes";

const originalAdapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  localStorage.clear();
  apiClient.defaults.adapter = originalAdapter;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const order: TestOrderSummaryDetail = {
  testOrderId: 64, testCode: "CT", testDisplayName: "Count test", specificationText: null,
  status: "ResultEntered", currentStep: "Result", isSuperseded: false, sectionId: 10,
  sectionName: "Physicochemical", cancelledAtStep: null, cancelledAtStage: null,
  incubations: [], countTestReadings: [], pathogenObservations: [], biochemicalResults: [],
  workflowHistory: [], locations: [],
  results: [{ rawValue: "12", interpretedValue: null, type: "Count", enteredByName: "Analyst", enteredAt: "2026-11-01T09:00:00Z" }]
};

const section: SampleSectionSummaryDetail = {
  sectionId: 10, sectionCode: "FP", sectionName: "Physicochemical", status: "UnderReview",
  canView: true, reviewedByName: null, reviewedAt: null, approvedByName: null, approvedAt: null,
  approvalDecision: null, certificateRemarks: null, coaAvailable: false, closedByName: null,
  closedAt: null, closeReason: null, signatures: []
};
const sample: SampleSummary = {
  sampleId: 77, version: 41, referenceNumber: "RM-77", category: "FinishedProduct",
  displayName: "Sample for review", productionStage: null, causeOfTesting: "Routine",
  batchNumber: "LOT-77", grade: null, retentionQuantity: null, retentionQuantityUnit: null,
  controlNumber: "CTRL-77", status: "UnderReview", statusDisplay: "Under review",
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
const forApproval: SampleSummary = {
  ...sample, status: "UnderApproval", sections: [{ ...section, status: "UnderApproval" }], testOrders: [order]
};
const headers = {
  Accept: "application/json, text/plain, */*", "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};
const retain: ActionAvailabilityDto = {
  action: "review.complete", allowed: true,
  retention: { allowed: false, code: "Sample.RetentionQuantityRequired", reason: "Enter the retained quantity." }
};
const blockedText = "The server found that you performed this work.";
const refusalText = "The server refuses this action because it would approve your own work.";

function mount(summary: SampleSummary, availability: ActionAvailabilityDto[] = []) {
  const samplePath = `/samples/${summary.sampleId}`;
  const requests: unknown[] = [];
  const writes: ((status: number, body?: object) => void)[] = [];
  const reads: ((data: SampleSummary) => void)[] = [];
  const user = vi.isFakeTimers() ? userEvent.setup({ advanceTimers: vi.advanceTimersByTime }) : userEvent.setup();
  const onClose = vi.fn();
  const connection = createFakeLiveConnection();
  let loads = 0;
  apiClient.defaults.adapter = config => {
    const reply = (status: number, data: object): AxiosResponse => ({
      config, data, status, statusText: String(status), headers: new AxiosHeaders()
    });
    // The label status endpoint is a read despite using POST for the entity list.
    if (config.method === "post" && config.url === "/labels/status") {
      return Promise.resolve(reply(200, { data: [] }));
    }
    if (config.method !== "get") {
      requests.push({ method: config.method, url: config.url, headers: { ...config.headers.toJSON() }, body: JSON.parse(config.data) });
      return new Promise((resolve, reject) => {
        writes.push((status, body = {}) => {
          const response = reply(status, body);
          if (status < 400) resolve(response);
          else reject(new AxiosError("Request failed", undefined, config, undefined, response));
        });
      });
    }
    const url = config.url ?? "";
    if (url === `${samplePath}/summary`) {
      if (loads++ === 0) return Promise.resolve(reply(200, { data: summary }));
      return new Promise(resolve => { reads.push(data => resolve(reply(200, { data }))); });
    }
    const fixtures: Record<string, object> = {
      [`/actions/sample/${summary.sampleId}`]: availability,
      "/actions/test-order/64": availability,
      [`/oos-investigations/for-sample/${summary.sampleId}`]: [],
      [`/evidence-photos/sample/${summary.sampleId}`]: [],
      [`${samplePath}/review/exceptions`]: { exceptions: [], total: 0, seen: 0 },
      "/users/analysts": [
        { id: 32, fullName: "First Analyst", username: "first" },
        { id: 49, fullName: "Second Analyst", username: "second" }
      ]
    };
    if (!fixtures[url]) throw new Error(`Unexpected GET ${url}`);
    return Promise.resolve(reply(200, { data: fixtures[url] }));
  };
  signInForTest(7);
  localStorage.setItem("microlims_permissions", JSON.stringify(["Samples.Review", "Samples.Approve", "Samples.AssignAnalyst"]));
  render(<PinnedLightTheme><MemoryRouter><AuthProvider><LiveProvider connection={connection}>
    <SampleSummaryDialog open sampleId={summary.sampleId} onClose={onClose} />
  </LiveProvider></AuthProvider></MemoryRouter></PinnedLightTheme>);
  const signal = (actorUserId: number) => act(() => connection.emitSignal({ kind: "record", key: `sample:${summary.sampleId}`, actorUserId }));
  return { requests, writes, reads, user, onClose, connection, signal };
}

type User = ReturnType<typeof userEvent.setup>;

function useRefusalClock() {
  vi.useFakeTimers();
  // Testing Library detects fake timers through Jest's timer API.
  vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
}

async function advancePastDismissal() {
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
}

async function openSignature(user: User, button: string) {
  const submit = await screen.findByRole("button", { name: button });
  await waitFor(() => expect(submit.getAttribute("aria-disabled")).toBeNull());
  await user.click(submit);
  return within(await screen.findByRole("dialog", { name: /Electronic signature/ }));
}

async function sign(user: User, dialog: ReturnType<typeof within>, statement: string, buttonName: string, expectedFacts: string[]) {
  expect(dialog.getByText(statement)).toBeTruthy();
  for (const fact of expectedFacts) expect(dialog.getByText(fact)).toBeTruthy();
  const password = dialog.getByLabelText(/^Password/);
  await user.type(password, "review-pass");
  await user.click(dialog.getByRole("button", { name: buttonName }));
  return password;
}

function expectSignaturePending(onClose: () => void) {
  const dialog = within(screen.getByRole("dialog", { name: /Electronic signature/ }));
  expect(dialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(onClose).not.toHaveBeenCalled();
}

function expectSummaryStatus(status: string, nextStatus: string) {
  expect(screen.getByText(`Physicochemical: ${status}`)).toBeTruthy();
  expect(screen.queryByText(`Physicochemical: ${nextStatus}`)).toBeNull();
}

it.each([
  { scenario: "retention and loaded version", retention: true, version: 41, expectedHeaders: { ...headers, "If-Match": "41" }, body: { retentionQuantity: 25, retentionQuantityUnit: "g" } },
  { scenario: "retention without a version", retention: true, version: undefined, expectedHeaders: headers, body: { retentionQuantity: 25, retentionQuantityUnit: "g" } },
  { scenario: "a version without retention", retention: false, version: 41, expectedHeaders: headers, body: {} }
])("completes technical review with $scenario", async entry => {
  const { user, requests, writes, onClose } = mount({ ...sample, version: entry.version }, entry.retention ? [retain] : []);
  if (entry.retention) {
    await user.type(await screen.findByRole("spinbutton", { name: /Retention quantity/ }), "25");
    await user.click(screen.getByRole("combobox", { name: /Unit/ }));
    await user.click(screen.getByRole("option", { name: "g" }));
  }
  expect(await screen.findByText("Physicochemical: Under review")).toBeTruthy();
  const signature = await openSignature(user, "Submit Review");
  await sign(user, signature, "Server statement for technical review.", "Sign review", ["Physicochemical", ...(entry.retention ? ["25 g"] : [])]);
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests).toStrictEqual([{
    method: "post", url: "/samples/77/review/complete", headers: entry.expectedHeaders,
    body: { password: "review-pass", sectionId: 10, ...entry.body }
  }]);
  expectSignaturePending(onClose);
  writes[0](200);
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: /Electronic signature/ })).toBeNull());
});

const newSampleLabel = "New Sample Required: Close and request new sample";
const decisions = [
  { scenario: "Approve", label: "Approve: Results conform to specifications", meaning: "Server statement for release.", body: { decision: "Approve", certificateRemarks: "Certificate note" } },
  { scenario: "Reject with a comment", label: "Not Conform (Final Conclusion): Close this sample", meaning: "Server statement for final rejection.", body: { decision: "Reject", comment: "The result exceeds the limit." } },
  { scenario: "Reject with an empty comment", label: "Not Conform (Final Conclusion): Close this sample", meaning: "Server statement for final rejection.", body: { decision: "Reject" } },
  { scenario: "retained-sample retest with a comment", label: "Retest Retained Sample: Return to testing", meaning: "Server statement for retesting the retained sample.", body: { decision: "RetestRetainedSample", selectedTestOrderIds: [64], comment: "Repeat the count on the retained sample." } },
  { scenario: "retained-sample retest with an empty comment", label: "Retest Retained Sample: Return to testing", meaning: "Server statement for retesting the retained sample.", body: { decision: "RetestRetainedSample", selectedTestOrderIds: [64] } },
  { scenario: "New Sample Request", label: newSampleLabel, meaning: "Server statement for requesting two new samples.", body: { decision: "NewSampleRequest", selectedTestOrderIds: [64], newSampleAnalystOneId: 32, newSampleAnalystTwoId: 49 } }
];

it.each(decisions)("submits $scenario with its own server meaning and fields", async entry => {
  const { user, requests, writes, onClose } = mount(forApproval);
  await user.type(await screen.findByRole("textbox", { name: /Certificate Remarks/ }), "Certificate note");
  if (entry.scenario === "Reject with a comment") {
    await user.type(screen.getByRole("textbox", { name: "Comment (optional)" }), "The result exceeds the limit.");
  }
  if (entry.scenario === "retained-sample retest with a comment") {
    await user.type(screen.getByRole("textbox", { name: "Comment (optional)" }), "Repeat the count on the retained sample.");
  }
  const analystPicker = (number: number) => screen.getByRole("combobox", { name: `New Sample ${number} - Analyst` });
  const chooseAnalyst = async (number: number, name: string) => {
    await user.click(analystPicker(number));
    await user.click(screen.getByRole("option", { name }));
  };
  if (entry.body.decision === "RetestRetainedSample" && entry.body.comment) {
    await user.click(screen.getByRole("radio", { name: newSampleLabel }));
    await chooseAnalyst(1, "First Analyst (first)");
    await chooseAnalyst(2, "Second Analyst (second)");
    expect(analystPicker(1).textContent).toBe("First Analyst (first)");
    expect(analystPicker(2).textContent).toBe("Second Analyst (second)");
  }
  await user.click(screen.getByRole("radio", { name: entry.label }));
  if (entry.body.decision !== "Approve") expect(screen.queryByRole("textbox", { name: /Certificate Remarks/ })).toBeNull();
  if (entry.body.selectedTestOrderIds) {
    expect(screen.getByRole("button", { name: "Submit Decision" })).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("checkbox", { name: /Count test/ }));
  }
  if (entry.body.decision === "NewSampleRequest") {
    await chooseAnalyst(1, "First Analyst (first)");
    await chooseAnalyst(2, "First Analyst (first)");
    expect(screen.getByText("The two new samples must be assigned to two different analysts.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Submit Decision" })).toHaveProperty("disabled", true);
    await waitFor(() => expect(requests).toHaveLength(0));
    expect(requests).toStrictEqual([]);
    await chooseAnalyst(2, "Second Analyst (second)");
  } else {
    expect(screen.queryByRole("combobox", { name: /New Sample.*Analyst/ })).toBeNull();
  }
  expect(screen.getByText("Physicochemical: Under approval")).toBeTruthy();
  const signature = await openSignature(user, "Submit Decision");
  await sign(user, signature, entry.meaning, "Sign decision", ["Physicochemical", entry.label]);
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests).toStrictEqual([{
    method: "post", url: "/samples/77/approval/decide", headers,
    body: { password: "review-pass", sectionId: 10, ...entry.body }
  }]);
  expectSignaturePending(onClose);
  writes[0](200);
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: /Electronic signature/ })).toBeNull());
});

it.each([
  { scenario: "missing review meaning", summary: { ...sample, reviewSignature: undefined }, button: "Submit Review", signButton: "Sign review" },
  {
    scenario: "blank decision meaning",
    summary: { ...forApproval, decisionSignatures: { ...sample.decisionSignatures, Approve: { meaning: "Approved", meaningText: "  " } } },
    button: "Submit Decision",
    signButton: "Sign decision"
  }
])("blocks signing for a $scenario", async ({ summary, button, signButton }) => {
  const { user, requests, onClose } = mount(summary);
  const signature = await openSignature(user, button);
  expect(signature.getByRole("alert").textContent).toBe("The recorded signature statement is unavailable. Close and reload before signing.");
  await user.type(signature.getByLabelText(/^Password/), "review-pass{Enter}");
  expect(signature.getByRole("button", { name: signButton })).toHaveProperty("disabled", true);
  await waitFor(() => expect(requests).toHaveLength(0));
  expect(requests).toStrictEqual([]);
  expect(onClose).not.toHaveBeenCalled();
});

const deniedActions = [
  { action: "review.complete", summary: sample, button: "Submit Review" },
  { action: "approval.approve", summary: forApproval, button: "Submit Decision" },
  { action: "review.return", summary: { ...sample, testOrders: [order] }, button: "Return to Analyst" }
];

async function revealOrder(user: User) {
  const accordion = await screen.findByRole("button", { name: /Count test/ });
  if (accordion.getAttribute("aria-expanded") === "false") await user.click(accordion);
}

it.each(deniedActions)("$action displays the server availability reason and sends no write", async ({ action, summary, button }) => {
  useRefusalClock();
  const { user, requests } = mount(summary, [{ action, allowed: false, reason: blockedText }]);
  if (action === "review.return") {
    await revealOrder(user);
  } else {
    await user.type(await screen.findByRole("textbox", { name: "Comment (optional)" }), "Keep this comment");
  }
  const submit = await screen.findByRole("button", { name: button });
  await screen.findAllByText(blockedText);
  await waitFor(() => expect(submit.getAttribute("aria-disabled")).toBe("true"));
  await user.click(submit);
  await advancePastDismissal();
  expect(screen.getAllByText(blockedText).some(reason => !isInaccessible(reason))).toBe(true);
  expect(screen.getByRole("button", { name: button }).getAttribute("aria-disabled")).toBe("true");
  if (action !== "review.return") {
    expect(screen.getByRole("textbox", { name: "Comment (optional)" })).toHaveProperty("value", "Keep this comment");
  }
  expect(screen.queryByRole("dialog", { name: /Electronic signature/ })).toBeNull();
  expect(screen.queryByRole("dialog", { name: /Return Test to Analyst/ })).toBeNull();
  await waitFor(() => expect(requests).toHaveLength(0));
  expect(requests).toStrictEqual([]);
});

it.each([
  { action: "review", summary: sample, button: "Submit Review", signButton: "Sign review", statement: "Server statement for technical review.", facts: ["Physicochemical", "My comment"],
    request: { method: "post", url: "/samples/77/review/complete", headers, body: { password: "review-pass", comment: "My comment", sectionId: 10 } } },
  { action: "decision", summary: forApproval, button: "Submit Decision", signButton: "Sign decision", statement: "Server statement for release.", facts: ["Physicochemical", "Approve: Results conform to specifications", "My comment"],
    request: { method: "post", url: "/samples/77/approval/decide", headers, body: { password: "review-pass", decision: "Approve", comment: "My comment", sectionId: 10 } } }
])("keeps the signed $action refusal and input visible", async entry => {
  useRefusalClock();
  const { user, requests, writes, onClose } = mount(entry.summary);
  const comment = await screen.findByRole("textbox", { name: "Comment (optional)" });
  await user.type(comment, "My comment");
  const signature = await openSignature(user, entry.button);
  const password = await sign(user, signature, entry.statement, entry.signButton, entry.facts);
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests).toStrictEqual([entry.request]);
  expectSignaturePending(onClose);
  writes[0](403, { message: refusalText });
  expect(await signature.findByText(refusalText)).toBeTruthy();
  expect(password).toHaveProperty("value", "");
  await user.type(password, "retry");
  await advancePastDismissal();
  const activeSignature = within(screen.getByRole("dialog", { name: /Electronic signature/ }));
  expect(isInaccessible(activeSignature.getByText(refusalText))).toBe(false);
  expect(activeSignature.getByLabelText(/^Password/)).toHaveProperty("value", "retry");
  expect(requests).toHaveLength(1);
  await user.click(activeSignature.getByRole("button", { name: "Cancel" }));
  expect(await screen.findByRole("textbox", { name: "Comment (optional)" })).toHaveProperty("value", "My comment");
  expect(onClose).not.toHaveBeenCalled();
  expect(requests).toHaveLength(1);
});

async function openReturn(user: User) {
  await revealOrder(user);
  await user.click(await screen.findByRole("button", { name: "Return to Analyst" }));
  return within(await screen.findByRole("dialog", { name: /Return Test to Analyst/ }));
}

// The own-save cache survives unmounting, so each live case watches a different record.
it.each([
  { external: "different actor", sampleId: 78, url: "/samples/78/review/return-test" },
  { external: "late same actor", sampleId: 79, url: "/samples/79/review/return-test" }
])("GMP DEFECT (pinned): the pending own return save shows a change notice before a $external change", async ({ external, sampleId, url }) => {
  const now = vi.spyOn(Date, "now");
  const startedAt = 1900000000000;
  now.mockReturnValue(startedAt);
  const summary = { ...sample, sampleId, testOrders: [order] };
  const { user, requests, writes, connection, reads, signal, onClose } = mount(summary);
  const dialog = await openReturn(user);
  const reason = dialog.getByRole("textbox", { name: /Reason for Return/ });
  if (external === "different actor") await user.type(reason, "  Re-enter result  ");
  await user.click(dialog.getByRole("button", { name: "Confirm Return" }));
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests).toStrictEqual([{
    method: "post", url, headers,
    body: external === "different actor" ? { testOrderId: 64, reason: "Re-enter result" } : { testOrderId: 64 }
  }]);
  expect(dialog.getByRole("button", { name: /Returning/ })).toHaveProperty("disabled", true);
  expect(screen.queryByRole("dialog", { name: /Electronic signature/ })).toBeNull();
  expectSummaryStatus("Under review", "In testing");
  expect(onClose).not.toHaveBeenCalled();
  await waitFor(() => expect(connection.invoke).toHaveBeenCalledWith("WatchRecord", "sample", sampleId));
  signal(7);
  // The echo can arrive while the HTTP write is still pending. Its notice is withdrawn on acknowledgement.
  expect(screen.getByText(/^This record was changed by another user/)).toBeTruthy();
  now.mockReturnValue(startedAt + 500);
  writes[0](200);
  await waitFor(() => expect(reads).toHaveLength(1));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: /Return Test to Analyst/ })).toBeNull());
  expect(screen.queryByText(/^This record was changed by another user/)).toBeNull();
  now.mockReturnValue(startedAt + 1000);
  signal(7);
  expect(screen.queryByText(/^This record was changed by another user/)).toBeNull();
  expectSummaryStatus("Under review", "In testing");
  reads[0]({
    ...summary, referenceNumber: "RM-77-RETURNED", status: "InTesting",
    sections: [{ ...section, status: "InTesting" }], testOrders: [{ ...order, status: "InProgress" }]
  });
  expect((await screen.findAllByText("RM-77-RETURNED")).length).toBeGreaterThan(0);
  expectSummaryStatus("In testing", "Under review");
  expect(onClose).not.toHaveBeenCalled();
  if (external === "late same actor") {
    now.mockReturnValue(startedAt + 500 + 5000);
    signal(7);
    expect(screen.queryByText(/^This record was changed by another user/)).toBeNull();
  }
  now.mockReturnValue(startedAt + (external === "different actor" ? 1500 : 5501));
  signal(external === "different actor" ? 9 : 7);
  expect(screen.getByText(/^This record was changed by another user/)).toBeTruthy();
  expect(await screen.findByRole("button", { name: "Reload" })).toBeTruthy();
});

it("keeps the unsigned return refusal and reason visible", async () => {
  useRefusalClock();
  const { user, requests, writes, reads, onClose } = mount({ ...sample, testOrders: [order] });
  const dialog = await openReturn(user);
  const reason = dialog.getByRole("textbox", { name: /Reason for Return/ });
  await user.type(reason, " My return reason ");
  await user.click(dialog.getByRole("button", { name: "Confirm Return" }));
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests).toStrictEqual([{
    method: "post", url: "/samples/77/review/return-test", headers,
    body: { testOrderId: 64, reason: "My return reason" }
  }]);
  expect(dialog.getByRole("button", { name: /Returning/ })).toHaveProperty("disabled", true);
  expectSummaryStatus("Under review", "In testing");
  writes[0](403, { message: refusalText });
  expect(await dialog.findByText(refusalText)).toBeTruthy();
  expect(reason).toHaveProperty("value", " My return reason ");
  await user.type(reason, "edited");
  await advancePastDismissal();
  const activeReturn = within(screen.getByRole("dialog", { name: /Return Test to Analyst/ }));
  expect(isInaccessible(activeReturn.getByText(refusalText))).toBe(false);
  expect(activeReturn.getByRole("textbox", { name: /Reason for Return/ })).toHaveProperty("value", " My return reason edited");
  expect(requests).toHaveLength(1);
  expect(reads).toHaveLength(0);
  expect(onClose).not.toHaveBeenCalled();
  expectSummaryStatus("Under review", "In testing");
});

it("asks before a live-change reload discards the review comment", async () => {
  const { user, reads, requests, signal, connection } = mount(sample);
  const comment = await screen.findByRole("textbox", { name: "Comment (optional)" });
  await user.type(comment, "Unsaved review");
  await waitFor(() => expect(connection.invoke).toHaveBeenCalledWith("WatchRecord", "sample", 77));
  signal(9);
  const reload = () => screen.findByRole("button", { name: "Reload" });
  await user.click(await reload());
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(comment).toHaveProperty("value", "Unsaved review");
  expect(reads).toHaveLength(0);
  await user.click(await reload());
  await user.click(screen.getByRole("button", { name: "Discard and reload" }));
  await waitFor(() => expect(reads).toHaveLength(1));
  reads[0]({ ...sample, referenceNumber: "RM-77-RELOADED" });
  expect((await screen.findAllByText("RM-77-RELOADED")).length).toBeGreaterThan(0);
  expect(await screen.findByRole("textbox", { name: "Comment (optional)" })).toHaveProperty("value", "");
  await waitFor(() => expect(requests).toHaveLength(0));
  expect(requests).toStrictEqual([]);
});
