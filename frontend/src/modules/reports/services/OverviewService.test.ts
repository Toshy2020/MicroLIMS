import { afterEach, describe, expect, it, vi } from "vitest";
import { OverviewService } from "./OverviewService";
import { ReportingService } from "./ReportingService";

vi.mock("./ReportingService", () => ({
  ReportingService: {
    getOverview: vi.fn()
  }
}));

afterEach(() => {
  vi.clearAllMocks();
});

const SAMPLE_RESPONSE = {
  totalTests: 42,
  approvedCount: 30,
  pendingReviewCount: 7,
  pendingApprovalCount: 5,
  outOfSpecCount: 2,
  alertActionCount: 3,
  categoryDistribution: [
    { category: "FinishedProduct", count: 25, percentage: 60 },
    { category: "Water", count: 17, percentage: 40 }
  ],
  testDistribution: [
    { testCode: "TAMC", testName: "Total Aerobic Microbial Count", count: 20 },
    { testCode: "PH", testName: "", count: 22 }
  ],
  locationDistribution: [
    { location: "Loop A", count: 10, percentage: 50 },
    { location: "Loop B", count: 10, percentage: 50 }
  ],
  recentResults: [
    {
      id: 1,
      referenceNumber: "FP-2026-001",
      subjectName: "Amoxicillin 500mg",
      subjectDetail: "Batch 12",
      category: "FinishedProduct",
      testCode: "TAMC",
      testDisplayName: "",
      resultEnteredAt: "",
      resultEnteredByName: "",
      sampleStatus: "Approved",
      approvalStatus: "Approved"
    }
  ]
};

describe("OverviewService.getOverviewData characterization", () => {
  it("maps KPI values, captions, tones, tooltip, distributions, and recent results", async () => {
    vi.mocked(ReportingService.getOverview).mockResolvedValue(SAMPLE_RESPONSE);
    const data = await OverviewService.getOverviewData("2026-01-01", "2026-01-31");

    expect(data.totalTests.value).toBe("42");
    expect(data.totalTests.caption).toEqual({ key: "liveRecords" });
    expect(data.approvedResults.value).toBe("30");
    expect(data.approvedResults.caption).toEqual({ key: "approved", approved: 30, total: 42 });
    expect(data.pendingReview.value).toBe(7);
    expect(data.pendingReview.caption).toEqual({ key: "reviewQueue" });
    expect(data.pendingApproval.value).toBe(5);
    expect(data.pendingApproval.caption).toEqual({ key: "awaitingRelease" });
    expect(data.outOfSpec.value).toBe(2);
    expect(data.outOfSpec.variant).toBe("error");
    expect(data.outOfSpec.tooltip).toBe("Laboratory Quality Metric: Evaluated independently of analyst performance");
    expect(data.outOfSpec.caption).toEqual({ key: "qualitySignal" });
    expect(data.alertActionLevel.value).toBe(3);
    expect(data.alertActionLevel.variant).toBe("warning");
    expect(data.alertActionLevel.caption).toEqual({ key: "exceeded" });

    expect(data.categoryDistribution).toEqual([
      { category: "FinishedProduct", label: "Finished Product", count: 25, percentage: 60 },
      { category: "Water", label: "Water", count: 17, percentage: 40 }
    ]);
    expect(data.testDistribution).toEqual([
      { testCode: "TAMC", testName: "Total Aerobic Microbial Count", count: 20 },
      { testCode: "PH", testName: "PH", count: 22 }
    ]);
    expect(data.locationDistribution.map((l) => l.location)).toEqual(["Loop A", "Loop B"]);

    expect(data.recentResults).toEqual([
      {
        id: 1,
        referenceNumber: "FP-2026-001",
        subjectName: "Amoxicillin 500mg",
        subjectDetail: "Batch 12",
        category: "FinishedProduct",
        testCode: "TAMC",
        testDisplayName: "TAMC",
        dateEntered: "—",
        enteredBy: null,
        sampleStatus: "Approved",
        approvalStatus: "Approved"
      }
    ]);
  });

  it("uses default variant for outOfSpec and alertActionLevel when counts are zero", async () => {
    vi.mocked(ReportingService.getOverview).mockResolvedValue({
      ...SAMPLE_RESPONSE,
      outOfSpecCount: 0,
      alertActionCount: 0
    });

    const data = await OverviewService.getOverviewData();

    expect(data.outOfSpec.value).toBe(0);
    expect(data.outOfSpec.variant).toBe("default");
    expect(data.alertActionLevel.value).toBe(0);
    expect(data.alertActionLevel.variant).toBe("default");
  });

  it("omits deltaPercent, deltaDirection, and duplicate comparisonLabel on every KPI card", async () => {
    vi.mocked(ReportingService.getOverview).mockResolvedValue(SAMPLE_RESPONSE);

    const data = await OverviewService.getOverviewData();

    for (const card of [
      data.totalTests,
      data.approvedResults,
      data.pendingReview,
      data.pendingApproval,
      data.outOfSpec,
      data.alertActionLevel
    ]) {
      expect("deltaPercent" in card).toBe(false);
      expect("deltaDirection" in card).toBe(false);
      expect("comparisonLabel" in card).toBe(false);
    }
  });

  it("propagates errors instead of returning invented zeros", async () => {
    const boom = new Error("Network failure");
    vi.mocked(ReportingService.getOverview).mockRejectedValue(boom);

    await expect(OverviewService.getOverviewData("2026-01-01", "2026-01-31")).rejects.toBe(boom);
  });

  it("forwards AbortSignal to ReportingService.getOverview", async () => {
    vi.mocked(ReportingService.getOverview).mockResolvedValue(SAMPLE_RESPONSE);
    const controller = new AbortController();

    await OverviewService.getOverviewData("2026-01-01", "2026-01-31", controller.signal);

    expect(ReportingService.getOverview).toHaveBeenCalledWith("2026-01-01", "2026-01-31", controller.signal);
  });

  it("rejects when the overview response is null or missing its counts", async () => {
    vi.mocked(ReportingService.getOverview).mockResolvedValueOnce(null as never);
    await expect(OverviewService.getOverviewData()).rejects.toThrow();

    vi.mocked(ReportingService.getOverview).mockResolvedValueOnce({
      ...SAMPLE_RESPONSE,
      totalTests: undefined as never
    });
    await expect(OverviewService.getOverviewData()).rejects.toThrow();

    vi.mocked(ReportingService.getOverview).mockResolvedValueOnce({
      ...SAMPLE_RESPONSE,
      outOfSpecCount: Number.NaN
    });
    await expect(OverviewService.getOverviewData()).rejects.toThrow();
  });

  it("formats recent result entered time in UTC", async () => {
    vi.mocked(ReportingService.getOverview).mockResolvedValue({
      ...SAMPLE_RESPONSE,
      recentResults: [{
        ...SAMPLE_RESPONSE.recentResults[0],
        resultEnteredAt: "2026-11-17T20:30:00Z"
      }]
    });
    vi.stubEnv("TZ", "America/Los_Angeles");
    try {
      const data = await OverviewService.getOverviewData("2026-01-01", "2026-01-31");
      expect(data.recentResults[0].dateEntered).toBe("17 Nov 2026, 20:30 UTC");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
