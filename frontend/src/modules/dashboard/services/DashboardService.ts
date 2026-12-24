import { apiClient } from "../../../services/apiClient";
import {
  DashboardSummary, KpiDeltas, MonthlyTrendPoint, DistributionSlice,
  NotificationItem, MediaExpiryLot, IncubationOverviewRow, AnalystMetrics,
  SectionHeadDashboard, ReviewerDashboard
} from "../types/dashboard";
import { DashboardLabCode, labQuery } from "../DashboardLabContext";

// Every dashboard call takes the laboratory the view is for; the server
// narrows its figures to that laboratory's sections (DashboardLabScopeService).
// null keeps the previous all-of-my-labs behaviour.
type Lab = DashboardLabCode | null;

export const DashboardService = {
  async getSummary(lab: Lab = null): Promise<DashboardSummary> {
    return (await apiClient.get(`/dashboard${labQuery(lab)}`)).data.data;
  },
  async getSectionHeadDashboard(lab: Lab = null): Promise<SectionHeadDashboard> {
    return (await apiClient.get(`/dashboard/section-head${labQuery(lab)}`)).data.data;
  },
  // One page of the review queue (the server clamps pageSize to 1..100 and defaults it to 25).
  async getReviewerDashboard(lab: Lab = null, page = 1, pageSize = 25, signal?: AbortSignal): Promise<ReviewerDashboard> {
    return (await apiClient.get(`/dashboard/reviewer?page=${page}&pageSize=${pageSize}${labQuery(lab, "&")}`, { signal })).data.data;
  },
  async getKpiDeltas(lab: Lab = null): Promise<KpiDeltas> {
    return (await apiClient.get(`/dashboard/kpi-deltas${labQuery(lab)}`)).data.data;
  },
  async getMonthlyTrend(months: number, lab: Lab = null): Promise<MonthlyTrendPoint[]> {
    return (await apiClient.get(`/dashboard/monthly-trend?months=${months}${labQuery(lab, "&")}`)).data.data;
  },
  async getStatusDistribution(lab: Lab = null): Promise<DistributionSlice[]> {
    return (await apiClient.get(`/dashboard/status-distribution${labQuery(lab)}`)).data.data;
  },
  async getCategoryDistribution(lab: Lab = null): Promise<DistributionSlice[]> {
    return (await apiClient.get(`/dashboard/category-distribution${labQuery(lab)}`)).data.data;
  },
  async getNotifications(lab: Lab = null): Promise<NotificationItem[]> {
    return (await apiClient.get(`/dashboard/notifications${labQuery(lab)}`)).data.data;
  },
  async markNotificationRead(id: number): Promise<void> {
    await apiClient.post(`/dashboard/notifications/${id}/read`);
  },
  async getIncubationOverview(myIncubationsOnly = false, lab: Lab = null): Promise<IncubationOverviewRow[]> {
    const url = myIncubationsOnly ? "/dashboard/incubation-overview?myIncubationsOnly=true" : "/dashboard/incubation-overview?myIncubationsOnly=false";
    return (await apiClient.get(`${url}${labQuery(lab, "&")}`)).data.data;
  },
  // Prepared media are Microbiology material; never called for a
  // Physicochemical view.
  async getMediaExpiry(withinDays = 7): Promise<MediaExpiryLot[]> {
    return (await apiClient.get(`/media/expiring?withinDays=${withinDays}`)).data.data;
  },
  async getAnalystMetrics(lab: Lab = null, signal?: AbortSignal): Promise<AnalystMetrics> {
    const data = (await apiClient.get(`/dashboard/analyst-metrics${labQuery(lab)}`, { signal })).data?.data;
    if (
      !data ||
      typeof data.testsCompletedToday !== "number" || !Number.isFinite(data.testsCompletedToday) ||
      typeof data.mediaLotsPreparedToday !== "number" || !Number.isFinite(data.mediaLotsPreparedToday) ||
      typeof data.activeAssignedOrders !== "number" || !Number.isFinite(data.activeAssignedOrders) ||
      typeof data.trailing7DayVolume !== "number" || !Number.isFinite(data.trailing7DayVolume) ||
      (data.onTimeReadingRate !== null && data.onTimeReadingRate !== undefined &&
        (typeof data.onTimeReadingRate !== "number" || !Number.isFinite(data.onTimeReadingRate)))
    ) {
      throw new Error("Invalid analyst metrics response");
    }
    return data;
  }
};
