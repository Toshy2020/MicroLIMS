import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, isInaccessible, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { Toaster } from "sonner";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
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

function installAdapter() {
  const requests: CapturedRequest[] = [];
  const pending: PendingWrite[] = [];
  const gets: string[] = [];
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
      if (url === "/stability/protocols/42") return Promise.resolve(reply(200, { data: detail }));
      if (url === "/stability/protocols/42/inventory") return Promise.resolve(reply(200, { data: [] }));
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
  return { requests, pending, gets };
}

const authHeaders = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

// Sections of the study page are tabs; each check opens the one that holds its content.
const openTab = async (user: ReturnType<typeof userEvent.setup>, name: string) =>
  user.click(await screen.findByRole("tab", { name }));

it("GMP RISK (pinned): excursion via ProtocolPage sends untrimmed description without If-Match, keeps 60s 400 refusal, and wires real toast/refresh", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter();
  signInForTest(12);
  localStorage.setItem("microlims_username", "sam");
  localStorage.setItem("microlims_full_name", "Sam Section");
  localStorage.setItem("microlims_permissions", JSON.stringify(["Stability.View", "Stability.Pull"]));
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

  render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={["/stability/studies/42"]}>
          <Toaster />
          <Routes>
            <Route path="/stability/studies/:id" element={<ProtocolPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );

  await openTab(user, "Pulls");
  await user.click(await screen.findByRole("button", { name: "Record excursion" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Chamber excursion" }));
  await user.selectOptions(dialog.getByLabelText(/Chamber/i), "24");
  await user.type(dialog.getByLabelText(/Start.*UTC/i), "2026-09-01T10:00");
  await user.type(dialog.getByLabelText(/End.*UTC/i), "2026-09-01T11:00");
  await user.type(dialog.getByLabelText(/Extreme/i), "31.5");
  await user.type(dialog.getByLabelText(/Description/i), "   ");
  expect(dialog.getByRole("button", { name: "Record excursion" })).toHaveProperty("disabled", true);
  await user.type(dialog.getByLabelText(/Description/i), "door left open");
  expect(dialog.getByRole("button", { name: "Record excursion" })).toHaveProperty("disabled", false);
  await user.click(dialog.getByRole("button", { name: "Record excursion" }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/stability/chambers/excursions",
    body: {
      equipmentId: 24,
      fromUtc: "2026-09-01T10:00:00Z",
      toUtc: "2026-09-01T11:00:00Z",
      extremeValue: 31.5,
      description: "   door left open"
    },
    headers: authHeaders
  });
  expect(net.requests[0].headers["If-Match"]).toBeUndefined();
  expect(dialog.getByRole("button", { name: "Record excursion" })).toHaveProperty("disabled", true);
  expect(dialog.getByRole("progressbar")).toBeTruthy();
  expect(screen.queryByText("Excursion recorded. Linked deviation ID 808.")).toBeNull();

  net.pending[0].resolve(400, { message: "Provide a valid excursion period ending at or before the current time." });
  expect(await dialog.findByText("Provide a valid excursion period ending at or before the current time.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dialog.getByText("Provide a valid excursion period ending at or before the current time."))).toBe(false);
  expect(dialog.getByLabelText(/Description/i)).toHaveProperty("value", "   door left open");

  // Retry succeeds through ProtocolPage.onRecord -> real toast + close + refresh
  const getsBeforeResolve = net.gets.length;
  await user.click(dialog.getByRole("button", { name: "Record excursion" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual({
    method: "post",
    url: "/stability/chambers/excursions",
    body: {
      equipmentId: 24,
      fromUtc: "2026-09-01T10:00:00Z",
      toUtc: "2026-09-01T11:00:00Z",
      extremeValue: 31.5,
      description: "   door left open"
    },
    headers: authHeaders
  });
  expect(dialog.getByRole("button", { name: "Record excursion" })).toHaveProperty("disabled", true);
  net.pending[1].resolve(200, { data: { id: 1, deviationRecordId: 808, protocolIds: [42] } });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Chamber excursion" })).toBeNull());
  expect(await screen.findByText("Excursion recorded. Linked deviation ID 808.")).toBeTruthy();
  await waitFor(() => expect(net.gets.slice(getsBeforeResolve)).toContain("/stability/protocols/42"));
});
