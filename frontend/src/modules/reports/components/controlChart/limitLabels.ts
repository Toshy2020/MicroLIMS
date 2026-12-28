import type { ChartKind, ControlChartResult } from "../../types/controlChartTypes";
import { limitPercentiles, percentileLines, sameLimitPercentile } from "./percentileLines";
import { LABEL_LINE_HEIGHT, LABEL_MIN_GAP_PX, LEADER_MOVE_THRESHOLD_PX, type LineStyleId } from "./chartStyles";

const RELATIVE_TIE_TOLERANCE = 1e-9;

export function fmt(v: number | null | undefined, digits = 2): string {
  if (v == null || Number.isNaN(v)) return "—";
  return String(Number(v.toFixed(digits)));
}

export function areLimitsEqual(a: number, b: number): boolean {
  if (a === b) return true;
  const scale = Math.max(Math.abs(a), Math.abs(b));
  return scale === 0 ? true : Math.abs(a - b) <= scale * RELATIVE_TIE_TOLERANCE;
}

export interface LimitLabelNames {
  mean: string;
  mrMean: string;
  genericMean: string;
  ucl: string;
  lcl: string;
  plus2sl: string;
  minus2sl: string;
  alertLimit: string;
  actionLimit: string;
  spec: string;
  alertShort?: string;
  actionShort?: string;
  specShort?: string;
  endedSuffix?: string;
  latestSuffix?: string;
}

export interface RawLimitEntry {
  id: string;
  value: number;
  name: string;
  shortName: string;
  styleId: LineStyleId;
  priority: number;
  changed: boolean;
  ended: boolean;
}

export interface MergedLimitEntry {
  id: string;
  value: number;
  displayValue: string;
  entries: RawLimitEntry[];
  changed: boolean;
  ended: boolean;
}

export interface LimitLabelInput {
  id: string;
  targetY: number;
  lines: string[];
}

export interface PlacedLimitLabel extends LimitLabelInput {
  y: number;
  needsLeader: boolean;
}

export interface ConfiguredSeriesMeta {
  lastValue: number;
  changed: boolean;
  ended: boolean;
}

export function configuredSeriesMeta(
  points: ControlChartResult["points"],
  key: "alertLimit" | "actionLimit" | "specLimit"
): ConfiguredSeriesMeta | null {
  let lastValue: number | null = null;
  let lastNonNullIdx = -1;
  const distinct: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const v = points[i][key];
    if (v != null && !Number.isNaN(v)) {
      lastValue = v;
      lastNonNullIdx = i;
      if (!distinct.some((prev) => areLimitsEqual(prev, v))) {
        distinct.push(v);
      }
    }
  }
  if (lastValue == null) return null;
  return {
    lastValue,
    changed: distinct.length > 1,
    ended: lastNonNullIdx < points.length - 1
  };
}

export function extractLimitEntries(
  kind: Exclude<ChartKind, "imr">,
  result: ControlChartResult,
  opts: { showConfiguredLimits: boolean; showLowerLimits: boolean; showPercentiles?: boolean },
  names: LimitLabelNames
): RawLimitEntry[] {
  const entries: RawLimitEntry[] = [];
  const stats = result.statistics;
  const L = stats.limits;

  const push = (
    id: string,
    value: number | null | undefined,
    name: string,
    shortName: string,
    styleId: LineStyleId,
    priority: number,
    changed = false,
    ended = false
  ) => {
    if (value == null || Number.isNaN(value)) return;
    entries.push({ id, value, name, shortName, styleId, priority, changed, ended });
  };

  const byPercentile = limitPercentiles(result);
  const pushPercentiles = () => {
    for (const line of percentileLines(kind, result, opts.showPercentiles)) {
      const name = `P${line.percentile}`;
      push(`ref-${line.styleId}`, line.value, name, name, line.styleId, 5.5);
    }
  };

  const pushConfiguredFromPoints = () => {
    if (!opts.showConfiguredLimits) return;
    const alert = configuredSeriesMeta(result.points, "alertLimit");
    const action = configuredSeriesMeta(result.points, "actionLimit");
    const spec = configuredSeriesMeta(result.points, "specLimit");
    if (spec) push("cfg-spec", spec.lastValue, names.spec, names.specShort ?? names.spec, "spec", 3, spec.changed, spec.ended);
    if (action) push("cfg-action", action.lastValue, names.actionLimit, names.actionShort ?? "Action", "actionCfg", 4, action.changed, action.ended);
    if (alert) push("cfg-alert", alert.lastValue, names.alertLimit, names.alertShort ?? "Alert", "alertCfg", 5, alert.changed, alert.ended);
  };

  switch (kind) {
    case "individuals":
      {
        const upper = byPercentile ? `P${byPercentile.action}` : names.ucl;
        const alertUpper = byPercentile ? `P${byPercentile.alert}` : names.plus2sl;
        push("calc-ucl", L.actionUpper, upper, upper, "actionCalc", 1);
        if (!sameLimitPercentile(result)) push("calc-alert-upper", L.alertUpper, alertUpper, alertUpper, "alertCalc", 2);
      }
      pushConfiguredFromPoints();
      pushPercentiles();
      push("calc-mean", stats.mean, names.mean, names.mean, "mean", 6);
      if (opts.showLowerLimits) {
        push("calc-alert-lower", L.alertLower, names.minus2sl, names.minus2sl, "alertCalc", 7);
        push("calc-lcl", L.actionLower, names.lcl, names.lcl, "actionCalc", 8);
      }
      break;

    case "movingRange":
      push("mr-ucl", stats.movingRangeUcl, names.ucl, names.ucl, "actionCalc", 1);
      push("mr-mean", stats.movingRangeMean, names.mrMean, names.mrMean, "mean", 6);
      if (stats.movingRangeLcl != null && stats.movingRangeLcl > 0) {
        push("mr-lcl", stats.movingRangeLcl, names.lcl, names.lcl, "actionCalc", 8);
      }
      break;

    case "run":
    case "scatter":
    case "area":
    case "bar":
      pushConfiguredFromPoints();
      pushPercentiles();
      push("calc-mean", stats.mean, names.genericMean, names.mean, "mean", 6);
      break;

    case "boxplot":
    case "monthly":
      if (opts.showConfiguredLimits) {
        push("cur-action", result.currentLimits.action, names.actionLimit, names.actionShort ?? "Action", "actionCfg", 4);
        push("cur-alert", result.currentLimits.alert, names.alertLimit, names.alertShort ?? "Alert", "alertCfg", 5);
      }
      break;

    case "histogram":
      break;
  }

  return entries;
}

// Ensures two truly distinct limit groups never print identical text.
function assignDisplayValues(groups: MergedLimitEntry[]): void {
  const digits = groups.map(() => 2);
  let changed = true;
  while (changed) {
    changed = false;
    const byText = new Map<string, number[]>();
    for (let i = 0; i < groups.length; i++) {
      const text = fmt(groups[i].value, digits[i]);
      const list = byText.get(text);
      if (list) list.push(i);
      else byText.set(text, [i]);
    }
    for (const indices of byText.values()) {
      if (indices.length < 2) continue;
      // Only bump digits when at least two values in the collision are actually different.
      let hasDiff = false;
      for (let a = 1; a < indices.length; a++) {
        if (!areLimitsEqual(groups[indices[0]].value, groups[indices[a]].value)) {
          hasDiff = true;
          break;
        }
      }
      if (!hasDiff) continue;
      for (const idx of indices) {
        if (digits[idx] < 10) {
          digits[idx] += 1;
          changed = true;
        }
      }
    }
  }
  for (let i = 0; i < groups.length; i++) {
    groups[i].displayValue = fmt(groups[i].value, digits[i]);
  }
}

export function mergeLimitEntries(entries: RawLimitEntry[]): MergedLimitEntry[] {
  const groups: MergedLimitEntry[] = [];
  for (const entry of entries) {
    // Ended configured limits are NEVER merged with any other limit.
    const existing = entry.ended
      ? undefined
      : groups.find((g) => !g.ended && areLimitsEqual(g.value, entry.value));
    if (existing) {
      existing.entries.push(entry);
      existing.changed = existing.changed || entry.changed;
    } else {
      groups.push({
        id: entry.id,
        value: entry.value,
        displayValue: fmt(entry.value),
        entries: [entry],
        changed: entry.changed,
        ended: entry.ended
      });
    }
  }

  for (const g of groups) {
    g.entries.sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
    g.id = g.entries.map((e) => e.id).join("+");
  }
  groups.sort((a, b) => b.value - a.value || (a.ended === b.ended ? 0 : a.ended ? 1 : -1));
  assignDisplayValues(groups);
  return groups;
}

function estimateTextWidth(text: string, fontSize: number): number {
  return text.length * fontSize * 0.56;
}

export function formatLimitLabelLines(
  merged: MergedLimitEntry,
  opts: {
    showValueLabels: boolean;
    maxWidthPx: number;
    fontSize: number;
    compact?: boolean;
    endedSuffix?: string;
  }
): string[] {
  const valueText = merged.displayValue || fmt(merged.value);
  const endedSuffix = opts.endedSuffix ?? " (ended)";

  if (opts.compact) {
    if (opts.showValueLabels) {
      return [merged.changed ? `${valueText}*` : valueText];
    }
    const shortNames = merged.entries.map((e) => (e.changed ? `${e.shortName}*` : e.shortName));
    const single = shortNames.join("/");
    if (estimateTextWidth(single, opts.fontSize) <= Math.max(36, opts.maxWidthPx)) {
      return [single];
    }
    return shortNames.slice(0, 2);
  }

  const displayNames = merged.entries.map((e) => {
    const star = e.changed ? "*" : "";
    const ended = e.ended ? endedSuffix : "";
    return `${e.name}${star}${ended}`;
  });
  const joined = displayNames.join(" / ");
  const full = opts.showValueLabels ? `${joined} = ${valueText}` : joined;
  const usableWidth = Math.max(40, opts.maxWidthPx);

  if (estimateTextWidth(full, opts.fontSize) <= usableWidth) {
    return [full];
  }

  if (displayNames.length > 1) {
    let bestSplit = 1;
    let bestMax = Infinity;
    for (let i = 1; i < displayNames.length; i++) {
      const l1 = `${displayNames.slice(0, i).join(" / ")} /`;
      const rest = displayNames.slice(i).join(" / ");
      const l2 = opts.showValueLabels ? `${rest} = ${valueText}` : rest;
      const w = Math.max(estimateTextWidth(l1, opts.fontSize), estimateTextWidth(l2, opts.fontSize));
      if (w < bestMax) {
        bestMax = w;
        bestSplit = i;
      }
    }
    const line1 = `${displayNames.slice(0, bestSplit).join(" / ")} /`;
    const rest = displayNames.slice(bestSplit).join(" / ");
    const line2 = opts.showValueLabels ? `${rest} = ${valueText}` : rest;
    return [line1, line2];
  }

  if (opts.showValueLabels) {
    return [joined, `= ${valueText}`];
  }
  return [full];
}

interface LabelCluster {
  items: { input: LimitLabelInput; halfSpan: number }[];
  totalSpan: number;
  top: number;
}

function packClusters(
  sorted: LimitLabelInput[],
  minY: number,
  maxY: number,
  gapPx: number,
  lineHeight: number
): LabelCluster[] {
  const itemHeight = (lines: string[]) => Math.max(0, lines.length - 1) * lineHeight;
  const clusterSpan = (items: { input: LimitLabelInput; halfSpan: number }[]) =>
    items.reduce((sum, item, idx) => sum + item.halfSpan * 2 + (idx > 0 ? gapPx : 0), 0);

  const clusters: LabelCluster[] = [];
  for (const input of sorted) {
    const halfSpan = itemHeight(input.lines) / 2;
    const clampedCenter = Math.max(minY + halfSpan, Math.min(maxY - halfSpan, input.targetY));
    clusters.push({
      items: [{ input, halfSpan }],
      totalSpan: halfSpan * 2,
      top: clampedCenter - halfSpan
    });

    while (clusters.length >= 2) {
      const prev = clusters[clusters.length - 2];
      const cur = clusters[clusters.length - 1];
      if (prev.top + prev.totalSpan + gapPx <= cur.top) break;

      const mergedItems = [...prev.items, ...cur.items];
      const span = clusterSpan(mergedItems);
      const avgIdeal = mergedItems.reduce((sum, it) => sum + it.input.targetY, 0) / mergedItems.length;
      let top = avgIdeal - span / 2;
      if (top + span > maxY) top = maxY - span;
      if (top < minY) top = minY;

      clusters.splice(clusters.length - 2, 2, {
        items: mergedItems,
        totalSpan: span,
        top
      });
    }
  }
  return clusters;
}

// Places labels with minimal displacement:
// 1. Tries preferred gap inside [plotMinY, plotMaxY].
// 2. If too tall, shrinks gap down to textHeight inside [plotMinY, plotMaxY].
// 3. If still too tall, expands bounds into [hardMinY, hardMaxY] (strictly below
//    title and above date ticks), never overlapping and never cut off.
export function resolveLimitLabelPositions(
  inputs: LimitLabelInput[],
  plotMinY: number,
  plotMaxY: number,
  preferredGapPx = LABEL_MIN_GAP_PX,
  lineHeight = LABEL_LINE_HEIGHT,
  minGapFloorPx = lineHeight - 2,
  hardMinY = plotMinY,
  hardMaxY = plotMaxY
): PlacedLimitLabel[] {
  if (inputs.length === 0) return [];
  const sorted = [...inputs].sort((a, b) => a.targetY - b.targetY || a.id.localeCompare(b.id));
  const internalSum = sorted.reduce((sum, inp) => sum + Math.max(0, inp.lines.length - 1) * lineHeight, 0);
  const gapCount = Math.max(0, sorted.length - 1);
  const availablePlot = Math.max(0, plotMaxY - plotMinY);
  const availableHard = Math.max(availablePlot, hardMaxY - hardMinY);
  const effectiveFloor = Math.min(preferredGapPx, Math.max(1, minGapFloorPx));

  let gap = preferredGapPx;
  let minY = plotMinY;
  let maxY = plotMaxY;

  if (gapCount > 0 && internalSum + gapCount * preferredGapPx > availablePlot) {
    const maxFittingPlotGap = (availablePlot - internalSum) / gapCount;
    if (maxFittingPlotGap >= effectiveFloor) {
      gap = maxFittingPlotGap;
    } else {
      minY = hardMinY;
      maxY = hardMaxY;
      const maxFittingHardGap = (availableHard - internalSum) / gapCount;
      gap = Math.max(effectiveFloor, Math.min(preferredGapPx, maxFittingHardGap));
    }
  }

  const clusters = packClusters(sorted, minY, maxY, gap, lineHeight);
  const placed: PlacedLimitLabel[] = [];
  for (const cluster of clusters) {
    let cursor = cluster.top;
    for (const item of cluster.items) {
      const y = cursor + item.halfSpan;
      placed.push({
        ...item.input,
        y,
        needsLeader: Math.abs(y - item.input.targetY) > LEADER_MOVE_THRESHOLD_PX
      });
      cursor += item.halfSpan * 2 + gap;
    }
  }
  return placed;
}
