import { describe, expect, it } from "vitest";
import type { ControlChartPoint, ControlChartResult } from "../../types/controlChartTypes";
import {
  extractLimitEntries,
  formatLimitLabelLines,
  mergeLimitEntries,
  resolveLimitLabelPositions
} from "./limitLabels";

const NAMES = {
  mean: "X̄",
  mrMean: "MR̄",
  genericMean: "Mean",
  ucl: "UCL",
  lcl: "LCL",
  plus2sl: "+2SL",
  minus2sl: "−2SL",
  alertLimit: "Alert limit",
  actionLimit: "Action limit",
  spec: "Spec",
  latestSuffix: " (latest)"
};

function makePoint(
  recordId: number,
  value: number,
  alertLimit: number | null = null,
  actionLimit: number | null = null,
  specLimit: number | null = null
): ControlChartPoint {
  return {
    recordId,
    referenceNumber: `R-${recordId}`,
    date: `2026-10-${String(recordId).padStart(2, "0")}T08:00:00Z`,
    value,
    reportedValue: String(value),
    isImputed: false,
    movingRange: null,
    resultLevel: "WithinLimit",
    inCalculation: true,
    rules: [],
    alertLimit,
    actionLimit,
    specLimit
  };
}

function makeResult(points: ControlChartPoint[], overrides: Partial<ControlChartResult["statistics"]> = {}): ControlChartResult {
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
      min: 12,
      max: 62,
      standardDeviation: 10,
      sigmaWithin: 6,
      sigmaUsed: 6,
      movingRangeMean: 24,
      movingRangeUcl: 42,
      movingRangeLcl: 0,
      belowMinimumPoints: true,
      limits: { alertUpper: 30, actionUpper: 45, alertLower: 10, actionLower: 2 },
      movingRanges: [],
      ruleViolations: [],
      capability: {
        lsl: null, usl: 60, cp: null, cpk: null, cpu: null, cpl: null, pp: null, ppk: null,
        observedPercentOutside: null, expectedPercentOutside: null
      },
      histogram: [],
      box: null,
      ...overrides
    },
    points,
    monthly: [],
    limitTargets: []
  };
}

describe("extractLimitEntries & mergeLimitEntries", () => {
  it("names spec and configured limits in full and merges exact ties with both names", () => {
    const result = makeResult([
      makePoint(1, 12, 30, 45, 60),
      makePoint(2, 18, 30, 45, 60)
    ]);
    const entries = extractLimitEntries(
      "individuals",
      result,
      { showConfiguredLimits: true, showLowerLimits: false },
      NAMES
    );
    const merged = mergeLimitEntries(entries);
    const labels = merged.map((m) => formatLimitLabelLines(m, { showValueLabels: true, maxWidthPx: 220, fontSize: 13 }).join(" "));

    expect(labels).toContain("Spec = 60");
    expect(labels).toContain("UCL / Action limit = 45");
    expect(labels).toContain("+2SL / Alert limit = 30");
    expect(labels).toContain("X̄ = 26.5");
    expect(labels.some((l) => /Cfg\s*(Act|Alt)/i.test(l))).toBe(false);
    // Lower limits switch is off, so they must not be named.
    expect(labels.some((l) => l.includes("LCL") || l.includes("−2SL"))).toBe(false);
  });

  it("omits configured limits and spec when showConfiguredLimits is off", () => {
    const result = makeResult([makePoint(1, 12, 30, 45, 60)]);
    const entries = extractLimitEntries(
      "individuals",
      result,
      { showConfiguredLimits: false, showLowerLimits: true },
      NAMES
    );
    const merged = mergeLimitEntries(entries);
    const names = merged.flatMap((m) => m.entries.map((e) => e.name));

    expect(names).not.toContain("Alert limit");
    expect(names).not.toContain("Action limit");
    expect(names).not.toContain("Spec");
    expect(names).toContain("−2SL");
    expect(names).toContain("LCL");
  });

  it("detects a configured limit that changed during the period and shows the last value with latest suffix", () => {
    const result = makeResult([
      makePoint(1, 12, 20, 40, 60),
      makePoint(2, 18, 25, 40, 60),
      makePoint(3, 15, 25, 48, 60)
    ]);
    const entries = extractLimitEntries(
      "individuals",
      result,
      { showConfiguredLimits: true, showLowerLimits: false },
      NAMES
    );
    const alert = entries.find((e) => e.id === "cfg-alert")!;
    const action = entries.find((e) => e.id === "cfg-action")!;
    const spec = entries.find((e) => e.id === "cfg-spec")!;

    expect(alert.value).toBe(25);
    expect(alert.changed).toBe(true);
    expect(action.value).toBe(48);
    expect(action.changed).toBe(true);
    expect(spec.value).toBe(60);
    expect(spec.changed).toBe(false);

    const merged = mergeLimitEntries(entries);
    const actionLabel = merged.find((m) => m.entries.some((e) => e.id === "cfg-action"))!;
    expect(formatLimitLabelLines(actionLabel, { showValueLabels: true, maxWidthPx: 260, fontSize: 13 }).join(" "))
      .toBe("Action limit* = 48");
  });

  it("wraps a long merged label onto two lines when it does not fit the right margin", () => {
    const result = makeResult([makePoint(1, 12, 30, 45, 60)]);
    const entries = extractLimitEntries(
      "individuals",
      result,
      { showConfiguredLimits: true, showLowerLimits: false },
      NAMES
    );
    const tie = mergeLimitEntries(entries).find((m) => m.value === 45)!;
    const lines = formatLimitLabelLines(tie, { showValueLabels: true, maxWidthPx: 130, fontSize: 13 });
    expect(lines).toHaveLength(2);
    expect(lines.join(" ")).toContain("UCL");
    expect(lines.join(" ")).toContain("Action limit");
    expect(lines.join(" ")).toContain("45");
  });

  it("shortens labels to value only in compact mode and omits value when showValueLabels is false", () => {
    const result = makeResult([makePoint(1, 12, 30, 45, 60)]);
    const entries = extractLimitEntries(
      "individuals",
      result,
      { showConfiguredLimits: true, showLowerLimits: false },
      NAMES
    );
    const tie = mergeLimitEntries(entries).find((m) => m.value === 45)!;
    expect(formatLimitLabelLines(tie, { showValueLabels: true, maxWidthPx: 56, fontSize: 12, compact: true })).toEqual(["45"]);
    expect(formatLimitLabelLines(tie, { showValueLabels: false, maxWidthPx: 220, fontSize: 13 })).toEqual(["UCL / Action limit"]);
  });

  it("does not name limits that are null/missing", () => {
    const result = makeResult([makePoint(1, 12, null, null, null)], {
      limits: { alertUpper: null, actionUpper: null, alertLower: null, actionLower: null },
      mean: 12
    });
    const entries = extractLimitEntries(
      "individuals",
      result,
      { showConfiguredLimits: true, showLowerLimits: true },
      NAMES
    );
    expect(entries.map((e) => e.name)).toEqual(["X̄"]);
  });

  it("marks changed limits with asterisk and ended limits as (ended) without merging ended limits", () => {
    const result = makeResult([
      makePoint(1, 12, 30, 40, 60),
      makePoint(2, 18, 30, 48, 60),
      makePoint(3, 15, null, 48, 60)
    ], {
      limits: { alertUpper: 30, actionUpper: 48, alertLower: null, actionLower: null }
    });
    const entries = extractLimitEntries(
      "individuals",
      result,
      { showConfiguredLimits: true, showLowerLimits: false },
      NAMES
    );
    const merged = mergeLimitEntries(entries);
    const rendered = merged.map((m) => formatLimitLabelLines(m, { showValueLabels: true, maxWidthPx: 260, fontSize: 13 }).join(" "));

    // Changed active action limit uses asterisk (not "(latest)") and merges with equal UCL.
    expect(rendered).toContain("UCL / Action limit* = 48");
    // Ended alert limit is labelled "(ended)" and NEVER merged with +2SL = 30.
    expect(rendered).toContain("Alert limit (ended) = 30");
    expect(rendered).toContain("+2SL = 30");
  });

  it("merges limits within 1e-9 relative tolerance and disambiguates truly different limits with extra decimals", () => {
    const result = makeResult([
      makePoint(1, 12, 45.001, 45 + 1e-11, 60)
    ], {
      limits: { alertUpper: 45.004, actionUpper: 45, alertLower: null, actionLower: null }
    });
    const entries = extractLimitEntries(
      "individuals",
      result,
      { showConfiguredLimits: true, showLowerLimits: false },
      NAMES
    );
    const merged = mergeLimitEntries(entries);
    const rendered = merged.map((m) => formatLimitLabelLines(m, { showValueLabels: true, maxWidthPx: 260, fontSize: 13 }).join(" "));

    // 45 and 45 + 1e-11 are equal within 1e-9 relative tolerance -> merged.
    expect(rendered).toContain("UCL / Action limit = 45");
    // 45.001 and 45.004 differ -> NOT merged, and given enough decimals to tell apart.
    expect(rendered).toContain("+2SL = 45.004");
    expect(rendered).toContain("Alert limit = 45.001");
  });

  it("shows short names that fit in compact mode when value labels are off", () => {
    const result = makeResult([makePoint(1, 12, 30, 45, 60)]);
    const entries = extractLimitEntries(
      "individuals",
      result,
      { showConfiguredLimits: true, showLowerLimits: false },
      NAMES
    );
    const action = mergeLimitEntries(entries).find((m) => m.value === 45)!;
    const lines = formatLimitLabelLines(action, { showValueLabels: false, maxWidthPx: 54, fontSize: 12, compact: true });
    expect(lines.join(" ")).toContain("UCL");
    expect(lines.join(" ")).toContain("Action");
    expect(lines.join(" ")).not.toContain("Action limit");
  });
});

describe("resolveLimitLabelPositions", () => {
  it("keeps uncrowded labels at their true Y with no leader", () => {
    const placed = resolveLimitLabelPositions(
      [
        { id: "a", targetY: 40, lines: ["Spec = 60"] },
        { id: "b", targetY: 100, lines: ["UCL = 45"] },
        { id: "c", targetY: 160, lines: ["X̄ = 26.5"] }
      ],
      10,
      200,
      16,
      15
    );
    for (const p of placed) {
      expect(p.y).toBe(p.targetY);
      expect(p.needsLeader).toBe(false);
    }
  });

  it("separates close limits by at least 16 px and marks moved labels for leaders", () => {
    const placed = resolveLimitLabelPositions(
      [
        { id: "a", targetY: 100, lines: ["UCL = 45"] },
        { id: "b", targetY: 102, lines: ["Action limit = 44.5"] },
        { id: "c", targetY: 104, lines: ["+2SL = 44"] }
      ],
      20,
      220,
      16,
      15
    );
    for (let i = 1; i < placed.length; i++) {
      expect(placed[i].y - placed[i - 1].y).toBeGreaterThanOrEqual(16);
    }
    expect(placed.some((p) => p.needsLeader)).toBe(true);
  });

  it("keeps many crowded limits at least 16 px apart including two-line labels", () => {
    const inputs = Array.from({ length: 8 }, (_, i) => ({
      id: `l-${i}`,
      targetY: 80 + i * 2,
      lines: i === 2 ? ["UCL /", "Action limit = 45"] : [`L${i} = ${50 - i}`]
    }));
    const placed = resolveLimitLabelPositions(inputs, 20, 260, 16, 15);
    for (let i = 1; i < placed.length; i++) {
      const prev = placed[i - 1];
      const cur = placed[i];
      const extra = ((prev.lines.length - 1) * 15 + (cur.lines.length - 1) * 15) / 2;
      expect(cur.y - prev.y).toBeGreaterThanOrEqual(16 + extra - 0.001);
    }
  });

  it("fits 8 crowded labels (some 2-line) in moving range height by shrinking gap down to text height and expanding into safe bounds", () => {
    const inputs = Array.from({ length: 8 }, (_, i) => ({
      id: `mr-${i}`,
      targetY: 100 + i,
      // 5 two-line labels (5*15 = 75) + 7*13 = 91 -> 166px > 156px plot height, fits in 178px safe bounds [32, 210].
      lines: i < 5 ? ["UCL /", `Action limit = ${50 - i}`] : [`L${i} = ${40 - i}`]
    }));
    // Moving range plot area y=42..198 (156px tall), safe bounds hardMinY=32..hardMaxY=210 (above date ticks, below title).
    const placed = resolveLimitLabelPositions(inputs, 42, 198, 16, 15, 13, 32, 210);
    expect(placed).toHaveLength(8);
    expect(placed[0].y - ((placed[0].lines.length - 1) * 15) / 2).toBeLessThan(42);
    expect(placed[0].y - ((placed[0].lines.length - 1) * 15) / 2).toBeGreaterThanOrEqual(32 - 0.01);
    const last = placed[placed.length - 1];
    expect(last.y + ((last.lines.length - 1) * 15) / 2).toBeLessThanOrEqual(210 + 0.01);
    // No adjacent labels overlap (bottom baseline of prev <= top baseline of cur - 12.9).
    for (let i = 1; i < placed.length; i++) {
      const prevBottom = placed[i - 1].y + ((placed[i - 1].lines.length - 1) * 15) / 2;
      const curTop = placed[i].y - ((placed[i].lines.length - 1) * 15) / 2;
      expect(curTop - prevBottom).toBeGreaterThanOrEqual(12.9);
    }
  });
});
