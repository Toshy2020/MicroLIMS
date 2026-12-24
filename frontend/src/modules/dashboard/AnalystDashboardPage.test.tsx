import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { AuthProvider } from "../../contexts/AuthContext";
import { apiClient } from "../../services/apiClient";
import { DashboardLabProvider, makeDashboardLab } from "./DashboardLabContext";
import { DashboardService } from "./services/DashboardService";
import { myWorkService } from "../myWork/services/myWorkService";
import { AnalystDashboardPage } from "./AnalystDashboardPage";

vi.mock("../../services/apiClient", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn()
  }
}));

vi.mock("./services/DashboardService", () => ({
  DashboardService: {
    getIncubationOverview: vi.fn(),
    getAnalystMetrics: vi.fn()
  }
}));

vi.mock("../myWork/services/myWorkService", () => ({
  myWorkService: {
    get: vi.fn(),
    summary: vi.fn(),
    take: vi.fn(),
    release: vi.fn()
  }
}));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.setItem("microlims_token", "tok");
  localStorage.setItem("microlims_username", "analyst1");
  localStorage.setItem("microlims_full_name", "A. Analyst");
  localStorage.setItem("microlims_role", "Analyst");
  vi.mocked(apiClient.get).mockResolvedValue({
    data: {
      data: {
        readyToReadCount: 4,
        pendingTests: 5,
        incubatingCount: 2,
        completedToday: 3
      }
    }
  });
  vi.mocked(DashboardService.getIncubationOverview).mockResolvedValue([]);
  vi.mocked(DashboardService.getAnalystMetrics).mockResolvedValue({
    testsCompletedToday: 3,
    mediaLotsPreparedToday: 1,
    activeAssignedOrders: 5,
    onTimeReadingRate: 95,
    trailing7DayVolume: 12
  });
  vi.mocked(myWorkService.summary).mockResolvedValue({
    total: 7,
    overdue: 2,
    now: 3,
    complete: true
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("AnalystDashboardPage", () => {
  it("shows Open My Work (n) and keeps its KPI panels", async () => {
    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/dashboard"]}>
            <DashboardLabProvider value={makeDashboardLab("MICRO", [])}>
              <AnalystDashboardPage />
            </DashboardLabProvider>
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );

    await waitFor(() => {
      const link = screen.getByRole("link", { name: "Open My Work (7)" });
      expect(link.getAttribute("href")).toBe("/my-work");
    });

    // Keeps KPI panels
    expect(screen.getByText("Overdue")).toBeTruthy();
    expect(screen.getByText("Due now")).toBeTruthy();
    expect(screen.getByText("Ready to read")).toBeTruthy();
    expect(screen.getByText("Completed Today")).toBeTruthy();
    expect(screen.getByText("My Operational Performance")).toBeTruthy();
    expect(screen.getByText("Incubation & Observation")).toBeTruthy();

    // Legacy work/attention panels are gone
    expect(screen.queryByText("Today's Laboratory Work")).toBeNull();
    expect(screen.queryByText("Attention Required")).toBeNull();
  });

  it("shows error text in both metrics panels with no numbers when getAnalystMetrics fails", async () => {
    vi.mocked(DashboardService.getAnalystMetrics).mockRejectedValueOnce(new Error("503"));

    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/dashboard"]}>
            <DashboardLabProvider value={makeDashboardLab("MICRO", [])}>
              <AnalystDashboardPage />
            </DashboardLabProvider>
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );

    expect(await screen.findByText("Could not load completed-today counts.")).toBeTruthy();
    expect(await screen.findByText("Could not load performance metrics.")).toBeTruthy();
    expect(screen.queryByText("100%")).toBeNull();
    expect(screen.queryByText("Tests Completed")).toBeNull();
    expect(screen.queryByText("On-Time Reading Rate")).toBeNull();
  });

  it("shows No data for On-Time Reading Rate when the backend returns null", async () => {
    vi.mocked(DashboardService.getAnalystMetrics).mockResolvedValueOnce({
      testsCompletedToday: 0,
      mediaLotsPreparedToday: 0,
      activeAssignedOrders: 2,
      onTimeReadingRate: null,
      trailing7DayVolume: 0
    });

    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/dashboard"]}>
            <DashboardLabProvider value={makeDashboardLab("MICRO", [])}>
              <AnalystDashboardPage />
            </DashboardLabProvider>
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );

    const onTimeLabel = await screen.findByText("On-Time Reading Rate");
    const onTimeTile = onTimeLabel.closest(".MuiPaper-root") as HTMLElement;
    expect(await within(onTimeTile).findByText("No data")).toBeTruthy();
    expect(within(onTimeTile).queryByText("100%")).toBeNull();
  });

  it("treats a 200 null metrics response as a failed load, not loading", async () => {
    vi.mocked(DashboardService.getAnalystMetrics).mockResolvedValueOnce(null as never);

    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/dashboard"]}>
            <DashboardLabProvider value={makeDashboardLab("MICRO", [])}>
              <AnalystDashboardPage />
            </DashboardLabProvider>
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );

    expect(await screen.findByText("Could not load completed-today counts.")).toBeTruthy();
    expect(await screen.findByText("Could not load performance metrics.")).toBeTruthy();
  });

  it("ignores a late response from the previous laboratory when switching labs", async () => {
    let resolveMicro!: (value: {
      testsCompletedToday: number;
      mediaLotsPreparedToday: number;
      activeAssignedOrders: number;
      onTimeReadingRate: number | null;
      trailing7DayVolume: number;
    }) => void;
    let resolveFp!: (value: {
      testsCompletedToday: number;
      mediaLotsPreparedToday: number;
      activeAssignedOrders: number;
      onTimeReadingRate: number | null;
      trailing7DayVolume: number;
    }) => void;

    vi.mocked(DashboardService.getAnalystMetrics)
      .mockReturnValueOnce(new Promise((res) => { resolveMicro = res; }))
      .mockReturnValueOnce(new Promise((res) => { resolveFp = res; }));

    const { rerender } = render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/dashboard"]}>
            <DashboardLabProvider value={makeDashboardLab("MICRO", [])}>
              <AnalystDashboardPage />
            </DashboardLabProvider>
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );

    rerender(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/dashboard"]}>
            <DashboardLabProvider value={makeDashboardLab("FP", ["fp"])}>
              <AnalystDashboardPage />
            </DashboardLabProvider>
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );

    await act(async () => {
      resolveFp({
        testsCompletedToday: 14,
        mediaLotsPreparedToday: 0,
        activeAssignedOrders: 15,
        onTimeReadingRate: null,
        trailing7DayVolume: 16
      });
    });

    expect(await screen.findByText("14")).toBeTruthy();

    // Now the old MICRO request arrives AFTER FP has already rendered: it must be ignored completely
    await act(async () => {
      resolveMicro({
        testsCompletedToday: 999,
        mediaLotsPreparedToday: 88,
        activeAssignedOrders: 777,
        onTimeReadingRate: 12,
        trailing7DayVolume: 666
      });
    });

    expect(screen.getByText("14")).toBeTruthy();
    expect(screen.queryByText("999")).toBeNull();
    expect(screen.queryByText("777")).toBeNull();
  });

  it("shows error text in IncubationObservationPanel when getIncubationOverview fails", async () => {
    vi.mocked(DashboardService.getIncubationOverview).mockRejectedValueOnce(new Error("inc down"));

    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/dashboard"]}>
            <DashboardLabProvider value={makeDashboardLab("MICRO", [])}>
              <AnalystDashboardPage />
            </DashboardLabProvider>
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );

    expect(await screen.findByText("Could not load active incubations.")).toBeTruthy();
    expect(screen.queryByText("No active incubations running.")).toBeNull();
  });

  it("shows partial-failure notice when myWorkService.summary rejects", async () => {
    vi.mocked(myWorkService.summary).mockRejectedValueOnce(new Error("work down"));

    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/dashboard"]}>
            <DashboardLabProvider value={makeDashboardLab("MICRO", [])}>
              <AnalystDashboardPage />
            </DashboardLabProvider>
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );

    expect(
      await screen.findByText("Some panels could not be loaded, so figures on this page may be missing or out of date.")
    ).toBeTruthy();
  });

  it("shows partial-failure notice after a failed refresh of dashboard summary", async () => {
    const user = userEvent.setup();
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ data: { data: { readyToReadCount: 4, pendingTests: 5, incubatingCount: 2, completedToday: 3 } } })
      .mockRejectedValueOnce(new Error("summary refresh down"));

    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/dashboard"]}>
            <DashboardLabProvider value={makeDashboardLab("MICRO", [])}>
              <AnalystDashboardPage />
            </DashboardLabProvider>
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );

    expect(await screen.findByText("4")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Refresh" }));

    expect(
      await screen.findByText("Some panels could not be loaded, so figures on this page may be missing or out of date.")
    ).toBeTruthy();
  });

  it("clears the previous laboratory numbers immediately when switching labs", async () => {
    let resolveFp!: (value: {
      testsCompletedToday: number;
      mediaLotsPreparedToday: number;
      activeAssignedOrders: number;
      onTimeReadingRate: number | null;
      trailing7DayVolume: number;
    }) => void;
    const fpPending = new Promise<{
      testsCompletedToday: number;
      mediaLotsPreparedToday: number;
      activeAssignedOrders: number;
      onTimeReadingRate: number | null;
      trailing7DayVolume: number;
    }>((res) => {
      resolveFp = res;
    });

    vi.mocked(DashboardService.getAnalystMetrics)
      .mockResolvedValueOnce({
        testsCompletedToday: 88,
        mediaLotsPreparedToday: 11,
        activeAssignedOrders: 77,
        onTimeReadingRate: 95,
        trailing7DayVolume: 66
      })
      .mockReturnValueOnce(fpPending);

    const { rerender } = render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/dashboard"]}>
            <DashboardLabProvider value={makeDashboardLab("MICRO", [])}>
              <AnalystDashboardPage />
            </DashboardLabProvider>
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );

    expect(await screen.findByText("88")).toBeTruthy();
    expect(screen.getByText("77")).toBeTruthy();

    rerender(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/dashboard"]}>
            <DashboardLabProvider value={makeDashboardLab("FP", ["fp"])}>
              <AnalystDashboardPage />
            </DashboardLabProvider>
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );

    expect(screen.queryByText("88")).toBeNull();
    expect(screen.queryByText("77")).toBeNull();
    expect(screen.queryByText("66")).toBeNull();

    resolveFp({
      testsCompletedToday: 14,
      mediaLotsPreparedToday: 0,
      activeAssignedOrders: 15,
      onTimeReadingRate: null,
      trailing7DayVolume: 16
    });

    expect(await screen.findByText("14")).toBeTruthy();
    expect(screen.getByText("15")).toBeTruthy();
    expect(screen.queryByText("88")).toBeNull();
  });
});
