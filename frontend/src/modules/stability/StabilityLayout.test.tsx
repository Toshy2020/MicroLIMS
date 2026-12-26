import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, RouterProvider } from "react-router-dom";
import { AuthProvider } from "../../contexts/AuthContext";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { stabilityService } from "../../services/stabilityService";
import type { Inventory, ProtocolDetail, ReportedValue, ResultCell, ResultGrid } from "../../services/stabilityService";
import { ProtocolEditorPage } from "./ProtocolEditorPage";
import { ProtocolPage } from "./ProtocolPage";
import { ResultsGrid } from "./ResultsGrid";
import { findProblems } from "./studyPlacements";
import { detail, pull, refusal, renderStability, storage } from "./testFixtures";

const approved: ProtocolDetail = {
  ...detail,
  protocol: { ...detail.protocol, status: "Approved" },
  batches: [4, 5].map(id => ({ id, batchNumber: `LOT-0${id}`, mfgDate: null, expDate: null, batchSize: null, packagingDescription: null })),
  conditions: [{ id: 3, storageConditionId: 8, conditionLabel: storage.name, pack: "Blister", orientation: null, unitsPerPullSpare: 1 }],
  timePoints: [{ id: 6, studyConditionId: 3, months: 3, windowDaysBefore: 1, windowDaysAfter: 1, unitsRequired: 2,
    isRemoved: false }]
};
const entry = (batchId: number, extra: Partial<Inventory> = {}): Inventory => ({
  placementId: batchId, version: 1, batchId, studyConditionId: 3, placementDate: "2036-06-01", unitsPlaced: 6, unitsPulled: 0,
  unitsMoved: 0, unitsLeft: 6, unitsNeeded: 0, shortfall: 0, chambers: [], signatures: [],
  pulls: [{ ...pull, id: batchId * 10, placementId: batchId }], ...extra
});
const secondMissed = entry(5, { pulls: [{ ...pull, id: 50, status: "Missed", canPullNow: false, deviationRecordId: 44 }] });

beforeEach(() => {
  vi.spyOn(stabilityService, "inventory").mockResolvedValue([entry(4), secondMissed]);
  vi.spyOn(stabilityService, "conditions").mockResolvedValue([storage]);
  vi.spyOn(stabilityService, "results").mockResolvedValue([]);
});
afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

async function assignChamber(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Assign chamber" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Assign chamber" }));
  await user.selectOptions(dialog.getByRole("combobox", { name: "Chamber" }), String(detail.chambers[0].id));
  await user.selectOptions(dialog.getByRole("combobox", { name: "Storage condition" }), "8");
  await user.click(dialog.getByRole("button", { name: "Assign chamber" }));
}

it("keeps the study on screen with actions blocked while it reloads, and until a failed reload is retried", async () => {
  const user = userEvent.setup();
  let fail!: (reason: unknown) => void;
  const read = vi.spyOn(stabilityService, "detail").mockResolvedValueOnce(approved)
    .mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }))
    .mockResolvedValue(approved);
  vi.spyOn(stabilityService, "assign").mockResolvedValue({ equipmentId: 24, storageConditionId: 8 } as Awaited<ReturnType<typeof stabilityService.assign>>);
  renderStability(<ProtocolPage />, ["Stability.Manage", "Stability.Approve"]);
  await assignChamber(user);

  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText(/Refreshing the records/u)).toBeTruthy();
  expect(screen.getByRole("heading", { level: 1, name: "STB-2036-042 · Lots in storage" })).toBeTruthy();
  expect(screen.queryByRole("status", { name: "Loading stability records" })).toBeNull();
  expect(screen.getByRole("button", { name: "Assign chamber" })).toHaveProperty("disabled", true);
  expect(screen.getByRole("button", { name: "Discontinue" })).toHaveProperty("disabled", true);

  fail(refusal("Service unavailable."));
  expect((await screen.findByText(/Service unavailable\./u)).closest("[role=alert]")).not.toBeNull();
  expect(screen.getByRole("button", { name: "Assign chamber" })).toHaveProperty("disabled", true);
  await user.click(screen.getByRole("button", { name: "Retry" }));
  await vi.waitFor(() => expect(screen.getByRole("button", { name: "Assign chamber" })).toHaveProperty("disabled", false));
  expect(screen.queryByText(/Service unavailable\./u)).toBeNull();
  expect(read).toHaveBeenCalledTimes(3);
});

it("never shows the earlier study while another study is loading", async () => {
  const user = userEvent.setup();
  vi.spyOn(stabilityService, "detail").mockImplementation(id =>
    id === 42 ? Promise.resolve(approved) : new Promise(() => undefined));
  renderStability(<><Link to="/stability/studies/43">Other study</Link><ProtocolPage /></>, ["Stability.View"]);
  await screen.findByRole("heading", { level: 1, name: "STB-2036-042 · Lots in storage" });
  await user.click(screen.getByRole("link", { name: "Other study" }));
  expect(await screen.findByRole("status", { name: "Loading stability records" })).toBeTruthy();
  expect(screen.queryByText(/STB-2036-042/u)).toBeNull();
});

it("opens the section named in the address, and a listed problem opens its batch and condition", async () => {
  const user = userEvent.setup();
  vi.spyOn(stabilityService, "detail").mockResolvedValue(approved);
  renderStability(<ProtocolPage />, ["Stability.View"], 12, "/stability/studies/42?tab=design");
  expect((await screen.findByRole("tab", { name: "Study design" })).getAttribute("aria-selected")).toBe("true");
  expect(screen.queryByRole("combobox", { name: "Batch" })).toBeNull();

  await user.click(await screen.findByRole("button", { name: "Missed pull: LOT-05, 25 C / 60% RH / Blister, month 3 · Open pulls" }));
  expect(screen.getByRole("tab", { name: "Pulls" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("combobox", { name: "Batch" })).toHaveProperty("value", "5");
  expect(screen.getByRole("link", { name: "Open deviation" })).toBeTruthy();

  await user.selectOptions(screen.getByRole("combobox", { name: "Batch" }), "4");
  expect(screen.queryByRole("link", { name: "Open deviation" })).toBeNull();
});

const value = (limitText: string): ReportedValue =>
  ({ parameter: null, value: "99", unit: "%", limitText, numericValue: 99, resultStatus: null });
function grid(limits: string[]): ResultGrid {
  const columns = limits.map((_limit, i) => ({ timePointId: i + 1, months: i * 3, pullId: null, pullStatus: null }));
  const cells: ResultCell[] = columns.map(({ months: _months, ...column }, i) => ({
    ...column, sampleId: null, limitSetId: null, resultStatus: null, oosId: null, oosNumber: null,
    oosConclusion: null, oosUnderInvestigation: false, reportableRetestSignature: null, values: [value(limits[i])]
  }));
  return { batch: "LOT-01", batchId: 1, condition: "25/60", studyConditionId: 2, columns,
    rows: [{ testCode: "ASSAY", testName: "Assay", cells }] };
}

it("keeps the limits in the cells when the unit, or an empty parameter name, differs between time points", () => {
  const changed = (limits: string[], first: Partial<ReportedValue>, second: Partial<ReportedValue>) => {
    const result = grid(limits);
    const [a, b] = result.rows[0].cells;
    a.values = [{ ...a.values[0], ...first }];
    b.values = [{ ...b.values[0], ...second }];
    return result;
  };
  const same = renderStability(<ResultsGrid grids={[changed(["95-105", "95-105"], { unit: "%" }, { unit: "mg" })]} />);
  expect(screen.getAllByText("Limit: 95-105").map(limit => limit.closest("td")?.textContent?.includes("99"))).toEqual([true, true]);
  same.unmount();
  renderStability(<ResultsGrid grids={[changed(["95-105", "475-525"], { parameter: "" }, { parameter: null })]} />);
  for (const limit of ["Limit: 95-105", "Limit: 475-525"]) {
    expect(screen.getByText(limit).closest("td")?.textContent).toContain("99");
  }
});

it("writes a limit once only when every time point has it", () => {
  const same = renderStability(<ResultsGrid grids={[grid(["95-105", "95-105"])]} />);
  expect(screen.getAllByText("Limit: 95-105")).toHaveLength(1);
  same.unmount();
  renderStability(<ResultsGrid grids={[grid(["95-105", "95-105", "90-110"])]} />);
  expect(screen.getAllByText("Limit: 95-105")).toHaveLength(2);
  expect(screen.getAllByText("Limit: 90-110")).toHaveLength(1);
});

function renderEditor() {
  localStorage.setItem("microlims_permissions", JSON.stringify(["Stability.Manage"]));
  localStorage.setItem("microlims_user_id", "12");
  const router = createMemoryRouter([
    { path: "/stability/studies/:id/edit", element: <ProtocolEditorPage /> },
    { path: "*", element: <h1>Protocol view</h1> }
  ], { initialEntries: ["/stability/studies/42/edit"] });
  render(<PinnedLightTheme><AuthProvider><RouterProvider router={router} /></AuthProvider></PinnedLightTheme>);
}
const drafted: ProtocolDetail = {
  ...approved, protocol: detail.protocol, batches: [], tests: [{ timePointId: 6, testCode: "ASSAY" }] as ProtocolDetail["tests"]
};

it("copies a time point, and asks before leaving a changed draft but not an unchanged or saved one", async () => {
  const user = userEvent.setup();
  vi.spyOn(stabilityService, "detail").mockResolvedValue(drafted);
  const save = vi.spyOn(stabilityService, "saveDraft").mockResolvedValue(detail.protocol);
  renderEditor();
  await user.click(await screen.findByRole("button", { name: "Copy, Condition 1, time point 1" }));
  const copiedMonths = screen.getByRole("spinbutton", { name: "Months, Condition 1, time point 2" });
  expect(copiedMonths).toHaveProperty("value", "3");
  expect(document.activeElement).toBe(copiedMonths);
  await user.clear(copiedMonths);
  await user.type(copiedMonths, "6");

  await user.click(screen.getByRole("link", { name: "Back to protocol" }));
  const question = within(await screen.findByRole("alertdialog"));
  await user.click(question.getByRole("button", { name: "Cancel" }));
  expect(await screen.findByRole("spinbutton", { name: "Months, Condition 1, time point 2" })).toHaveProperty("value", "6");

  await user.click(screen.getByRole("button", { name: "Save draft" }));
  expect(await screen.findByRole("heading", { name: "Protocol view" })).toBeTruthy();
  expect(screen.queryByRole("alertdialog")).toBeNull();
  const point = { windowDaysBefore: 1, windowDaysAfter: 1, unitsRequired: 2, testCodes: ["ASSAY"] };
  expect(save.mock.calls[0][2].conditions[0].timePoints).toStrictEqual([{ months: 3, ...point }, { months: 6, ...point }]);
});

it("leaves an unchanged draft without a question", async () => {
  const user = userEvent.setup();
  vi.spyOn(stabilityService, "detail").mockResolvedValue(drafted);
  renderEditor();
  await user.click(await screen.findByRole("link", { name: "Back to protocol" }));
  expect(await screen.findByRole("heading", { name: "Protocol view" })).toBeTruthy();
});

it("returns focus to the button that opened the window once the records are fresh again", async () => {
  const user = userEvent.setup();
  vi.spyOn(stabilityService, "detail").mockResolvedValueOnce(approved)
    .mockImplementation(() => new Promise(resolve => setTimeout(() => resolve(approved), 600)));
  vi.spyOn(stabilityService, "assign").mockResolvedValue({ equipmentId: 24, storageConditionId: 8 } as Awaited<ReturnType<typeof stabilityService.assign>>);
  renderStability(<ProtocolPage />, ["Stability.Manage"]);
  await assignChamber(user);
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Assign chamber" })), { timeout: 3000 });
});

it("says so when the results on screen could not be refreshed after a change, until a retry succeeds", async () => {
  const user = userEvent.setup();
  vi.spyOn(stabilityService, "detail").mockResolvedValue(approved);
  vi.spyOn(stabilityService, "results").mockResolvedValueOnce([{ ...grid(["95-105"]), batchId: 4, studyConditionId: 3 }])
    .mockRejectedValueOnce(refusal("Results are unavailable."))
    .mockResolvedValue([{ ...grid(["95-105"]), batchId: 4, studyConditionId: 3 }]);
  vi.spyOn(stabilityService, "assign").mockResolvedValue({ equipmentId: 24, storageConditionId: 8 } as Awaited<ReturnType<typeof stabilityService.assign>>);
  renderStability(<ProtocolPage />, ["Stability.Manage"]);
  await assignChamber(user);
  await user.click(await screen.findByRole("tab", { name: "Results and trends" }));
  expect((await screen.findByText(/Results are unavailable\./u)).closest("[role=alert]")).not.toBeNull();
  expect(screen.getByText("Limit: 95-105")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Retry" }));
  await vi.waitFor(() => expect(screen.queryByText(/Results are unavailable\./u)).toBeNull());
});

it("lists failed results and late deviations of the batches that are not on screen", async () => {
  const user = userEvent.setup();
  const late = entry(5, { pulls: [{ ...pull, id: 50, status: "Pulled", canPullNow: false, replacedLate: true, deviationRecordId: 55 }] });
  vi.spyOn(stabilityService, "inventory").mockResolvedValue([entry(4), late]);
  const failed = { ...grid(["95-105"]), batch: "LOT-05", batchId: 5, studyConditionId: 3 };
  failed.columns[0] = { ...failed.columns[0], timePointId: 6 };
  failed.rows[0].cells[0] = { ...failed.rows[0].cells[0], timePointId: 6, resultStatus: "OutOfSpecification", oosNumber: "OOS-1", oosId: 14 };
  vi.spyOn(stabilityService, "results").mockResolvedValue([failed]);
  vi.spyOn(stabilityService, "detail").mockResolvedValue(approved);
  renderStability(<ProtocolPage />, ["Stability.View"]);
  await user.click(await screen.findByRole("button", { name: /^Deviation recorded: LOT-05, .*month 3 · Open pulls$/u }));
  expect(screen.getByRole("link", { name: "Open deviation" }).getAttribute("href")).toBe("/quality/55");
  await user.click(screen.getByRole("button", { name: /^Out of specification, Assay: LOT-05, .*month 3 · Open results$/u }));
  expect(screen.getByRole("tab", { name: "Results and trends" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("link", { name: "OOS-1" })).toBeTruthy();
});

it("says that results are being refreshed while the earlier ones are on screen", async () => {
  const user = userEvent.setup();
  vi.spyOn(stabilityService, "detail").mockResolvedValue(approved);
  vi.spyOn(stabilityService, "results").mockResolvedValueOnce([{ ...grid(["95-105"]), batchId: 4, studyConditionId: 3 }])
    .mockImplementation(() => new Promise(() => undefined));
  vi.spyOn(stabilityService, "assign").mockResolvedValue({ equipmentId: 24, storageConditionId: 8 } as Awaited<ReturnType<typeof stabilityService.assign>>);
  renderStability(<ProtocolPage />, ["Stability.Manage"]);
  await assignChamber(user);
  await user.click(await screen.findByRole("tab", { name: "Results and trends" }));
  expect(await screen.findByText("Refreshing. The values shown may be out of date.")).toBeTruthy();
  expect(screen.getByText("Limit: 95-105")).toBeTruthy();
});

it("still shows a trend when the results grid cannot be loaded", async () => {
  const user = userEvent.setup();
  vi.spyOn(stabilityService, "detail").mockResolvedValue({ ...approved, tests: [{ timePointId: 6, testCode: "ASSAY" }] as ProtocolDetail["tests"] });
  vi.spyOn(stabilityService, "results").mockRejectedValue(refusal("Results are unavailable."));
  vi.spyOn(stabilityService, "trend").mockResolvedValue({ limits: [], points: [
    { batch: "LOT-04", condition: "25/60", months: 3, limitSetId: 4, parameter: null, unit: "%", value: 99 }] });
  renderStability(<ProtocolPage />, ["Stability.View"], 12, "/stability/studies/42?tab=results");
  await user.selectOptions(await screen.findByRole("combobox", { name: "Trend test" }), "ASSAY");
  expect(await screen.findByRole("img", { name: /^Trend chart/u })).toBeTruthy();
  expect(screen.getByText(/Results are unavailable\./u)).toBeTruthy();
});

it("lists every result status that is not a pass, and no passed one", () => {
  const listed = (resultStatus: string | null) => {
    const result = grid(["95-105"]);
    result.rows[0].cells[0].resultStatus = resultStatus;
    return findProblems([], [result]).map(problem => problem.status);
  };
  for (const status of ["OutOfSpecification", "ActionLimitExceeded", "AlertLimitExceeded", "RequiresReview", "PendingConfirmation",
    "NextStageRequired", "Inconclusive", "LimitsNotConfigured", "Detected", "RetestPending", "SomethingNew"]) {
    expect(listed(status)).toEqual([status]);
  }
  for (const status of ["WithinLimits", "Absent", "NotDetected", "Voided", null]) expect(listed(status)).toEqual([]);
});

it("shows the first six problems, failed results first, and the rest on request", async () => {
  const user = userEvent.setup();
  const many = grid(Array.from({ length: 8 }, () => "95-105"));
  many.rows[0].cells.forEach((cell, i) => { cell.resultStatus = i === 7 ? "OutOfSpecification" : "LimitsNotConfigured"; });
  vi.spyOn(stabilityService, "results").mockResolvedValue([{ ...many, batchId: 4, studyConditionId: 3 }]);
  vi.spyOn(stabilityService, "detail").mockResolvedValue(approved);
  renderStability(<ProtocolPage />, ["Stability.View"]);
  const list = within(await screen.findByRole("region", { name: "Problems in this study" }));
  const showAll = await list.findByRole("button", { name: "Show all 9 problems" });
  expect(list.getAllByRole("listitem")).toHaveLength(6);
  expect(list.getAllByRole("listitem")[0].textContent).toMatch(/^Out of specification/u);
  expect(list.getAllByRole("listitem")[1].textContent).toMatch(/^Missed pull/u);
  await user.click(showAll);
  expect(list.getAllByRole("listitem")).toHaveLength(9);
});
