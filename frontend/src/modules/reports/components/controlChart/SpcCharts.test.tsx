import { cleanup, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import type { ControlChartPoint, ControlChartResult } from "../../types/controlChartTypes";
import { SpcChart, SpcChartOptions } from "./SpcCharts";

// jsdom has no layout, and Recharts turns a pointer position into chart
// coordinates from the measured size of its wrapper element. Report the
// chart's size for that one element so a hover resolves to a data point;
// the chart itself, its legend and its axes are untouched.
const CHART_WIDTH = 900;
const CHART_HEIGHT = 400;
const isChartWrapper = (el: Element) => el.classList.contains("recharts-wrapper");
const originals = {
  offsetWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth"),
  offsetHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight"),
  rect: HTMLElement.prototype.getBoundingClientRect
};

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get(this: HTMLElement) { return isChartWrapper(this) ? CHART_WIDTH : 0; }
  });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get(this: HTMLElement) { return isChartWrapper(this) ? CHART_HEIGHT : 0; }
  });
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    return isChartWrapper(this)
      ? ({ x: 0, y: 0, left: 0, top: 0, right: CHART_WIDTH, bottom: CHART_HEIGHT, width: CHART_WIDTH, height: CHART_HEIGHT, toJSON: () => ({}) } as DOMRect)
      : originals.rect.call(this);
  };
});

afterAll(() => {
  if (originals.offsetWidth) Object.defineProperty(HTMLElement.prototype, "offsetWidth", originals.offsetWidth);
  if (originals.offsetHeight) Object.defineProperty(HTMLElement.prototype, "offsetHeight", originals.offsetHeight);
  HTMLElement.prototype.getBoundingClientRect = originals.rect;
});

afterEach(cleanup);

const OPTIONS: SpcChartOptions = { showLowerLimits: false, showConfiguredLimits: false, showRuleNumbers: false, showValueLabels: false };

function point(recordId: number, referenceNumber: string, date: string, value: number, reportedValue: string, isImputed: boolean): ControlChartPoint {
  return {
    recordId, referenceNumber, date, value, reportedValue, isImputed, movingRange: null, resultLevel: "WithinLimit",
    inCalculation: true, rules: [], alertLimit: null, actionLimit: null, specLimit: null
  };
}

// Three samples share 10 Sept, as in production: several samples are tested
// on one day, so the date label repeats along the X axis.
const POINTS: ControlChartPoint[] = [
  point(1, "FP0926052", "2026-09-09T08:00:00Z", 30, "30 cfu/g", false),
  point(2, "FP0926055", "2026-09-10T08:00:00Z", 10, "<20 cfu/g", true),
  point(3, "FP0926056", "2026-09-10T08:00:00Z", 10, "<20 cfu/g", true),
  point(4, "FP0926058", "2026-09-10T08:00:00Z", 140, "140 cfu/g", false),
  point(5, "FP0926060", "2026-09-12T08:00:00Z", 12, "12 cfu/g", false)
];

const RESULT = {
  testCode: "TAMC", testDisplayName: "TAMC", subjectName: "Perfectil Hair Extra Tab", unit: "cfu/g",
  statistics: { limits: { actionUpper: 59, alertUpper: 29, alertLower: null, actionLower: null }, mean: 20, movingRangeMean: null, movingRangeUcl: null },
  points: POINTS, monthly: [], limitTargets: []
} as unknown as ControlChartResult;

describe("SpcChart tooltip", () => {
  it.each(POINTS.map((p, i) => [p.referenceNumber, i] as const))(
    "shows the sample under the cursor, not the first sample of the same day (%s)",
    async (referenceNumber, index) => {
      const user = userEvent.setup();
      const { container } = render(
        <PinnedLightTheme><SpcChart kind="individuals" result={RESULT} options={OPTIONS} width={CHART_WIDTH} height={CHART_HEIGHT} /></PinnedLightTheme>
      );

      // The "Result" line is the last .recharts-line-dots group; its dots are in data order.
      // Recharts draws them a tick after mounting.
      const resultDots = () => {
        const groups = container.querySelectorAll(".recharts-line-dots");
        return groups.length === 0 ? [] : Array.from(groups[groups.length - 1].children);
      };
      await waitFor(() => expect(resultDots()).toHaveLength(POINTS.length));
      const dot = resultDots()[index].querySelector("circle, rect")!;
      const x = Number(dot.getAttribute("cx") ?? Number(dot.getAttribute("x")) + 4.5);
      const y = Number(dot.getAttribute("cy") ?? Number(dot.getAttribute("y")) + 4.5);

      await user.pointer({ target: container.querySelector(".recharts-wrapper")!, coords: { clientX: x, clientY: y } });

      // Recharts applies a hover on an animation frame: wait for the tooltip to
      // name *some* sample, then check it names the one that was hovered.
      const tooltipText = () => container.querySelector(".recharts-tooltip-wrapper")?.textContent ?? "";
      await waitFor(() => expect(tooltipText()).toMatch(/FP\d+/));
      expect(tooltipText()).toContain(referenceNumber);
      // The reported value already carries its unit; the tooltip must not add it again.
      expect(tooltipText()).toContain(`Result: ${POINTS[index].reportedValue}`);
      expect(tooltipText()).not.toMatch(/cfu\/g\s+cfu\/g/i);
      // Tooltip carries full calendar date with 4-digit year, clock time and zone.
      expect(tooltipText()).toMatch(/\d{2} Sept? 2026, \d{2}:\d{2} [A-Za-z][A-Za-z0-9+:-]*/);
    }
  );

  it("shows a four-digit year on the X axis", async () => {
    const { container } = render(
      <PinnedLightTheme><SpcChart kind="individuals" result={RESULT} options={OPTIONS} width={CHART_WIDTH} height={CHART_HEIGHT} /></PinnedLightTheme>
    );
    await waitFor(() => {
      const texts = Array.from(container.querySelectorAll("svg text")).map((el) => el.textContent ?? "");
      const dateTicks = texts.filter((t) => /^\d{2} Sept? \d{2,4}$/.test(t));
      expect(dateTicks.length).toBeGreaterThan(0);
      expect(dateTicks.every((t) => /\b2026\b/.test(t))).toBe(true);
    });
  });

  it("shows shared status word in tooltip instead of raw enum text", async () => {
    const user = userEvent.setup();
    const res = {
      ...RESULT,
      points: [
        POINTS[0],
        { ...point(10, "FP-OOS", "2026-09-10T08:00:00Z", 150, "150 cfu/g", false), resultLevel: "OutOfSpecification" as const },
        POINTS[4]
      ]
    } as unknown as ControlChartResult;
    const { container } = render(
      <PinnedLightTheme><SpcChart kind="individuals" result={res} options={OPTIONS} width={CHART_WIDTH} height={CHART_HEIGHT} /></PinnedLightTheme>
    );
    await waitFor(() => expect(container.querySelector('.recharts-line-dots [data-marker="oos"]')).toBeTruthy());
    const dot = container.querySelector('.recharts-line-dots [data-marker="oos"] polygon')!;
    const pts = dot.getAttribute("points")!.trim().split(/\s+/).map((pair) => pair.split(",").map(Number));
    const cx = pts.reduce((sum, p) => sum + p[0], 0) / pts.length;
    const cy = pts.reduce((sum, p) => sum + p[1], 0) / pts.length;
    await user.pointer({ target: container.querySelector(".recharts-wrapper")!, coords: { clientX: cx, clientY: cy } });

    await waitFor(() => {
      const text = container.querySelector(".recharts-tooltip-wrapper")?.textContent ?? "";
      expect(text).toContain("Out of Specification");
      expect(text).not.toContain("OutOfSpecification");
    });
  });
});

describe("SpcChart markers and limit labels", () => {
  const mixedPoints: ControlChartPoint[] = [
    { ...point(1, "R1", "2026-09-01T08:00:00Z", 10, "10 cfu/g", false), resultLevel: "WithinLimit", rules: [], movingRange: null, movingRangeOutsideLimits: false },
    { ...point(2, "R2", "2026-09-02T08:00:00Z", 12, "12 cfu/g", false), resultLevel: "WithinLimit", rules: [2], movingRange: 2, movingRangeOutsideLimits: false },
    { ...point(3, "R3", "2026-09-03T08:00:00Z", 30, "30 cfu/g", false), resultLevel: "AlertLevel", rules: [], movingRange: 18, movingRangeOutsideLimits: false },
    { ...point(4, "R4", "2026-09-04T08:00:00Z", 50, "50 cfu/g", false), resultLevel: "ActionLevel", rules: [], movingRange: 20, movingRangeOutsideLimits: false },
    { ...point(5, "R5", "2026-09-05T08:00:00Z", 120, "120 cfu/g", false), resultLevel: "OutOfSpecification", rules: [], movingRange: 70, movingRangeOutsideLimits: true },
    { ...point(6, "R6", "2026-09-06T08:00:00Z", 35, "35 cfu/g", false), resultLevel: "AlertLevel", rules: [1], movingRange: 85, movingRangeOutsideLimits: false },
    { ...point(7, "R7", "2026-09-07T08:00:00Z", 55, "55 cfu/g", false), resultLevel: "ActionLevel", rules: [1], movingRange: 20, movingRangeOutsideLimits: false },
    { ...point(8, "R8", "2026-09-08T08:00:00Z", 130, "130 cfu/g", false), resultLevel: "OutOfSpecification", rules: [1, 2], movingRange: 75, movingRangeOutsideLimits: false }
  ];
  const mixedResult = {
    testCode: "TAMC", testDisplayName: "TAMC", subjectName: "Room A", unit: "cfu/g",
    statistics: {
      limits: { actionUpper: 59, alertUpper: 29, alertLower: null, actionLower: null },
      mean: 20, movingRangeMean: 10, movingRangeUcl: 32.67, movingRangeLcl: 0,
      histogram: [{ from: 0, to: 50, count: 5, expectedCount: 4.5 }],
      capability: { lsl: 0, usl: 100 }
    },
    points: mixedPoints, monthly: [], limitTargets: []
  } as unknown as ControlChartResult;

  it("renders the HTML marker key (and no SVG key) on screen without width", async () => {
    const { container } = render(
      <PinnedLightTheme>
        <SpcChart kind="individuals" result={mixedResult} options={{ ...OPTIONS, showRuleNumbers: true }} height={CHART_HEIGHT} />
      </PinnedLightTheme>
    );
    const legend = container.querySelector('section[aria-label="Marker key"]')!;
    expect(legend.textContent).toContain("Result");
    expect(legend.textContent).toContain("Failed SPC rule");
    expect(legend.textContent).toContain("Alert level");
    expect(legend.textContent).toContain("Action level");
    expect(legend.textContent).toContain("Out of specification");
    expect(legend.textContent).toContain("Failed rule and alert level");
    expect(legend.textContent).toContain("Failed rule and action level");
    expect(legend.textContent).toContain("Failed rule and out of specification");
    expect(legend.textContent).toContain("number = failed rule");
    expect(legend.textContent).not.toContain("Hollow = excluded from limits");
    expect(legend.textContent).not.toContain("Moving range outside limits");
    expect(container.querySelector('svg.recharts-surface [data-marker-legend="svg"]')).toBeNull();
  });

  it("renders distinct markers and draws the marker key inside the SVG surface in capture mode with reserved space below the X axis and no HTML duplicate", async () => {
    const { container, rerender } = render(
      <PinnedLightTheme>
        <SpcChart kind="individuals" result={mixedResult} options={{ ...OPTIONS, showRuleNumbers: true }} width={CHART_WIDTH} height={CHART_HEIGHT} />
      </PinnedLightTheme>
    );
    await waitFor(() => {
      for (const marker of ["normal", "rule", "alert", "action", "oos", "rule-alert", "rule-action", "rule-oos"]) {
        expect(container.querySelector(`.recharts-line-dots [data-marker="${marker}"]`)).toBeTruthy();
      }
      expect(container.querySelector('svg.recharts-surface [data-marker-legend="svg"]')).toBeTruthy();
    });
    expect(container.querySelector('section[aria-label="Marker key"]')).toBeNull();
    const svgLegend = container.querySelector('svg.recharts-surface [data-marker-legend="svg"]')!;
    const legendText = svgLegend.textContent ?? "";
    expect(legendText).toContain("Result");
    expect(legendText).toContain("Failed SPC rule");
    expect(legendText).toContain("Alert level");
    expect(legendText).toContain("Action level");
    expect(legendText).toContain("Out of specification");
    expect(legendText).toContain("Failed rule and alert level");
    expect(legendText).toContain("Failed rule and action level");
    expect(legendText).toContain("Failed rule and out of specification");
    expect(legendText).toContain("number = failed rule");
    expect(legendText).not.toContain("Moving range outside limits");

    // Reserved band sits strictly below every X-axis tick text (no overlap with plot or ticks).
    const maxTickY = Math.max(
      ...Array.from(container.querySelectorAll(".recharts-cartesian-axis-tick text")).map((el) => Number(el.getAttribute("y") ?? 0))
    );
    const minLegendY = Math.min(
      ...Array.from(svgLegend.querySelectorAll("text")).map((el) => Number(el.getAttribute("y") ?? Infinity))
    );
    expect(minLegendY).toBeGreaterThan(maxTickY);

    // Without special markers, capture mode still lists only the normal result shape and lines present.
    rerender(
      <PinnedLightTheme>
        <SpcChart kind="individuals" result={RESULT} options={OPTIONS} width={CHART_WIDTH} height={CHART_HEIGHT} />
      </PinnedLightTheme>
    );
    await waitFor(() => expect(container.querySelectorAll('.recharts-line-dots [data-marker="normal"]')).toHaveLength(POINTS.length));
    const basicLegendText = container.querySelector('svg.recharts-surface [data-marker-legend="svg"]')?.textContent ?? "";
    expect(basicLegendText).toContain("Result");
    expect(basicLegendText).not.toContain("Failed SPC rule");
    expect(basicLegendText).not.toContain("Alert level");
    expect(container.querySelector('section[aria-label="Marker key"]')).toBeNull();
  });

  it("shows only normal shape and active lines when every point is in limit with no failed rules", async () => {
    const { container } = render(
      <PinnedLightTheme>
        <SpcChart kind="individuals" result={RESULT} options={OPTIONS} width={CHART_WIDTH} height={CHART_HEIGHT} />
      </PinnedLightTheme>
    );
    await waitFor(() => expect(container.querySelectorAll('.recharts-line-dots [data-marker="normal"]')).toHaveLength(POINTS.length));
    const legendText = container.querySelector('svg.recharts-surface [data-marker-legend="svg"]')?.textContent ?? "";
    expect(legendText).toContain("Result");
    expect(legendText).not.toContain("Alert level");
    expect(legendText).not.toContain("Action level");
    expect(legendText).not.toContain("Out of specification");
    expect(legendText).not.toContain("Failed SPC rule");
    expect(container.querySelector('section[aria-label="Marker key"]')).toBeNull();
  });

  it("uses movingRangeOutsideLimits from the server on the moving range chart", async () => {
    const { container } = render(
      <PinnedLightTheme>
        <SpcChart kind="movingRange" result={mixedResult} options={OPTIONS} width={CHART_WIDTH} height={CHART_HEIGHT} />
      </PinnedLightTheme>
    );
    await waitFor(() => {
      // Only point 5 (index 4) has movingRangeOutsideLimits: true; points 6 & 8 have larger MR values but flag=false.
      expect(container.querySelectorAll('.recharts-line-dots [data-marker="mr-outside"]')).toHaveLength(1);
    });
    expect(container.querySelector('svg.recharts-surface [data-marker-legend="svg"]')?.textContent).toContain("Moving range outside limits");
  });

  it("renders markers above bars on the bar chart", async () => {
    const { container } = render(
      <PinnedLightTheme>
        <SpcChart kind="bar" result={mixedResult} options={{ ...OPTIONS, showRuleNumbers: true }} width={CHART_WIDTH} height={CHART_HEIGHT} />
      </PinnedLightTheme>
    );
    await waitFor(() => {
      expect(container.querySelector('.recharts-bar [data-marker="oos"]')).toBeTruthy();
      expect(container.querySelector('.recharts-bar [data-marker="alert"]')).toBeTruthy();
      expect(container.querySelector('.recharts-bar [data-marker="action"]')).toBeTruthy();
    });
  });

  it("reserves top space on the bar chart only when a marker occurs above bars and keeps rule numbers clear of the legend and top edge", async () => {
    const { container, rerender } = render(
      <PinnedLightTheme>
        <SpcChart kind="bar" result={mixedResult} options={{ ...OPTIONS, showRuleNumbers: true }} width={CHART_WIDTH} height={CHART_HEIGHT} />
      </PinnedLightTheme>
    );
    await waitFor(() => expect(container.querySelector('.recharts-bar [data-marker="rule-oos"]')).toBeTruthy());
    const ruleText = Array.from(container.querySelectorAll(".recharts-bar text")).find((el) => el.textContent === "1,2")!;
    const ruleY = Number(ruleText.getAttribute("y"));
    const ruleFontSize = Number(ruleText.getAttribute("font-size") ?? 10);
    // Tallest bar (value 130, rule-oos) rule text top edge must stay below the SVG title band (28px) and never clip above y=0.
    const ruleTopY = ruleY - ruleFontSize;
    const titleBottomY = 28;
    expect(ruleTopY).toBeGreaterThanOrEqual(titleBottomY);

    const markedBarTop = Math.min(
      ...Array.from(container.querySelectorAll(".recharts-bar rect")).map((el) => Number(el.getAttribute("y") ?? Infinity))
    );

    rerender(
      <PinnedLightTheme>
        <SpcChart kind="bar" result={RESULT} options={{ ...OPTIONS, showRuleNumbers: true }} width={CHART_WIDTH} height={CHART_HEIGHT} />
      </PinnedLightTheme>
    );
    await waitFor(() => expect(container.querySelectorAll(".recharts-bar rect")).toHaveLength(POINTS.length));
    const unmarkedBarTop = Math.min(
      ...Array.from(container.querySelectorAll(".recharts-bar rect")).map((el) => Number(el.getAttribute("y") ?? Infinity))
    );
    // Without markers above bars, the bar chart does not reserve extra top margin.
    expect(unmarkedBarTop).toBeLessThan(markedBarTop);
  });

  it("always labels limit lines with their name and adds the value only when showValueLabels is true", async () => {
    const { container, rerender } = render(
      <PinnedLightTheme>
        <SpcChart kind="individuals" result={mixedResult} options={{ ...OPTIONS, showValueLabels: false }} width={CHART_WIDTH} height={CHART_HEIGHT} />
      </PinnedLightTheme>
    );
    await waitFor(() => {
      const texts = Array.from(container.querySelectorAll("svg text")).map((el) => el.textContent ?? "");
      expect(texts).toContain("UCL");
      expect(texts).toContain("+2SL");
      expect(texts.some((t) => t.startsWith("UCL ="))).toBe(false);
    });

    rerender(
      <PinnedLightTheme>
        <SpcChart kind="individuals" result={mixedResult} options={{ ...OPTIONS, showValueLabels: true }} width={CHART_WIDTH} height={CHART_HEIGHT} />
      </PinnedLightTheme>
    );
    await waitFor(() => {
      const texts = Array.from(container.querySelectorAll("svg text")).map((el) => el.textContent ?? "");
      expect(texts).toContain("UCL = 59");
      expect(texts).toContain("+2SL = 29");
    });

    rerender(
      <PinnedLightTheme>
        <SpcChart kind="histogram" result={mixedResult} options={{ ...OPTIONS, showValueLabels: false }} width={CHART_WIDTH} height={CHART_HEIGHT} />
      </PinnedLightTheme>
    );
    await waitFor(() => {
      const texts = Array.from(container.querySelectorAll("svg text")).map((el) => el.textContent ?? "");
      expect(texts).toContain("LSL");
      expect(texts).toContain("USL");
      expect(texts.some((t) => t.startsWith("USL ="))).toBe(false);
    });
  });

  it("renders combined states inside an 18 px red square frame with white-halo rule numbers above and keeps titles and both date axes", async () => {
    const { container } = render(
      <PinnedLightTheme>
        <>
          <SpcChart kind="individuals" result={mixedResult} options={{ ...OPTIONS, showRuleNumbers: true, showConfiguredLimits: true }} width={960} height={340} hideKey />
          <SpcChart kind="movingRange" result={mixedResult} options={{ ...OPTIONS, showRuleNumbers: true, showConfiguredLimits: true }} width={960} height={240} hideKey />
        </>
      </PinnedLightTheme>
    );
    await waitFor(() => {
      const titles = Array.from(container.querySelectorAll('svg [data-chart-title="svg"]')).map((el) => el.textContent);
      expect(titles).toEqual(["Individuals (I)", "Moving Range (MR)"]);
      for (const combined of ["rule-alert", "rule-action", "rule-oos"]) {
        const frame = container.querySelector(`[data-marker="${combined}"] rect[data-frame="18"]`);
        expect(frame).toBeTruthy();
        expect(frame?.getAttribute("width")).toBe("18");
        expect(frame?.getAttribute("height")).toBe("18");
      }
      const haloLabels = container.querySelectorAll('svg text[data-rule-label="true"]');
      expect(haloLabels.length).toBeGreaterThan(0);
      expect(haloLabels[0].getAttribute("paint-order")).toBe("stroke");
      // Both Individuals and Moving Range keep their own date axis with 4-digit year.
      const svgs = Array.from(container.querySelectorAll("svg.recharts-surface"));
      expect(svgs).toHaveLength(2);
      for (const svg of svgs) {
        const allTicks = Array.from(svg.querySelectorAll("text")).map((el) => el.textContent ?? "");
        const dateTicks = allTicks.filter((txt) => /^\d{2} [A-Za-z]{3,4} 2026$/.test(txt));
        expect(dateTicks.length, `texts=${JSON.stringify(allTicks)}`).toBeGreaterThan(0);
      }
      // Neither plot draws an embedded key when hideKey is set (one shared key sits below both).
      expect(container.querySelectorAll('[data-marker-legend="svg"]')).toHaveLength(0);
    });
  });

  it("keeps identical plot left and right edges for 2-digit and 5-digit Y axes", async () => {
    const twoDigit = {
      ...mixedResult,
      points: mixedResult.points.map((p, i) => ({ ...p, value: 10 + i * 5 })),
      statistics: { ...mixedResult.statistics, mean: 25, limits: { alertUpper: 40, actionUpper: 55, alertLower: null, actionLower: null } }
    } as unknown as ControlChartResult;
    const fiveDigit = {
      ...mixedResult,
      points: mixedResult.points.map((p, i) => ({ ...p, value: 10000 + i * 5000 })),
      statistics: { ...mixedResult.statistics, mean: 25000, limits: { alertUpper: 40000, actionUpper: 55000, alertLower: null, actionLower: null } }
    } as unknown as ControlChartResult;

    const { container } = render(
      <PinnedLightTheme>
        <>
          <SpcChart kind="individuals" result={twoDigit} options={OPTIONS} width={960} height={300} hideKey />
          <SpcChart kind="individuals" result={fiveDigit} options={OPTIONS} width={960} height={300} hideKey />
        </>
      </PinnedLightTheme>
    );
    await waitFor(() => {
      const yLines = Array.from(container.querySelectorAll("svg.recharts-surface .recharts-yAxis .recharts-cartesian-axis-line"));
      const xLines = Array.from(container.querySelectorAll("svg.recharts-surface .recharts-xAxis .recharts-cartesian-axis-line"));
      expect(yLines).toHaveLength(2);
      expect(xLines).toHaveLength(2);
      // Must use fixed PLOT_LEFT_MARGIN (16) + Y_AXIS_WIDTH (76) = 92 so 5-digit ticks fit without moving the edge.
      expect(Number(yLines[0].getAttribute("x1"))).toBe(92);
      expect(Number(yLines[1].getAttribute("x1"))).toBe(92);
      expect(Number(xLines[0].getAttribute("x1"))).toBe(Number(xLines[1].getAttribute("x1")));
      expect(Number(xLines[0].getAttribute("x2"))).toBe(Number(xLines[1].getAttribute("x2")));
    });
  });

  it("merges tied configured and calculated limits in the rendered SVG and names spec in full", async () => {
    const tiedResult = {
      ...mixedResult,
      points: mixedResult.points.map((p) => ({ ...p, alertLimit: 30, actionLimit: 45, specLimit: 60 })),
      statistics: {
        ...mixedResult.statistics,
        mean: 26.5,
        limits: { alertUpper: 30, actionUpper: 45, alertLower: null, actionLower: null }
      }
    } as unknown as ControlChartResult;

    const { container } = render(
      <PinnedLightTheme>
        <SpcChart
          kind="individuals"
          result={tiedResult}
          options={{ ...OPTIONS, showConfiguredLimits: true, showValueLabels: true }}
          width={960}
          height={340}
        />
      </PinnedLightTheme>
    );
    await waitFor(() => {
      const limitTexts = Array.from(container.querySelectorAll('[data-limit-labels="true"] text')).map((el) => el.textContent ?? "");
      expect(limitTexts.some((txt) => txt.includes("Spec = 60"))).toBe(true);
      expect(limitTexts.some((txt) => txt.includes("UCL / Action limit = 45"))).toBe(true);
      expect(limitTexts.some((txt) => txt.includes("+2SL / Alert limit = 30"))).toBe(true);
      expect(limitTexts.some((txt) => /Cfg\s*(Act|Alt)/i.test(txt))).toBe(false);
    });
  });

  it("renders run, scatter, area, boxplot and monthly charts cleanly with unified key and configured lines", async () => {
    const withMonthly = {
      ...mixedResult,
      points: mixedResult.points.map((p) => ({ ...p, alertLimit: 30, actionLimit: 45, specLimit: 60 })),
      currentLimits: { alert: 30, action: 45, specLower: null, specUpper: 60 },
      monthly: [{
        month: "2026-09", count: 8, mean: 40,
        box: { min: 10, lowerWhisker: 10, q1: 25, median: 35, q3: 55, upperWhisker: 70, max: 130, outliers: [130] }
      }]
    } as unknown as ControlChartResult;

    for (const kind of ["run", "scatter", "area", "boxplot", "monthly"] as const) {
      const { container, unmount } = render(
        <PinnedLightTheme>
          <SpcChart kind={kind} result={withMonthly} options={{ ...OPTIONS, showConfiguredLimits: true, showValueLabels: true }} width={960} height={340} />
        </PinnedLightTheme>
      );
      await waitFor(() => {
        expect(container.querySelector("svg.recharts-surface")).toBeTruthy();
        expect(container.querySelector('[data-limit-labels="true"]')).toBeTruthy();
        expect(container.querySelector('[data-marker-legend="svg"]')).toBeTruthy();
      });
      unmount();
    }
  });

  it("draws every excluded point state hollow with its own state shape and keeps key tall enough without 6 px clipping", async () => {
    const excludedPoints: ControlChartPoint[] = [
      { ...point(1, "E1", "2026-09-01T08:00:00Z", 10, "10", false), inCalculation: false, resultLevel: "WithinLimit", rules: [] },
      { ...point(2, "E2", "2026-09-02T08:00:00Z", 12, "12", false), inCalculation: false, resultLevel: "WithinLimit", rules: [2] },
      { ...point(3, "E3", "2026-09-03T08:00:00Z", 30, "30", false), inCalculation: false, resultLevel: "AlertLevel", rules: [] },
      { ...point(4, "E4", "2026-09-04T08:00:00Z", 50, "50", false), inCalculation: false, resultLevel: "ActionLevel", rules: [] },
      { ...point(5, "E5", "2026-09-05T08:00:00Z", 120, "120", false), inCalculation: false, resultLevel: "OutOfSpecification", rules: [], movingRange: 70, movingRangeOutsideLimits: true },
      { ...point(6, "E6", "2026-09-06T08:00:00Z", 35, "35", false), inCalculation: false, resultLevel: "AlertLevel", rules: [1] },
      { ...point(7, "E7", "2026-09-07T08:00:00Z", 55, "55", false), inCalculation: false, resultLevel: "ActionLevel", rules: [1] },
      { ...point(8, "E8", "2026-09-08T08:00:00Z", 130, "130", false), inCalculation: false, resultLevel: "OutOfSpecification", rules: [1] }
    ];
    const excludedRes = { ...mixedResult, points: excludedPoints } as unknown as ControlChartResult;

    const { container, unmount } = render(
      <PinnedLightTheme>
        <SpcChart kind="individuals" result={excludedRes} options={{ ...OPTIONS, showRuleNumbers: true }} width={960} height={340} />
      </PinnedLightTheme>
    );
    await waitFor(() => {
      for (const marker of ["normal", "rule", "alert", "action", "oos", "rule-alert", "rule-action", "rule-oos"]) {
        const el = container.querySelector(`.recharts-line-dots [data-marker="${marker}"]`);
        expect(el, `missing ${marker}`).toBeTruthy();
        expect(el?.getAttribute("data-hollow"), `${marker} should be hollow`).toBe("true");
      }
      const key = container.querySelector('[data-marker-legend="svg"]')!;
      expect(key.textContent).toContain("Hollow = excluded from limits");
      // Capture SVG height must fit the full row bottom (7.5 px below baseline) plus 6 px bottom pad.
      const svg = container.querySelector("svg.recharts-surface")!;
      const svgH = Number(svg.getAttribute("height"));
      const maxKeyY = Math.max(...Array.from(key.querySelectorAll("text")).map((t) => Number(t.getAttribute("y") ?? 0)));
      expect(svgH).toBeGreaterThanOrEqual(maxKeyY + 13.5);
    });
    unmount();

    const mrRender = render(
      <PinnedLightTheme>
        <SpcChart kind="movingRange" result={excludedRes} options={OPTIONS} width={960} height={240} />
      </PinnedLightTheme>
    );
    await waitFor(() => {
      const mrCross = mrRender.container.querySelector('.recharts-line-dots [data-marker="mr-outside"]');
      expect(mrCross).toBeTruthy();
      expect(mrCross?.getAttribute("data-hollow")).toBe("true");
    });
    mrRender.unmount();
  });

  it("draws an isolated single-point configured limit segment without connectNulls", async () => {
    const isolatedRes = {
      ...mixedResult,
      points: [
        { ...point(1, "I1", "2026-09-01T08:00:00Z", 10, "10", false), alertLimit: null },
        { ...point(2, "I2", "2026-09-02T08:00:00Z", 20, "20", false), alertLimit: 30 },
        { ...point(3, "I3", "2026-09-03T08:00:00Z", 15, "15", false), alertLimit: null }
      ]
    } as unknown as ControlChartResult;

    const { container } = render(
      <PinnedLightTheme>
        <SpcChart kind="individuals" result={isolatedRes} options={{ ...OPTIONS, showConfiguredLimits: true }} width={960} height={340} />
      </PinnedLightTheme>
    );
    await waitFor(() => {
      expect(container.querySelector('[data-isolated-limit="alertLimit"]')).toBeTruthy();
    });
  });
});
