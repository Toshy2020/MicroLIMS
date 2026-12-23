import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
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
    deltaPercent: 100,
    deltaDirection: "up",
    comparisonLabel: "live database records",
    caption: { key: "liveRecords" }
  },
  approvedResults: {
    title: "Approved Results",
    value: "30",
    deltaPercent: 71,
    deltaDirection: "up",
    comparisonLabel: "30 of 42 approved",
    caption: { key: "approved", approved: 30, total: 42 }
  },
  pendingReview: {
    title: "Pending Review",
    value: 7,
    deltaPercent: 100,
    deltaDirection: "up",
    comparisonLabel: "active in testing/review queue",
    caption: { key: "reviewQueue" }
  },
  pendingApproval: {
    title: "Pending Approval",
    value: 5,
    deltaPercent: 100,
    deltaDirection: "up",
    comparisonLabel: "awaiting section head release",
    caption: { key: "awaitingRelease" }
  },
  outOfSpec: {
    title: "Out of Spec",
    value: 2,
    deltaPercent: 2,
    deltaDirection: "up",
    comparisonLabel: "quality signal (independent of analyst)",
    caption: { key: "qualitySignal" },
    variant: "error",
    tooltip: "Laboratory Quality Metric: Evaluated independently of analyst performance"
  },
  alertActionLevel: {
    title: "Alert / Action Level",
    value: 3,
    deltaPercent: 3,
    deltaDirection: "up",
    comparisonLabel: "exceeded alert or action thresholds",
    caption: { key: "exceeded" },
    variant: "warning"
  },
  categoryDistribution: [],
  testDistribution: [],
  locationDistribution: [],
  recentResults: [],
  qualitySignals: { outOfSpecCount: 2, alertActionCount: 3, pendingReviewCount: 7, pendingApprovalCount: 5 }
};

describe("OverviewTab KPI cards characterization", () => {
  it("renders all 6 KPI cards in order with exact labels, values, delta percentages, and captions", async () => {
    vi.mocked(OverviewService.getOverviewData).mockResolvedValue(DATA);
    render(
      <ThemeProvider theme={getTheme("light")}>
        <OverviewTab onNavigateTab={vi.fn()} />
      </ThemeProvider>
    );

    expect(await screen.findByText("Total Tests")).toBeTruthy();

    const labels = [
      "Total Tests",
      "Approved Results",
      "Pending Review",
      "Pending Approval",
      "Out of Spec",
      "Alert / Action Level"
    ];
    const positions = labels.map((label) => screen.getAllByText(label)[0]);
    for (let i = 1; i < positions.length; i += 1) {
      expect(positions[i - 1].compareDocumentPosition(positions[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }

    expect(screen.getAllByText("42").length).toBeGreaterThan(0);
    expect(screen.getAllByText("30").length).toBeGreaterThan(0);
    expect(screen.getAllByText("7").length).toBeGreaterThan(0);
    expect(screen.getAllByText("5").length).toBeGreaterThan(0);
    expect(screen.getAllByText("2").length).toBeGreaterThan(0);
    expect(screen.getAllByText("3").length).toBeGreaterThan(0);

    expect(screen.getByText("live database records")).toBeTruthy();
    expect(screen.getByText((_, el) => el?.tagName === "P" && el.textContent === "30 of 42 approved")).toBeTruthy();
    expect(screen.getByText("active in testing/review queue")).toBeTruthy();
    expect(screen.getByText("awaiting section head release")).toBeTruthy();
    expect(screen.getByText("quality signal (independent of analyst)")).toBeTruthy();
    expect(screen.getByText("exceeded alert or action thresholds")).toBeTruthy();

    expect(screen.getAllByText("100%")).toHaveLength(3);
    expect(screen.getByText("71%")).toBeTruthy();
    expect(screen.getByText("2%")).toBeTruthy();
    expect(screen.getByText("3%")).toBeTruthy();
  });

  it("shows comparisonLabel fallback when caption is absent and shows translated tooltip for Out of Spec", async () => {
    const user = userEvent.setup();
    vi.mocked(OverviewService.getOverviewData).mockResolvedValue({
      ...DATA,
      totalTests: { ...DATA.totalTests, caption: undefined, comparisonLabel: "custom comparison note" }
    });
    render(
      <ThemeProvider theme={getTheme("light")}>
        <OverviewTab onNavigateTab={vi.fn()} />
      </ThemeProvider>
    );

    expect(await screen.findByText("custom comparison note")).toBeTruthy();
    const oosLabel = screen.getAllByText("Out of Spec")[0];
    await user.hover(oosLabel);
    expect(await screen.findByText("Laboratory Quality Metric: Evaluated independently of analyst performance")).toBeTruthy();
  });
});
