import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, isInaccessible, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import type { Chamber, Inventory, ProtocolDetail, Pull, StorageCondition } from "../../services/stabilityService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { ProtocolPage } from "./ProtocolPage";
import { detail, pull, storage } from "./testFixtures";

const originalAdapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
  apiClient.defaults.adapter = originalAdapter;
  vi.useRealTimers();
});

interface CapturedRequest {
  method: string;
  url: string;
  body: unknown;
  headers: Record<string, unknown>;
}

interface PendingWrite {
  resolve: (status: number, data: object) => void;
}

function installAdapter(opts: {
  detail: ProtocolDetail;
  inventory?: Inventory[];
  conditions?: StorageCondition[];
}) {
  const requests: CapturedRequest[] = [];
  const pending: PendingWrite[] = [];
  let currentDetail = opts.detail;
  let currentInventory = opts.inventory ?? [];
  const currentConditions = opts.conditions ?? [storage];

  apiClient.defaults.adapter = (config) => {
    const reply = (status: number, data: object): AxiosResponse => ({
      config,
      data,
      status,
      statusText: String(status),
      headers: new AxiosHeaders()
    });
    const url = config.url ?? "";
    const method = (config.method ?? "get").toLowerCase();
    if (method === "get") {
      if (url === "/stability/protocols/77") return Promise.resolve(reply(200, { data: currentDetail }));
      if (url === "/stability/protocols/77/inventory") return Promise.resolve(reply(200, { data: currentInventory }));
      if (url === "/stability/storage-conditions") return Promise.resolve(reply(200, { data: currentConditions }));
      if (url === "/stability/protocols/77/results") return Promise.resolve(reply(200, { data: [] }));
      throw new Error(`Unexpected GET ${url}`);
    }
    const body = config.data ? JSON.parse(config.data) : undefined;
    requests.push({ method, url, body, headers: { ...config.headers.toJSON() } });
    return new Promise((resolve, reject) => {
      pending.push({
        resolve: (status, data) => {
          const response = reply(status, data);
          if (status < 400) resolve(response);
          else reject(new AxiosError("Request failed", undefined, config, undefined, response));
        }
      });
    });
  };
  return {
    requests,
    pending,
    setDetail: (d: ProtocolDetail) => {
      currentDetail = d;
    },
    setInventory: (inv: Inventory[]) => {
      currentInventory = inv;
    }
  };
}

const authHeaders = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

const protocolDetail: ProtocolDetail = {
  ...detail,
  protocol: { ...detail.protocol, id: 77, version: 4, status: "Authored", authoredByUserId: 99 },
  batches: [{ id: 5, batchNumber: "B-1", mfgDate: null, expDate: null, batchSize: null, packagingDescription: null }],
  conditions: [{ id: 9, storageConditionId: 8, conditionLabel: "25/60", pack: "HDPE", orientation: null, unitsPerPullSpare: 1 }],
  timePoints: [{ id: 6, studyConditionId: 9, months: 0, windowDaysBefore: 0, windowDaysAfter: 0, unitsRequired: 2, isRemoved: false }]
};

function renderProtocol(permissions: string[], actorId = 41) {
  signInForTest(actorId);
  localStorage.setItem("microlims_username", "sam");
  localStorage.setItem("microlims_full_name", "Sam Section");
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={["/stability/studies/77"]}>
          <Routes>
            <Route path="/stability/studies/:id" element={<ProtocolPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

// Sections of the study page are tabs; each check opens the one that holds its content.
const openTab = async (user: ReturnType<typeof userEvent.setup>, name: string) =>
  user.click(await screen.findByRole("tab", { name }));

it("GMP RISK (pinned): return dialog via ProtocolPage sends untrimmed comment with If-Match, checks pending, keeps 60s refusal, and updates status on 200", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter({ detail: protocolDetail });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderProtocol(["Stability.View", "Stability.Approve"], 41);

  await user.click(await screen.findByRole("button", { name: "Return for changes" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Return STB-2036-042 for changes" }));
  expect(dialog.getByRole("button", { name: "Return for changes" })).toHaveProperty("disabled", true);
  await user.type(dialog.getByLabelText(/Reason/i), "   ");
  expect(dialog.getByRole("button", { name: "Return for changes" })).toHaveProperty("disabled", true);
  await user.type(dialog.getByLabelText(/Reason/i), "missing time points");
  expect(dialog.getByRole("button", { name: "Return for changes" })).toHaveProperty("disabled", false);
  await user.click(dialog.getByRole("button", { name: "Return for changes" }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/77/return",
    body: { comment: "   missing time points" },
    headers: { ...authHeaders, "If-Match": '"4"' }
  });
  expect(dialog.getByRole("button", { name: "Return for changes" })).toHaveProperty("disabled", true);
  expect(dialog.getByRole("progressbar")).toBeTruthy();

  net.pending[0].resolve(403, { message: "A stability record requires approval by a different signer from its author." });
  expect(await dialog.findByText("A stability record requires approval by a different signer from its author.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dialog.getByText("A stability record requires approval by a different signer from its author."))).toBe(false);
  expect(dialog.getByLabelText(/Reason/i)).toHaveProperty("value", "   missing time points");

  await user.click(dialog.getByRole("button", { name: "Return for changes" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/77/return",
    body: { comment: "   missing time points" },
    headers: { ...authHeaders, "If-Match": '"4"' }
  });
  expect(dialog.getByRole("button", { name: "Return for changes" })).toHaveProperty("disabled", true);
  net.setDetail({ ...protocolDetail, protocol: { ...protocolDetail.protocol, status: "Draft", version: 5 } });
  net.pending[1].resolve(200, { data: { ...protocolDetail.protocol, status: "Draft", version: 5 } });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("Draft")).toBeTruthy();
});

it("GMP RISK (pinned): discontinue via ProtocolPage ends actor-41 SoD at 60s with retained reason; independent actor succeeds for whole study, batch, and condition scopes", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const approvedDetail: ProtocolDetail = {
    ...protocolDetail,
    protocol: { ...protocolDetail.protocol, status: "Approved", authoredByUserId: 41 }
  };
  const missingNet = installAdapter({
    detail: { ...approvedDetail, signatureMeanings: { ...approvedDetail.signatureMeanings, StabilityDiscontinued: "" } }
  });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const { unmount: unmountMissing } = renderProtocol(["Stability.View", "Stability.Approve"], 41);
  await user.click(await screen.findByRole("button", { name: "Discontinue" }));
  const missingForm = within(await screen.findByRole("dialog", { name: "Discontinue · STB-2036-042" }));
  await user.type(missingForm.getByLabelText(/Reason/i), "recall");
  await user.click(missingForm.getByRole("button", { name: "Continue" }));
  const blockedSig = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  expect(blockedSig.getAllByRole("alert").some((a) => a.textContent === "The recorded signature statement is unavailable. Close and reload before signing.")).toBe(true);
  await user.type(blockedSig.getByLabelText(/^Password/), "pw-disc");
  expect(blockedSig.getByRole("button", { name: "Sign and discontinue" })).toHaveProperty("disabled", true);
  expect(missingNet.requests).toEqual([]);
  unmountMissing();

  // Same-actor SoD case (actor 41 on author 41): ends after checking cleared password, retained reason, and 1 write at 60s
  const sodNet = installAdapter({ detail: approvedDetail });
  const { unmount: unmountSod } = renderProtocol(["Stability.View", "Stability.Approve"], 41);
  await user.click(await screen.findByRole("button", { name: "Discontinue" }));
  const form = within(await screen.findByRole("dialog", { name: "Discontinue · STB-2036-042" }));
  expect(form.getByRole("button", { name: "Continue" })).toHaveProperty("disabled", true);
  await user.type(form.getByLabelText(/Reason/i), "   ");
  expect(form.getByRole("button", { name: "Continue" })).toHaveProperty("disabled", true);
  await user.type(form.getByLabelText(/Reason/i), "supplier recall");
  await user.click(form.getByRole("button", { name: "Continue" }));

  const sig = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  expect(document.activeElement).toBe(sig.getByRole("button", { name: "Cancel" }));
  expect(sig.getByText("Server discontinuation statement")).toBeTruthy();
  expect(sig.getByLabelText(/^Password/).getAttribute("autocomplete")).toBe("current-password");
  await user.type(sig.getByLabelText(/^Password/), "pw-disc");
  await user.click(sig.getByRole("button", { name: "Sign and discontinue" }));

  await waitFor(() => expect(sodNet.requests).toHaveLength(1));
  expect(sodNet.requests[0]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/77/discontinue",
    body: { reason: "   supplier recall", password: "pw-disc", batchId: null, studyConditionId: null },
    headers: { ...authHeaders, "If-Match": '"4"' }
  });
  expect(sig.getByRole("button", { name: /Signing/i })).toHaveProperty("disabled", true);

  sodNet.pending[0].resolve(403, { message: "A stability record requires approval by a different signer from its author." });
  expect(await sig.findByText("A stability record requires approval by a different signer from its author.")).toBeTruthy();
  expect(sig.getByLabelText(/^Password/)).toHaveProperty("value", "");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(sig.getByText("A stability record requires approval by a different signer from its author."))).toBe(false);
  expect(sodNet.requests).toHaveLength(1);
  await user.click(sig.getByRole("button", { name: "Cancel" }));
  const retainedForm = within(await screen.findByRole("dialog", { name: "Discontinue · STB-2036-042" }));
  expect(retainedForm.getByLabelText(/Reason/i)).toHaveProperty("value", "   supplier recall");
  unmountSod();

  // Independent actor (99 !== author 41): 1) whole study (wrong password 400 -> retry 200), 2) batch scope, 3) condition scope
  const net = installAdapter({ detail: approvedDetail });
  renderProtocol(["Stability.View", "Stability.Approve"], 99);

  // Whole study
  await user.click(await screen.findByRole("button", { name: "Discontinue" }));
  const f1 = within(await screen.findByRole("dialog", { name: "Discontinue · STB-2036-042" }));
  await user.type(f1.getByLabelText(/Reason/i), "whole stop");
  await user.click(f1.getByRole("button", { name: "Continue" }));
  const s1 = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  await user.type(s1.getByLabelText(/^Password/), "bad-pw");
  await user.click(s1.getByRole("button", { name: "Sign and discontinue" }));
  await waitFor(() => expect(net.requests).toHaveLength(1));
  net.pending[0].resolve(400, { message: "Invalid signing password." });
  expect(await s1.findByText("Invalid signing password.")).toBeTruthy();

  await user.type(s1.getByLabelText(/^Password/), "pw-study-2");
  await user.click(s1.getByRole("button", { name: "Sign and discontinue" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/77/discontinue",
    body: { reason: "whole stop", password: "pw-study-2", batchId: null, studyConditionId: null },
    headers: { ...authHeaders, "If-Match": '"4"' }
  });
  expect(s1.getByRole("button", { name: /Signing/i })).toHaveProperty("disabled", true);
  net.setDetail({ ...approvedDetail, protocol: { ...approvedDetail.protocol, status: "Discontinued", version: 5 } });
  net.pending[1].resolve(200, {
    data: { id: 1, protocolId: 77, batchId: null, studyConditionId: null, reason: "whole stop", signatureId: 9, stoppedAtUtc: "2026-07-02T00:00:00Z" }
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("Discontinued")).toBeTruthy();

  // Re-mount cleanly for batch scope
  cleanup();
  const netBatch = installAdapter({ detail: approvedDetail });
  const { unmount: unmountBatch } = renderProtocol(["Stability.View", "Stability.Approve"], 99);
  await user.click(await screen.findByRole("button", { name: "Discontinue" }));
  const fBatch = within(await screen.findByRole("dialog", { name: "Discontinue · STB-2036-042" }));
  await user.selectOptions(fBatch.getByRole("combobox", { name: /Scope/i }), "batch:5");
  await user.type(fBatch.getByLabelText(/Reason/i), "batch stop");
  await user.click(fBatch.getByRole("button", { name: "Continue" }));
  const sBatch = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  await user.type(sBatch.getByLabelText(/^Password/), "pw-batch");
  await user.click(sBatch.getByRole("button", { name: "Sign and discontinue" }));
  await waitFor(() => expect(netBatch.requests).toHaveLength(1));
  expect(netBatch.requests[0]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/77/discontinue",
    body: { reason: "batch stop", password: "pw-batch", batchId: 5, studyConditionId: null },
    headers: { ...authHeaders, "If-Match": '"4"' }
  });
  netBatch.setDetail({
    ...approvedDetail,
    discontinuations: [{ id: 2, protocolId: 77, batchId: 5, studyConditionId: null, reason: "batch stop", signatureId: 10, stoppedAtUtc: "2026-07-02T00:01:00Z" }]
  });
  netBatch.pending[0].resolve(200, {
    data: { id: 2, protocolId: 77, batchId: 5, studyConditionId: null, reason: "batch stop", signatureId: 10, stoppedAtUtc: "2026-07-02T00:01:00Z" }
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await openTab(user, "Study design");
  expect(await screen.findByText(/batch stop · 02 Jul 2026, 00:01:00 UTC/)).toBeTruthy();
  unmountBatch();

  // Condition scope
  const netCond = installAdapter({ detail: approvedDetail });
  renderProtocol(["Stability.View", "Stability.Approve"], 99);
  await user.click(await screen.findByRole("button", { name: "Discontinue" }));
  const fCond = within(await screen.findByRole("dialog", { name: "Discontinue · STB-2036-042" }));
  await user.selectOptions(fCond.getByRole("combobox", { name: /Scope/i }), "condition:9");
  await user.type(fCond.getByLabelText(/Reason/i), "condition stop");
  await user.click(fCond.getByRole("button", { name: "Continue" }));
  const sCond = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  await user.type(sCond.getByLabelText(/^Password/), "pw-cond");
  await user.click(sCond.getByRole("button", { name: "Sign and discontinue" }));
  await waitFor(() => expect(netCond.requests).toHaveLength(1));
  expect(netCond.requests[0]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/77/discontinue",
    body: { reason: "condition stop", password: "pw-cond", batchId: null, studyConditionId: 9 },
    headers: { ...authHeaders, "If-Match": '"4"' }
  });
  netCond.setDetail({
    ...approvedDetail,
    discontinuations: [{ id: 3, protocolId: 77, batchId: null, studyConditionId: 9, reason: "condition stop", signatureId: 11, stoppedAtUtc: "2026-07-02T00:02:00Z" }]
  });
  netCond.pending[0].resolve(200, {
    data: { id: 3, protocolId: 77, batchId: null, studyConditionId: 9, reason: "condition stop", signatureId: 11, stoppedAtUtc: "2026-07-02T00:02:00Z" }
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await openTab(user, "Study design");
  expect(await screen.findByText(/condition stop · 02 Jul 2026, 00:02:00 UTC/)).toBeTruthy();
});

it("link time-zero via ProtocolPage checks missing meaning, sends If-Match + password, keeps 60s 400 refusal, and refreshes inventory on 200", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const timeZeroPull: Pull = { ...pull, id: 301, timePointId: 6, status: "Scheduled", version: 11 };
  const tzInventory: Inventory[] = [
    {
      placementId: 55,
      version: 7,
      batchId: 5,
      studyConditionId: 9,
      placementDate: "2036-09-01",
      unitsPlaced: 10,
      unitsPulled: 0,
      unitsMoved: 0,
      unitsLeft: 10,
      unitsNeeded: 6,
      shortfall: 0,
      chambers: [{ equipmentId: 24, unitsPlaced: 10, unitsPulled: 0, unitsMovedIn: 0, unitsMovedOut: 0, unitsLeft: 10 }],
      pulls: [timeZeroPull],
      signatures: []
    }
  ];
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

  const missingNet = installAdapter({
    detail: { ...protocolDetail, signatureMeanings: { ...protocolDetail.signatureMeanings, StabilityTimeZeroLinked: "" } },
    inventory: tzInventory
  });
  const { unmount } = renderProtocol(["Stability.View", "Stability.Manage"], 41);
  await openTab(user, "Pulls");
  await user.click(await screen.findByRole("button", { name: "Link release sample at time zero" }));
  const missingDlg = within(await screen.findByRole("dialog", { name: "Link release sample at time zero · STB-2036-042" }));
  await user.type(missingDlg.getByLabelText(/Approved release sample ID/i), "555");
  await user.click(missingDlg.getByRole("button", { name: "Continue" }));
  const blockedSig = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  expect(blockedSig.getByRole("alert").textContent).toBe("The recorded signature statement is unavailable. Close and reload before signing.");
  await user.type(blockedSig.getByLabelText(/^Password/), "pw-301");
  expect(blockedSig.getByRole("button", { name: "Sign and link" })).toHaveProperty("disabled", true);
  expect(missingNet.requests).toEqual([]);
  unmount();

  const net = installAdapter({ detail: protocolDetail, inventory: tzInventory });
  renderProtocol(["Stability.View", "Stability.Manage"], 41);
  await openTab(user, "Pulls");
  await user.click(await screen.findByRole("button", { name: "Link release sample at time zero" }));
  const form = within(await screen.findByRole("dialog", { name: "Link release sample at time zero · STB-2036-042" }));
  await user.type(form.getByLabelText(/Approved release sample ID/i), "555");
  await user.click(form.getByRole("button", { name: "Continue" }));
  const sig = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  expect(sig.getByText("Server time zero statement")).toBeTruthy();
  await user.type(sig.getByLabelText(/^Password/), "pw-301");
  await user.click(sig.getByRole("button", { name: "Sign and link" }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/stability/pulls/301/link-time-zero",
    body: { sampleId: 555, password: "pw-301" },
    headers: { ...authHeaders, "If-Match": '"11"' }
  });
  expect(sig.getByRole("button", { name: /Signing/i })).toHaveProperty("disabled", true);

  net.pending[0].resolve(400, { message: "Choose an approved release sample for the protocol's item and batch." });
  expect(await sig.findByText("Choose an approved release sample for the protocol's item and batch.")).toBeTruthy();
  expect(sig.getByLabelText(/^Password/)).toHaveProperty("value", "");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(sig.getByText("Choose an approved release sample for the protocol's item and batch."))).toBe(false);

  await user.type(sig.getByLabelText(/^Password/), "pw-301-2");
  await user.click(sig.getByRole("button", { name: "Sign and link" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual({
    method: "post",
    url: "/stability/pulls/301/link-time-zero",
    body: { sampleId: 555, password: "pw-301-2" },
    headers: { ...authHeaders, "If-Match": '"11"' }
  });
  expect(sig.getByRole("button", { name: /Signing/i })).toHaveProperty("disabled", true);
  net.setInventory([
    { ...tzInventory[0], pulls: [{ ...timeZeroPull, status: "LinkedTimeZero", sampleId: 555, version: 12 }] }
  ]);
  net.pending[1].resolve(200, { data: { ...timeZeroPull, status: "LinkedTimeZero", sampleId: 555, version: 12 } });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("Linked to time-zero release sample")).toBeTruthy();
});

it("assign chamber via ProtocolPage sends exact POST with If-Match, keeps 60s 400 refusal, and refreshes on 200", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const chamberList: Chamber[] = [{ id: 10, code: "CH-1", name: "Main", version: 3, calibrationCurrent: true, storageConditionId: null }];
  const conditionList: StorageCondition[] = [{ ...storage, id: 20, name: "25C/60RH" }];
  const net = installAdapter({ detail: { ...protocolDetail, chambers: chamberList }, conditions: conditionList });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderProtocol(["Stability.View", "Stability.Manage"], 41);

  await openTab(user, "Pulls");
  await user.click(await screen.findByRole("button", { name: "Assign chamber" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Assign chamber" }));
  await user.selectOptions(dialog.getByLabelText(/^Chamber/i), "10");
  await user.selectOptions(dialog.getByLabelText(/Storage condition/i), "20");
  await user.click(dialog.getByRole("button", { name: "Assign chamber" }));
  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/stability/chambers/10/assignment",
    body: { storageConditionId: 20 },
    headers: { ...authHeaders, "If-Match": '"3"' }
  });
  expect(dialog.getByRole("button", { name: "Assign chamber" })).toHaveProperty("disabled", true);
  expect(dialog.getByRole("progressbar")).toBeTruthy();

  net.pending[0].resolve(400, { message: "This chamber contains units assigned to another condition." });
  expect(await dialog.findByText("This chamber contains units assigned to another condition.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dialog.getByText("This chamber contains units assigned to another condition."))).toBe(false);
  expect(dialog.getByLabelText(/^Chamber/i)).toHaveProperty("value", "10");

  await user.click(dialog.getByRole("button", { name: "Assign chamber" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual(net.requests[0]);
  expect(dialog.getByRole("button", { name: "Assign chamber" })).toHaveProperty("disabled", true);
  net.setDetail({
    ...protocolDetail,
    chambers: [{ id: 10, code: "CH-1", name: "Assigned 25C/60RH", version: 4, calibrationCurrent: true, storageConditionId: 20 }]
  });
  net.pending[1].resolve(200, { data: { id: 1, equipmentId: 10, storageConditionId: 20, fromUtc: "2036-09-01T00:00:00Z", toUtc: null, equipmentVersion: 4 } });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await openTab(user, "Pulls");
  await user.click(await screen.findByRole("button", { name: "Assign chamber" }));
  const refreshedDlg = within(await screen.findByRole("dialog", { name: "Assign chamber" }));
  expect(refreshedDlg.getByRole("option", { name: "CH-1 · Assigned 25C/60RH" })).toBeTruthy();
});

it("GMP RISK (pinned): move units via ProtocolPage sends untrimmed reason with If-Match, keeps 60s 400 refusal, and refreshes inventory on 200", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const entry: Inventory = {
    placementId: 55,
    version: 7,
    batchId: 5,
    studyConditionId: 9,
    placementDate: "2036-09-01",
    unitsPlaced: 10,
    unitsPulled: 0,
    unitsMoved: 0,
    unitsLeft: 10,
    unitsNeeded: 6,
    shortfall: 0,
    chambers: [{ equipmentId: 10, unitsPlaced: 10, unitsPulled: 0, unitsMovedIn: 0, unitsMovedOut: 0, unitsLeft: 10 }],
    pulls: [],
    signatures: []
  };
  const chamberList: Chamber[] = [
    { id: 10, code: "CH-1", name: "Main", version: 3, calibrationCurrent: true, storageConditionId: 8 },
    { id: 11, code: "CH-2", name: "Spare", version: 2, calibrationCurrent: true, storageConditionId: 8 }
  ];
  const net = installAdapter({ detail: { ...protocolDetail, chambers: chamberList }, inventory: [entry] });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderProtocol(["Stability.View", "Stability.Pull"], 41);

  await openTab(user, "Pulls");
  await user.click(await screen.findByRole("button", { name: "Move units" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Move units" }));
  await user.selectOptions(dialog.getByLabelText(/Source chamber/i), "10");
  await user.selectOptions(dialog.getByLabelText(/Destination chamber/i), "11");
  await user.type(dialog.getByLabelText(/Units moved/i), "2");
  await user.type(dialog.getByLabelText(/Reason/i), "   ");
  expect(dialog.getByRole("button", { name: "Move units" })).toHaveProperty("disabled", true);
  await user.type(dialog.getByLabelText(/Reason/i), "rebalance stock");
  await user.click(dialog.getByRole("button", { name: "Move units" }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/stability/placements/55/move",
    body: { fromEquipmentId: 10, toEquipmentId: 11, units: 2, reason: "   rebalance stock" },
    headers: { ...authHeaders, "If-Match": '"7"' }
  });
  expect(dialog.getByRole("button", { name: "Move units" })).toHaveProperty("disabled", true);
  expect(dialog.getByRole("progressbar")).toBeTruthy();

  net.pending[0].resolve(400, { message: "The destination chamber's calibration has expired." });
  expect(await dialog.findByText("The destination chamber's calibration has expired.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dialog.getByText("The destination chamber's calibration has expired."))).toBe(false);
  expect(dialog.getByLabelText(/Units moved/i)).toHaveProperty("value", "2");
  expect(dialog.getByLabelText(/Reason/i)).toHaveProperty("value", "   rebalance stock");

  await user.click(dialog.getByRole("button", { name: "Move units" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual(net.requests[0]);
  expect(dialog.getByRole("button", { name: "Move units" })).toHaveProperty("disabled", true);
  net.setInventory([
    { ...entry, unitsMoved: 3, unitsLeft: 7, version: 8, chambers: [{ equipmentId: 10, unitsPlaced: 10, unitsPulled: 0, unitsMovedIn: 0, unitsMovedOut: 3, unitsLeft: 7 }] }
  ]);
  net.pending[1].resolve(200, { data: { id: 1, placementId: 55, fromEquipmentId: 10, toEquipmentId: 11, units: 2, reason: "   rebalance stock", movedByUserId: 41, movedAtUtc: "2036-09-01T00:00:00Z", placementVersion: 8 } });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("10 placed · 7 left · 6 needed")).toBeTruthy();
});
