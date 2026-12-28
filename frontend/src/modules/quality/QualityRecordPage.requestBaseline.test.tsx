import { AxiosError, AxiosHeaders } from "axios";
import { act, cleanup, isInaccessible, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { Toaster } from "sonner";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { apiClient } from "../../services/apiClient";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import type { QualityRecordDetailDto } from "../../services/qualityService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { QualityRecordPage } from "./QualityRecordPage";
import "./registerTypeActions";
import { actionDetail, recordDetail } from "./testFixtures";

const cases = [
  {
    type: "Deviation", detail: { status: "LabConcluded", deviation: { ...recordDetail().deviation!, status: "LabConcluded" } },
    cancelUrl: "/quality/deviations/1/cancel", stepUrl: "/quality/deviations/1/approve",
    step: "Approve and sign", meaning: "I approve this quality record.", body: { capaRequired: false, comment: null, password: "test-pass" }
  },
  {
    type: "Capa", detail: { status: "Plan", actions: [actionDetail()], capa: {
      status: "Plan", sourceRecordId: null, sourceRecordNumber: null, effectivenessCriteria: "Meets criteria",
      effectivenessMethod: "Records review", effectivenessPlannedDate: "2027-02-01", effectivenessResult: null,
      effectivenessFindings: null, successorCapaId: null, successorCapaNumber: null
    } },
    cancelUrl: "/quality/capas/1/cancel", stepUrl: "/quality/capas/1/approve-plan",
    step: "Approve plan and sign", meaning: "I approve this CAPA plan.", body: { password: "test-pass" }
  },
  {
    type: "ChangeControl", detail: { status: "Assessed", changeControl: {
      status: "Assessed", reason: "Update method", impactSummary: "Reviewed", rejectionReason: null,
      postChangeReview: null, unchangedJustification: null, affected: []
    } },
    cancelUrl: "/quality/change-controls/1/cancel", stepUrl: "/quality/change-controls/1/approve",
    step: "Approve and sign", meaning: "I approve this change.", body: { password: "test-pass" }
  },
  {
    type: "Complaint", detail: { status: "Concluded", complaint: {
      status: "Concluded", source: "Customer", receivedOn: "2026-11-23", externalReference: null,
      itemId: null, itemName: null, lotText: null, complaintText: "Packaging concern", whatToTest: null,
      findings: null, outcome: null, conclusionSummary: "Reviewed"
    } },
    cancelUrl: "/quality/complaints/1/cancel", stepUrl: "/quality/complaints/1/close",
    step: "Close and sign", meaning: "I close this quality record.", body: { password: "test-pass" }
  }
] satisfies {
  type: QualityRecordDetailDto["type"]; detail: Partial<QualityRecordDetailDto>; cancelUrl: string; stepUrl: string;
  step: string; meaning: string; body: object;
}[];

const adapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  startNewLabsSession();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  apiClient.defaults.adapter = adapter;
});

function arrange(entry: (typeof cases)[number], actor: number) {
  let detail = recordDetail({ deviation: null, type: entry.type, version: 63, ...entry.detail });
  const writes: unknown[] = [];
  const replies: ((status: number, data: object) => void)[] = [];
  let detailReads = 0;
  apiClient.defaults.adapter = async config => {
    let status = 200;
    let data: object;
    if (config.method === "get") {
      if (config.url === "/quality/records/1") detailReads++;
      data = { data: config.url === "/signature-meanings" ? {
          QualityApproved: "I approve this quality record.",
          CapaPlanApproved: "I approve this CAPA plan.",
          ChangeApproved: "I approve this change.",
          QualityClosed: "I close this quality record.",
          QualityCancelled: "I cancel this quality record."
        }
        : config.url === "/quality/records/1" ? detail
        : config.url?.endsWith("/links") ? { items: [], totalCount: 0, page: 1, pageSize: 100 } : [] };
    } else {
      writes.push({ method: config.method, url: config.url, headers: { ...config.headers.toJSON() }, body: JSON.parse(config.data) });
      [status, data] = await new Promise<[number, object]>(resolve => {
        replies.push((code, payload) => resolve([code, payload]));
      });
    }
    const response = { config, status, data, statusText: String(status), headers: new AxiosHeaders() };
    if (status >= 400) throw new AxiosError("Request failed", undefined, config, undefined, response);
    return response;
  };
  signInForTest(actor);
  localStorage.setItem("microlims_username", "quality");
  localStorage.setItem("microlims_permissions", JSON.stringify(["Quality.View", "Quality.Raise", "Quality.Approve"]));
  render(<PinnedLightTheme><MemoryRouter initialEntries={["/quality/1"]}><AuthProvider>
    <Routes><Route path="/quality/:id" element={<QualityRecordPage />} /></Routes>
    <Toaster />
  </AuthProvider></MemoryRouter></PinnedLightTheme>);
  const user = vi.isFakeTimers() ? userEvent.setup({ advanceTimers: vi.advanceTimersByTime }) : userEvent.setup();
  return { user, writes, replies, detailReads: () => detailReads,
    update: (change: Partial<QualityRecordDetailDto>) => { detail = { ...detail, ...change }; } };
}

const lockMessage = "You raised or own this record, so you cannot approve or close it.";
const cancelButton = () => screen.getByRole("button", { name: "Cancel record" });

it.each(cases.flatMap(entry => [{ ...entry, actor: 7, relationship: "raiser" }, { ...entry, actor: 8, relationship: "owner" }]))(
  "$type locks Cancel for the $relationship", async entry => {
    const { writes } = arrange(entry, entry.actor);
    await screen.findByRole("heading", { level: 1, name: /DEV-2026-0001/ });
    expect(cancelButton()).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Cancel record", description: lockMessage })).toBe(cancelButton());
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(writes).toHaveLength(0);
  }
);

const steps = {
  Deviation: { status: "Approved", display: "Approved" },
  Capa: { status: "PlanApproved", display: "Plan Approved" },
  ChangeControl: { status: "ApprovedForImplementation", display: "Approved for Implementation" },
  Complaint: { status: "Closed", display: "Closed" }
};

const initialStatus = { Deviation: "Lab Concluded", Capa: "Plan", ChangeControl: "Assessed", Complaint: "Concluded" };

const outcomes: readonly { code: number; errorCode?: string; message: string; outcome: string }[] = [
  { code: 200, message: "", outcome: "success" },
  { code: 400, errorCode: "Quality.RaiserOrOwner", message: lockMessage, outcome: "server refusal" },
  { code: 409, errorCode: "Quality.Stale", message: "The quality record changed. Reload it and try again.", outcome: "conflict" }
];

it.each(cases.flatMap(entry => outcomes.flatMap(outcome => [true, false].map(destructive => ({
  ...entry, ...outcome, destructive, action: destructive ? "Cancel" : entry.step
})))))("$type $action pins the write and $outcome", async entry => {
  vi.useFakeTimers();
  // Testing Library detects fake timers through Jest's timer API.
  vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
  const network = arrange(entry, 9);
  const { user, writes, replies } = network;
  await screen.findByRole("heading", { level: 1, name: /DEV-2026-0001/ });
  if (entry.destructive) {
    await user.click(cancelButton());
    const confirmation = within(await screen.findByRole("alertdialog", { name: "Cancel this record?" }));
    expect(isInaccessible(confirmation.getByText("DEV-2026-0001 stays visible as cancelled. This cannot be undone."))).toBe(false);
    const cancel = confirmation.getByRole("button", { name: "Cancel" });
    expect(document.activeElement).toBe(cancel);
    expect(writes).toHaveLength(0);
    await user.click(confirmation.getByRole("button", { name: "Cancel record" }));
  } else {
    await user.click(screen.getByRole("button", { name: entry.step }));
  }
  const stepSignLabels: Record<string, string> = {
    "Approve and sign": "Sign and approve",
    "Approve plan and sign": "Sign and approve plan",
    "Close and sign": "Sign and close"
  };
  const signLabel = entry.destructive ? "Sign and cancel record" : (stepSignLabels[entry.step] ?? entry.step);
  const signature = () => within(screen.getByRole("dialog", { name: /Electronic signature/i }));
  expect(await signature().findByText(entry.destructive ? "I cancel this quality record." : entry.meaning)).toBeTruthy();
  await user.type(signature().getByLabelText(/^Password/), "test-pass");
  if (entry.destructive) {
    const reason = signature().getByRole("textbox", { name: /^Reason for cancelling/ });
    await user.type(reason, "  ");
    expect(signature().getByRole("button", { name: signLabel })).toHaveProperty("disabled", true);
    expect(writes).toHaveLength(0);
    await user.type(reason, "Duplicate record ");
  }
  await user.click(signature().getByRole("button", { name: signLabel }));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes).toStrictEqual([{
    method: "post", url: entry.destructive ? entry.cancelUrl : entry.stepUrl,
    body: entry.destructive ? { reason: "Duplicate record", password: "test-pass" } : entry.body,
    headers: { Accept: "application/json, text/plain, */*", "Content-Type": "application/json",
      Authorization: "Bearer h.e30=.s", "If-Match": '"63"' }
  }]);
  expect(signature().getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  // Let the notification renderer process anything published while the response is deferred.
  await act(() => vi.advanceTimersByTimeAsync(1));
  const summary = within(screen.getByRole("region", { name: "Record summary", hidden: true }));
  expect(summary.getByText(initialStatus[entry.type]).textContent).toBe(initialStatus[entry.type]);
  expect(document.querySelector('[data-sonner-toast][data-type="success"]')).toBeNull();
  expect(screen.queryByText("Updated quality record")).toBeNull();
  expect(network.detailReads()).toBe(1);

  const nextStatus = entry.destructive ? { status: "Cancelled", display: "Cancelled" } : steps[entry.type];
  if (entry.code === 200) {
    network.update({ title: "Updated quality record", status: nextStatus.status,
      isCancelled: entry.destructive, cancelReason: entry.destructive ? "Duplicate record" : null, version: 64 });
    replies[0](200, { data: {} });
    await waitFor(() => expect(isInaccessible(screen.getByText("Updated quality record"))).toBe(false));
    expect(screen.queryByRole("dialog", { name: /Electronic signature/i })).toBeNull();
    expect(within(screen.getByRole("region", { name: "Record summary" })).getByText(nextStatus.display).textContent).toBe(nextStatus.display);
    expect(network.detailReads()).toBe(2);
  } else {
    replies[0](
      entry.code,
      entry.errorCode
        ? { message: entry.message, errorDetails: [{ code: entry.errorCode, message: entry.message }] }
        : { message: entry.message }
    );
    expect(isInaccessible(await signature().findByText(entry.message))).toBe(false);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(isInaccessible(signature().getByText(entry.message))).toBe(false);
    expect(signature().getByLabelText(/^Password/)).toHaveProperty("value", "");
    if (entry.destructive) {
      expect(signature().getByRole("textbox", { name: /^Reason for cancelling/ })).toHaveProperty("value", "  Duplicate record ");
    }
    expect(within(screen.getByRole("region", { name: "Record summary", hidden: true })).getByText(initialStatus[entry.type]).textContent).toBe(initialStatus[entry.type]);
    expect(screen.queryByText("Updated quality record")).toBeNull();
    expect(network.detailReads()).toBe(1);
  }
  expect(writes).toHaveLength(1);
});
