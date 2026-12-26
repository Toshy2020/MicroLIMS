import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, isInaccessible, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import type { Inventory, ProtocolDetail } from "../../services/stabilityService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { ProtocolPage } from "./ProtocolPage";
import { detail, storage } from "./testFixtures";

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

const placementDetail: ProtocolDetail = {
  ...detail,
  protocol: { ...detail.protocol, id: 42, version: 19, status: "Approved" },
  batches: [{ id: 5, batchNumber: "LOT-01", mfgDate: null, expDate: null, batchSize: null, packagingDescription: null }],
  conditions: [{ id: 9, storageConditionId: 8, conditionLabel: "25 C / 60% RH", pack: "Blister", orientation: null, unitsPerPullSpare: 1 }]
};

function installAdapter() {
  const requests: CapturedRequest[] = [];
  const pending: PendingWrite[] = [];
  let currentInventory: Inventory[] = [];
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
      if (url === "/stability/protocols/42") return Promise.resolve(reply(200, { data: placementDetail }));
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
    setInventory: (next: Inventory[]) => {
      currentInventory = next;
    }
  };
}

const authHeaders = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

it("placement via ProtocolPage sends exact POST with protocol If-Match, keeps 60s 400 refusal, and refreshes inventory on 200", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter();
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  signInForTest(12);
  localStorage.setItem("microlims_permissions", JSON.stringify(["Stability.View", "Stability.Pull"]));

  render(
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

  await user.click(await screen.findByRole("button", { name: "Record placement" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Placement · STB-2036-042" }));
  expect(dialog.getByRole("button", { name: "Record placement" })).toHaveProperty("disabled", true);
  await user.selectOptions(dialog.getByLabelText(/^Batch/i), "5");
  await user.selectOptions(dialog.getByLabelText(/Storage condition/i), "9");
  await user.selectOptions(dialog.getByLabelText(/^Chamber/i), "24");
  await user.type(dialog.getByLabelText(/Units placed/i), "15");
  await user.type(dialog.getByLabelText(/Placement date/i), "2036-09-01");
  expect(dialog.getByRole("button", { name: "Record placement" })).toHaveProperty("disabled", false);
  await user.click(dialog.getByRole("button", { name: "Record placement" }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/42/placements",
    body: { batchId: 5, studyConditionId: 9, equipmentId: 24, units: 15, placementDate: "2036-09-01" },
    headers: { ...authHeaders, "If-Match": '"19"' }
  });
  expect(dialog.getByRole("button", { name: "Record placement" })).toHaveProperty("disabled", true);
  expect(dialog.getByRole("progressbar")).toBeTruthy();

  net.pending[0].resolve(400, { message: "Only 10 units are available, 15 are required." });
  expect(await dialog.findByText("Only 10 units are available, 15 are required.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dialog.getByText("Only 10 units are available, 15 are required."))).toBe(false);
  expect(dialog.getByLabelText(/Units placed/i)).toHaveProperty("value", "15");
  expect(dialog.getByLabelText(/Placement date/i)).toHaveProperty("value", "2036-09-01");

  await user.click(dialog.getByRole("button", { name: "Record placement" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/42/placements",
    body: { batchId: 5, studyConditionId: 9, equipmentId: 24, units: 15, placementDate: "2036-09-01" },
    headers: { ...authHeaders, "If-Match": '"19"' }
  });
  expect(dialog.getByRole("button", { name: "Record placement" })).toHaveProperty("disabled", true);

  net.setInventory([
    {
      placementId: 55,
      version: 1,
      batchId: 5,
      studyConditionId: 9,
      placementDate: "2036-09-01",
      unitsPlaced: 12,
      unitsPulled: 0,
      unitsMoved: 0,
      unitsLeft: 12,
      unitsNeeded: 6,
      shortfall: 0,
      chambers: [{ equipmentId: 24, unitsPlaced: 12, unitsPulled: 0, unitsMovedIn: 0, unitsMovedOut: 0, unitsLeft: 12 }],
      pulls: [],
      signatures: []
    }
  ]);
  net.pending[1].resolve(200, {
    data: { id: 55, protocolId: 42, batchId: 5, studyConditionId: 9, equipmentId: 24, units: 12, placementDate: "2036-09-01", version: 1 }
  });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Placement · STB-2036-042" })).toBeNull());
  expect(await screen.findByText("12 placed · 12 left · 6 needed")).toBeTruthy();
});
