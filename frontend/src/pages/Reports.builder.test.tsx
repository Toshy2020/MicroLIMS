import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../contexts/AuthContext";
import { resetUiStateCache } from "../hooks/useUiState";
import { apiClient } from "../services/apiClient";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { ReportsPage } from "./Reports";

vi.mock("../services/apiClient", () => ({
  apiClient: { get: vi.fn(() => new Promise(() => {})), post: vi.fn(() => new Promise(() => {})) }
}));
vi.mock("../services/uiStateService", () => ({
  uiStateService: { getAll: vi.fn(async () => ({})), set: vi.fn(async () => undefined), remove: vi.fn() }
}));

beforeEach(() => {
  resetUiStateCache();
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

function renderReports(permissions: string[], address: string) {
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
  render(<PinnedLightTheme><MemoryRouter initialEntries={[address]}><AuthProvider><ReportsPage /></AuthProvider></MemoryRouter></PinnedLightTheme>);
}

it("opens the Builder tab for Reports.Build without requiring KPI permission", async () => {
  vi.mocked(apiClient.get).mockImplementation(path => path === "/reports/datasets"
    ? Promise.resolve({ data: { data: [{ key: "results", fields: [] }] } })
    : new Promise(() => {}));
  const user = userEvent.setup();
  renderReports(["Reports.Build"], "/reports?tab=overview");
  await user.click(screen.getByRole("tab", { name: "Builder" }));
  expect(await screen.findByRole("combobox", { name: "Dataset" })).toBeTruthy();
  expect(screen.getByRole("tab", { name: "Builder" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.queryByRole("button", { name: "Export CSV" })).toBeNull();
});

it("opens My reports from the permission-gated tab", async () => {
  vi.mocked(apiClient.get).mockImplementation(path => path === "/reports/saved"
    ? Promise.resolve({ data: { data: { mine: [], sharedWithMe: [] } } })
    : new Promise(() => {}));
  const user = userEvent.setup();
  renderReports(["Reports.Build"], "/reports?tab=overview");
  await user.click(screen.getByRole("tab", { name: "My reports" }));
  expect(await screen.findByRole("heading", { name: "Shared with me" })).toBeTruthy();
  expect(apiClient.get).toHaveBeenCalledWith("/reports/saved", { signal: expect.any(AbortSignal) });
});

it("falls back from a Builder link when Reports.Build is absent", () => {
  renderReports([], "/reports?tab=builder");
  expect(screen.queryByRole("tab", { name: "Builder" })).toBeNull();
  expect(screen.queryByRole("tab", { name: "My reports" })).toBeNull();
  expect(screen.getByRole("tab", { name: "Overview" }).getAttribute("aria-selected")).toBe("true");
  expect(vi.mocked(apiClient.get).mock.calls.some(([path]) => path === "/reports/datasets")).toBe(false);
});
