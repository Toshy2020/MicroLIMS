import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { ThemeProvider } from "@mui/material/styles";
import { getTheme } from "../../../theme";
import { DashboardLabProvider, makeDashboardLab } from "../DashboardLabContext";
import type { AnalystMetrics } from "../types/dashboard";
import { MemoryRouter } from "react-router-dom";
import { AnalystPerformancePanel } from "./AnalystPerformancePanel";
import { CompletedTodayPanel } from "./CompletedTodayPanel";
import { IncubationObservationPanel } from "./IncubationObservationPanel";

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

  it("renders blank placeholders when metrics is null (not loaded yet)", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <DashboardLabProvider value={makeDashboardLab("MICRO")}>
          <AnalystPerformancePanel metrics={null} />
        </DashboardLabProvider>
      </ThemeProvider>
    );

    for (const label of ["On-Time Reading Rate", "7-Day Completed Volume", "Active Assigned Orders"]) {
      const scope = within(tileOf(label));
      expect(scope.queryByText("100%")).toBeNull();
      expect(scope.queryByText("0")).toBeNull();
      expect(scope.queryByText("No data")).toBeNull();
      expect(tileOf(label).textContent).toContain("\u00A0");
    }
  });

  it("renders blank placeholders while loading", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <DashboardLabProvider value={makeDashboardLab("MICRO")}>
          <AnalystPerformancePanel metrics={METRICS} loading />
        </DashboardLabProvider>
      </ThemeProvider>
    );

    expect(screen.queryByText("94%")).toBeNull();
    expect(screen.queryByText("28")).toBeNull();
    expect(screen.queryByText("9")).toBeNull();
    expect(tileOf("On-Time Reading Rate").textContent).toContain("\u00A0");
  });

  it("renders error text with no numbers when the request failed", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <DashboardLabProvider value={makeDashboardLab("MICRO")}>
          <AnalystPerformancePanel metrics={null} error />
        </DashboardLabProvider>
      </ThemeProvider>
    );

    expect(screen.getByRole("alert").textContent).toContain("Could not load performance metrics.");
    expect(screen.queryByText("On-Time Reading Rate")).toBeNull();
    expect(screen.queryByText("100%")).toBeNull();
    expect(screen.queryByText("0")).toBeNull();
  });

  it("shows No data with text sizing when onTimeReadingRate is null", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <DashboardLabProvider value={makeDashboardLab("MICRO")}>
          <AnalystPerformancePanel metrics={{ ...METRICS, onTimeReadingRate: null }} />
        </DashboardLabProvider>
      </ThemeProvider>
    );

    const onTimeTile = tileOf("On-Time Reading Rate");
    const noDataEl = within(onTimeTile).getByText("No data");
    expect(getComputedStyle(noDataEl).fontSize).toBe("20px");
    expect(within(onTimeTile).queryByText("100%")).toBeNull();
    expect(within(tileOf("7-Day Completed Volume")).getByText("28")).toBeTruthy();
  });

  it("shows No data for undefined onTimeReadingRate (never undefined%)", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <DashboardLabProvider value={makeDashboardLab("MICRO")}>
          <AnalystPerformancePanel metrics={{ ...METRICS, onTimeReadingRate: undefined as never }} />
        </DashboardLabProvider>
      </ThemeProvider>
    );

    const onTimeTile = tileOf("On-Time Reading Rate");
    expect(within(onTimeTile).getByText("No data")).toBeTruthy();
    expect(within(onTimeTile).queryByText("undefined%")).toBeNull();
  });

  it("prioritizes loading over error and sets aria-busy while loading", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <DashboardLabProvider value={makeDashboardLab("MICRO")}>
          <AnalystPerformancePanel metrics={null} loading error />
        </DashboardLabProvider>
      </ThemeProvider>
    );

    const panel = screen.getByText("My Operational Performance").closest(".MuiPaper-root") as HTMLElement;
    expect(panel.getAttribute("aria-busy")).toBe("true");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(tileOf("On-Time Reading Rate").textContent).toContain("\u00A0");
  });

  it("keeps a real 0 as 0% and 0", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <DashboardLabProvider value={makeDashboardLab("MICRO")}>
          <AnalystPerformancePanel
            metrics={{
              testsCompletedToday: 0,
              mediaLotsPreparedToday: 0,
              activeAssignedOrders: 0,
              onTimeReadingRate: 0,
              trailing7DayVolume: 0
            }}
          />
        </DashboardLabProvider>
      </ThemeProvider>
    );

    expect(within(tileOf("On-Time Reading Rate")).getByText("0%")).toBeTruthy();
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

  it("renders blank placeholders when metrics is null (not loaded yet)", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <DashboardLabProvider value={makeDashboardLab("MICRO")}>
          <CompletedTodayPanel metrics={null} />
        </DashboardLabProvider>
      </ThemeProvider>
    );

    for (const label of ["Tests Completed", "Media Lots Prepared"]) {
      expect(within(tileOf(label)).queryByText("0")).toBeNull();
      expect(tileOf(label).textContent).toContain("\u00A0");
    }
  });

  it("renders blank placeholders while loading", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <DashboardLabProvider value={makeDashboardLab("MICRO")}>
          <CompletedTodayPanel metrics={METRICS} loading />
        </DashboardLabProvider>
      </ThemeProvider>
    );

    expect(screen.queryByText("6")).toBeNull();
    expect(screen.queryByText("3")).toBeNull();
    expect(tileOf("Tests Completed").textContent).toContain("\u00A0");
  });

  it("renders error text with no numbers when the request failed", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <DashboardLabProvider value={makeDashboardLab("MICRO")}>
          <CompletedTodayPanel metrics={null} error />
        </DashboardLabProvider>
      </ThemeProvider>
    );

    expect(screen.getByRole("alert").textContent).toContain("Could not load completed-today counts.");
    expect(screen.queryByText("Tests Completed")).toBeNull();
    expect(screen.queryByText("0")).toBeNull();
  });

  it("prioritizes loading over error and sets aria-busy while loading", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <DashboardLabProvider value={makeDashboardLab("MICRO")}>
          <CompletedTodayPanel metrics={null} loading error />
        </DashboardLabProvider>
      </ThemeProvider>
    );

    const panel = screen.getByText("Completed Today").closest(".MuiPaper-root") as HTMLElement;
    expect(panel.getAttribute("aria-busy")).toBe("true");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(tileOf("Tests Completed").textContent).toContain("\u00A0");
  });

  it("keeps a real 0 as 0", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <DashboardLabProvider value={makeDashboardLab("MICRO")}>
          <CompletedTodayPanel metrics={{ ...METRICS, testsCompletedToday: 0, mediaLotsPreparedToday: 0 }} />
        </DashboardLabProvider>
      </ThemeProvider>
    );

    expect(within(tileOf("Tests Completed")).getByText("0")).toBeTruthy();
    expect(within(tileOf("Media Lots Prepared")).getByText("0")).toBeTruthy();
  });
});

describe("IncubationObservationPanel states", () => {
  it("shows skeletons and aria-busy while loading, never the empty message", () => {
    const { container } = render(
      <ThemeProvider theme={getTheme("light")}>
        <MemoryRouter>
          <DashboardLabProvider value={makeDashboardLab("MICRO")}>
            <IncubationObservationPanel rows={[]} loading />
          </DashboardLabProvider>
        </MemoryRouter>
      </ThemeProvider>
    );

    const panel = screen.getByText("Incubation & Observation").closest(".MuiPaper-root") as HTMLElement;
    expect(panel.getAttribute("aria-busy")).toBe("true");
    expect(container.querySelectorAll(".MuiSkeleton-root").length).toBeGreaterThan(0);
    expect(screen.queryByText("No active incubations running.")).toBeNull();
  });

  it("shows error text on failure, never the empty message", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <MemoryRouter>
          <DashboardLabProvider value={makeDashboardLab("MICRO")}>
            <IncubationObservationPanel rows={null} error />
          </DashboardLabProvider>
        </MemoryRouter>
      </ThemeProvider>
    );

    expect(screen.getByRole("alert").textContent).toContain("Could not load active incubations.");
    expect(screen.queryByText("No active incubations running.")).toBeNull();
  });

  it("shows No active incubations running only on a real empty result", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <MemoryRouter>
          <DashboardLabProvider value={makeDashboardLab("MICRO")}>
            <IncubationObservationPanel rows={[]} loading={false} error={false} />
          </DashboardLabProvider>
        </MemoryRouter>
      </ThemeProvider>
    );

    expect(screen.getByText("No active incubations running.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
