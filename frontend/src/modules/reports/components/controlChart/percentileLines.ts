import type { ChartKind, ControlChartResult } from "../../types/controlChartTypes";

type PlotKind = Exclude<ChartKind, "imr">;

export interface PercentileLine {
  styleId: "p95" | "p99";
  percentile: 95 | 99;
  value: number;
}

export interface PercentileNote {
  labelKey: string;
  count: number;
}

const VALUE_KINDS = new Set<PlotKind>(["individuals", "run", "scatter", "area", "bar"]);

// The percentiles the calculated limits themselves stand for, when that is the chosen method.
export function limitPercentiles(result: ControlChartResult): { alert: number; action: number } | null {
  const s = result.settings;
  return s?.method === "Percentile" ? { alert: s.alertPercentile, action: s.actionPercentile } : null;
}

// Alert and action set to one percentile are one line, drawn and named once.
export const sameLimitPercentile = (result: ControlChartResult): boolean => {
  const limits = limitPercentiles(result);
  return limits !== null && limits.alert === limits.action;
};

const drawnAsLimit = (kind: PlotKind, result: ControlChartResult, percentile: number): boolean => {
  const limits = kind === "individuals" ? limitPercentiles(result) : null;
  return limits !== null && (limits.alert === percentile || limits.action === percentile);
};

// The P95 and P99 lines the server sent for a chart of results. One that is
// already drawn as a calculated limit is not drawn a second time.
export function percentileLines(kind: PlotKind, result: ControlChartResult, show: boolean | undefined): PercentileLine[] {
  const ref = result.statistics.referencePercentiles;
  if (!show || !ref || !VALUE_KINDS.has(kind)) return [];
  const lines: PercentileLine[] = [];
  if (ref.p99 != null && !drawnAsLimit(kind, result, 99)) lines.push({ styleId: "p99", percentile: 99, value: ref.p99 });
  if (ref.p95 != null && !drawnAsLimit(kind, result, 95)) lines.push({ styleId: "p95", percentile: 95, value: ref.p95 });
  return lines;
}

// Says how many results the visible P95 and P99 lines come from, and which of
// them the server marks as close to the highest result.
export function percentileNote(kind: PlotKind, result: ControlChartResult, show: boolean | undefined): PercentileNote | null {
  const ref = result.statistics.referencePercentiles;
  if (!ref) return null;
  const drawn = new Set(percentileLines(kind, result, show).map((l) => l.percentile));
  if (drawnAsLimit(kind, result, 95)) drawn.add(95);
  if (drawnAsLimit(kind, result, 99)) drawn.add(99);
  if (drawn.size === 0) return null;
  return noteFor(drawn.has(95) && ref.p95NearMaximum, drawn.has(99) && ref.p99NearMaximum, ref.resultCount);
}

// The warning next to the figures themselves; nothing when there are enough results.
export function percentileWarning(result: ControlChartResult): PercentileNote | null {
  const ref = result.statistics.referencePercentiles;
  return ref && (ref.p95NearMaximum || ref.p99NearMaximum)
    ? noteFor(ref.p95NearMaximum, ref.p99NearMaximum, ref.resultCount)
    : null;
}

function noteFor(near95: boolean, near99: boolean, count: number): PercentileNote {
  const labelKey = near95 && near99
    ? "controlChart.key.percentilesNearBoth"
    : near99
      ? "controlChart.key.percentilesNearP99"
      : near95
        ? "controlChart.key.percentilesNearP95"
        : "controlChart.key.percentilesFrom";
  return { labelKey, count };
}
