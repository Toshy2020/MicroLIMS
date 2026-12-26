import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError } from "axios";
import { ControlChartTab } from "./ControlChartTab";
import { ControlChartService } from "../../services/ControlChartService";
import { ReportingService } from "../../services/ReportingService";
import { startNewLabsSession } from "../../../../hooks/myLabsCache";
import * as fx from "../../reportsTestFixtures";
import { formatDateTimeWithTimeZone } from "../../../../utils/formatDate";
import { showReport, signInSectionHead } from "../../reportsTestRender";

vi.mock("../../services/ControlChartService", () => ({
  ControlChartService: { getChart: vi.fn(), getLimitReview: vi.fn(), applyLimits: vi.fn(), exportPoints: vi.fn(), exportReview: vi.fn() }
}));
vi.mock("../../services/ReportingService", () => ({
  ReportingService: { getFilterOptions: vi.fn(), getQualitativeEvents: vi.fn(), getResultById: vi.fn() }
}));
vi.mock("../../../../services/masterDataOptions", () => ({
  masterDataOptions: { getDepartments: vi.fn().mockResolvedValue([]) }
}));

beforeEach(() => {
  startNewLabsSession();
  signInSectionHead();
  fx.storeChartSession();
  vi.mocked(ReportingService.getFilterOptions).mockReset().mockResolvedValue({ testCodes: [], subjectNames: [], categories: [] } as never);
  vi.mocked(ReportingService.getResultById).mockReset().mockResolvedValue(fx.resultRecord as never);
  vi.mocked(ControlChartService.getChart).mockReset().mockResolvedValue(fx.chartResult());
});
afterEach(() => { cleanup(); sessionStorage.clear(); localStorage.clear(); });

const section = (name: RegExp) => screen.getByRole("button", { name });
const ready = () => screen.findByRole("heading", { level: 2, name: "Total aerobic count · Filling Room" });

describe("main settings first", () => {
  it("keeps the main settings visible and the others closed, each saying what is set", async () => {
    const user = userEvent.setup();
    showReport(<ControlChartTab />);
    await ready();
    for (const name of ["Sample category", "Test", "Chart type"]) {
      expect(screen.getByRole("combobox", { name })).toBeTruthy();
    }
    expect(screen.getByRole("checkbox", { name: /Approved results only/ })).toBeTruthy();

    const limits = section(/Limit calculation/);
    expect(limits.getAttribute("aria-expanded")).toBe("false");
    expect(limits.textContent).toContain("mean + 2 / 3");
    expect(section(/Flag rules/).textContent).toContain("Tests 1");
    expect(section(/Capability/).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("spinbutton", { name: "Action k" })).toBeNull();

    await user.click(limits);
    expect(limits.getAttribute("aria-expanded")).toBe("true");
    await user.clear(screen.getByRole("spinbutton", { name: "Action k" }));
    await user.type(screen.getByRole("spinbutton", { name: "Action k" }), "4");
    expect(limits.textContent).toContain("mean + 2 / 4");
    await user.click(limits);
    expect(limits.textContent).toContain("mean + 2 / 4");
  });

  it("opens the section holding a setting the server refuses", async () => {
    fx.storeChartSession({}, { actionK: 99 });
    vi.mocked(ControlChartService.getChart).mockRejectedValue(new AxiosError("bad", "400", undefined, undefined,
      { status: 400, statusText: "", headers: {}, config: {} as never, data: { message: "Action k is out of range." } }));
    showReport(<ControlChartTab />);
    expect(await screen.findByText(/Action k is out of range/)).toBeTruthy();
    expect(section(/Limit calculation/).getAttribute("aria-expanded")).toBe("true");
    expect(section(/Flag rules/).getAttribute("aria-expanded")).toBe("false");
  });
});

describe("every chart has a summary and a table", () => {
  it("names each plot, sums it up and tables the plotted values", async () => {
    const user = userEvent.setup();
    showReport(<ControlChartTab />);
    await ready();
    expect(screen.getByRole("img", { name: "Individuals (I) chart: Total aerobic count at Filling Room" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Moving range (MR) chart: Total aerobic count at Filling Room" })).toBeTruthy();
    expect(screen.getByText("2 results, 1 flagged point, 0 points outside limits")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download chart (PNG)" })).toBeTruthy();

    await user.click(screen.getAllByRole("button", { name: "Show table" })[0]);
    const table = screen.getByRole("table", { name: "Individuals (I) chart" });
    const row = within(table).getAllByRole("row")[2];
    
    expect(row.textContent).toContain(formatDateTimeWithTimeZone(fx.chartPoint(2).date));
    expect(within(row).getAllByRole("cell").map((c) => c.textContent).slice(-4)).toEqual(["1", "10", "20", "50"]);

    within(row).getByRole("button", { name: "EM-2" }).focus();
    await user.keyboard("{Enter}");
    expect(vi.mocked(ReportingService.getResultById).mock.calls[0][0]).toBe(2);
  });

  it("opens a flagged point from the keyboard", async () => {
    const user = userEvent.setup();
    showReport(<ControlChartTab />);
    await ready();
    const flagged = screen.getByRole("table", { name: /Flagged/ });
    within(flagged).getByRole("button", { name: "EM-2" }).focus();
    await user.keyboard("{Enter}");
    expect(ReportingService.getResultById).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["Capability histogram", "2 results in 1 ranges", ["0 – 5", "2", "1.8"]],
    ["Box plot by month", "1 month", ["2026-03", "2", "1", "1", "1.25", "1.5", "1.75", "2", "2", "—"]],
    ["Monthly summary", "1 month", ["2026-03", "2", "1.5", "1.5", "2", "10", "20"]]
  ])("tables what the %s plots", async (kind, summary, cells) => {
    const user = userEvent.setup();
    showReport(<ControlChartTab />);
    await ready();
    await user.click(screen.getByRole("combobox", { name: "Chart type" }));
    await user.click(screen.getByRole("option", { name: new RegExp(`^${kind}`) }));
    expect(screen.getByText(summary)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Show table" }));
    const table = screen.getByRole("table", { name: kind });
    const row = within(table).getAllByRole("row")[1];
    expect(Array.from(row.children).map((c) => c.textContent)).toEqual(cells);
  });

  it("pages a long table", async () => {
    const user = userEvent.setup();
    vi.mocked(ControlChartService.getChart).mockResolvedValue(
      fx.chartResult({ points: Array.from({ length: 30 }, (_, i) => fx.chartPoint(i + 1)) }));
    showReport(<ControlChartTab />);
    await ready();
    await user.click(screen.getAllByRole("button", { name: "Show table" })[0]);
    expect(within(screen.getByRole("table", { name: "Individuals (I) chart" })).getAllByRole("row")).toHaveLength(26);
    await user.click(screen.getByRole("button", { name: "Go to next page" }));
    expect(within(screen.getByRole("table", { name: "Individuals (I) chart" })).getAllByRole("row")).toHaveLength(6);
  });

  it("shows each unit once in limit review when limit text already includes the unit, and labels the select column Select", async () => {
    const user = userEvent.setup();
    const review = fx.reviewResult(12, 17);
    review.rows[0].limitTargets = [{
      ...fx.limitTarget,
      alertLimit: "10 CFU/Plate",
      actionLimit: "20 CFU/Plate",
      unit: "CFU/Plate"
    }];
    vi.mocked(ControlChartService.getLimitReview).mockResolvedValue(review);
    showReport(<ControlChartTab />);
    await ready();

    await user.click(screen.getByRole("tab", { name: /Limit review/ }));
    const table = await screen.findByRole("table", { name: /Limit review/ });
    expect(within(table).getByText("10 CFU/Plate")).toBeTruthy();
    expect(within(table).getByText("20 CFU/Plate")).toBeTruthy();
    expect(table.textContent).not.toMatch(/CFU\/Plate\s+CFU\/Plate/i);

    const headers = within(table).getAllByRole("columnheader").map((h) => h.textContent?.trim());
    expect(headers[0]).toBe("Select");
  });

  it("disables PNG download with a reason and hides the key when there are no points", async () => {
    vi.mocked(ControlChartService.getChart).mockResolvedValue(fx.chartResult({ points: [] }));
    showReport(<ControlChartTab />);
    await ready();
    const pngBtn = screen.getByRole("button", { name: "Download chart (PNG)" });
    expect(pngBtn.getAttribute("aria-disabled")).toBe("true");
    const describedBy = (pngBtn.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
    expect(describedBy).toContain("No numeric results to download");
    expect(document.querySelector('[data-chart-key="html"]')).toBeNull();
  });
});

describe("percentile switch", () => {
  it("keeps the warning about few results next to the figures when the lines are off", async () => {
    const chart = fx.chartResult();
    chart.statistics.referencePercentiles = { p95: 33.5, p99: 38.5, resultCount: 40, p95NearMaximum: false, p99NearMaximum: true };
    vi.mocked(ControlChartService.getChart).mockResolvedValue(chart);
    const user = userEvent.setup();
    showReport(<ControlChartTab />);
    await ready();
    const warning = "Percentiles from only 40 results: P99 is close to the highest result";
    expect(screen.getAllByText(warning)).toHaveLength(2);
    await user.click(screen.getByRole("checkbox", { name: "Percentiles (P95, P99)" }));
    expect(screen.getAllByText(warning)).toHaveLength(1);
  });

  it("is on at first, and hides the lines, note and table columns when switched off", async () => {
    const chart = fx.chartResult();
    chart.statistics.referencePercentiles = { p95: 33.5, p99: 38.5, resultCount: 120, p95NearMaximum: false, p99NearMaximum: false };
    vi.mocked(ControlChartService.getChart).mockResolvedValue(chart);
    const user = userEvent.setup();
    showReport(<ControlChartTab />);
    await ready();

    const box = screen.getByRole<HTMLInputElement>("checkbox", { name: "Percentiles (P95, P99)" });
    expect(box.checked).toBe(true);
    expect(screen.getByText("Percentiles from 120 results")).toBeTruthy();
    expect(screen.getByText("33.5 / 38.5")).toBeTruthy();
    await user.click(screen.getAllByRole("button", { name: /show table/i })[0]);
    const table = () => within(screen.getAllByRole("table")[0]);
    expect(table().getByRole("columnheader", { name: "P95" })).toBeTruthy();
    expect(table().getAllByRole("cell", { name: "38.5" }).length).toBeGreaterThan(0);

    await user.click(box);
    expect(screen.queryByText("Percentiles from 120 results")).toBeNull();
    expect(table().queryByRole("columnheader", { name: "P95" })).toBeNull();
    // The figures themselves stay in the statistics.
    expect(screen.getByText("33.5 / 38.5")).toBeTruthy();
  });
});
