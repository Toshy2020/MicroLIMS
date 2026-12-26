import { describe, expect, it } from "vitest";
import type { ControlChartPoint, ControlChartResult } from "../../types/controlChartTypes";
import { buildChartKeyModel, layoutCaptureKey } from "./chartKey";

function makePoint(recordId: number, overrides: Partial<ControlChartPoint> = {}): ControlChartPoint {
  return {
    recordId,
    referenceNumber: `R-${recordId}`,
    date: `2026-10-${String(recordId).padStart(2, "0")}T08:00:00Z`,
    value: 20,
    reportedValue: "20",
    isImputed: false,
    movingRange: 5,
    resultLevel: "WithinLimit",
    inCalculation: true,
    rules: [],
    alertLimit: 30,
    actionLimit: 45,
    specLimit: 60,
    movingRangeOutsideLimits: false,
    ...overrides
  };
}

function makeResult(points: ControlChartPoint[]): ControlChartResult {
  return {
    testCode: "TAMC",
    testDisplayName: "TAMC",
    subjectName: "Room A",
    unit: "CFU/plate",
    settings: {
      method: "MovingRange",
      alertK: 2,
      actionK: 3,
      alertPercentile: 95,
      actionPercentile: 99,
      movingRangeLength: 2,
      rounding: "UpToWholeNumber",
      minimumPoints: 30,
      rules: [1],
      excludeOutOfSpec: true
    },
    capabilityBasis: "SpecLimit",
    imputedPointCount: 0,
    currentLimits: { alert: 30, action: 45, specLower: null, specUpper: 60 },
    statistics: {
      count: points.length,
      mean: 26.5,
      median: 20,
      min: 10,
      max: 62,
      standardDeviation: 10,
      sigmaWithin: 6,
      sigmaUsed: 6,
      movingRangeMean: 24,
      movingRangeUcl: 42,
      movingRangeLcl: 0,
      belowMinimumPoints: true,
      limits: { alertUpper: 30, actionUpper: 45, alertLower: null, actionLower: null },
      movingRanges: [],
      ruleViolations: [],
      capability: {
        lsl: null, usl: 60, cp: null, cpk: null, cpu: null, cpl: null, pp: null, ppk: null,
        observedPercentOutside: null, expectedPercentOutside: null
      },
      histogram: [],
      box: null
    },
    points,
    monthly: [],
    limitTargets: []
  };
}

describe("buildChartKeyModel", () => {
  it("lists exactly the point shapes and line styles present across both I-MR charts", () => {
    const result = makeResult([
      makePoint(1, { resultLevel: "WithinLimit", inCalculation: true }),
      makePoint(2, { resultLevel: "WithinLimit", inCalculation: false }),
      makePoint(3, { resultLevel: "AlertLevel" }),
      makePoint(4, { resultLevel: "OutOfSpecification", rules: [1] }),
      makePoint(5, { movingRangeOutsideLimits: true })
    ]);

    const model = buildChartKeyModel(
      ["individuals", "movingRange"],
      result,
      { showConfiguredLimits: true, showLowerLimits: false, showRuleNumbers: true }
    );

    expect(model.shapes.map((s) => s.kind)).toEqual([
      "normal",
      "alert",
      "rule-oos",
      "mr-outside"
    ]);
    expect(model.hasExcludedNote).toBe(true);
    expect(model.hasRuleNumberNote).toBe(true);
    expect(model.lines.map((l) => l.styleId)).toEqual([
      "result",
      "mean",
      "actionCalc",
      "alertCalc",
      "alertCfg",
      "actionCfg",
      "spec"
    ]);
    // Lower limits are off and MR LCL is 0 -> only upper names, never "UCL / LCL" or "+2SL / −2SL".
    expect(model.lines.find((l) => l.styleId === "actionCalc")?.labelKey).toBe("controlChart.key.uclOnly");
    expect(model.lines.find((l) => l.styleId === "alertCalc")?.labelKey).toBe("controlChart.key.plus2slOnly");
    expect(model.hasChangedLimitNote).toBe(false);
  });

  it("combines UCL/LCL and +2SL/−2SL only when both upper and lower are drawn", () => {
    const result = makeResult([makePoint(1)]);
    result.statistics.limits = { alertUpper: 30, actionUpper: 45, alertLower: 10, actionLower: 5 };
    const model = buildChartKeyModel(
      ["individuals"],
      result,
      { showConfiguredLimits: false, showLowerLimits: true, showRuleNumbers: false }
    );
    expect(model.lines.find((l) => l.styleId === "actionCalc")?.labelKey).toBe("controlChart.key.actionCalc");
    expect(model.lines.find((l) => l.styleId === "alertCalc")?.labelKey).toBe("controlChart.key.alertCalc");
    // Compact entries carry every value including lower limits.
    expect(model.lines.find((l) => l.styleId === "actionCalc")?.compactParts).toEqual([
      { labelKey: "controlChart.key.uclOnly", value: "45" },
      { labelKey: "controlChart.key.lclOnly", value: "5" }
    ]);
  });

  it("matches exact drawing for bar, scatter, movingRange alone, histogram, boxplot, monthly, and empty points", () => {
    const result = makeResult([
      makePoint(1, { alertLimit: 30, actionLimit: 45, specLimit: 60 }),
      makePoint(2, { resultLevel: "AlertLevel", movingRangeOutsideLimits: true, alertLimit: 30, actionLimit: 45, specLimit: 60 })
    ]);
    result.statistics.histogram = [{ from: 0, to: 50, count: 2, expectedCount: null }];
    result.monthly = [{
      month: "2026-10", count: 2, mean: 20,
      box: { min: 10, lowerWhisker: 10, q1: 15, median: 20, q3: 25, upperWhisker: 30, max: 30, outliers: [50] }
    }];

    const barKey = buildChartKeyModel(["bar"], result, { showConfiguredLimits: true, showLowerLimits: false, showRuleNumbers: false });
    expect(barKey.shapes.map((s) => s.kind)).toEqual(["barSwatch", "alert"]);
    expect(barKey.lines.map((l) => l.styleId)).not.toContain("result");

    const scatterKey = buildChartKeyModel(["scatter"], result, { showConfiguredLimits: true, showLowerLimits: false, showRuleNumbers: false });
    expect(scatterKey.lines.map((l) => l.styleId)).not.toContain("result");

    const mrKey = buildChartKeyModel(["movingRange"], result, { showConfiguredLimits: false, showLowerLimits: false, showRuleNumbers: false });
    expect(mrKey.lines[0].labelKey).toBe("controlChart.spc.movingRange");
    expect(mrKey.lines.find((l) => l.styleId === "actionCalc")?.compactParts).toEqual([
      { labelKey: "controlChart.key.mrUcl", value: "42" }
    ]);

    const histNoCurve = buildChartKeyModel(["histogram"], result, { showConfiguredLimits: false, showLowerLimits: false, showRuleNumbers: false });
    expect(histNoCurve.shapes.map((s) => s.kind)).toEqual(["barSwatch"]);
    expect(histNoCurve.lines.map((l) => l.styleId)).not.toContain("normalCurve");

    result.statistics.histogram = [{ from: 0, to: 50, count: 2, expectedCount: 1.5 }];
    const histWithCurve = buildChartKeyModel(["histogram"], result, { showConfiguredLimits: false, showLowerLimits: false, showRuleNumbers: false });
    expect(histWithCurve.lines.map((l) => l.styleId)).toContain("normalCurve");

    const boxKey = buildChartKeyModel(["boxplot"], result, { showConfiguredLimits: true, showLowerLimits: false, showRuleNumbers: false });
    expect(boxKey.shapes.map((s) => s.kind)).toEqual(["boxPlot", "boxMedian", "boxOutlier"]);
    expect(boxKey.lines.map((l) => l.styleId)).toEqual(["alertCfg", "actionCfg"]);

    const monthlyKey = buildChartKeyModel(["monthly"], result, { showConfiguredLimits: true, showLowerLimits: false, showRuleNumbers: false });
    expect(monthlyKey.shapes).toEqual([{ kind: "barSwatch", labelKey: "controlChart.spc.monthlyMean" }]);
    expect(histNoCurve.shapes[0].labelKey).toBe("controlChart.spc.results");
    expect(barKey.shapes[0].labelKey).toBe("controlChart.spc.result");
    expect(monthlyKey.lines.map((l) => l.styleId)).toEqual(["monthlyMax", "monthlyMedian", "alertCfg", "actionCfg"]);

    const empty = makeResult([]);
    const emptyKey = buildChartKeyModel(["individuals", "movingRange"], empty, { showConfiguredLimits: true, showLowerLimits: true, showRuleNumbers: true });
    expect(emptyKey.shapes).toEqual([]);
    expect(emptyKey.lines).toEqual([]);
    expect(emptyKey.hasExcludedNote).toBe(false);
    expect(emptyKey.hasRuleNumberNote).toBe(false);
  });

  it("omits excluded, special markers, rule note and off-switched lines when not present", () => {
    const result = makeResult([
      makePoint(1, { alertLimit: null, actionLimit: null, specLimit: null }),
      makePoint(2, { alertLimit: null, actionLimit: null, specLimit: null })
    ]);

    const model = buildChartKeyModel(
      ["individuals"],
      result,
      { showConfiguredLimits: false, showLowerLimits: false, showRuleNumbers: true }
    );

    expect(model.shapes.map((s) => s.kind)).toEqual(["normal"]);
    expect(model.hasRuleNumberNote).toBe(false);
    expect(model.lines.map((l) => l.styleId)).toEqual(["result", "mean", "actionCalc", "alertCalc"]);
  });

  it("sets hasChangedLimitNote when a configured limit changes during the period", () => {
    const result = makeResult([
      makePoint(1, { alertLimit: 20 }),
      makePoint(2, { alertLimit: 30 })
    ]);
    const model = buildChartKeyModel(
      ["individuals"],
      result,
      { showConfiguredLimits: true, showLowerLimits: false, showRuleNumbers: false }
    );
    expect(model.hasChangedLimitNote).toBe(true);
  });

  it("lays out key rows aligned with plotLeft and wraps cleanly inside svgWidth", () => {
    const result = makeResult([
      makePoint(1),
      makePoint(2, { inCalculation: false }),
      makePoint(3, { resultLevel: "AlertLevel" }),
      makePoint(4, { resultLevel: "ActionLevel" }),
      makePoint(5, { resultLevel: "OutOfSpecification", rules: [1] }),
      makePoint(6, { movingRangeOutsideLimits: true })
    ]);
    const model = buildChartKeyModel(
      ["individuals", "movingRange"],
      result,
      { showConfiguredLimits: true, showLowerLimits: false, showRuleNumbers: true }
    );
    const layout = layoutCaptureKey(model, 960, 92, 13, (key) => key);

    expect(layout.height).toBeGreaterThan(0);
    expect(layout.shapes[0].x).toBe(92);
    expect(layout.lines[0].x).toBe(92);
    // Row 2 starts strictly below Row 1.
    const maxShapeY = Math.max(...layout.shapes.map((s) => s.y));
    const minLineY = Math.min(...layout.lines.map((l) => l.y));
    expect(minLineY).toBeGreaterThan(maxShapeY);
  });
});
