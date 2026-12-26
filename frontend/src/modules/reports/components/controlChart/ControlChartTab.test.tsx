import { toast } from "sonner";
import userEvent from "@testing-library/user-event";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import { DEFAULT_SETTINGS } from "../../types/controlChartTypes";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderInArabic, resetLanguage } from "../../../../i18n/testUtils";
import { ControlChartTab, presetControlChart } from "./ControlChartTab";
import { ControlChartService } from "../../services/ControlChartService";
import { ReportingService } from "../../services/ReportingService";

vi.mock("../../../../contexts/AuthContext", () => ({
  useHasPermission: () => true,
  useAuth: () => ({ fullName: "Head One", username: "head", role: "SectionHead" }),
  useOptionalAuth: () => null
}));
vi.mock("../../services/ReportingService", () => ({
  ReportingService: {
    getFilterOptions: vi.fn().mockResolvedValue({ testCodes: [], subjectNames: [], categories: [] }),
    getQualitativeEvents: vi.fn().mockResolvedValue({ testCode: "TEST", testDisplayName: "Test", events: [] })
  }
}));
// Never resolves: the test is about which criteria are requested, not the chart drawn.
vi.mock("../../services/ControlChartService", () => ({
  ControlChartService: { getChart: vi.fn(() => new Promise(() => {})), getLimitReview: vi.fn(() => new Promise(() => {})), exportPoints: vi.fn(), exportReview: vi.fn() }
}));

afterEach(async () => {
  cleanup();
  vi.clearAllMocks();
  sessionStorage.clear();
  await resetLanguage();
});

const stored = () => JSON.parse(sessionStorage.getItem("microlims.controlCharts.session") ?? "{}");

describe("ControlChartTab session state", () => {
  it("reopens on the criteria kept for the session, and Reset clears them", async () => {
    presetControlChart({ category: "FinishedProduct", testCode: "TAMC", subjectName: "Osteocare Liquid" });
    const { rerender } = render(<ControlChartTab />);

    await waitFor(() => expect(ControlChartService.getChart).toHaveBeenCalledWith(
      expect.objectContaining({ category: "FinishedProduct", testCode: "TAMC", subjectName: "Osteocare Liquid" }),
      expect.anything()
    ));

    // A re-render with unchanged criteria must not fetch again (it used to loop).
    rerender(<ControlChartTab />);
    await new Promise((r) => setTimeout(r, 600));
    expect(ControlChartService.getChart).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: /Reset/ }));

    await waitFor(() => expect(stored().criteria).toMatchObject({ category: "", testCode: "", subjectName: "" }));
    expect(screen.getByText("Choose a sample category and a test to analyse.")).toBeTruthy();
  });

  it("renders Arabic criteria and tabs when language is Arabic", async () => {
    await renderInArabic(<ControlChartTab />, ["common", "reports"]);

    expect(document.documentElement.dir).toBe("rtl");
    expect(screen.getByText("معايير التحليل")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "خريطة ضبط والقدرة" })).toBeTruthy();
    expect(screen.getByText("اختر فئة العينة والاختبار للتحليل.")).toBeTruthy();
  });
});

it("requests the points and review CSVs using the displayed queries", async () => {
  const user = userEvent.setup();
  presetControlChart({ category: "FinishedProduct", testCode: "TEST", subjectName: "Room A" });
  vi.mocked(ControlChartService.getChart).mockResolvedValueOnce({
    testCode: "TEST", testDisplayName: "Test", subjectName: "Room A", unit: "U", settings: DEFAULT_SETTINGS,
    capabilityBasis: "SpecLimit", imputedPointCount: 0,
    currentLimits: { alert: null, action: null, specLower: null, specUpper: null },
    statistics: { count: 1, mean: 1, median: 1, min: 1, max: 1, standardDeviation: null,
      sigmaWithin: null, sigmaUsed: null, movingRangeMean: null, movingRangeUcl: null, movingRangeLcl: null,
      belowMinimumPoints: true, limits: { alertUpper: null, actionUpper: null, alertLower: null, actionLower: null },
      movingRanges: [null], ruleViolations: [[]], capability: { lsl: null, usl: null, cp: null, cpk: null, cpu: null,
        cpl: null, pp: null, ppk: null, observedPercentOutside: null, expectedPercentOutside: null }, histogram: [], box: null },
    points: [{ recordId: 1, referenceNumber: "R1", date: "2026-12-08T00:00:00Z", value: 1, reportedValue: "1",
      isImputed: false, movingRange: null, resultLevel: "WithinLimit", inCalculation: true, rules: [],
      alertLimit: null, actionLimit: null, specLimit: null }], monthly: [], limitTargets: []
  });
  vi.mocked(ControlChartService.getLimitReview).mockResolvedValueOnce({
    testCode: "TEST", testDisplayName: "Test", category: "FinishedProduct", unit: "U", settings: DEFAULT_SETTINGS,
    rows: [{ subjectName: "Room A", count: 1, belowMinimumPoints: true, mean: 1, standardDeviation: null,
      sigmaUsed: null, proposedAlert: null, proposedAction: null, currentAlert: null, currentAction: null,
      cpk: null, flaggedPoints: 0, limitTargets: [] }]
  });
  render(<PinnedLightTheme><ControlChartTab /></PinnedLightTheme>);
  await user.click(await screen.findByRole("button", { name: "Download points (CSV)" }));
  expect(ControlChartService.exportPoints).toHaveBeenCalledWith(expect.objectContaining({ testCode: "TEST", subjectName: "Room A" }),
    expect.objectContaining({ method: DEFAULT_SETTINGS.method }), expect.any(AbortSignal));
  await user.click(screen.getByRole("tab", { name: /limit review/i }));
  await user.click(await screen.findByRole("button", { name: "CSV" }));
  expect(ControlChartService.exportReview).toHaveBeenCalledWith(expect.objectContaining({ testCode: "TEST", category: "FinishedProduct" }),
    expect.objectContaining({ method: DEFAULT_SETTINGS.method }), expect.any(AbortSignal));
});

it("ignores double click on control chart CSV, shows spinner without changing name, and shows toast on error", async () => {
  const user = userEvent.setup();
  presetControlChart({ category: "FinishedProduct", testCode: "TEST", subjectName: "Room A" });
  vi.mocked(ControlChartService.getChart).mockResolvedValueOnce({
    testCode: "TEST", testDisplayName: "Test", subjectName: "Room A", unit: "U", settings: DEFAULT_SETTINGS,
    capabilityBasis: "SpecLimit", imputedPointCount: 0,
    currentLimits: { alert: null, action: null, specLower: null, specUpper: null },
    statistics: { count: 1, mean: 1, median: 1, min: 1, max: 1, standardDeviation: null,
      sigmaWithin: null, sigmaUsed: null, movingRangeMean: null, movingRangeUcl: null, movingRangeLcl: null,
      belowMinimumPoints: true, limits: { alertUpper: null, actionUpper: null, alertLower: null, actionLower: null },
      movingRanges: [null], ruleViolations: [[]], capability: { lsl: null, usl: null, cp: null, cpk: null, cpu: null,
        cpl: null, pp: null, ppk: null, observedPercentOutside: null, expectedPercentOutside: null }, histogram: [], box: null },
    points: [{ recordId: 1, referenceNumber: "R1", date: "2026-12-08T00:00:00Z", value: 1, reportedValue: "1",
      isImputed: false, movingRange: null, resultLevel: "WithinLimit", inCalculation: true, rules: [],
      alertLimit: null, actionLimit: null, specLimit: null }], monthly: [], limitTargets: []
  });

  let finish!: () => void;
  let signalRef: AbortSignal | undefined;
  vi.mocked(ControlChartService.exportPoints)
    .mockImplementationOnce((_c, _s, signal) => {
      signalRef = signal;
      return new Promise<void>((resolve) => { finish = resolve; });
    })
    .mockRejectedValueOnce(new Error("Chart CSV failed"));

  render(<PinnedLightTheme><ControlChartTab /></PinnedLightTheme>);
  const pointsButton = await screen.findByRole("button", { name: "Download points (CSV)" }) as HTMLButtonElement;
  await user.dblClick(pointsButton);

  expect(ControlChartService.exportPoints).toHaveBeenCalledTimes(1);
  expect(signalRef?.aborted).toBe(false);
  expect(pointsButton.disabled).toBe(true);
  expect(within(pointsButton).getByRole("progressbar")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Download points (CSV)" })).toBe(pointsButton);

  finish();
  await waitFor(() => expect(pointsButton.disabled).toBe(false));
  expect(within(pointsButton).queryByRole("progressbar")).toBeNull();

  const errorSpy = vi.spyOn(toast, "error").mockImplementation(() => "");
  try {
    await user.click(pointsButton);
    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith("Chart CSV failed"));
    expect(pointsButton.disabled).toBe(false);
  } finally {
    errorSpy.mockRestore();
  }
});

it("shows qualitative event resultEnteredAt in UTC", async () => {
  const user = userEvent.setup();
  presetControlChart({ category: "FinishedProduct", testCode: "TEST", subjectName: "Room A" });
  vi.mocked(ControlChartService.getChart).mockResolvedValueOnce({
    testCode: "TEST", testDisplayName: "Test", subjectName: "Room A", unit: "U", settings: DEFAULT_SETTINGS,
    capabilityBasis: "SpecLimit", imputedPointCount: 0,
    currentLimits: { alert: null, action: null, specLower: null, specUpper: null },
    statistics: { count: 1, mean: 1, median: 1, min: 1, max: 1, standardDeviation: null,
      sigmaWithin: null, sigmaUsed: null, movingRangeMean: null, movingRangeUcl: null, movingRangeLcl: null,
      belowMinimumPoints: true, limits: { alertUpper: null, actionUpper: null, alertLower: null, actionLower: null },
      movingRanges: [null], ruleViolations: [[]], capability: { lsl: null, usl: null, cp: null, cpk: null, cpu: null,
        cpl: null, pp: null, ppk: null, observedPercentOutside: null, expectedPercentOutside: null }, histogram: [], box: null },
    points: [{ recordId: 1, referenceNumber: "R1", date: "2026-12-08T00:00:00Z", value: 1, reportedValue: "1",
      isImputed: false, movingRange: null, resultLevel: "WithinLimit", inCalculation: true, rules: [],
      alertLimit: null, actionLimit: null, specLimit: null }], monthly: [], limitTargets: []
  });
  vi.mocked(ReportingService.getQualitativeEvents).mockResolvedValueOnce({
    testCode: "TEST",
    testDisplayName: "Appearance",
    events: [{
      id: 1, referenceNumber: "FP-EV-1", category: "FinishedProduct", subjectName: "Room A", subjectDetail: null,
      testCode: "TEST", testDisplayName: "Appearance", reportedValue: "Fail", resultEnteredAt: "2026-11-17T22:30:00Z",
      resultEnteredByName: "Analyst One", sampleStatus: "Approved", approvalStatus: "Approved", approvedByName: "Head One", approvedAt: "2026-11-18T01:00:00Z"
    }]
  });
  vi.stubEnv("TZ", "America/Los_Angeles");
  try {
    render(<PinnedLightTheme><ControlChartTab /></PinnedLightTheme>);
    await user.click(await screen.findByRole("tab", { name: /detection events/i }));
    expect(await screen.findByText("17 Nov 2026, 22:30 UTC")).toBeTruthy();
  } finally {
    vi.unstubAllEnvs();
  }
});
