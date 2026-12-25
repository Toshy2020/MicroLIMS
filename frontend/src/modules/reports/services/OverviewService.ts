import { OverviewDashboardData, SampleCategory, SampleStatus } from "../types/reportingTypes";
import { ReportingService } from "./ReportingService";
import { formatDateTimeWithTimeZone } from "../../../utils/formatDate";
import { formatCount } from "../../../utils/formatCount";

// Exported so other Reports tabs (e.g. the KPI tab's category filter and
// "Tests by Category" donut) use the same human labels instead of each
// inventing their own.
export const CATEGORY_LABELS: Record<string, string> = {
  FinishedProduct: "Finished Product",
  RawMaterial: "Raw Material",
  PackagingMaterial: "Packaging Material",
  Water: "Water",
  EnvironmentalMonitoring: "Environmental Monitor",
  AfterCleaning: "After Cleaning",
  GPT: "Media / GPT",
  ReferenceStrain: "Reference Strain"
};

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export const OverviewService = {
  async getOverviewData(fromDate?: string, toDate?: string, signal?: AbortSignal): Promise<OverviewDashboardData> {
    // Query SQL-level aggregates across all matching records from the backend
    const res = await ReportingService.getOverview(fromDate, toDate, signal);

    if (
      !res ||
      !isFiniteNumber(res.totalTests) ||
      !isFiniteNumber(res.approvedCount) ||
      !isFiniteNumber(res.pendingReviewCount) ||
      !isFiniteNumber(res.pendingApprovalCount) ||
      !isFiniteNumber(res.outOfSpecCount) ||
      !isFiniteNumber(res.alertActionCount)
    ) {
      throw new Error("Invalid overview response");
    }

    const totalCount = res.totalTests;
    const approvedCount = res.approvedCount;
    const pendingReviewCount = res.pendingReviewCount;
    const pendingApprovalCount = res.pendingApprovalCount;
    const outOfSpecCount = res.outOfSpecCount;
    const alertActionCount = res.alertActionCount;

    const categoryDistribution = (res.categoryDistribution ?? []).map((c) => ({
      category: c.category as SampleCategory,
      label: CATEGORY_LABELS[c.category] ?? c.category,
      count: c.count,
      percentage: c.percentage
    }));

    const testDistribution = (res.testDistribution ?? []).map((t) => ({
      testCode: t.testCode,
      testName: t.testName || t.testCode,
      count: t.count
    }));

    const locationDistribution = (res.locationDistribution ?? []).map((l) => ({
      location: l.location || "Other",
      count: l.count,
      percentage: l.percentage
    }));

    const recentResults = (res.recentResults ?? []).map((r) => ({
      id: r.id,
      referenceNumber: r.referenceNumber,
      subjectName: r.subjectName,
      subjectDetail: r.subjectDetail,
      category: r.category as SampleCategory,
      testCode: r.testCode,
      testDisplayName: r.testDisplayName || r.testCode,
      dateEntered: r.resultEnteredAt
        ? formatDateTimeWithTimeZone(r.resultEnteredAt)
        : "—",
      enteredBy: r.resultEnteredByName || null,
      sampleStatus: r.sampleStatus as SampleStatus,
      approvalStatus: r.approvalStatus
    }));

    return {
      totalTests: {
        title: "Total Tests",
        value: formatCount(totalCount),
        caption: { key: "liveRecords" }
      },
      approvedResults: {
        title: "Approved Results",
        value: formatCount(approvedCount),
        caption: { key: "approved", approved: approvedCount, total: totalCount }
      },
      pendingReview: {
        title: "Pending Review",
        value: pendingReviewCount,
        caption: { key: "reviewQueue" }
      },
      pendingApproval: {
        title: "Pending Approval",
        value: pendingApprovalCount,
        caption: { key: "awaitingRelease" }
      },
      outOfSpec: {
        title: "Out of Spec",
        value: outOfSpecCount,
        caption: { key: "qualitySignal" },
        variant: outOfSpecCount > 0 ? "error" : "default",
        tooltip: "Laboratory Quality Metric: Evaluated independently of analyst performance"
      },
      alertActionLevel: {
        title: "Alert / Action Level",
        value: alertActionCount,
        caption: { key: "exceeded" },
        variant: alertActionCount > 0 ? "warning" : "default"
      },
      categoryDistribution,
      testDistribution,
      locationDistribution,
      recentResults
    };
  }
};
