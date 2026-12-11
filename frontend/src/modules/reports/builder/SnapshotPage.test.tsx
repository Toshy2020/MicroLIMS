import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ThemeModeProvider } from "../../../theme/ThemeModeContext";
import { BenchModeProvider } from "../../../theme/BenchModeContext";
import { BreadcrumbProvider, usePageBreadcrumb } from "../../../components/breadcrumbContext";
import { apiClient } from "../../../services/apiClient";
import SnapshotPage from "./SnapshotPage";

vi.mock("../../../services/apiClient", () => ({ apiClient: { get: vi.fn() } }));

afterEach(() => { cleanup(); vi.resetAllMocks(); });

function Crumb() {
  return <nav aria-label="Breadcrumb">{usePageBreadcrumb()}</nav>;
}

function openSnapshot() {
  render(<BenchModeProvider><ThemeModeProvider><MemoryRouter initialEntries={["/reports/snapshots/27"]}>
    <BreadcrumbProvider><Crumb /><Routes><Route path="/reports/snapshots/:id" element={<SnapshotPage />} /></Routes></BreadcrumbProvider>
  </MemoryRouter></ThemeModeProvider></BenchModeProvider>);
}

it("renders the server name, zoned run time, and every returned row unchanged", async () => {
  vi.mocked(apiClient.get).mockResolvedValue({ data: { data: {
    reportName: "Evening results", runAtUtc: "2026-12-08T12:00:00Z", timeZoneId: "Africa/Cairo",
    columns: [{ key: "group", label: "Group", type: "Text" }, { key: "total", label: "Total", type: "Number" }],
    rows: [["A", 1.2345], ["A", 6.789]], rowCount: 2, removedFields: [], specUnreadable: false
  } } });
  openSnapshot();
  expect(await screen.findByRole("heading", { name: "Evening results" })).toBeTruthy();
  expect(screen.getByRole("navigation", { name: "Breadcrumb" }).textContent).toBe("Evening results");
  expect(screen.getByText(/Run at .*14:00:00.*Africa\/Cairo/)).toBeTruthy();
  expect(screen.getAllByRole("cell", { name: "A" })).toHaveLength(2);
  expect(screen.getByRole("cell", { name: "1.2345" })).toBeTruthy();
  expect(screen.getByRole("cell", { name: "6.789" })).toBeTruthy();
  expect(apiClient.get).toHaveBeenCalledWith("/reports/snapshots/27", { signal: expect.any(AbortSignal) });
});

it("uses a single message for HTTP 404 even when the server supplies details", async () => {
  vi.mocked(apiClient.get).mockRejectedValue({ isAxiosError: true, response: { status: 404, data: { message: "Private details" } } });
  openSnapshot();
  expect(await screen.findByText("Snapshot not found or no access.")).toBeTruthy();
  expect(screen.queryByText("Private details")).toBeNull();
});

const snapshotBase = {
  reportName: "Evening results", runAtUtc: "2026-12-08T12:00:00Z", timeZoneId: "UTC",
  columns: [{ key: "group", label: "Group", type: "Text" }], rows: [["A"]], rowCount: 1,
  removedFields: [] as string[], specUnreadable: false
};

it("says so, instead of showing an empty table, when the snapshot definition cannot be read", async () => {
  vi.mocked(apiClient.get).mockResolvedValue({ data: { data: { ...snapshotBase, rows: [], rowCount: 0, specUnreadable: true } } });
  openSnapshot();
  expect((await screen.findByRole("alert")).textContent).toBe("This saved report's definition can no longer be read.");
  expect(screen.queryByRole("table")).toBeNull();
});

it("lists the fields the server removed from the definition and still shows the rows", async () => {
  vi.mocked(apiClient.get).mockResolvedValue({ data: { data: { ...snapshotBase, removedFields: ["obsoleteField"] } } });
  openSnapshot();
  expect(await screen.findByText("obsoleteField (removed)")).toBeTruthy();
  expect(screen.getByRole("cell", { name: "A" })).toBeTruthy();
});
