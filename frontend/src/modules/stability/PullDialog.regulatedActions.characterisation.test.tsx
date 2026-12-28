import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, isInaccessible, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import type { Chamber, Inventory, ProtocolDetail, Pull } from "../../services/stabilityService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { ProtocolPage } from "./ProtocolPage";
import { chamber, detail, pull, storage } from "./testFixtures";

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

function makeProtocolDetail(overrideChamber: Chamber = chamber, meanings = detail.signatureMeanings): ProtocolDetail {
  return {
    ...detail,
    protocol: { ...detail.protocol, id: 42, status: "Approved", version: 19 },
    batches: [{ id: 5, batchNumber: "LOT-01", mfgDate: null, expDate: null, batchSize: null, packagingDescription: null }],
    conditions: [{ id: 9, storageConditionId: 8, conditionLabel: "25 C / 60% RH", pack: "Blister", orientation: null, unitsPerPullSpare: 1 }],
    timePoints: [{ id: 6, studyConditionId: 9, months: 3, windowDaysBefore: 5, windowDaysAfter: 5, unitsRequired: 2, isRemoved: false }],
    chambers: [overrideChamber],
    signatureMeanings: meanings
  };
}

function makeInventory(overridePull: Pull = pull): Inventory[] {
  return [
    {
      placementId: 8,
      version: 2,
      batchId: 5,
      studyConditionId: 9,
      placementDate: "2036-06-09",
      unitsPlaced: 10,
      unitsPulled: 0,
      unitsMoved: 0,
      unitsLeft: 10,
      unitsNeeded: 2,
      shortfall: 0,
      chambers: [{ equipmentId: 24, unitsPlaced: 10, unitsPulled: 0, unitsMovedIn: 0, unitsMovedOut: 0, unitsLeft: 10 }],
      pulls: [overridePull],
      signatures: []
    }
  ];
}

function installAdapter(initialDetail: ProtocolDetail, initialInventory: Inventory[]) {
  const requests: CapturedRequest[] = [];
  const pending: PendingWrite[] = [];
  const gets: string[] = [];
  let currentDetail = initialDetail;
  let currentInventory = initialInventory;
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
      gets.push(url);
      if (url === "/stability/protocols/42") return Promise.resolve(reply(200, { data: currentDetail }));
      if (url === "/stability/protocols/42/inventory") return Promise.resolve(reply(200, { data: currentInventory }));
      if (url === "/stability/storage-conditions") return Promise.resolve(reply(200, { data: [storage] }));
      if (url === "/stability/protocols/42/results") return Promise.resolve(reply(200, { data: [] }));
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
    gets,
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

function renderProtocol(permissions: string[]) {
  signInForTest(12);
  localStorage.setItem("microlims_username", "sec");
  localStorage.setItem("microlims_full_name", "Sam Section");
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={["/stability/studies/42"]}>
          <Routes>
            <Route path="/stability/studies/:id" element={<ProtocolPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

it("gates early pull and expired calibration without manage permission through ProtocolPage; negative control enables submit", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2036-09-08T23:59:50Z"));
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

  const earlyNet = installAdapter(
    makeProtocolDetail(),
    makeInventory({ ...pull, canPullNow: false, pullBlockedReason: "Stability.PullNotOpen" })
  );
  const { unmount } = renderProtocol(["Stability.View", "Stability.Pull"]);
  expect(await screen.findByText("09 Sept 2036")).toBeTruthy();
  expect(screen.getByText("08 Sept 2036 to 10 Sept 2036")).toBeTruthy();
  await user.click(await screen.findByRole("button", { name: "View pull window" }));
  const earlyDlg = within(await screen.findByRole("dialog"));
  expect(earlyDlg.getByText("The pull is unavailable until the window opens.")).toBeTruthy();
  expect(earlyDlg.getByText("08 Sept 2036 to 10 Sept 2036")).toBeTruthy();
  // Nothing can be entered or sent before the window opens.
  expect(earlyDlg.queryByRole("combobox")).toBeNull();
  expect(earlyDlg.queryByRole("spinbutton")).toBeNull();
  expect(earlyDlg.queryByRole("button", { name: "Record pull" })).toBeNull();
  expect(earlyNet.requests).toEqual([]);
  unmount();

  const calNet = installAdapter(makeProtocolDetail({ ...chamber, calibrationCurrent: false }), makeInventory());
  const { unmount: unmountLocked } = renderProtocol(["Stability.View", "Stability.Pull"]);
  await user.click(await screen.findByRole("button", { name: "Record pull" }));
  const calLocked = within(await screen.findByRole("dialog"));
  await user.selectOptions(calLocked.getByRole("combobox", { name: /^Chamber/i }), "24");
  await user.type(calLocked.getByRole("spinbutton", { name: /Units taken/i }), "2");
  expect(calLocked.getByText(/Section Head must sign the justification/i)).toBeTruthy();
  expect(calLocked.getByRole("button", { name: "Record pull" })).toHaveProperty("disabled", true);
  expect(calNet.requests).toEqual([]);
  unmountLocked();

  const openNet = installAdapter(makeProtocolDetail(), makeInventory());
  renderProtocol(["Stability.View", "Stability.Pull"]);
  await user.click(await screen.findByRole("button", { name: "Record pull" }));
  const openDlg = within(await screen.findByRole("dialog"));
  await user.selectOptions(openDlg.getByRole("combobox", { name: /^Chamber/i }), "24");
  await user.type(openDlg.getByRole("spinbutton", { name: /Units taken/i }), "2");
  expect(openDlg.getByRole("button", { name: "Record pull" })).toHaveProperty("disabled", false);
  expect(openNet.requests).toEqual([]);
});

it("standard pull via ProtocolPage sends unsigned POST with If-Match, keeps 60s 400 refusal, and refreshes inventory on 200", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter(makeProtocolDetail(), makeInventory());
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderProtocol(["Stability.View", "Stability.Pull"]);

  await user.click(await screen.findByRole("button", { name: "Record pull" }));
  const dlg = within(await screen.findByRole("dialog"));
  await user.selectOptions(dlg.getByRole("combobox", { name: /^Chamber/i }), "24");
  await user.type(dlg.getByRole("spinbutton", { name: /Units taken/i }), "2");
  await user.click(dlg.getByRole("button", { name: "Record pull" }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/stability/pulls/7/pull",
    body: { equipmentId: 24, unitsTaken: 2 },
    headers: { ...authHeaders, "If-Match": '"3"' }
  });
  expect(dlg.getByRole("button", { name: "Record pull" })).toHaveProperty("disabled", true);
  expect(dlg.getByRole("progressbar")).toBeTruthy();

  net.pending[0].resolve(400, { message: "Insufficient units in chamber." });
  expect(await dlg.findByText("Insufficient units in chamber.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dlg.getByText("Insufficient units in chamber."))).toBe(false);
  expect(dlg.getByRole("spinbutton", { name: /Units taken/i })).toHaveProperty("value", "2");

  await user.click(dlg.getByRole("button", { name: "Record pull" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual({
    method: "post",
    url: "/stability/pulls/7/pull",
    body: { equipmentId: 24, unitsTaken: 2 },
    headers: { ...authHeaders, "If-Match": '"3"' }
  });
  expect(dlg.getByRole("button", { name: "Record pull" })).toHaveProperty("disabled", true);

  net.setInventory(makeInventory({ ...pull, status: "Pulled", canPullNow: false, version: 4 }));
  net.pending[1].resolve(200, { data: { ...pull, status: "Pulled", version: 4 } });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("Pulled")).toBeTruthy();
});

it("GMP RISK (pinned): expired-calibration pull via ProtocolPage checks missing meaning, sends untrimmed justification with If-Match, keeps 60s 400 refusal, and refreshes on 200", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

  const missingNet = installAdapter(
    makeProtocolDetail({ ...chamber, calibrationCurrent: false }, { ...detail.signatureMeanings, StabilityPullJustified: "" }),
    makeInventory()
  );
  const { unmount } = renderProtocol(["Stability.View", "Stability.Pull", "Stability.Manage"]);
  await user.click(await screen.findByRole("button", { name: "Record pull" }));
  const missingDlg = within(await screen.findByRole("dialog"));
  await user.selectOptions(missingDlg.getByRole("combobox", { name: /^Chamber/i }), "24");
  await user.type(missingDlg.getByRole("spinbutton", { name: /Units taken/i }), "2");
  await user.click(missingDlg.getByRole("button", { name: "Record pull" }));
  const blockedSig = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  expect(blockedSig.getAllByRole("alert").some((a) => a.textContent === "The recorded signature statement is unavailable. Close and reload before signing.")).toBe(true);
  await user.type(blockedSig.getByLabelText(/Calibration justification/i), "Log verified");
  await user.type(blockedSig.getByLabelText(/^Password/), "secret");
  expect(blockedSig.getByRole("button", { name: "Sign and record pull" })).toHaveProperty("disabled", true);
  expect(missingNet.requests).toEqual([]);
  unmount();

  const net = installAdapter(makeProtocolDetail({ ...chamber, calibrationCurrent: false }), makeInventory());
  renderProtocol(["Stability.View", "Stability.Pull", "Stability.Manage"]);
  await user.click(await screen.findByRole("button", { name: "Record pull" }));
  const form = within(await screen.findByRole("dialog"));
  await user.selectOptions(form.getByRole("combobox", { name: /^Chamber/i }), "24");
  await user.type(form.getByRole("spinbutton", { name: /Units taken/i }), "2");
  await user.click(form.getByRole("button", { name: "Record pull" }));

  const sig = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  expect(document.activeElement).toBe(sig.getByRole("button", { name: "Cancel" }));
  expect(sig.getByText("Server calibration statement")).toBeTruthy();
  await user.type(sig.getByLabelText(/Calibration justification/i), "  Reviewed log");
  expect(sig.getByLabelText(/^Password/).getAttribute("autocomplete")).toBe("current-password");
  await user.type(sig.getByLabelText(/^Password/), "sec-pass");
  await user.click(sig.getByRole("button", { name: "Sign and record pull" }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/stability/pulls/7/pull",
    body: { equipmentId: 24, unitsTaken: 2, justification: "  Reviewed log", password: "sec-pass" },
    headers: { ...authHeaders, "If-Match": '"3"' }
  });
  expect(sig.getByRole("button", { name: /Signing/i })).toHaveProperty("disabled", true);

  net.pending[0].resolve(400, { message: "Invalid signing password." });
  expect(await sig.findByText("Invalid signing password.")).toBeTruthy();
  expect(sig.getByLabelText(/^Password/)).toHaveProperty("value", "");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(sig.getByText("Invalid signing password."))).toBe(false);
  expect(sig.getByLabelText(/Calibration justification/i)).toHaveProperty("value", "  Reviewed log");

  await user.type(sig.getByLabelText(/^Password/), "sec-pass-2");
  await user.click(sig.getByRole("button", { name: "Sign and record pull" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual({
    method: "post",
    url: "/stability/pulls/7/pull",
    body: { equipmentId: 24, unitsTaken: 2, justification: "  Reviewed log", password: "sec-pass-2" },
    headers: { ...authHeaders, "If-Match": '"3"' }
  });
  expect(sig.getByRole("button", { name: /Signing/i })).toHaveProperty("disabled", true);
  net.setInventory(makeInventory({ ...pull, status: "Pulled", canPullNow: false, version: 4 }));
  net.pending[1].resolve(200, { data: { ...pull, status: "Pulled", version: 4 } });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("Pulled")).toBeTruthy();
});
