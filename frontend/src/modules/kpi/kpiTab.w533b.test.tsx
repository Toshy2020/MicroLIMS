import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement, ReactNode } from "react";
import { AuthProvider } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { ReportingService } from "../reports/services/ReportingService";
import { kpiDashboardService } from "./services/kpiDashboardService";
import { kpiWorkloadService } from "./services/kpiWorkloadService";
import { workflowProfileService } from "./services/workflowProfileService";
import { changeDateField } from "../../components/DateField.testUtils";
import { dashboard, entry, point, workload, workloadRow } from "./kpiFixtures";
import { KpiPerformanceTab } from "./components/KpiPerformanceTab";
import { KpiSection } from "./components/KpiSection";
import { KpiTile } from "./components/KpiTile";
import { KpiRecordsDrawer } from "./components/KpiRecordsDrawer";
import { DefinitionsDrawer } from "./components/DefinitionsDrawer";
import { ProfileHistoryDrawer } from "./components/ProfileHistoryDrawer";
import { WorkflowProfilesDialog } from "./components/WorkflowProfilesDialog";
import { WorkflowProfilesPanel } from "./components/WorkflowProfilesPanel";
import type { KpiDefinitions, KpiRecordPage } from "./types/kpiTypes";
import type { WorkflowProfileOverview, WorkflowProfileVersion } from "./types/workflowProfileTypes";

vi.mock("./services/kpiDashboardService", () => ({ kpiDashboardService: { dashboard: vi.fn(), records: vi.fn(), definitions: vi.fn() } }));
vi.mock("./services/kpiWorkloadService", () => ({ kpiWorkloadService: { workload: vi.fn(), workloadTests: vi.fn() } }));
vi.mock("./services/workflowProfileService", () => ({
  workflowProfileService: { list: vi.fn(), overview: vi.fn(), coverage: vi.fn(), create: vi.fn(), signDraft: vi.fn() }
}));
vi.mock("./services/kpiReportService", () => ({ exportKpiPdf: vi.fn() }));
vi.mock("../reports/services/ReportingService", () => ({ ReportingService: { getFilterOptions: vi.fn() } }));
// recharts measures 0x0 in jsdom; the props the chart is drawn with are recorded instead.
const chart = vi.hoisted(() => ({ lineChart: null as Record<string, unknown> | null, line: null as Record<string, unknown> | null }));
vi.mock("recharts", async () => {
  const { createElement, Fragment } = await import("react");
  const Pass = ({ children }: { children?: unknown }) => createElement(Fragment, null, children as never);
  const Nil = () => null;
  const LineChart = (props: Record<string, unknown>) => { chart.lineChart = props; return createElement(Fragment, null, props.children as never); };
  const Line = (props: Record<string, unknown>) => { chart.line = props; return null; };
  return { ResponsiveContainer: Pass, LineChart, Line, XAxis: Nil, YAxis: Nil, Tooltip: Nil, CartesianGrid: Nil };
});

const Providers = ({ children }: { children: ReactNode }) => <AuthProvider><PinnedLightTheme>{children}</PinnedLightTheme></AuthProvider>;
const show = (ui: ReactElement) => render(ui, { wrapper: Providers });
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
const fail = (message: string) => ({ response: { data: { message } } });

const rate = entry({ key: "retest-rate", name: "Retest rate", unit: "%", group: "Quality", order: 4 }, {
  series: [point("2026-08", 0.04, { n: 25 }), point("2026-09", 0.0512, { n: 39 })]
});
const stages = entry({ key: "stage-tat", name: "Stage turnaround", group: "Flow", order: 20 }, {
  value: null, series: [point("Testing", 2.1, { secondary: 4, n: 12 }), point("Review", null, { secondary: null, n: 0 })]
});

const version = (over: Partial<WorkflowProfileVersion> = {}): WorkflowProfileVersion => ({
  id: 1, workflowType: "CountTest", testCode: null, testName: null, workUnits: 1, targetAnalystDays: 7,
  effectiveFrom: "2026-01-01", status: "Effective", reasonForChange: "Baseline", electronicSignatureId: 5,
  createdByUserId: 2, createdByName: "Jane Head", createdAt: "2026-01-01T00:00:00Z", signedAt: "2026-01-01T22:30:00Z", signedByName: "Sam Signer", signatureMeaningText: "Master data changed",
  version: 1, ...over
});

const overview: WorkflowProfileOverview = {
  types: [{
    workflowType: "CountTest", effectiveWorkUnits: 1, effectiveTargetAnalystDays: 7, lastEffectiveFrom: "2026-01-01",
    lastChangeAt: "2026-01-01T09:00:00Z", lastChangeByName: "Jane Head", coverage: "Partial", draftCount: 1,
    tests: [{ testCode: "TAMC", testName: "Count", effectiveWorkUnits: 4, effectiveTargetAnalystDays: 7, hasOverride: true, coverage: "Configured" }]
  }]
};

const recordsPage = (controlNumber: string): KpiRecordPage => ({
  key: "sample-tat", page: 1, pageSize: 50, total: 1,
  items: [{ sampleId: 1, testOrderId: 1, controlNumber, testCode: "TAMC", category: "Water", analystName: "Amy", eventAt: null, value: 1, unit: "days", inclusion: "Numerator", note: null }]
});

const definitions = (name: string): KpiDefinitions => ({
  kpis: [{ key: "sample-tat", name, unit: "days", direction: "LowerIsBetter", group: "Headline", order: 1, definition: "d", clockEvents: "c", population: "p", source: "s" }],
  profilesInForce: []
});

beforeEach(() => {
  localStorage.setItem("microlims_role", "SectionHead");
  localStorage.setItem("microlims_full_name", "Sam Head");
  localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.KPI_CONFIGURE_PROFILES]));
  vi.mocked(kpiDashboardService.dashboard).mockReset().mockResolvedValue(dashboard([entry(), rate]));
  vi.mocked(kpiDashboardService.records).mockReset();
  vi.mocked(kpiDashboardService.definitions).mockReset().mockResolvedValue({ kpis: [], profilesInForce: [] });
  vi.mocked(kpiWorkloadService.workload).mockReset().mockResolvedValue(workload([workloadRow()]));
  vi.mocked(workflowProfileService.list).mockReset().mockResolvedValue([version()]);
  vi.mocked(workflowProfileService.overview).mockReset().mockResolvedValue(overview);
  vi.mocked(workflowProfileService.coverage).mockReset().mockResolvedValue({ typesWithoutUnits: [], typesWithoutTarget: [], testsNeedingConfiguration: [] });
  vi.mocked(ReportingService.getFilterOptions).mockReset().mockResolvedValue({ categories: [], testCodes: [], subjectNames: [], units: [] } as never);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllEnvs(); localStorage.clear(); });

describe("charts have a summary, a name and a table", () => {
  it("trend: latest month and value, number of months, straight line, table with label, value and n", async () => {
    const user = userEvent.setup();
    show(<KpiSection title="Quality" entries={[rate]} onOpenRecords={vi.fn()} />);
    expect(screen.getByText("Latest month 2026-09: 5.1%. 2 months in the chart.")).toBeTruthy();
    const plot = screen.getByRole("img", { name: "Retest rate: trend by month" });
    expect(plot.querySelector("[tabindex]")).toBeNull();
    expect(plot.closest("[aria-hidden]")).toBeNull();
    expect(chart.lineChart?.accessibilityLayer).toBe(false);
    expect(chart.line?.type).toBe("linear");
    const button = screen.getByRole("button", { name: "Show table" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    await user.click(button);
    const table = screen.getByRole("table", { name: "Retest rate: plotted values" });
    expect(within(table).getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Month", "Value", "n"]);
    expect(within(table).getAllByRole("row").slice(1).map((r) => r.textContent)).toEqual(["2026-084.0%25", "2026-095.1%39"]);
  });

  it("trend: a missing latest value is a dash, not zero", () => {
    const gap = entry({ key: "oos-rate", name: "OOS rate", unit: "%" }, { series: [point("2026-08", 0.04), point("2026-09", null)] });
    show(<KpiSection title="Quality" entries={[gap]} onOpenRecords={vi.fn()} />);
    expect(screen.getByText("Latest month 2026-09: —. 2 months in the chart.")).toBeTruthy();
  });

  it("stage bars: summary with the unit, named image and a median, P90, n table", async () => {
    const user = userEvent.setup();
    show(<KpiSection title="Flow" entries={[stages]} onOpenRecords={vi.fn()} />);
    expect(screen.getByText("2 stages: median and 90th percentile, in days.")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Stage turnaround: median and P90 by stage" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Show table" }));
    const table = screen.getByRole("table", { name: "Stage turnaround: plotted values" });
    expect(within(table).getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Stage", "Median", "P90", "n"]);
    expect(within(table).getAllByRole("row").slice(1).map((r) => r.textContent)).toEqual(["Testing2.1 days4.0 days12", "Review——0"]);
  });
});

describe("who signed, when and what it means (G36, G108)", () => {
  it("shows the signer apart from the creator, with date, time and zone (the same outside UTC) and the meaning", async () => {
    vi.stubEnv("TZ", "Pacific/Auckland");
    show(<ProfileHistoryDrawer open onClose={vi.fn()} workflowType="CountTest" testCode={null} />);
    const row = (await screen.findByText("Baseline")).closest("tr")!;
    const columns = screen.getAllByRole("columnheader").map((h) => h.textContent);
    const cell = (column: string) => within(row).getAllByRole("cell")[columns.indexOf(column)].textContent;
    expect(cell("Created by")).toBe("Jane Head");
    expect(cell("Signed by")).toBe("Sam Signer01 Jan 2026, 22:30 UTCMeaning: Master data changed");
  });

  it("an unsigned draft names no signer", async () => {
    vi.mocked(workflowProfileService.list).mockResolvedValue([version({ status: "Draft", signedAt: null, signedByName: null, signatureMeaningText: null })]);
    show(<ProfileHistoryDrawer open onClose={vi.fn()} workflowType="CountTest" testCode={null} />);
    expect(await screen.findByText("Not signed")).toBeTruthy();
    expect(screen.queryByText(/^Meaning:/)).toBeNull();
  });
});

describe("late answers", () => {
  it("history: an older scope's answer never replaces the newer one", async () => {
    const old = deferred<WorkflowProfileVersion[]>();
    vi.mocked(workflowProfileService.list).mockReturnValueOnce(old.promise).mockResolvedValue([version({ reasonForChange: "New answer" })]);
    const view = show(<ProfileHistoryDrawer open onClose={vi.fn()} workflowType="CountTest" testCode="TAMC" />);
    view.rerender(<ProfileHistoryDrawer open onClose={vi.fn()} workflowType="CountTest" testCode="TYMC" />);
    await screen.findByText("New answer");
    await act(async () => old.resolve([version({ reasonForChange: "Old answer" })]));
    expect(screen.queryByText("Old answer")).toBeNull();
    expect(screen.getByText("New answer")).toBeTruthy();
  });

  it("history: an older failure never replaces the newer answer", async () => {
    const old = deferred<WorkflowProfileVersion[]>();
    vi.mocked(workflowProfileService.list).mockReturnValueOnce(old.promise).mockResolvedValue([version({ reasonForChange: "New answer" })]);
    const view = show(<ProfileHistoryDrawer open onClose={vi.fn()} workflowType="CountTest" testCode="TAMC" />);
    view.rerender(<ProfileHistoryDrawer open onClose={vi.fn()} workflowType="CountTest" testCode="TYMC" />);
    await screen.findByText("New answer");
    await act(async () => old.reject(fail("Old failure")));
    expect(screen.queryByText("Old failure")).toBeNull();
  });

  it("dashboard and workload: an older period never replaces the newer one", async () => {
    const oldDash = deferred<ReturnType<typeof dashboard>>();
    const oldLoad = deferred<ReturnType<typeof workload>>();
    vi.mocked(kpiDashboardService.dashboard).mockReturnValueOnce(oldDash.promise).mockResolvedValue(dashboard([entry()]));
    vi.mocked(kpiWorkloadService.workload).mockReturnValueOnce(oldLoad.promise)
      .mockResolvedValue(workload([workloadRow({ fullName: "New Analyst" })]));
    show(<KpiPerformanceTab />);
    changeDateField("From", "01/01/2020");
    await screen.findByText("New Analyst");
    await act(async () => {
      oldDash.reject(fail("Old failure"));
      oldLoad.resolve(workload([workloadRow({ fullName: "Old Analyst" })]));
    });
    expect(screen.queryByText("Old failure")).toBeNull();
    expect(screen.queryByText("Old Analyst")).toBeNull();
    expect(screen.getByRole("button", { name: /^Sample TAT/ })).toBeTruthy();
  });

  it("definitions: an older period never replaces the newer one", async () => {
    const old = deferred<KpiDefinitions>();
    vi.mocked(kpiDashboardService.definitions).mockReturnValueOnce(old.promise).mockResolvedValue(definitions("New name"));
    const view = show(<DefinitionsDrawer open onClose={vi.fn()} from="2026-01-01" to="2026-01-31" />);
    view.rerender(<DefinitionsDrawer open onClose={vi.fn()} from="2026-02-01" to="2026-02-28" />);
    await screen.findByText("New name");
    await act(async () => old.resolve(definitions("Old name")));
    expect(screen.queryByText("Old name")).toBeNull();
  });

  it("records: an older figure's answer never replaces the newer one", async () => {
    const old = deferred<KpiRecordPage>();
    const view = show(<KpiRecordsDrawer title="Records" onClose={vi.fn()} load={() => old.promise} />);
    view.rerender(<KpiRecordsDrawer title="Records" onClose={vi.fn()} load={() => Promise.resolve(recordsPage("NEW-1"))} />);
    await screen.findByText("NEW-1");
    await act(async () => old.resolve(recordsPage("OLD-1")));
    expect(screen.queryByText("OLD-1")).toBeNull();
  });
});

describe("load errors can be retried", () => {
  it("workload", async () => {
    const user = userEvent.setup();
    vi.mocked(kpiWorkloadService.workload).mockRejectedValueOnce(fail("Workload refused")).mockResolvedValue(workload([workloadRow()]));
    show(<KpiPerformanceTab />);
    const alert = (await screen.findByText("Workload refused")).closest<HTMLElement>('[role="alert"]')!;
    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Amy Analyst")).toBeTruthy();
  });

  it("records", async () => {
    const user = userEvent.setup();
    const load = vi.fn().mockRejectedValueOnce(fail("Not now")).mockResolvedValue(recordsPage("FP-1"));
    show(<KpiRecordsDrawer title="Records" onClose={vi.fn()} load={load} />);
    await screen.findByText("Not now");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("FP-1")).toBeTruthy();
    expect(load).toHaveBeenLastCalledWith(1, 50);
  });

  it("definitions", async () => {
    const user = userEvent.setup();
    vi.mocked(kpiDashboardService.definitions).mockRejectedValueOnce(fail("Not now")).mockResolvedValue(definitions("Sample TAT"));
    show(<DefinitionsDrawer open onClose={vi.fn()} from="2026-01-01" to="2026-01-31" />);
    await screen.findByText("Not now");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("heading", { name: "Sample TAT" })).toBeTruthy();
  });

  it("history", async () => {
    const user = userEvent.setup();
    vi.mocked(workflowProfileService.list).mockRejectedValueOnce(fail("Not now")).mockResolvedValue([version()]);
    show(<ProfileHistoryDrawer open onClose={vi.fn()} workflowType="CountTest" testCode={null} />);
    await screen.findByText("Not now");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Baseline")).toBeTruthy();
  });

  it("profile overview", async () => {
    const user = userEvent.setup();
    vi.mocked(workflowProfileService.overview).mockRejectedValueOnce(fail("Not now")).mockResolvedValue(overview);
    show(<WorkflowProfilesPanel />);
    await screen.findByText("Not now");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Count Test")).toBeTruthy();
  });

  it("filter lists", async () => {
    const user = userEvent.setup();
    vi.mocked(ReportingService.getFilterOptions).mockRejectedValueOnce(new Error("down"))
      .mockResolvedValue({ categories: [], testCodes: [{ testCode: "TAMC" }], subjectNames: [], units: [] } as never);
    show(<KpiPerformanceTab />);
    const alert = (await screen.findByText(/test lists could not be loaded/)).closest<HTMLElement>('[role="alert"]')!;
    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByText(/test lists could not be loaded/)).toBeNull());
    await user.click(screen.getByRole("combobox", { name: "Test" }));
    expect(screen.getByRole("option", { name: "TAMC" })).toBeTruthy();
  });
});

describe("names, wide tables, badges and headings", () => {
  it("a tile is named by its visible text, label first, and still says what it opens", () => {
    show(<KpiTile entry={entry({}, { gaps: [{ code: "x", message: "12 tests unweighted", count: 12 }] })} onOpenRecords={vi.fn()} />);
    const tile = screen.getByRole("button", { name: /^Sample TAT\s*4\.2 days\s*n = 31\s*12 tests unweighted\s*Show records$/ });
    expect(tile.getAttribute("aria-label")).toBeNull();
  });

  it("panel and analyst buttons start their name with the visible text", async () => {
    show(<KpiSection title="Quality" entries={[rate]} onOpenRecords={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Records for Retest rate" })).toBeTruthy();
    cleanup();
    show(<KpiPerformanceTab />);
    expect(await screen.findByRole("button", { name: "Amy Analyst: show tests" })).toBeTruthy();
  });

  it("workload scrolls in a named box the keyboard can reach, with badges instead of chips", async () => {
    vi.mocked(kpiWorkloadService.workload).mockResolvedValue(workload([workloadRow({ forwardLoadOverCapacity: true, unweightedTests: 2 })]));
    show(<KpiPerformanceTab />);
    const box = await screen.findByRole("region", { name: "Workload table" });
    expect(box.getAttribute("tabindex")).toBe("0");
    expect(within(box).getByText("Over capacity").closest("[data-status-tone]")).toBeTruthy();
    expect(within(box).getByText("2 delivered tests unweighted").closest("[data-status-tone]")).toBeTruthy();
    expect(document.querySelector(".MuiChip-root")).toBeNull();
  });

  it("profile rows say whether they are open, scroll in a box and use status badges", async () => {
    const user = userEvent.setup();
    show(<WorkflowProfilesPanel />);
    const expand = await screen.findByRole("button", { name: "Show tests for Count Test" });
    expect(expand.getAttribute("aria-expanded")).toBe("false");
    await user.click(expand);
    expect(expand.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("region", { name: "Workflow profiles table" }).getAttribute("tabindex")).toBe("0");
    expect(screen.getByText("Partial").closest("[data-status-tone]")?.getAttribute("data-status-tone")).toBe("inconclusive");
    expect(document.querySelector(".MuiChip-root")).toBeNull();
    expect(screen.getAllByRole("columnheader").every((h) => h.textContent !== "")).toBe(true);
  });

  it("history opens in front of the profiles dialog it is opened from", async () => {
    const user = userEvent.setup();
    show(<WorkflowProfilesDialog open onClose={() => undefined} />);
    await user.click((await screen.findAllByRole("button", { name: /history/i }))[0]);
    const layer = (el: HTMLElement) => Number(getComputedStyle(el.closest<HTMLElement>(".MuiModal-root")!).zIndex);
    const history = await screen.findByRole("heading", { name: /^History/ });
    const profiles = screen.getByText("Workflow Profiles");
    expect(layer(history)).toBeGreaterThanOrEqual(layer(profiles));
    // Same layer: the later one in the page is in front.
    expect(profiles.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("history uses status badges and a named table", async () => {
    vi.mocked(workflowProfileService.list).mockResolvedValue([version({ status: "Draft", signedAt: null, signedByName: null, signatureMeaningText: null })]);
    show(<ProfileHistoryDrawer open onClose={vi.fn()} workflowType="CountTest" testCode={null} />);
    const table = await screen.findByRole("table", { name: "History: Count Test default" });
    expect(within(table).getByText("Draft").closest("[data-status-tone]")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "History: Count Test default" })).toBeTruthy();
  });

  it("definition field labels are not under 12 px", async () => {
    vi.mocked(kpiDashboardService.definitions).mockResolvedValue(definitions("Sample TAT"));
    show(<DefinitionsDrawer open onClose={vi.fn()} from="2026-01-01" to="2026-01-31" />);
    expect(getComputedStyle(await screen.findByText("Population")).fontSize).toBe("12px");
  });
});
