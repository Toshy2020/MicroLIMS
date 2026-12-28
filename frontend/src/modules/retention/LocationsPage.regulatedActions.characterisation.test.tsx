import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, isInaccessible, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import type { StorageLocationDto } from "../../services/retentionService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { LocationsPage } from "./LocationsPage";

const originalAdapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
  apiClient.defaults.adapter = originalAdapter;
  vi.useRealTimers();
});

const roomLoc: StorageLocationDto = {
  id: 1,
  code: "RM-01",
  name: "Archive Room",
  level: "Room",
  parentId: null,
  parentCode: null,
  parentName: null,
  equipmentId: null,
  equipmentCode: null,
  equipmentStatus: null,
  gridRows: null,
  gridColumns: null,
  sectionId: 2,
  sectionName: "Physicochemical",
  isActive: true,
  notes: null,
  occupiedCount: 0,
  version: 3,
  storageCondition: "15–25 °C"
};

const inactiveBox: StorageLocationDto = {
  ...roomLoc,
  id: 4,
  code: "BX-02",
  name: "Cold Box",
  level: "Box",
  parentId: 1,
  parentCode: "RM-01",
  parentName: "Archive Room",
  gridRows: 4,
  gridColumns: 6,
  isActive: false,
  version: 7,
  storageCondition: "2–8 °C"
};

interface CapturedRequest {
  method: string;
  url: string;
  body: unknown;
  headers: Record<string, unknown>;
}

interface PendingWrite {
  resolve: (status: number, data: object) => void;
}

function installAdapter(initialLocations: StorageLocationDto[] = [roomLoc, inactiveBox]) {
  const requests: CapturedRequest[] = [];
  const pending: PendingWrite[] = [];
  let locations = initialLocations;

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
    if (method === "post" && url === "/labels/status") {
      return Promise.resolve(reply(200, { data: [] }));
    }
    if (method === "get") {
      if (url === "/retention/locations") {
        const includeInactive = Boolean((config.params as { includeInactive?: boolean } | undefined)?.includeInactive);
        const filtered = includeInactive ? locations : locations.filter((l) => l.isActive);
        return Promise.resolve(reply(200, { data: filtered }));
      }
      if (url === "/org/my-sections") {
        return Promise.resolve(
          reply(200, {
            data: [{ sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical", departmentId: 1, departmentCode: "QC", departmentName: "QC" }]
          })
        );
      }
      if (url === "/inventory/equipment") {
        return Promise.resolve(reply(200, { data: [] }));
      }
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
    setLocations: (next: StorageLocationDto[]) => {
      locations = next;
    }
  };
}

const stdHeaders = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

function renderPage() {
  signInForTest(7);
  localStorage.setItem("microlims_username", "sec");
  localStorage.setItem("microlims_full_name", "Sam Section");
  localStorage.setItem("microlims_permissions", JSON.stringify(["Retention.View", "Retention.Manage"]));
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter>
          <LocationsPage />
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

it("create location sends exact POST without If-Match, keeps 60s refusal + inputs, and updates table from server response only", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter([roomLoc]);
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderPage();
  await screen.findByText("RM-01");
  await user.click(screen.getByRole("button", { name: "New storage location" }));
  const dlg = within(await screen.findByRole("dialog", { name: "New storage location" }));
  expect(dlg.getByRole("button", { name: "Create location" })).toHaveProperty("disabled", true);
  await user.type(dlg.getByLabelText(/^Code/i), "  RM-02  ");
  await user.type(dlg.getByLabelText(/^Name/i), "  Second Room  ");
  await user.type(dlg.getByLabelText(/Storage condition/i), "  20 C  ");
  await user.type(dlg.getByLabelText(/Notes/i), "  main floor  ");
  expect(dlg.getByRole("button", { name: "Create location" })).toHaveProperty("disabled", false);
  await user.click(dlg.getByRole("button", { name: "Create location" }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/retention/locations",
    body: {
      code: "RM-02",
      name: "Second Room",
      level: "Room",
      parentId: null,
      equipmentId: null,
      gridRows: null,
      gridColumns: null,
      sectionId: 2,
      notes: "main floor",
      storageCondition: "20 C"
    },
    headers: stdHeaders
  });
  expect(net.requests[0].headers["If-Match"]).toBeUndefined();
  expect(dlg.getByRole("button", { name: "Create location" })).toHaveProperty("disabled", true);
  expect(dlg.getByRole("progressbar")).toBeTruthy();

  net.pending[0].resolve(400, { message: "Duplicate location code." });
  expect(await dlg.findByText("Duplicate location code.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dlg.getByText("Duplicate location code."))).toBe(false);
  expect(dlg.getByLabelText(/^Code/i)).toHaveProperty("value", "  RM-02  ");
  expect(dlg.getByLabelText(/^Name/i)).toHaveProperty("value", "  Second Room  ");

  await user.click(dlg.getByRole("button", { name: "Create location" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual(net.requests[0]);
  expect(dlg.getByRole("button", { name: "Create location" })).toHaveProperty("disabled", true);
  const serverCreated: StorageLocationDto = { ...roomLoc, id: 12, code: "RM-SRV", name: "Server Named Room" };
  net.setLocations([roomLoc, serverCreated]);
  net.pending[1].resolve(200, { data: serverCreated });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("RM-SRV")).toBeTruthy();
  expect(screen.getByText("Server Named Room")).toBeTruthy();
});

it("update location sends exact PUT with If-Match, enforces pending, keeps 60s refusal + inputs, and updates on 200", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter([roomLoc]);
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderPage();
  await user.click(await screen.findByRole("button", { name: "Row actions for 1" }));
  await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
  const dlg = within(await screen.findByRole("dialog", { name: "Edit RM-01" }));
  await user.clear(dlg.getByLabelText(/^Name/i));
  await user.type(dlg.getByLabelText(/^Name/i), "Updated Room");
  await user.click(dlg.getByRole("button", { name: "Update location" }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "put",
    url: "/retention/locations/1",
    body: {
      code: "RM-01",
      name: "Updated Room",
      equipmentId: null,
      gridRows: null,
      gridColumns: null,
      notes: null,
      storageCondition: "15–25 °C"
    },
    headers: { ...stdHeaders, "If-Match": '"3"' }
  });
  expect(dlg.getByRole("button", { name: "Update location" })).toHaveProperty("disabled", true);
  expect(dlg.getByRole("progressbar")).toBeTruthy();

  net.pending[0].resolve(409, { message: "Location changed on server." });
  expect(await dlg.findByText("Location changed on server.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dlg.getByText("Location changed on server."))).toBe(false);
  expect(dlg.getByLabelText(/^Name/i)).toHaveProperty("value", "Updated Room");

  await user.click(dlg.getByRole("button", { name: "Update location" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual(net.requests[0]);
  expect(dlg.getByRole("button", { name: "Update location" })).toHaveProperty("disabled", true);
  const serverUpdated: StorageLocationDto = { ...roomLoc, name: "Server Updated Room", version: 4 };
  net.setLocations([serverUpdated]);
  net.pending[1].resolve(200, { data: serverUpdated });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("Server Updated Room")).toBeTruthy();
});

it("deactivate sends {} when blank or {reason} when filled with If-Match and 60s refusal; reactivate sends empty POST with If-Match, pending and 60s refusal", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter([roomLoc, inactiveBox]);
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderPage();

  await user.click(await screen.findByRole("button", { name: "Row actions for 1" }));
  await user.click(await screen.findByRole("menuitem", { name: "Deactivate" }));
  const dlg = within(await screen.findByRole("dialog", { name: "Deactivate RM-01" }));
  await user.type(dlg.getByLabelText(/Reason \(optional\)/i), "   ");
  await user.click(dlg.getByRole("button", { name: "Deactivate" }));
  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/retention/locations/1/deactivate",
    body: {},
    headers: { ...stdHeaders, "If-Match": '"3"' }
  });
  expect(dlg.getByRole("button", { name: "Deactivate" })).toHaveProperty("disabled", true);
  expect(dlg.getByRole("progressbar")).toBeTruthy();

  net.pending[0].resolve(400, { message: "Occupied location." });
  expect(await dlg.findByText("Occupied location.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dlg.getByText("Occupied location."))).toBe(false);
  expect(dlg.getByLabelText(/Reason \(optional\)/i)).toHaveProperty("value", "   ");

  await user.type(dlg.getByLabelText(/Reason \(optional\)/i), "Retired");
  await user.click(dlg.getByRole("button", { name: "Deactivate" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual({
    method: "post",
    url: "/retention/locations/1/deactivate",
    body: { reason: "Retired" },
    headers: { ...stdHeaders, "If-Match": '"3"' }
  });
  net.setLocations([{ ...roomLoc, isActive: false, version: 4 }, inactiveBox]);
  net.pending[1].resolve(200, { data: { ...roomLoc, isActive: false, version: 4 } });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  // Show inactive and reactivate BX-02: test 400 refusal kept 60s on page alert, then 200 success
  await user.click(screen.getByRole("checkbox", { name: /Show inactive locations/i }));
  await user.click(await screen.findByRole("button", { name: "Row actions for 4" }));
  await user.click(await screen.findByRole("menuitem", { name: "Reactivate" }));
  const confirm1 = within(await screen.findByRole("dialog", { name: "Reactivate" }));
  await user.click(confirm1.getByRole("button", { name: "Confirm" }));
  await waitFor(() => expect(net.requests).toHaveLength(3));
  expect(net.requests[2]).toStrictEqual({
    method: "post",
    url: "/retention/locations/4/reactivate",
    body: undefined,
    headers: { Accept: stdHeaders.Accept, "Content-Type": "application/x-www-form-urlencoded", Authorization: stdHeaders.Authorization, "If-Match": '"7"' }
  });
  expect(confirm1.getByRole("button", { name: "Confirm" })).toHaveProperty("disabled", true);
  expect(confirm1.getByRole("progressbar")).toBeTruthy();

  net.pending[2].resolve(400, { message: "Parent room is inactive." });
  expect(await screen.findByText("Parent room is inactive.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(screen.getByText("Parent room is inactive."))).toBe(false);

  await user.click(await screen.findByRole("button", { name: "Row actions for 4" }));
  await user.click(await screen.findByRole("menuitem", { name: "Reactivate" }));
  const confirm2 = within(await screen.findByRole("dialog", { name: "Reactivate" }));
  await user.click(confirm2.getByRole("button", { name: "Confirm" }));
  await waitFor(() => expect(net.requests).toHaveLength(4));
  expect(net.requests[3]).toStrictEqual({
    method: "post",
    url: "/retention/locations/4/reactivate",
    body: undefined,
    headers: { Accept: stdHeaders.Accept, "Content-Type": "application/x-www-form-urlencoded", Authorization: stdHeaders.Authorization, "If-Match": '"7"' }
  });
  expect(confirm2.getByRole("button", { name: "Confirm" })).toHaveProperty("disabled", true);
  net.setLocations([{ ...roomLoc, isActive: false, version: 4 }, { ...inactiveBox, isActive: true, version: 8 }]);
  net.pending[3].resolve(200, { data: { ...inactiveBox, isActive: true, version: 8 } });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("BX-02")).toBeTruthy();
});
