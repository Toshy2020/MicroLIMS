import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, MemoryRouter, RouterProvider, Routes, Route } from "react-router-dom";
import { AxiosError, AxiosHeaders } from "axios";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { apiClient } from "../../../services/apiClient";
import { ReportBuilderPage, SavedReportBuilderRoute } from "./ReportBuilderPage";
import type { ReportDataset, ReportRun, ReportSpec, SavedReport } from "./reportBuilderService";

vi.mock("../../../services/apiClient", async importOriginal => ({
  ...await importOriginal<typeof import("../../../services/apiClient")>(),
  apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn() }
}));

const dataset: ReportDataset = {
  key: "results",
  fields: [
    { key: "referenceNumber", label: "Reference number", type: "Text", summable: false, unitKey: null },
    { key: "resultEnteredAt", label: "Entered at", type: "DateTime", summable: false, unitKey: null },
    { key: "numericValue", label: "Numeric value", type: "Number", summable: true, unitKey: "unit" },
    { key: "status", label: "Status", type: "Enum", summable: false, unitKey: null },
    { key: "expiryDate", label: "Expiry date", type: "Date", summable: false, unitKey: null },
    { key: "released", label: "Released", type: "Bool", summable: false, unitKey: null }
  ]
};
const spec: ReportSpec = {
  dataset: "results", columns: ["referenceNumber"], filters: [], groupBy: [],
  aggregates: [], sort: [], chart: null, includeHistory: false
};
const saved: SavedReport = {
  id: 9, version: 17, ownerUserId: 5, ownerName: "Report owner", name: "Results template",
  dataset: "results", spec, removedFields: [], shares: [], isMine: true, canEdit: true,
  canShare: false, createdAtUtc: "2026-12-08T12:00:00Z", updatedAtUtc: "2026-12-08T12:00:00Z", specUnreadable: false
};

const envelope = <T,>(data: T) => ({ data: { success: true, data } });

function refusal(status: number, message: string) {
  const headers = new AxiosHeaders();
  return new AxiosError(message, undefined, undefined, undefined, {
    status, statusText: "", headers, config: { headers }, data: { success: false, message }
  });
}

function renderBuilder() {
  return render(<PinnedLightTheme><AuthProvider><MemoryRouter><ReportBuilderPage /></MemoryRouter></AuthProvider></PinnedLightTheme>);
}

function renderSaved() {
  return render(
    <PinnedLightTheme><AuthProvider><MemoryRouter initialEntries={["/reports/saved/9"]}>
      <Routes><Route path="/reports/saved/:id" element={<SavedReportBuilderRoute />} /></Routes>
    </MemoryRouter></AuthProvider></PinnedLightTheme>
  );
}

async function chooseDataset(user: ReturnType<typeof userEvent.setup>) {
  await user.selectOptions(await screen.findByRole("combobox", { name: "Dataset" }), "results");
}

async function addColumn(user: ReturnType<typeof userEvent.setup>, key: string) {
  await user.selectOptions(screen.getByRole("combobox", { name: "Column" }), key);
  await user.click(screen.getByRole("button", { name: "Add column" }));
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.setItem("microlims_permissions", JSON.stringify(["Reports.Build", "Data.Export"]));
  vi.mocked(apiClient.get).mockImplementation(async path => envelope(path === "/reports/datasets" ? [dataset] : saved));
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it("runs only on request, sends the ordered spec, and displays the capped rows with their zone", async () => {
  const user = userEvent.setup();
  const built: ReportSpec = {
    ...spec, columns: ["resultEnteredAt", "referenceNumber"],
    filters: [{ field: "resultEnteredAt", op: "RelativeDays", values: ["14"] }],
    sort: [{ field: "resultEnteredAt", descending: true }]
  };
  const result: ReportRun = {
    spec: built, columns: [dataset.fields[1], dataset.fields[0]], timeZoneId: "Africa/Cairo",
    rows: Array.from({ length: 100 }, (_, i) => ["2026-12-08T11:35:00Z", `REF-${i + 1}`])
  };
  vi.mocked(apiClient.post).mockResolvedValue(envelope(result));
  renderBuilder();
  await chooseDataset(user);
  expect(apiClient.get).toHaveBeenCalledWith("/reports/datasets", { signal: expect.any(AbortSignal) });
  await addColumn(user, "referenceNumber");
  await addColumn(user, "resultEnteredAt");
  screen.getByRole("button", { name: "Move up Entered at" }).focus();
  await user.keyboard("{Enter}");
  await user.click(screen.getByRole("button", { name: "Add filter" }));
  await user.selectOptions(screen.getByRole("combobox", { name: "Filter 1 field" }), "resultEnteredAt");
  await user.selectOptions(screen.getByRole("combobox", { name: "Filter 1 operator" }), "RelativeDays");
  await user.type(screen.getByRole("textbox", { name: "Filter 1 number of days" }), "14");
  await user.click(screen.getByRole("button", { name: "Add sort" }));
  await user.selectOptions(screen.getByRole("combobox", { name: "Sort 1 field" }), "resultEnteredAt");
  await user.selectOptions(screen.getByRole("combobox", { name: "Sort 1 direction" }), "descending");
  expect(apiClient.post).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Run preview" }));
  expect(apiClient.post).toHaveBeenCalledExactlyOnceWith("/reports/preview", built, { signal: expect.any(AbortSignal) });
  expect(await screen.findByText("Showing 100 rows")).toBeTruthy();
  expect(screen.getByText("Preview limited to the first 100 rows. Export for the full report.")).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: "Entered at (Africa/Cairo)" })).toBeTruthy();
  expect(screen.getAllByText(/13:35:00.*(?:GMT\+2|EET)/)).toHaveLength(100);
  expect(screen.getByRole("cell", { name: "REF-100" })).toBeTruthy();
});

it("keeps the unit-mixing error, grouping, aggregate, and typed values after a refused preview", async () => {
  const user = userEvent.setup();
  const message = "Group by both the test and unit before aggregating this field.";
  vi.mocked(apiClient.post).mockRejectedValue(refusal(400, message));
  renderBuilder();
  await chooseDataset(user);
  await user.click(screen.getByRole("button", { name: "Add filter" }));
  await user.type(screen.getByRole("textbox", { name: "Filter 1 value 1" }), "lab A");
  await user.selectOptions(screen.getByRole("combobox", { name: "Group level 1" }), "status");
  await user.click(screen.getByRole("button", { name: "Add aggregate" }));
  await user.selectOptions(screen.getByRole("combobox", { name: "Aggregate 1" }), "Avg:numericValue");
  await user.click(screen.getByRole("button", { name: "Run preview" }));
  expect((await screen.findByRole("alert")).textContent).toContain(message);
  expect(document.activeElement?.contains(screen.getByRole("alert"))).toBe(true);
  expect((screen.getByRole("combobox", { name: "Group level 1" }) as HTMLSelectElement).value).toBe("status");
  expect((screen.getByRole("combobox", { name: "Aggregate 1" }) as HTMLSelectElement).value).toBe("Avg:numericValue");
  const value = screen.getByRole("textbox", { name: "Filter 1 value 1" });
  await user.type(value, " ");
  expect((value as HTMLInputElement).value).toBe("lab A ");
  expect(screen.getByRole("alert").textContent).toContain(message);
});

it("renders grouped chart data and its table from the server preview, without deriving values from the draft", async () => {
  const user = userEvent.setup();
  const grouped: ReportSpec = {
    ...spec, columns: [], groupBy: ["status"], aggregates: [{ field: "numericValue", fn: "Count" }],
    chart: { type: "Line", x: "status", y: "Count:numericValue" }
  };
  vi.mocked(apiClient.post).mockResolvedValue(envelope({
    spec: grouped, columns: [dataset.fields[3], { ...dataset.fields[2], label: "Count of Numeric value", key: "Count:numericValue" }],
    rows: [["Approved", 17], ["Pending", 3]], timeZoneId: "UTC"
  } satisfies ReportRun));
  renderBuilder();
  await chooseDataset(user);
  await user.selectOptions(screen.getByRole("combobox", { name: "Group level 1" }), "status");
  await user.click(screen.getByRole("button", { name: "Add aggregate" }));
  await user.selectOptions(screen.getByRole("combobox", { name: "Chart type" }), "Line");
  await user.click(screen.getByRole("button", { name: "Run preview" }));
  expect(apiClient.post).toHaveBeenCalledExactlyOnceWith("/reports/preview", grouped, { signal: expect.any(AbortSignal) });
  expect(await screen.findByRole("img", { name: "Line chart of Count of Numeric value by Status" })).toBeTruthy();
  expect(screen.getByText("The preview plots Count of Numeric value by Status for 2 returned groups.")).toBeTruthy();
  expect(screen.getByRole("row", { name: "Approved 17" })).toBeTruthy();
  expect(screen.getByRole("row", { name: "Pending 3" })).toBeTruthy();
  expect(screen.queryByText(/Preview limited/)).toBeNull();
});

it("calls all three server exports with the current spec", async () => {
  const user = userEvent.setup();
  vi.mocked(apiClient.post).mockRejectedValue(refusal(400, "Narrow the filters."));
  renderBuilder();
  await chooseDataset(user);
  await addColumn(user, "referenceNumber");
  for (const [label, format] of [["CSV", "csv"], ["Excel", "xlsx"], ["PDF", "pdf"]]) {
    await user.click(screen.getByRole("button", { name: `Export ${label}` }));
    await waitFor(() => expect(apiClient.post).toHaveBeenLastCalledWith(`/reports/export?format=${format}`,
      spec, { signal: expect.any(AbortSignal), responseType: "blob" }));
    await screen.findByText("Narrow the filters.");
  }
  expect(apiClient.post).toHaveBeenCalledTimes(3);
});

it("uses versioned saves, keeps stale edits, and applies the next server version only after success", async () => {
  const user = userEvent.setup();
  vi.mocked(apiClient.put)
    .mockRejectedValueOnce(refusal(409, "The saved report changed. Reload it before saving."))
    .mockResolvedValueOnce(envelope({ ...saved, name: "Confirmed report", version: 21 }));
  renderSaved();
  const name = await screen.findByRole("textbox", { name: "Report name" });
  await user.clear(name);
  await user.type(name, "My changes");
  const button = screen.getByRole("button", { name: "Save report" });
  await user.click(button);
  expect((await screen.findByRole("alert")).textContent).toContain("The saved report changed. Reload it before saving.");
  expect((name as HTMLInputElement).value).toBe("My changes");
  expect(apiClient.put).toHaveBeenLastCalledWith("/reports/saved/9", { name: "My changes", spec }, {
    signal: expect.any(AbortSignal), headers: { "If-Match": '"17"' }
  });
  expect(button.hasAttribute("disabled")).toBe(true);
  vi.mocked(apiClient.get).mockResolvedValueOnce(envelope({ ...saved, name: "Updated by another user", version: 20 }));
  await user.click(screen.getByRole("button", { name: "Reload saved report" }));
  const confirm = within(await screen.findByRole("alertdialog"));
  await user.click(confirm.getByRole("button", { name: "Reload saved report" }));
  await waitFor(() => {
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect((name as HTMLInputElement).value).toBe("Updated by another user");
  });
  await user.clear(name);
  await user.type(name, "Final report");
  await user.click(button);
  expect(apiClient.put).toHaveBeenLastCalledWith("/reports/saved/9", { name: "Final report", spec }, {
    signal: expect.any(AbortSignal), headers: { "If-Match": '"20"' }
  });
  await waitFor(() => expect((name as HTMLInputElement).value).toBe("Confirmed report"));
});

it("shows the server's removed fields, runs shared definitions by id and offers copy instead of edit", async () => {
  const user = userEvent.setup();
  const shared = { ...saved, canEdit: false, isMine: false, removedFields: ["obsoleteField"] };
  vi.mocked(apiClient.get).mockImplementation(async path => envelope(path === "/reports/datasets" ? [dataset] : shared));
  vi.mocked(apiClient.post).mockResolvedValueOnce(envelope({
    spec, columns: [dataset.fields[0]], rows: [["REF-1"]], timeZoneId: "UTC"
  })).mockResolvedValueOnce(envelope({ ...saved, id: 10 }));
  renderSaved();
  expect(await screen.findByText("obsoleteField (removed)")).toBeTruthy();
  expect(screen.getByRole("combobox", { name: "Dataset" }).hasAttribute("disabled")).toBe(true);
  expect(screen.queryByRole("button", { name: "Save report" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Run preview" }));
  expect(apiClient.post).toHaveBeenLastCalledWith("/reports/saved/9/preview", undefined, { signal: expect.any(AbortSignal) });
  await screen.findByRole("cell", { name: "REF-1" });
  await user.click(screen.getByRole("button", { name: "Copy to my reports" }));
  expect(apiClient.post).toHaveBeenLastCalledWith("/reports/saved/9/copy", undefined, { signal: expect.any(AbortSignal) });
});

it("blocks navigation while dirty, keeps the draft on Cancel and leaves after confirmation", async () => {
  const user = userEvent.setup();
  const router = createMemoryRouter([
    { path: "/reports", element: <><Link to="/elsewhere">Leave builder</Link><ReportBuilderPage /></> },
    { path: "/elsewhere", element: <h1>Elsewhere</h1> }
  ], { initialEntries: ["/reports"] });
  render(<PinnedLightTheme><AuthProvider><RouterProvider router={router} /></AuthProvider></PinnedLightTheme>);
  await chooseDataset(user);
  await addColumn(user, "referenceNumber");
  const leave = screen.getByRole("link", { name: "Leave builder" });
  await user.click(leave);
  const dialog = await screen.findByRole("alertdialog");
  expect(router.state.location.pathname).toBe("/reports");
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(screen.getByRole("button", { name: "Remove Reference number" })).toBeTruthy();
  await user.click(leave);
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard changes" }));
  expect(await screen.findByRole("heading", { name: "Elsewhere" })).toBeTruthy();
});

it("creates a personal report and waits for the server before showing it as saved", async () => {
  const user = userEvent.setup();
  let confirmSave: (reply: ReturnType<typeof envelope<SavedReport>>) => void = () => undefined;
  vi.mocked(apiClient.post).mockReturnValue(new Promise(resolve => { confirmSave = resolve; }));
  renderBuilder();
  await chooseDataset(user);
  await addColumn(user, "referenceNumber");
  const name = await screen.findByRole<HTMLInputElement>("textbox", { name: "Report name" });
  await user.type(name, "  Results template  ");
  await user.click(screen.getByRole("button", { name: "Save report" }));
  expect(apiClient.post).toHaveBeenCalledExactlyOnceWith("/reports/saved", { name: "  Results template  ", spec },
    { signal: expect.any(AbortSignal) });
  expect(screen.queryByText("Report saved")).toBeNull();
  confirmSave(envelope(saved));
  expect(await screen.findByText("Report saved")).toBeTruthy();
  expect(name.value).toBe(saved.name);
});

const second: ReportDataset = { key: "media", fields: [dataset.fields[0]] };

it("asks before a dataset change discards the draft; Cancel keeps it and Confirm resets it", async () => {
  const user = userEvent.setup();
  vi.mocked(apiClient.get).mockImplementation(async path => envelope(path === "/reports/datasets" ? [dataset, second] : saved));
  renderBuilder();
  await chooseDataset(user);
  await addColumn(user, "referenceNumber");
  const select = screen.getByRole<HTMLSelectElement>("combobox", { name: "Dataset" });
  await user.selectOptions(select, "media");
  const dialog = await screen.findByRole("alertdialog", { name: "Change dataset?" });
  await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" })));
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(select.value).toBe("results");
  expect(screen.getByRole("button", { name: "Remove Reference number" })).toBeTruthy();
  await user.selectOptions(select, "media");
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Change dataset" }));
  await waitFor(() => expect(select.value).toBe("media"));
  expect(screen.queryByRole("button", { name: "Remove Reference number" })).toBeNull();
});

it("changes the dataset without asking while the draft is still empty", async () => {
  const user = userEvent.setup();
  vi.mocked(apiClient.get).mockImplementation(async path => envelope(path === "/reports/datasets" ? [dataset, second] : saved));
  renderBuilder();
  await chooseDataset(user);
  await user.selectOptions(screen.getByRole("combobox", { name: "Dataset" }), "media");
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect((screen.getByRole("combobox", { name: "Dataset" }) as HTMLSelectElement).value).toBe("media");
});

it("refuses to save an empty name inline, without a request, and keeps what was entered", async () => {
  const user = userEvent.setup();
  renderBuilder();
  await chooseDataset(user);
  await addColumn(user, "referenceNumber");
  await user.click(screen.getByRole("button", { name: "Save report" }));
  expect(apiClient.post).not.toHaveBeenCalled();
  const name = screen.getByRole("textbox", { name: "Report name" });
  expect(screen.getByText("Enter a report name before saving.")).toBeTruthy();
  expect(name.getAttribute("aria-invalid")).toBe("true");
  expect(name.getAttribute("aria-describedby")).toBeTruthy();
  expect(document.activeElement).toBe(name);
  expect(screen.getByRole("button", { name: "Remove Reference number" })).toBeTruthy();
  vi.mocked(apiClient.post).mockResolvedValue(envelope(saved));
  await user.type(name, "Named");
  expect(screen.queryByText("Enter a report name before saving.")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Save report" }));
  expect(apiClient.post).toHaveBeenCalledExactlyOnceWith("/reports/saved", { name: "Named", spec }, { signal: expect.any(AbortSignal) });
});

it("previews a dirty saved report with the edited spec and updates one always-present count region", async () => {
  const user = userEvent.setup();
  const edited: ReportSpec = { ...spec, columns: ["referenceNumber", "status"] };
  vi.mocked(apiClient.post).mockResolvedValue(envelope({
    spec: edited, columns: [dataset.fields[0], dataset.fields[3]], rows: [["REF-1", "Approved"]], timeZoneId: "UTC"
  } satisfies ReportRun));
  renderSaved();
  await screen.findByRole("textbox", { name: "Report name" });
  const live = screen.getAllByRole("status").filter(node => node.getAttribute("aria-live") === "polite").pop();
  expect(live?.textContent).toBe("");
  await addColumn(user, "status");
  await user.click(screen.getByRole("button", { name: "Run preview" }));
  expect(apiClient.post).toHaveBeenCalledExactlyOnceWith("/reports/preview", edited, { signal: expect.any(AbortSignal) });
  await waitFor(() => expect(live?.textContent).toBe("Showing 1 rows"));
  expect(live?.isConnected).toBe(true);
});

it("offers no export buttons without Data.Export and never posts an export", async () => {
  const user = userEvent.setup();
  localStorage.setItem("microlims_permissions", JSON.stringify(["Reports.Build"]));
  renderBuilder();
  await chooseDataset(user);
  expect(screen.getByRole("button", { name: "Run preview" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Export / })).toBeNull();
  expect(apiClient.post).not.toHaveBeenCalled();
});
