import { DEFAULT_SETTINGS, type ControlChartCriteria, type ControlChartPoint, type ControlChartResult, type ControlChartSettings, type LimitReviewResult } from "./types/controlChartTypes";

// Answers shaped like the server's DTOs, shared by the Reports tests.

export const criteria: ControlChartCriteria = {
  category: "EnvironmentalMonitoring",
  testCode: "EM_TAMC",
  subjectName: "Filling Room",
  fromDate: "2026-01-01",
  toDate: "2026-06-30",
  calculationFrom: "",
  calculationTo: "",
  approvedOnly: false,
  capabilityBasis: "SpecLimit",
  customLsl: "",
  customUsl: ""
};

export function storeChartSession(patch: Partial<ControlChartCriteria> = {}, settings: Partial<ControlChartSettings> = {}) {
  sessionStorage.setItem("microlims.controlCharts.session", JSON.stringify({
    criteria: { ...criteria, ...patch },
    settings: { ...DEFAULT_SETTINGS, ...settings },
    view: "chart",
    chartKind: "imr"
  }));
}

export const chartPoint = (n: number, patch: Partial<ControlChartPoint> = {}): ControlChartPoint => ({
  recordId: n,
  referenceNumber: `EM-${n}`,
  date: "2026-03-01T09:00:00Z",
  value: n,
  reportedValue: String(n),
  isImputed: false,
  movingRange: n > 1 ? 1 : null,
  resultLevel: "WithinLimit",
  inCalculation: true,
  rules: [],
  alertLimit: 10,
  actionLimit: 20,
  specLimit: 50,
  ...patch
});

export const limitTarget = {
  kind: "RoomTestConfiguration" as const,
  configurationId: 7,
  version: 3,
  location: "Filling Room",
  detail: "Grade C",
  testCode: "EM_TAMC",
  testType: "Settle Plate",
  alertLimit: "10",
  actionLimit: "20",
  specLimit: "50",
  unit: "CFU/Plate"
};

export function chartResult(patch: Partial<ControlChartResult> = {}, alert = 12, action = 17): ControlChartResult {
  const points = patch.points ?? [chartPoint(1), chartPoint(2, { rules: [1] })];
  return {
    testCode: "EM_TAMC",
    testDisplayName: "Total aerobic count",
    subjectName: "Filling Room",
    unit: "CFU/Plate",
    settings: DEFAULT_SETTINGS,
    capabilityBasis: "SpecLimit",
    imputedPointCount: 0,
    statistics: {
      count: points.length, mean: 1.5, median: 1.5, min: 1, max: 2, standardDeviation: 0.7,
      sigmaWithin: 0.9, sigmaUsed: 0.9, movingRangeMean: 1, movingRangeUcl: 3.27, movingRangeLcl: 0,
      belowMinimumPoints: true,
      limits: { alertUpper: alert, actionUpper: action, alertLower: null, actionLower: null },
      movingRanges: [null, 1], ruleViolations: [[], [1]],
      capability: { lsl: null, usl: 50, cp: null, cpk: 1.5, cpu: 1.5, cpl: null, pp: null, ppk: 1.4, observedPercentOutside: 0, expectedPercentOutside: 0 },
      histogram: [{ from: 0, to: 5, count: 2, expectedCount: 1.8 }],
      box: null
    },
    currentLimits: { alert: 10, action: 20, specLower: null, specUpper: 50 },
    points,
    monthly: [{ month: "2026-03", count: 2, mean: 1.5, box: { min: 1, q1: 1.25, median: 1.5, q3: 1.75, max: 2, lowerWhisker: 1, upperWhisker: 2, outliers: [] } }],
    limitTargets: [limitTarget],
    ...patch
  };
}

export function reviewResult(alert = 12, action = 17): LimitReviewResult {
  return {
    testCode: "EM_TAMC",
    testDisplayName: "Total aerobic count",
    category: "EnvironmentalMonitoring",
    unit: "CFU/Plate",
    settings: DEFAULT_SETTINGS,
    rows: [{
      subjectName: "Filling Room", count: 2, belowMinimumPoints: true, mean: 1.5, standardDeviation: 0.7,
      sigmaUsed: 0.9, proposedAlert: alert, proposedAction: action, currentAlert: 10, currentAction: 20,
      cpk: 1.5, flaggedPoints: 1, limitTargets: [limitTarget]
    }]
  };
}

export const overviewDto = {
  totalTests: 30,
  approvedCount: 20,
  pendingReviewCount: 4,
  pendingApprovalCount: 3,
  outOfSpecCount: 1,
  alertActionCount: 2,
  categoryDistribution: [
    { category: "Water", count: 18, percentage: 60 },
    { category: "EnvironmentalMonitoring", count: 12, percentage: 40 }
  ],
  testDistribution: [
    { testCode: "TAMC", testName: "Total Aerobic Microbial Count of purified water", count: 25 },
    { testCode: "TYMC", testName: "Total Yeast and Mould Count", count: 5 }
  ],
  locationDistribution: [{ location: "Purified water loop return point", count: 18, percentage: 60 }],
  recentResults: [
    {
      id: 1, referenceNumber: "WT-2026-001", subjectName: "Loop point 3", subjectDetail: null, category: "Water",
      testCode: "TAMC", testDisplayName: "TAMC", resultEnteredAt: "2026-03-01T09:00:00Z", resultEnteredByName: "",
      sampleStatus: "UnderApproval", approvalStatus: "Pending"
    }
  ]
};

export const resultRecord = {
  id: 1, sampleId: 2, testOrderId: 3, sourceTable: "CountTestReadings", sourceId: 4, round: 1,
  referenceNumber: "WT-2026-001", category: "Water", subjectName: "Loop point 3", subjectDetail: null,
  batchNumber: null, controlNumber: null, testCode: "TAMC", testDisplayName: "TAMC", resultKind: "Quantitative",
  numericValue: 5, reportedValue: "5", unit: "CFU/mL", isBelowDetectionLimit: false, detectionLimit: null,
  alertLimit: "50", actionLimit: "100", specLimit: "100", resultLevel: "WithinLimit",
  resultEnteredAt: "2026-03-01T09:00:00Z", resultEnteredByUserId: 5, resultEnteredByName: "Analyst One",
  sampleStatus: "Approved", approvalStatus: "Approved", approvedByUserId: 6, approvedByName: "Head One",
  approvedAt: "2026-03-02T09:00:00Z"
};

export const searchResponse = (items: unknown[], totalCount = items.length) => ({ items, totalCount, page: 1, pageSize: 25 });

export const mediaLot = {
  id: 1, lotNumber: "MED-001", mediaType: "TSA", preparedAt: "2026-03-01T09:00:00Z", expiryDate: "2026-04-01T00:00:00Z",
  evaluationType: "GrowthPromotion", evaluationOutcome: "Conform", evaluationStatus: "Completed", challengeCount: 2,
  conformedChallengeCount: 2, approvalStatus: "Approved", isReleasedForUse: true, preparedByName: "Analyst One",
  approvedByName: "Head One", approvedAt: "2026-03-02T09:00:00Z"
};
