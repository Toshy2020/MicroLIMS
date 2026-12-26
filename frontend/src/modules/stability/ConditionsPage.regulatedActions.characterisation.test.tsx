import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, isInaccessible, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { Toaster } from "sonner";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import type { StorageCondition } from "../../services/stabilityService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { ConditionsPage } from "./ConditionsPage";
import { storage } from "./testFixtures";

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

function installAdapter(initial: StorageCondition[] = [storage]) {
  const requests: CapturedRequest[] = [];
  const pending: PendingWrite[] = [];
  let conditions = initial;
  apiClient.defaults.adapter = (config) => {
    const reply = (status: number, data: object): AxiosResponse => ({
      config,
      data,
      status,
      statusText: String(status),
      headers: new AxiosHeaders()
    });
    const method = (config.method ?? "get").toLowerCase();
    const url = config.url ?? "";
    if (method === "get") {
      if (url === "/stability/storage-conditions") return Promise.resolve(reply(200, { data: conditions }));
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
    setConditions: (next: StorageCondition[]) => {
      conditions = next;
    }
  };
}

const stdHeaders = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

function renderPage() {
  signInForTest(12);
  localStorage.setItem("microlims_permissions", JSON.stringify(["Stability.View", "Stability.Approve"]));
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter>
          <Toaster />
          <ConditionsPage />
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

it("create condition sends POST without If-Match, enforces pending, keeps 60s refusal + inputs, and updates table only from server response", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter([]);
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderPage();
  await user.click(await screen.findByRole("button", { name: "New storage condition" }));
  const dlg = within(await screen.findByRole("dialog", { name: "New storage condition" }));
  await user.type(dlg.getByLabelText(/^Code/i), "40/75");
  await user.type(dlg.getByLabelText(/^Name/i), "40 C / 75% RH");
  await user.clear(dlg.getByRole("spinbutton", { name: /^Temperature \(°C\)/i }));
  await user.type(dlg.getByRole("spinbutton", { name: /^Temperature \(°C\)/i }), "40");
  await user.clear(dlg.getByRole("spinbutton", { name: /^Temperature tolerance/i }));
  await user.type(dlg.getByRole("spinbutton", { name: /^Temperature tolerance/i }), "2");
  await user.click(dlg.getByRole("button", { name: "Create condition" }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/stability/storage-conditions",
    body: {
      code: "40/75",
      name: "40 C / 75% RH",
      temperatureC: 40,
      temperatureToleranceC: 2,
      relativeHumidityPct: null,
      relativeHumidityTolerancePct: null
    },
    headers: stdHeaders
  });
  expect(net.requests[0].headers["If-Match"]).toBeUndefined();
  expect(dlg.getByRole("button", { name: "Create condition" })).toHaveProperty("disabled", true);
  expect(dlg.getByRole("progressbar")).toBeTruthy();
  expect(screen.queryByText("Server Accel Label")).toBeNull();

  net.pending[0].resolve(400, { message: "Condition code already exists." });
  expect(await dlg.findByText("Condition code already exists.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dlg.getByText("Condition code already exists."))).toBe(false);
  expect(dlg.getByLabelText(/^Code/i)).toHaveProperty("value", "40/75");
  expect(dlg.getByLabelText(/^Name/i)).toHaveProperty("value", "40 C / 75% RH");

  await user.click(dlg.getByRole("button", { name: "Create condition" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual(net.requests[0]);
  expect(dlg.getByRole("button", { name: "Create condition" })).toHaveProperty("disabled", true);
  const serverCreated: StorageCondition = {
    id: 15,
    code: "40/75-SRV",
    name: "Server Accel Label",
    temperatureC: 40,
    temperatureToleranceC: 2,
    relativeHumidityPct: 75,
    relativeHumidityTolerancePct: 5,
    isActive: true,
    version: 1
  };
  net.setConditions([serverCreated]);
  net.pending[1].resolve(200, { data: serverCreated });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("Server Accel Label")).toBeTruthy();
});

it("GMP DEFECT (pinned): update condition keeps 60s refusal + 200 server values; setActive refusal stays on screen after 60s", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter([storage]);
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderPage();

  await user.click(await screen.findByRole("button", { name: "Row actions for 8" }));
  await user.click(await screen.findByRole("menuitem", { name: "Edit condition" }));
  const dlg = within(await screen.findByRole("dialog", { name: "Edit condition" }));
  await user.clear(dlg.getByRole("textbox", { name: /^Name/i }));
  await user.type(dlg.getByRole("textbox", { name: /^Name/i }), "25 C edited");
  await user.click(dlg.getByRole("button", { name: "Update condition" }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "put",
    url: "/stability/storage-conditions/8",
    body: {
      code: "25/60",
      name: "25 C edited",
      temperatureC: 25,
      temperatureToleranceC: 2,
      relativeHumidityPct: 60,
      relativeHumidityTolerancePct: 5
    },
    headers: { ...stdHeaders, "If-Match": '"5"' }
  });
  expect(dlg.getByRole("button", { name: "Update condition" })).toHaveProperty("disabled", true);
  expect(dlg.getByRole("progressbar")).toBeTruthy();
  net.pending[0].resolve(400, { message: "This condition is used by a study; deactivate it instead." });
  expect(await dlg.findByText("This condition is used by a study; deactivate it instead.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dlg.getByText("This condition is used by a study; deactivate it instead."))).toBe(false);
  expect(dlg.getByRole("textbox", { name: /^Name/i })).toHaveProperty("value", "25 C edited");

  // Retry PUT -> full request check -> 200 with non-derivable server values
  await user.click(dlg.getByRole("button", { name: "Update condition" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual(net.requests[0]);
  expect(dlg.getByRole("button", { name: "Update condition" })).toHaveProperty("disabled", true);
  const serverEdited: StorageCondition = { ...storage, name: "Server Edited Condition", version: 6 };
  net.setConditions([serverEdited]);
  net.pending[1].resolve(200, { data: serverEdited });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("Server Edited Condition")).toBeTruthy();

  // Deactivate sends PATCH /active with If-Match: reachable 409 concurrency refusal stays after 60s, then retry -> 200 Inactive
  await user.click(screen.getByRole("button", { name: "Row actions for 8" }));
  await user.click(await screen.findByRole("menuitem", { name: "Deactivate" }));
  const confirm1 = within(await screen.findByRole("alertdialog", { name: "Deactivate" }));
  await user.click(confirm1.getByRole("button", { name: "Confirm" }));
  await waitFor(() => expect(net.requests).toHaveLength(3));
  expect(net.requests[2]).toStrictEqual({
    method: "patch",
    url: "/stability/storage-conditions/8/active",
    body: { isActive: false },
    headers: { ...stdHeaders, "If-Match": '"6"' }
  });
  expect(confirm1.getByRole("button", { name: "Confirm" })).toHaveProperty("disabled", true);
  expect(confirm1.getByRole("progressbar")).toBeTruthy();
  net.pending[2].resolve(409, { message: "The storage condition changed. Reload before submitting again." });
  expect(await screen.findByText("The storage condition changed. Reload before submitting again.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  // The refusal stays on screen until dismissed or retried
  expect(screen.getByText("The storage condition changed. Reload before submitting again.")).toBeTruthy();
  expect(screen.getByRole("alertdialog", { name: "Deactivate" })).toBeTruthy();

  await user.click(confirm1.getByRole("button", { name: "Confirm" }));
  await waitFor(() => expect(net.requests).toHaveLength(4));
  expect(net.requests[3]).toStrictEqual(net.requests[2]);
  expect(confirm1.getByRole("button", { name: "Confirm" })).toHaveProperty("disabled", true);
  const archivedCondition: StorageCondition = { ...serverEdited, name: "Server Archived Condition", isActive: false, version: 7 };
  net.setConditions([archivedCondition]);
  net.pending[3].resolve(200, {});
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(await screen.findByText("Inactive")).toBeTruthy();
  expect(screen.getByText("Server Archived Condition")).toBeTruthy();

  // Reactivate sends PATCH /active { isActive: true }: in-use check applies on reactivation (StorageConditionService.cs:58-59,73-74)
  await user.click(screen.getByRole("button", { name: "Row actions for 8" }));
  await user.click(await screen.findByRole("menuitem", { name: "Activate" }));
  const confirm2 = within(await screen.findByRole("dialog", { name: "Activate" }));
  await user.click(confirm2.getByRole("button", { name: "Confirm" }));
  await waitFor(() => expect(net.requests).toHaveLength(5));
  expect(net.requests[4]).toStrictEqual({
    method: "patch",
    url: "/stability/storage-conditions/8/active",
    body: { isActive: true },
    headers: { ...stdHeaders, "If-Match": '"7"' }
  });
  expect(confirm2.getByRole("button", { name: "Confirm" })).toHaveProperty("disabled", true);
  net.pending[4].resolve(400, { message: "This condition is used by a study; deactivate it instead." });
  expect(await screen.findByText("This condition is used by a study; deactivate it instead.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(screen.getByText("This condition is used by a study; deactivate it instead.")).toBeTruthy();

  await user.click(confirm2.getByRole("button", { name: "Confirm" }));
  await waitFor(() => expect(net.requests).toHaveLength(6));
  expect(net.requests[5]).toStrictEqual(net.requests[4]);
  expect(confirm2.getByRole("button", { name: "Confirm" })).toHaveProperty("disabled", true);
  net.setConditions([{ ...archivedCondition, name: "Server Reactivated Condition", isActive: true, version: 8 }]);
  net.pending[5].resolve(200, {});
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("Active")).toBeTruthy();
  expect(screen.getByText("Server Reactivated Condition")).toBeTruthy();
});
