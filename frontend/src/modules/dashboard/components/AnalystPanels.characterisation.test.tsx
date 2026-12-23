import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ThemeProvider } from "@mui/material/styles";
import { getTheme } from "../../../theme";
import { DashboardLabProvider, makeDashboardLab } from "../DashboardLabContext";
import type { AnalystMetrics } from "../types/dashboard";
import { AnalystPerformancePanel } from "./AnalystPerformancePanel";
import { CompletedTodayPanel } from "./CompletedTodayPanel";

afterEach(cleanup);

const METRICS: AnalystMetrics = {
  testsCompletedToday: 6,
  mediaLotsPreparedToday: 3,
  activeAssignedOrders: 9,
  onTimeReadingRate: 94,
  trailing7DayVolume: 28
};

describe("AnalystPerformancePanel characterization", () => {
  it("renders all 3 tiles in order for Microbiology", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <DashboardLabProvider value={makeDashboardLab("MICRO")}>
          <AnalystPerformancePanel metrics={METRICS} />
        </DashboardLabProvider>
      </ThemeProvider>
    );

    const labels = [
      "On-Time Reading Rate",
      "7-Day Completed Volume",
      "Active Assigned Orders"
    ];
    const elements = labels.map((label) => screen.getByText(label));
    for (let i = 1; i < elements.length; i += 1) {
      expect(elements[i - 1].compareDocumentPosition(elements[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(screen.getByText("94%")).toBeTruthy();
    expect(screen.getByText("28")).toBeTruthy();
    expect(screen.getByText("9")).toBeTruthy();
  });

  it("omits On-Time Reading Rate for Physicochemical", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <DashboardLabProvider value={makeDashboardLab("FP")}>
          <AnalystPerformancePanel metrics={METRICS} />
        </DashboardLabProvider>
      </ThemeProvider>
    );

    expect(screen.queryByText("On-Time Reading Rate")).toBeNull();
    expect(screen.getByText("7-Day Completed Volume")).toBeTruthy();
    expect(screen.getByText("Active Assigned Orders")).toBeTruthy();
  });

  it("currently falls back to 100% and 0 when metrics is null", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <DashboardLabProvider value={makeDashboardLab("MICRO")}>
          <AnalystPerformancePanel metrics={null} />
        </DashboardLabProvider>
      </ThemeProvider>
    );

    expect(screen.getByText("100%")).toBeTruthy();
    expect(screen.getAllByText("0")).toHaveLength(2);
  });
});

describe("CompletedTodayPanel characterization", () => {
  it("renders both tiles in order for Microbiology", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <DashboardLabProvider value={makeDashboardLab("MICRO")}>
          <CompletedTodayPanel metrics={METRICS} />
        </DashboardLabProvider>
      </ThemeProvider>
    );

    const testsLabel = screen.getByText("Tests Completed");
    const mediaLabel = screen.getByText("Media Lots Prepared");
    expect(testsLabel.compareDocumentPosition(mediaLabel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("6")).toBeTruthy();
    expect(screen.getByText("3")).toBeTruthy();
  });

  it("omits Media Lots Prepared for Physicochemical", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <DashboardLabProvider value={makeDashboardLab("FP")}>
          <CompletedTodayPanel metrics={METRICS} />
        </DashboardLabProvider>
      </ThemeProvider>
    );

    expect(screen.getByText("Tests Completed")).toBeTruthy();
    expect(screen.queryByText("Media Lots Prepared")).toBeNull();
  });

  it("currently falls back to 0 when metrics is null", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <DashboardLabProvider value={makeDashboardLab("MICRO")}>
          <CompletedTodayPanel metrics={null} />
        </DashboardLabProvider>
      </ThemeProvider>
    );

    expect(screen.getAllByText("0")).toHaveLength(2);
  });
});
