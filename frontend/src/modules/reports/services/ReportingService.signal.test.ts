import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../../services/apiClient";
import { ReportingService } from "./ReportingService";

vi.mock("../../../services/apiClient", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn()
  }
}));

afterEach(() => {
  vi.clearAllMocks();
});

describe("ReportingService.getOverview boundary", () => {
  it("forwards AbortSignal to apiClient.get", async () => {
    const controller = new AbortController();
    vi.mocked(apiClient.get).mockResolvedValue({
      data: {
        success: true,
        data: {
          totalTests: 1,
          approvedCount: 1,
          pendingReviewCount: 0,
          pendingApprovalCount: 0,
          outOfSpecCount: 0,
          alertActionCount: 0,
          categoryDistribution: [],
          testDistribution: [],
          locationDistribution: [],
          recentResults: []
        }
      }
    });

    await ReportingService.getOverview("2026-01-01", "2026-01-31", controller.signal);

    expect(apiClient.get).toHaveBeenCalledWith(
      "/reporting/overview",
      {
        params: { fromDate: "2026-01-01", toDate: "2026-01-31" },
        signal: controller.signal
      }
    );
  });
});
