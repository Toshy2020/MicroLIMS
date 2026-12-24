import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../../services/apiClient";
import { DashboardService } from "./DashboardService";

vi.mock("../../../services/apiClient", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn()
  }
}));

afterEach(() => {
  vi.clearAllMocks();
});

describe("DashboardService.getAnalystMetrics boundary", () => {
  it("forwards AbortSignal to apiClient.get", async () => {
    const controller = new AbortController();
    vi.mocked(apiClient.get).mockResolvedValue({
      data: {
        data: {
          testsCompletedToday: 1,
          mediaLotsPreparedToday: 2,
          activeAssignedOrders: 3,
          onTimeReadingRate: 95,
          trailing7DayVolume: 4
        }
      }
    });

    await DashboardService.getAnalystMetrics("MICRO", controller.signal);

    expect(apiClient.get).toHaveBeenCalledWith(
      "/dashboard/analyst-metrics?lab=MICRO",
      { signal: controller.signal }
    );
  });

  it("rejects when the server returns 200 with data: null", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { data: null } });

    await expect(DashboardService.getAnalystMetrics("MICRO")).rejects.toThrow();
  });

  it("rejects when required metric counts are missing", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: { data: { testsCompletedToday: 1 } }
    });

    await expect(DashboardService.getAnalystMetrics("MICRO")).rejects.toThrow();
  });
});
