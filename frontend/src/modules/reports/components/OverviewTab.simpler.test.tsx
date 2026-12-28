import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OverviewTab } from "./OverviewTab";
import { ReportingService } from "../services/ReportingService";
import { overviewDto } from "../reportsTestFixtures";
import { showReport } from "../reportsTestRender";

vi.mock("../services/ReportingService", () => ({ ReportingService: { getOverview: vi.fn() } }));
afterEach(cleanup);

async function show(dto = overviewDto, onNavigateTab = vi.fn()) {
  vi.mocked(ReportingService.getOverview).mockResolvedValue(dto);
  showReport(<OverviewTab onNavigateTab={onNavigateTab} />);
  await screen.findByRole("heading", { level: 2, name: "Recent Results" });
  return onNavigateTab;
}

describe("simpler overview", () => {
  it("shows the six tiles once and none of the removed panels", async () => {
    await show();
    expect(screen.getAllByText("Pending Review")).toHaveLength(1);
    expect(screen.getAllByText("Out of Spec")).toHaveLength(1);
    for (const gone of ["Quality Signals", "Quick Actions", "Live Database Data", /Operational Metrics/]) {
      expect(screen.queryByText(gone)).toBeNull();
    }
    expect(screen.getByText(/Source: MicroLIMS/)).toBeTruthy();
  });

  it("gives each chart a summary, a name and a table with the server's values in the server's order", async () => {
    const user = userEvent.setup();
    await show();
    for (const name of ["Results by Category", "Results by Test", "Results by Location / Point"]) {
      expect(screen.getByRole("heading", { level: 2, name })).toBeTruthy();
      expect(screen.getByRole("img", { name: `Bar chart: ${name}` })).toBeTruthy();
    }
    expect(screen.getByText("Largest: Water, 18 results")).toBeTruthy();
    // Full names, never shortened.
    expect(screen.getByText("Total Aerobic Microbial Count of purified water")).toBeTruthy();

    const toggle = screen.getAllByRole("button", { name: "Show table" })[0];
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await user.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.textContent).toBe("Hide table");
    const table = screen.getByRole("table", { name: "Results by Category" });
    expect(document.getElementById(toggle.getAttribute("aria-controls") as string)?.contains(table)).toBe(true);
    expect(within(table).getAllByRole("row").slice(1).map((r) => r.textContent)).toEqual(["Water1860%", "Environmental Monitor1240%"]);
  });

  it("opens the record search from a button in each recent row and never names a missing person Analyst", async () => {
    const user = userEvent.setup();
    const onNavigateTab = await show();
    expect(screen.getByText("Not recorded")).toBeTruthy();
    expect(screen.queryByText("Analyst")).toBeNull();
    screen.getByRole("button", { name: "Open WT-2026-001 in Record Search" }).focus();
    await user.keyboard("{Enter}");
    expect(onNavigateTab).toHaveBeenCalledWith(1);
  });

  it("states an empty result for all three charts", async () => {
    await show({ ...overviewDto, categoryDistribution: [], testDistribution: [], locationDistribution: [], recentResults: [] });
    expect(screen.getAllByText("No matching records found")).toHaveLength(4);
    expect(screen.queryByRole("img")).toBeNull();
  });
});
