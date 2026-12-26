import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import { DEFAULT_SETTINGS, type ControlChartPoint, type ControlChartResult, type ReferencePercentiles } from "../../types/controlChartTypes";
import { buildChartKeyModel } from "./chartKey";
import { percentileLines, percentileNote } from "./percentileLines";
import { SpcChart, type SpcChartOptions } from "./SpcCharts";

const point = (recordId: number, value: number): ControlChartPoint => ({
  recordId, referenceNumber: `R-${recordId}`, date: `2026-10-0${recordId}T08:00:00Z`, value, reportedValue: String(value),
  isImputed: false, movingRange: 3, resultLevel: "WithinLimit", inCalculation: true, rules: [],
  alertLimit: null, actionLimit: null, specLimit: null
});

const REF: ReferencePercentiles = { p95: 33, p99: 38, resultCount: 120, p95NearMaximum: false, p99NearMaximum: false };

function result(ref: Partial<ReferencePercentiles> | null = {}, settings: Partial<ControlChartResult["settings"]> = {}): ControlChartResult {
  return {
    testCode: "TAMC", testDisplayName: "TAMC", subjectName: "Room A", unit: "CFU", settings: { ...DEFAULT_SETTINGS, ...settings },
    capabilityBasis: "SpecLimit", imputedPointCount: 0,
    currentLimits: { alert: null, action: null, specLower: null, specUpper: null },
    statistics: {
      count: 3, mean: 20, median: 20, min: 10, max: 40, standardDeviation: 5, sigmaWithin: 5, sigmaUsed: 5,
      movingRangeMean: 3, movingRangeUcl: 9, movingRangeLcl: 0, belowMinimumPoints: false,
      limits: { alertUpper: 30, actionUpper: 45, alertLower: null, actionLower: null },
      movingRanges: [3, 3, 3], ruleViolations: [[], [], []],
      capability: { lsl: null, usl: null, cp: null, cpk: null, cpu: null, cpl: null, pp: null, ppk: null, observedPercentOutside: null, expectedPercentOutside: null },
      histogram: [], box: null, referencePercentiles: ref === null ? null : { ...REF, ...ref }
    },
    points: [point(1, 10), point(2, 20), point(3, 40)], monthly: [], limitTargets: []
  };
}

const OPTIONS: SpcChartOptions = {
  showLowerLimits: false, showConfiguredLimits: true, showRuleNumbers: true, showValueLabels: true, showPercentiles: true
};

afterEach(cleanup);

describe("percentile lines", () => {
  it.each(["individuals", "run", "scatter", "area", "bar"] as const)("draws P95 and P99 as the server sent them on %s", (kind) => {
    expect(percentileLines(kind, result(), true).map((l) => [l.percentile, l.value])).toEqual([[99, 38], [95, 33]]);
    expect(percentileLines(kind, result(), false)).toEqual([]);
  });

  it.each(["movingRange", "histogram", "boxplot", "monthly"] as const)("draws none on %s, which does not plot results", (kind) => {
    expect(percentileLines(kind, result(), true)).toEqual([]);
    expect(percentileNote(kind, result(), true)).toBeNull();
  });

  it("does not draw a percentile twice when it is the calculated limit already", () => {
    const same = result({}, { method: "Percentile" });
    expect(percentileLines("individuals", same, true)).toEqual([]);
    // A run chart draws no calculated limits, so there the lines are needed.
    expect(percentileLines("run", same, true)).toHaveLength(2);
    const other = result({}, { method: "Percentile", alertPercentile: 90, actionPercentile: 95 });
    expect(percentileLines("individuals", other, true).map((l) => l.percentile)).toEqual([99]);
  });

  it("says how many results they come from and which are close to the highest", () => {
    expect(percentileNote("individuals", result(), true)).toEqual({ labelKey: "controlChart.key.percentilesFrom", count: 120 });
    expect(percentileNote("individuals", result({ resultCount: 40, p99NearMaximum: true }), true))
      .toEqual({ labelKey: "controlChart.key.percentilesNearP99", count: 40 });
    expect(percentileNote("individuals", result({ resultCount: 12, p95NearMaximum: true, p99NearMaximum: true }), true))
      .toEqual({ labelKey: "controlChart.key.percentilesNearBoth", count: 12 });
    expect(percentileNote("individuals", result({ p99NearMaximum: true }), false)).toBeNull();
    // Drawn as limits, so the warning stays even with the extra lines off.
    expect(percentileNote("individuals", result({ p99NearMaximum: true }, { method: "Percentile" }), false)?.labelKey)
      .toBe("controlChart.key.percentilesNearP99");
  });
});

describe("percentile names", () => {
  const lineOf = (r: ControlChartResult, id: string) => {
    const line = buildChartKeyModel(["individuals", "movingRange"], r, OPTIONS).lines.find((l) => l.styleId === id);
    return line && [line.labelKey, line.labelParams?.value];
  };

  it("names the limits P95 and P99 when percentiles are the method, and follows other percentiles", () => {
    expect(lineOf(result({}, { method: "Percentile" }), "alertCalc")).toEqual(["controlChart.key.percentile", 95]);
    expect(lineOf(result({}, { method: "Percentile", actionPercentile: 97.5 }), "actionCalc")).toEqual(["controlChart.key.percentileMrUcl", 97.5]);
    expect(lineOf(result(), "actionCalc")).toEqual(["controlChart.key.uclOnly", undefined]);
  });

  it("writes them on the report picture with the note inside it", () => {
    const { container } = render(
      <PinnedLightTheme>
        <SpcChart kind="individuals" width={960} height={340} options={OPTIONS}
          result={result({ resultCount: 12, p95NearMaximum: true, p99NearMaximum: true })} />
      </PinnedLightTheme>
    );
    const texts = [...container.querySelectorAll("svg.recharts-surface text")].map((n) => n.textContent);
    expect(texts).toContain("P95 = 33");
    expect(texts).toContain("P99 = 38");
    expect(texts).toContain("UCL = 45");
    expect(texts).toContain("Percentiles from only 12 results: P95 and P99 are close to the highest result");
    const surface = container.querySelector("svg.recharts-surface")!;
    const note = [...surface.querySelectorAll("text")].find((n) => n.textContent?.startsWith("Percentiles from"))!;
    expect(Number(note.getAttribute("y"))).toBeLessThan(Number(surface.getAttribute("height")) - 6);
    expect(container.querySelectorAll('.recharts-reference-line line[stroke-dasharray="8 2 2 2 2 2"]')).toHaveLength(1);
    expect(container.querySelectorAll('.recharts-reference-line line[stroke-dasharray="8 2 2 2 2 2 2 2"]')).toHaveLength(1);
  });

  it("draws and names one line when alert and action use the same percentile", () => {
    const same = result({}, { method: "Percentile", alertPercentile: 90, actionPercentile: 90 });
    same.statistics.limits = { alertUpper: 30, actionUpper: 30, alertLower: null, actionLower: null };
    expect(lineOf(same, "alertCalc")).toBeUndefined();
    const { container } = render(
      <PinnedLightTheme>
        <SpcChart kind="individuals" width={960} height={340} options={{ ...OPTIONS, showPercentiles: false }} result={same} />
      </PinnedLightTheme>
    );
    const texts = [...container.querySelectorAll("svg.recharts-surface text")].map((n) => n.textContent);
    expect(texts).toContain("P90 = 30");
    // The mean and the one limit.
    expect(container.querySelectorAll(".recharts-reference-line line")).toHaveLength(2);
  });

  it("draws the percentiles under a limit with the same value", () => {
    const { container } = render(
      <PinnedLightTheme>
        <SpcChart kind="individuals" width={960} height={340} options={OPTIONS} result={result({ p99: 45 })} />
      </PinnedLightTheme>
    );
    const dashes = [...container.querySelectorAll(".recharts-reference-line line")].map((n) => n.getAttribute("stroke-dasharray"));
    expect(dashes.indexOf("8 2 2 2 2 2 2 2")).toBe(0);
    expect(dashes).toHaveLength(5);
  });

  it("replaces +2SL and UCL on the picture for the percentile method", () => {
    const { container } = render(
      <PinnedLightTheme>
        <SpcChart kind="individuals" width={960} height={340} options={OPTIONS} result={result({}, { method: "Percentile" })} />
      </PinnedLightTheme>
    );
    const texts = [...container.querySelectorAll("svg.recharts-surface text")].map((n) => n.textContent);
    expect(texts).toContain("P95 = 30");
    expect(texts).toContain("P99 = 45");
    expect(texts.some((x) => /UCL|2SL/.test(x ?? ""))).toBe(false);
  });
});
