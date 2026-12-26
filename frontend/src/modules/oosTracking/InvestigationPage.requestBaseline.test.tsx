import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, isInaccessible, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { LiveProvider } from "../../contexts/LiveContext";
import { createFakeLiveConnection } from "../../contexts/testing/fakeLiveConnection";
import { apiClient } from "../../services/apiClient";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import type { OosInvestigationDetailDto } from "../../services/oosInvestigationService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { InvestigationPage } from "./InvestigationPage";

const detail: OosInvestigationDetailDto = {
  id: 42, number: "OOS-42", kind: "Oos", status: "PhaseOne", sampleId: 7,
  sampleReferenceNumber: "S-7", sampleCategory: "FinishedProduct", sampleDisplayName: "Original sample",
  batchNumber: null, sectionId: 1, sectionName: "Chemistry", openedAtUtc: "2026-11-20T09:00:00Z",
  openedByUserId: 2, openedByName: "Rita Reviewer", phaseOneDueDate: null, dueDate: null, isOverdue: false,
  phaseOneAssessment: null, phaseOneCauseCategoryId: null, phaseOneCauseCategoryName: null,
  phaseOneCauseDescription: null, phaseOneSignedAtUtc: null, phaseOneSignedByUserId: null,
  phaseOneSignedByName: null, conclusion: null, rootCauseCategoryId: null, rootCauseCategoryName: null,
  rootCauseDescription: null, conclusionSummary: null, concludedAtUtc: null, concludedByUserId: null,
  concludedByName: null, version: 47, checklistItems: [], results: [], entries: [], retestPlans: [],
  reopenings: [], deviationRequests: [], timeline: []
};
const draftPlan = {
  id: 77, revision: 1, source: "RetainedSample", retestCount: 1, testOrderIds: [55],
  analystUserIds: [10], judgingRule: "All retests must conform.", amendmentReason: null,
  signedAtUtc: null, signedByUserId: null, signedByName: null, samplesCreatedAtUtc: null, samples: []
} as const;

const originalAdapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  startNewLabsSession();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  apiClient.defaults.adapter = originalAdapter;
});

function arrange(overrides: Partial<OosInvestigationDetailDto>) {
  let record = { ...detail, ...overrides };
  const reads: (string | undefined)[] = [];
  const writes: unknown[] = [];
  const replies: ((status: number, data: object) => void)[] = [];
  const connection = createFakeLiveConnection();
  apiClient.defaults.adapter = async config => {
    const send = (status: number, data: object): AxiosResponse => {
      const response = { config, status, data, statusText: String(status), headers: new AxiosHeaders() };
      if (status >= 400) throw new AxiosError("Request failed", undefined, config, undefined, response);
      return response;
    };
    if (config.method === "get") {
      reads.push(config.url);
      const data = config.url === "/signature-meanings" ? {
          OosPhaseOneConcluded: "I conclude phase I of this investigation.",
          OosRetestPlanApproved: "I approve this retest plan.",
          OosInvestigationConcluded: "I conclude this investigation.",
          ExcursionReviewClosed: "I close this excursion review.",
          OosInvestigationReopened: "I reopen this investigation."
        }
        : config.url === "/oos-investigations/42" ? record
        : config.url === "/oos-templates/categories" ? { items: [
          { id: 4, name: "Equipment fault", isActive: true, isNoCauseFound: false },
          { id: 5, name: "No cause found", isActive: true, isNoCauseFound: true }
        ] }
        : config.url === "/oos-investigations/42/facts" ? { version: 47, orders: [] }
        : { items: [] };
      return send(200, { data: config.url?.includes("investigation-documents") || config.url?.includes("/users") ? [] : data });
    }
    writes.push({ method: config.method, url: config.url, headers: { ...config.headers.toJSON() }, body: JSON.parse(config.data) });
    const [status, data] = await new Promise<[number, object]>(resolve => {
      replies.push((status, data) => resolve([status, data]));
    });
    return send(status, data);
  };
  signInForTest(19);
  localStorage.setItem("microlims_username", "reviewer");
  localStorage.setItem("microlims_permissions", JSON.stringify(["Oos.Manage", "Oos.Contribute", "Oos.RequestDeviation"]));
  render(<PinnedLightTheme><MemoryRouter initialEntries={["/oos/42"]}><AuthProvider>
    <LiveProvider connection={connection}>
      <Routes><Route path="/oos/:id" element={<InvestigationPage />} /></Routes>
    </LiveProvider>
  </AuthProvider></MemoryRouter></PinnedLightTheme>);
  const user = vi.isFakeTimers() ? userEvent.setup({ advanceTimers: vi.advanceTimersByTime }) : userEvent.setup();
  return { user, reads, writes, replies, connection,
    setRecord: (update: Partial<OosInvestigationDetailDto>) => { record = { ...record, ...update }; } };
}

const cases = [
  { action: "phase I", button: "Sign Phase I", signButton: "Sign Phase I", meaning: "I conclude phase I of this investigation.",
    url: "/oos-investigations/42/phase-one/sign",
    body: { assessment: "LaboratoryErrorConfirmed", causeCategoryId: 4, causeDescription: "Confirmed cause", password: "test-pass" } },
  { action: "retest", button: "Sign & Create Retest Samples", signButton: "Sign and approve", meaning: "I approve this retest plan.",
    url: "/oos-investigations/retest-plans/77/sign", body: { password: "test-pass" } },
  { action: "conclude", button: "Sign & Conclude", signButton: "Sign and conclude", meaning: "I conclude this investigation.",
    url: "/oos-investigations/42/conclude",
    body: { conclusion: "Confirmed", rootCauseCategoryId: 5, rootCauseDescription: null, summary: "Review complete", password: "test-pass" } },
  { action: "invalidate", button: "Sign & Conclude", signButton: "Sign and conclude", meaning: "I conclude this investigation.",
    url: "/oos-investigations/42/conclude",
    body: { conclusion: "Invalidated", rootCauseCategoryId: 4, rootCauseDescription: "Confirmed cause", summary: "Review complete", password: "test-pass" } },
  { action: "invalidate (awaiting retest)", button: "Sign & Conclude", signButton: "Sign and conclude", meaning: "I conclude this investigation.",
    url: "/oos-investigations/42/conclude",
    body: { conclusion: "Invalidated", rootCauseCategoryId: 4, rootCauseDescription: "Phase I assignable cause", summary: "Review complete", password: "test-pass" } },
  { action: "excursion", button: "Sign & Close Excursion", signButton: "Sign and close", meaning: "I close this excursion review.",
    url: "/oos-investigations/42/excursion/close",
    body: { causeCategoryId: 4, causeDescription: "Confirmed cause", actionTaken: "Reviewed trend", password: "test-pass" } },
  { action: "reopen", button: "Reopen Investigation", signButton: "Sign and reopen", meaning: "I reopen this investigation.",
    url: "/oos-investigations/42/reopen", body: { reason: "Review again", password: "test-pass" } },
  { action: "deviation", button: "Request Deviation", signButton: "", meaning: null,
    url: "/oos-investigations/42/deviation-requests", body: { reason: "Review again" } }
] as const;

const signed = "2026-11-20T12:00:00Z";
const applied: Record<(typeof cases)[number]["action"], { update: Partial<OosInvestigationDetailDto>; display: string }> = {
  "phase I": { update: { status: "AwaitingRetest", phaseOneAssessment: "LaboratoryErrorConfirmed",
    phaseOneCauseCategoryId: 4, phaseOneCauseCategoryName: "Equipment fault",
    phaseOneCauseDescription: "Confirmed cause", phaseOneSignedAtUtc: signed, phaseOneSignedByName: "Rita Reviewer" },
    display: "Awaiting Retest" },
  retest: { update: { retestPlans: [{ ...draftPlan, testOrderIds: [55], analystUserIds: [10], samples: [],
    signedAtUtc: signed, signedByUserId: 19, signedByName: "Rita Reviewer" }] }, display: "Signed" },
  conclude: { update: { status: "Concluded", conclusion: "Confirmed", conclusionSummary: "Recorded conclusion summary" }, display: "Recorded conclusion summary" },
  invalidate: { update: { status: "Concluded", conclusion: "Invalidated" }, display: "OOS Invalidated" },
  "invalidate (awaiting retest)": { update: { status: "Concluded", conclusion: "Invalidated" }, display: "OOS Invalidated" },
  excursion: { update: { status: "Concluded", conclusion: "ExcursionClosed" }, display: "Excursion Closed" },
  reopen: { update: { status: "PhaseTwo", conclusion: null }, display: "Phase II" },
  deviation: { update: { deviationRequests: [{ id: 91, reason: "Review again", requestedByUserId: 19,
    requestedByName: "Rita Reviewer", requestedAtUtc: signed, status: "Open", addressedComment: null,
    addressedByUserId: null, addressedByName: null, addressedAtUtc: null, version: 1 }] }, display: "Review again" }
};

const tester = "You performed a test in this investigation, so you cannot sign it.";
const versionConflict = "This record changed. Reload it and try again.";
const genericConflict = "This record was changed by someone else while you were working on it. Nothing was saved - reload it and make your change again.";
const phaseOneCase = cases.find(entry => entry.action === "phase I")!;
const retestCase = cases.find(entry => entry.action === "retest")!;
const reopenCase = cases.find(entry => entry.action === "reopen")!;
const deviationCase = cases.find(entry => entry.action === "deviation")!;
const refusalCases = [
  ...cases.flatMap(entry => ([
    { ...entry, outcome: "saved", code: 200, errorCode: undefined as string | undefined, message: "" },
    { ...entry, outcome: "version conflict", code: 400, errorCode: "Oos.VersionConflict", message: versionConflict }
  ])),
  { ...phaseOneCase, outcome: "generic 409", code: 409, errorCode: undefined, message: genericConflict },
  ...cases.filter(entry => entry.meaning).map(entry => ({
    ...entry, outcome: "tester", code: 400, errorCode: "Oos.SignerPerformedTest", message: tester
  })),
  { ...retestCase, outcome: "assigned analyst", code: 400, errorCode: "Oos.RetestPlanSignerIsAnalyst", message: "You are assigned to a retest in this plan, so you cannot sign it." },
  { ...reopenCase, outcome: "reason length", code: 400, errorCode: "Oos.ReopenReasonInvalid", message: "Enter a reopening reason of 1 to 4000 characters." },
  { ...deviationCase, outcome: "reason length", code: 400, errorCode: "Oos.DeviationReasonInvalid", message: "Enter a deviation request reason of 1 to 4000 characters." }
];

it.each(refusalCases)("$action pins the request and $outcome outcome", async entry => {
  const { action } = entry;
  if (entry.code !== 200) {
    vi.useFakeTimers();
    // Testing Library detects fake timers through Jest's timer API.
    vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
  }
  const network = arrange(action === "retest" ? {
    status: "AwaitingRetest", retestPlans: [{
      ...draftPlan, testOrderIds: [55],
      analystUserIds: [entry.outcome === "assigned analyst" ? 19 : 10],
      samples: []
    }]
  } : action === "conclude" || action === "invalidate" ? { status: "PhaseTwo" }
    : action === "invalidate (awaiting retest)" ? {
      status: "AwaitingRetest", phaseOneAssessment: "LaboratoryErrorConfirmed",
      phaseOneCauseCategoryId: 4, phaseOneCauseCategoryName: "Equipment fault",
      phaseOneCauseDescription: "Phase I assignable cause", phaseOneSignedAtUtc: signed,
      phaseOneSignedByName: "Rita Reviewer"
    }
    : action === "excursion" ? { kind: "Excursion" }
    : action === "reopen" ? { status: "Concluded", conclusion: "Confirmed" } : {});
  const { user, writes, reads, replies } = network;
  await screen.findByRole("heading", { name: "OOS-42" });
  const trigger = () => screen.getByRole("button", { name: entry.button });
  const edits: { label: string; value: string }[] = [];
  const selections: { label: string; option: string }[] = [];
  async function paste(label: string, value: string) {
    await user.click(screen.getByRole("textbox", { name: label }));
    await user.paste(value);
    const existing = edits.find(item => item.label === label);
    if (existing) existing.value = value;
    else edits.push({ label, value });
  }
  async function select(label: string, option: string) {
    await user.click(screen.getByRole("combobox", { name: label }));
    await user.click(await screen.findByRole("option", { name: option }));
    const existing = selections.find(item => item.label === label);
    if (existing) existing.option = option;
    else selections.push({ label, option });
  }
  if (action === "phase I") {
    expect(trigger()).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("combobox", { name: "Assignable Cause Category" }));
    const assignable = within(screen.getByRole("listbox"));
    const equipmentFault = await assignable.findByRole("option", { name: "Equipment fault" });
    expect(assignable.queryByRole("option", { name: "No cause found" })).toBeNull();
    await user.click(equipmentFault);
    selections.push({ label: "Assignable Cause Category", option: "Equipment fault" });
    expect(trigger()).toHaveProperty("disabled", true);
    const description = screen.getByRole("textbox", { name: "Cause Description" });
    await user.type(description, "   ");
    expect(trigger()).toHaveProperty("disabled", true);
    await user.clear(description);
    await paste("Cause Description", " Confirmed cause ");
  } else if (action === "conclude" || action === "invalidate") {
    expect(trigger()).toHaveProperty("disabled", true);
    await select("Root Cause Category", "No cause found");
    expect(screen.getByRole("radio", { name: "OOS Invalidated (Assignable Cause)" })).toHaveProperty("disabled", true);
    await paste("Conclusion Summary", " Review complete ");
    if (action === "invalidate") {
      await select("Root Cause Category", "Equipment fault");
      await user.click(screen.getByRole("radio", { name: "OOS Invalidated (Assignable Cause)" }));
      expect(trigger()).toHaveProperty("disabled", true);
      await paste("Root Cause Description", " Confirmed cause ");
    }
  } else if (action === "invalidate (awaiting retest)") {
    expect(screen.queryByRole("combobox", { name: "Root Cause Category" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Root Cause Description" })).toBeNull();
    expect(screen.getByRole("radio", { name: "OOS Confirmed" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("radio", { name: "OOS Invalidated (Assignable Cause)" })).toHaveProperty("checked", true);
    expect(trigger()).toHaveProperty("disabled", true);
    const summaryField = screen.getByRole("textbox", { name: "Conclusion Summary" });
    await user.type(summaryField, "   ");
    expect(trigger()).toHaveProperty("disabled", true);
    await user.clear(summaryField);
    await paste("Conclusion Summary", " Review complete ");
  } else if (action === "excursion") {
    expect(trigger()).toHaveProperty("disabled", true);
    await paste("Root Cause Description", " Confirmed cause ");
    await paste("Action Taken", " Reviewed trend ");
    expect(trigger()).toHaveProperty("disabled", true);
    await select("Root Cause Category", "Equipment fault");
    expect(trigger()).toHaveProperty("disabled", false);
    const causeDesc = screen.getByRole("textbox", { name: "Root Cause Description" });
    await user.clear(causeDesc);
    expect(trigger()).toHaveProperty("disabled", true);
    await user.type(causeDesc, "   ");
    expect(trigger()).toHaveProperty("disabled", true);
    await user.clear(causeDesc);
    await paste("Root Cause Description", " Confirmed cause ");
    expect(trigger()).toHaveProperty("disabled", false);
    const actionField = screen.getByRole("textbox", { name: "Action Taken" });
    await user.clear(actionField);
    expect(trigger()).toHaveProperty("disabled", true);
    await user.type(actionField, "   ");
    expect(trigger()).toHaveProperty("disabled", true);
    await user.clear(actionField);
    await paste("Action Taken", " Reviewed trend ");
    expect(trigger()).toHaveProperty("disabled", false);
  } else if (action === "reopen" || action === "deviation") {
    const label = action === "reopen" ? "Reason for Reopening" : "Deviation Request Reason";
    await user.type(screen.getByRole("textbox", { name: label }), "   ");
    expect(trigger()).toHaveProperty("disabled", true);
    await user.clear(screen.getByRole("textbox", { name: label }));
    if (entry.outcome === "reason length") {
      await paste(label, "x".repeat(4001));
    } else {
      await paste(label, " Review again ");
    }
  }
  expect(writes).toHaveLength(0);
  await user.click(trigger());
  const signature = () => within(screen.getByRole("dialog", { name: /Electronic signature/i }));
  if (entry.meaning) {
    expect(await signature().findByText(entry.meaning)).toBeTruthy();
    await user.type(signature().getByLabelText(/^Password/), "test-pass");
    await user.click(signature().getByRole("button", { name: entry.signButton }));
  }
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes).toStrictEqual([{
    method: "post", url: entry.url, body: entry.outcome === "reason length" ? { ...entry.body, reason: "x".repeat(4001) } : entry.body,
    headers: { Accept: "application/json, text/plain, */*", "Content-Type": "application/json",
      Authorization: "Bearer h.e30=.s", "If-Match": '"47"' }
  }]);
  if (entry.meaning) {
    expect(signature().getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  } else {
    expect(trigger()).toHaveProperty("disabled", true);
    expect(screen.queryByRole("dialog", { name: /Electronic signature/i })).toBeNull();
  }
  expect(screen.getByText("Original sample (Chemistry)").textContent).toBe("Original sample (Chemistry)");
  expect(screen.queryByText("Server-updated sample (Chemistry)")).toBeNull();
  const outcomeText = { selector: action === "deviation" ? "p" : "*" };
  expect(screen.queryByText(applied[action].display, outcomeText)).toBeNull();
  expect(reads.filter(url => url === "/oos-investigations/42")).toHaveLength(1);

  if (entry.code === 200) {
    network.setRecord({ ...applied[action].update, sampleDisplayName: "Server-updated sample", version: 48 });
    replies[0](200, { data: {} });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Electronic signature/i })).toBeNull());
    expect(isInaccessible(await screen.findByText("Server-updated sample (Chemistry)"))).toBe(false);
    expect(screen.getAllByText(applied[action].display, outcomeText).some(element => !isInaccessible(element))).toBe(true);
    expect(reads.filter(url => url === "/oos-investigations/42")).toHaveLength(2);
  } else {
    replies[0](
      entry.code,
      entry.errorCode
        ? { message: entry.message, errorDetails: [{ code: entry.errorCode, message: entry.message }] }
        : { message: entry.message }
    );
    const error = entry.meaning ? await signature().findByText(entry.message) : await screen.findByText(entry.message);
    expect(isInaccessible(error)).toBe(false);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(isInaccessible((entry.meaning ? signature().getByText(entry.message) : screen.getByText(entry.message)))).toBe(false);
    if (entry.meaning) {
      expect(signature().getByLabelText(/^Password/)).toHaveProperty("value", "");
      await user.click(signature().getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: /Electronic signature/i })).toBeNull());
    }
    for (const { label, value } of edits) {
      expect(screen.getByRole("textbox", { name: label })).toHaveProperty("value", value);
    }
    for (const { label, option } of selections) {
      expect(screen.getByRole("combobox", { name: label }).textContent).toBe(option);
    }
    if (action === "invalidate" || action === "invalidate (awaiting retest)") {
      expect(screen.getByRole("radio", { name: "OOS Invalidated (Assignable Cause)" })).toHaveProperty("checked", true);
    }
    expect(screen.getByText("Original sample (Chemistry)").textContent).toBe("Original sample (Chemistry)");
    expect(reads.filter(url => url === "/oos-investigations/42")).toHaveLength(1);
  }
  expect(writes).toHaveLength(1);
});

it("GMP RISK: investigation detail stays stale after the live connection reconnects", async () => {
  const { connection, reads, setRecord } = arrange({});
  await screen.findByRole("heading", { name: "OOS-42" });
  expect(connection.start).toHaveBeenCalledTimes(1);
  setRecord({ sampleDisplayName: "Server-updated sample" });
  await act(async () => connection.triggerClose());
  await act(async () => connection.triggerReconnecting());
  await act(async () => connection.triggerReconnected());
  expect(reads.filter(url => url === "/oos-investigations/42")).toHaveLength(1);
  expect(screen.getByText("Original sample (Chemistry)").textContent).toBe("Original sample (Chemistry)");
  expect(screen.queryByText("Server-updated sample (Chemistry)")).toBeNull();
});
