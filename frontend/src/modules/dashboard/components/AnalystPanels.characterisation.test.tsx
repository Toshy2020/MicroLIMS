import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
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

function tileOf(label: string): HTMLElement {
  const tile = screen.getByText(label).closest(".MuiPaper-root");
  if (!tile) throw new Error(`Tile not found for label: ${label}`);
  return tile as HTMLElement;
}

describe("AnalystPerformancePanel characterization", () => {
  it("renders all 3 tiles in order with scoped values for Microbiology", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <DashboardLabProvider value={makeDashboardLab("MICRO")}>
          <AnalystPerformancePanel metrics={METRICS} />
        </DashboardLabProvider>
      </ThemeProvider>
    );

    const expected = [
      { label: "On-Time Reading Rate", value: "94%" },
      { label: "7-Day Completed Volume", value: "28" },
      { label: "Active Assigned Orders", value: "9" }
    ];
    const tiles = expected.map((e) => tileOf(e.label));
    for (let i = 1; i < tiles.length; i += 1) {
      expect(tiles[i - 1].compareDocumentPosition(tiles[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expected.forEach((e, idx) => {
      expect(within(tiles[idx]).getByText(e.value)).toBeTruthy();
    });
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
    expect(within(tileOf("7-Day Completed Volume")).getByText("28")).toBeTruthy();
    expect(within(tileOf("Active Assigned Orders")).getByText("9")).toBeTruthy();
  });

  it("currently falls back to 100% and 0 when metrics is null", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <DashboardLabProvider value={makeDashboardLab("MICRO")}>
          <AnalystPerformancePanel metrics={null} />
        </DashboardLabProvider>
      </ThemeProvider>
    );

    expect(within(tileOf("On-Time Reading Rate")).getByText("100%")).toBeTruthy();
    expect(within(tileOf("7-Day Completed Volume")).getByText("0")).toBeTruthy();
    expect(within(tileOf("Active Assigned Orders")).getByText("0")).toBeTruthy();
  });
});

describe("CompletedTodayPanel characterization", () => {
  it("renders both tiles in order with scoped values for Microbiology", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <DashboardLabProvider value={makeDashboardLab("MICRO")}>
          <CompletedTodayPanel metrics={METRICS} />
        </DashboardLabProvider>
      </ThemeProvider>
    );

    const testsTile = tileOf("Tests Completed");
    const mediaTile = tileOf("Media Lots Prepared");
    expect(testsTile.compareDocumentPosition(mediaTile) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(testsTile).getByText("6")).toBeTruthy();
    expect(within(mediaTile).getByText("3")).toBeTruthy();
  });

  it("omits Media Lots Prepared for Physicochemical", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <DashboardLabProvider value={makeDashboardLab("FP")}>
          <CompletedTodayPanel metrics={METRICS} />
        </DashboardLabProvider>
      </ThemeProvider>
    );

    expect(within(tileOf("Tests Completed")).getByText("6")).toBeTruthy();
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

    expect(within(tileOf("Tests Completed")).getByText("0")).toBeTruthy();
    expect(within(tileOf("Media Lots Prepared")).getByText("0")).toBeTruthy();
  });
});
