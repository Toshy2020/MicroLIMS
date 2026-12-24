import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "@mui/material/styles";
import { getTheme } from "../../../theme";
import { OverviewService } from "../services/OverviewService";
import type { OverviewDashboardData } from "../types/reportingTypes";
import { OverviewTab } from "./OverviewTab";

vi.mock("../services/OverviewService", () => ({
  OverviewService: { getOverviewData: vi.fn() }
}));

// Heavy chart library cannot measure in jsdom; tests assert on KPI card text and tooltips, never on SVG charts.
vi.mock("recharts", async () => {
  const { createElement, Fragment } = await import("react");
  const Pass = ({ children }: { children?: unknown }) => createElement(Fragment, null, children as never);
  const Nil = () => null;
  return {
    ResponsiveContainer: Pass,
    PieChart: Pass,
    Pie: Nil,
    Cell: Nil,
    BarChart: Pass,
    Bar: Nil,
    XAxis: Nil,
    YAxis: Nil,
    CartesianGrid: Nil,
    Tooltip: Nil,
    LabelList: Nil
  };
});

afterEach(cleanup);

const DATA: OverviewDashboardData = {
  totalTests: {
    title: "Total Tests",
    value: "42",
    caption: { key: "liveRecords" }
  },
  approvedResults: {
    title: "Approved Results",
    value: "30",
    caption: { key: "approved", approved: 30, total: 42 }
  },
  pendingReview: {
    title: "Pending Review",
    value: 7,
    caption: { key: "reviewQueue" }
  },
  pendingApproval: {
    title: "Pending Approval",
    value: 5,
    caption: { key: "awaitingRelease" }
  },
  outOfSpec: {
    title: "Out of Spec",
    value: 2,
    caption: { key: "qualitySignal" },
    variant: "error",
    tooltip: "Laboratory Quality Metric: Evaluated independently of analyst performance"
  },
  alertActionLevel: {
    title: "Alert / Action Level",
    value: 3,
    caption: { key: "exceeded" },
    variant: "warning"
  },
  categoryDistribution: [],
  testDistribution: [],
  locationDistribution: [],
  recentResults: [],
  qualitySignals: { outOfSpecCount: 2, alertActionCount: 3, pendingReviewCount: 7, pendingApprovalCount: 5 }
};

function tileOf(label: string): HTMLElement {
  const el = screen.getAllByText(label)[0].closest(".MuiPaper-root");
  if (!el) throw new Error(`Tile not found for label: ${label}`);
  return el as HTMLElement;
}

describe("OverviewTab KPI cards characterization", () => {
  it("renders all 6 KPI cards in order with scoped value and caption, without delta arrows or percentages", async () => {
    vi.mocked(OverviewService.getOverviewData).mockResolvedValue(DATA);
    render(
      <ThemeProvider theme={getTheme("light")}>
        <OverviewTab onNavigateTab={vi.fn()} />
      </ThemeProvider>
    );

    expect(await screen.findByText("Total Tests")).toBeTruthy();

    const expected = [
      { label: "Total Tests", value: "42", caption: "live database records" },
      { label: "Approved Results", value: "30", caption: "30 of 42 approved" },
      { label: "Pending Review", value: "7", caption: "active in testing/review queue" },
      { label: "Pending Approval", value: "5", caption: "awaiting section head release" },
      { label: "Out of Spec", value: "2", caption: "quality signal (independent of analyst)" },
      { label: "Alert / Action Level", value: "3", caption: "exceeded alert or action thresholds" }
    ];

    const tiles = expected.map((e) => tileOf(e.label));
    for (let i = 1; i < tiles.length; i += 1) {
      expect(tiles[i - 1].compareDocumentPosition(tiles[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }

    expected.forEach((e, idx) => {
      const scope = within(tiles[idx]);
      expect(scope.getByText(e.value, { selector: "p" })).toBeTruthy();
      expect(scope.queryByTestId("ArrowUpwardIcon")).toBeNull();
      expect(scope.queryByTestId("ArrowDownwardIcon")).toBeNull();
      expect(scope.queryByText(/%/)).toBeNull();
      expect(scope.getByText((_, el) => el?.tagName === "P" && el.textContent === e.caption)).toBeTruthy();
    });
  });

  it("shows comparisonLabel fallback, exposes static tooltip without mouse/tabIndex, and shows stripe for alarming string value", async () => {
    const user = userEvent.setup();
    vi.mocked(OverviewService.getOverviewData).mockResolvedValue({
      ...DATA,
      totalTests: { ...DATA.totalTests, caption: undefined, comparisonLabel: "custom comparison note" },
      outOfSpec: { ...DATA.outOfSpec, value: "2" }
    });
    render(
      <ThemeProvider theme={getTheme("light")}>
        <OverviewTab onNavigateTab={vi.fn()} />
      </ThemeProvider>
    );

    expect(await screen.findByText("custom comparison note")).toBeTruthy();
    const oosTile = tileOf("Out of Spec");
    expect(oosTile.getAttribute("tabindex")).toBeNull();
    expect(oosTile.textContent).toContain("Laboratory Quality Metric: Evaluated independently of analyst performance");
    expect(getComputedStyle(oosTile).borderInlineStartWidth).toBe("4px");

    await user.hover(within(oosTile).getByText("Out of Spec"));
    expect((await screen.findByRole("tooltip")).textContent).toBe("Laboratory Quality Metric: Evaluated independently of analyst performance");
  });
});
