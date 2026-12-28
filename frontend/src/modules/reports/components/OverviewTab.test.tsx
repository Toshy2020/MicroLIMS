import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "@mui/material/styles";
import { AxiosError } from "axios";
import { getTheme } from "../../../theme";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { OverviewService } from "../services/OverviewService";
import type { OverviewDashboardData } from "../types/reportingTypes";
import { OverviewTab } from "./OverviewTab";
import { i18n } from "../../../i18n";
import { renderInArabic, resetLanguage } from "../../../i18n/testUtils";

vi.mock("../services/OverviewService", () => ({
  OverviewService: { getOverviewData: vi.fn() }
}));
afterEach(cleanup);

const dummyData: OverviewDashboardData = {
  totalTests: { title: "Total Tests", value: 10, caption: { key: "liveRecords" } },
  approvedResults: { title: "Approved", value: 5, caption: { key: "approved", approved: 5, total: 10 } },
  pendingReview: { title: "Pending Review", value: 2, caption: { key: "reviewQueue" } },
  pendingApproval: { title: "Pending Approval", value: 3, caption: { key: "awaitingRelease" } },
  outOfSpec: { title: "OOS", value: 0, caption: { key: "qualitySignal" }, variant: "default" },
  alertActionLevel: { title: "Alert/Action", value: 0, caption: { key: "exceeded" }, variant: "default" },
  categoryDistribution: [],
  testDistribution: [],
  locationDistribution: [],
  recentResults: []
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("OverviewTab", () => {
  it("shows the KPI cards in Arabic with Latin digits and the counts kept in order", async () => {
    vi.mocked(OverviewService.getOverviewData).mockResolvedValue({
      ...dummyData,
      totalTests: { ...dummyData.totalTests, value: "2", caption: { key: "liveRecords" } },
      approvedResults: { ...dummyData.approvedResults, value: "2", caption: { key: "approved", approved: 2, total: 2 } },
      pendingReview: { ...dummyData.pendingReview, caption: { key: "reviewQueue" } },
      outOfSpec: { ...dummyData.outOfSpec, caption: { key: "qualitySignal" } }
    });
    await renderInArabic(<OverviewTab onNavigateTab={vi.fn()} />, ["common", "reports"]);

    try {
      expect(await screen.findByText("إجمالي الاختبارات")).toBeTruthy();
      expect(screen.getByText("النتائج المعتمدة")).toBeTruthy();
      expect(screen.getAllByText("خارج المواصفات").length).toBeGreaterThan(0);
      expect(screen.getByText("سجلات قاعدة البيانات الحية")).toBeTruthy();
      const caption = screen.getByText((_, el) => el?.tagName === "P" && el.textContent === "2 من 2 معتمدة");
      expect(caption.querySelectorAll("bdi[dir='ltr']").length).toBe(2);
      expect(document.body.textContent).not.toMatch(/[٠-٩]/);
    } finally {
      await resetLanguage();
    }
  });

  it("shows KpiStrip skeleton placeholders on first load without numbers or charts", () => {
    const pending = deferred<OverviewDashboardData>();
    vi.mocked(OverviewService.getOverviewData).mockReturnValue(pending.promise);

    const { container } = render(
      <PinnedLightTheme>
        <OverviewTab onNavigateTab={vi.fn()} />
      </PinnedLightTheme>
    );

    expect(container.querySelectorAll(".MuiSkeleton-root")).toHaveLength(6);
    expect(screen.getByRole("status").textContent).toBeTruthy();
    expect(screen.queryByText("Results by Category")).toBeNull();
    expect(screen.queryByText("Total Tests")).toBeNull();
  });

  it("shows only LoadErrorAlert with Retry on failed load and recovers on Retry", async () => {
    const user = userEvent.setup();
    vi.mocked(OverviewService.getOverviewData)
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(dummyData);

    render(
      <PinnedLightTheme>
        <OverviewTab onNavigateTab={vi.fn()} />
      </PinnedLightTheme>
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Could not load the reports overview");
    expect(screen.queryByText("Total Tests")).toBeNull();
    expect(screen.queryByText("Results by Category")).toBeNull();

    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Total Tests")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("clears old range numbers immediately on date change, aborts the old request, and ignores a late answer", async () => {
    const first = deferred<OverviewDashboardData>();
    const second = deferred<OverviewDashboardData>();
    const signals: (AbortSignal | undefined)[] = [];

    vi.mocked(OverviewService.getOverviewData).mockImplementation((_f, _t, signal) => {
      signals.push(signal);
      return signals.length === 1 ? first.promise : second.promise;
    });

    const { rerender, container } = render(
      <PinnedLightTheme>
        <OverviewTab fromDate="2026-01-01" toDate="2026-01-31" onNavigateTab={vi.fn()} />
      </PinnedLightTheme>
    );

    await act(async () => {
      first.resolve({
        ...dummyData,
        totalTests: { ...dummyData.totalTests, value: "99" }
      });
    });
    expect(await screen.findByText("99")).toBeTruthy();

    // Switch range: old number disappears and skeleton appears immediately; old signal is aborted
    rerender(
      <PinnedLightTheme>
        <OverviewTab fromDate="2026-02-01" toDate="2026-02-28" onNavigateTab={vi.fn()} />
      </PinnedLightTheme>
    );
    expect(signals[0]?.aborted).toBe(true);
    expect(screen.queryByText("99")).toBeNull();
    expect(container.querySelectorAll(".MuiSkeleton-root")).toHaveLength(6);

    // Late range-change test with two overlapping pending requests
    const oldReq = deferred<OverviewDashboardData>();
    const newReq = deferred<OverviewDashboardData>();
    vi.mocked(OverviewService.getOverviewData).mockReset();
    vi.mocked(OverviewService.getOverviewData)
      .mockReturnValueOnce(oldReq.promise)
      .mockReturnValueOnce(newReq.promise);

    rerender(
      <PinnedLightTheme>
        <OverviewTab fromDate="2026-03-01" toDate="2026-03-31" onNavigateTab={vi.fn()} />
      </PinnedLightTheme>
    );
    rerender(
      <PinnedLightTheme>
        <OverviewTab fromDate="2026-04-01" toDate="2026-04-30" onNavigateTab={vi.fn()} />
      </PinnedLightTheme>
    );

    await act(async () => {
      oldReq.resolve({ ...dummyData, totalTests: { ...dummyData.totalTests, value: "777" } });
    });
    expect(screen.queryByText("777")).toBeNull();
    expect(container.querySelectorAll(".MuiSkeleton-root")).toHaveLength(6);

    await act(async () => {
      newReq.resolve({ ...dummyData, totalTests: { ...dummyData.totalTests, value: "12" } });
    });
    expect(await screen.findByText("12")).toBeTruthy();
    expect(screen.queryByText("777")).toBeNull();
  });

  it("keeps shown data without refetching when the theme changes", async () => {
    const user = userEvent.setup();
    vi.mocked(OverviewService.getOverviewData).mockReset()
      .mockResolvedValueOnce({ ...dummyData, totalTests: { ...dummyData.totalTests, value: "55" } });

    function Harness() {
      const [mode, setMode] = useState<"light" | "dark">("light");
      return (
        <ThemeProvider theme={getTheme(mode)}>
          <button type="button" onClick={() => setMode("dark")}>Switch theme</button>
          <OverviewTab fromDate="2026-01-01" toDate="2026-01-31" onNavigateTab={vi.fn()} />
        </ThemeProvider>
      );
    }

    render(<Harness />);
    expect(await screen.findByText("55")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Switch theme" }));
    expect(screen.getByText("55")).toBeTruthy();
    expect(OverviewService.getOverviewData).toHaveBeenCalledTimes(1);
  });

  it("alarms the Out of Spec tile only when the count is not zero, and shows each number once", async () => {
    vi.mocked(OverviewService.getOverviewData).mockReset().mockResolvedValueOnce({
      ...dummyData,
      outOfSpec: { ...dummyData.outOfSpec, value: 0, variant: "default" }
    });

    const theme = getTheme("light");
    const { rerender } = render(
      <ThemeProvider theme={theme}>
        <OverviewTab fromDate="2026-01-01" toDate="2026-01-31" onNavigateTab={vi.fn()} />
      </ThemeProvider>
    );

    const zeroTile = (await screen.findByText("Out of Spec")).closest(".MuiPaper-root") as HTMLElement;
    expect(getComputedStyle(zeroTile).borderInlineStartWidth).not.toBe("4px");

    vi.mocked(OverviewService.getOverviewData).mockResolvedValueOnce({
      ...dummyData,
      outOfSpec: { ...dummyData.outOfSpec, value: 2, variant: "error" }
    });

    rerender(
      <ThemeProvider theme={theme}>
        <OverviewTab fromDate="2026-02-01" toDate="2026-02-28" onNavigateTab={vi.fn()} />
      </ThemeProvider>
    );

    await screen.findAllByText("2");
    const nonZeroTile = screen.getByText("Out of Spec").closest(".MuiPaper-root") as HTMLElement;
    expect(getComputedStyle(nonZeroTile).borderInlineStartWidth).toBe("4px");
  });

  it("shows fallback LoadErrorAlert when the server responds with an empty message string", async () => {
    const emptyMsgErr = new AxiosError(
      "",
      "ERR_BAD_RESPONSE",
      undefined,
      undefined,
      { status: 500, statusText: "Error", headers: {}, config: {} as never, data: { message: "" } }
    );
    vi.mocked(OverviewService.getOverviewData).mockRejectedValueOnce(emptyMsgErr);

    render(
      <PinnedLightTheme>
        <OverviewTab onNavigateTab={vi.fn()} />
      </PinnedLightTheme>
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Could not load the reports overview. Please try again.");
    expect(screen.queryByText("Total Tests")).toBeNull();
  });

  it("does not refetch when the language changes", async () => {
    vi.mocked(OverviewService.getOverviewData).mockResolvedValue(dummyData);

    render(
      <PinnedLightTheme>
        <OverviewTab fromDate="2026-01-01" toDate="2026-01-31" onNavigateTab={vi.fn()} />
      </PinnedLightTheme>
    );

    expect(await screen.findByText("Total Tests")).toBeTruthy();
    const callsBefore = vi.mocked(OverviewService.getOverviewData).mock.calls.length;

    await act(async () => {
      await i18n.changeLanguage("ar");
    });

    try {
      expect(vi.mocked(OverviewService.getOverviewData).mock.calls.length).toBe(callsBefore);
    } finally {
      await resetLanguage();
    }
  });

  it("moves focus to the page h1 after Retry recovers", async () => {
    const user = userEvent.setup();
    vi.mocked(OverviewService.getOverviewData)
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(dummyData);

    render(
      <PinnedLightTheme>
        <h1>Reports</h1>
        <OverviewTab onNavigateTab={vi.fn()} />
      </PinnedLightTheme>
    );

    const alert = await screen.findByRole("alert");
    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("Total Tests")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Reports" }));
  });
});
