import type { ChartKind, ControlChartResult } from "../../types/controlChartTypes";
import {
  MARKER_KEY_ORDER,
  MARKER_LABEL_KEY,
  markerKindFor,
  type LineStyleId,
  type MarkerKind
} from "./chartStyles";
import { configuredSeriesMeta, fmt } from "./limitLabels";
import { limitPercentiles, percentileLines, percentileNote, sameLimitPercentile, type PercentileNote } from "./percentileLines";

export type KeyLabelParams = Record<string, string | number>;

export interface KeyShapeItem {
  kind: MarkerKind;
  labelKey: string;
}

export interface CompactValuePart {
  labelKey: string;
  labelParams?: KeyLabelParams;
  value: string;
  changed?: boolean;
  ended?: boolean;
}

export interface KeyLineItem {
  styleId: LineStyleId;
  labelKey: string;
  labelParams?: KeyLabelParams;
  compactParts: CompactValuePart[];
}

export interface ChartKeyModel {
  shapes: KeyShapeItem[];
  hasExcludedNote: boolean;
  hasRuleNumberNote: boolean;
  lines: KeyLineItem[];
  hasChangedLimitNote: boolean;
  percentileNote: PercentileNote | null;
}

export interface ChartKeyOptions {
  showConfiguredLimits: boolean;
  showLowerLimits: boolean;
  showRuleNumbers: boolean;
  showPercentiles?: boolean;
}

const LINE_ORDER: LineStyleId[] = [
  "result",
  "monthlyMax",
  "monthlyMedian",
  "mean",
  "actionCalc",
  "alertCalc",
  "alertCfg",
  "actionCfg",
  "p95",
  "p99",
  "spec",
  "normalCurve"
];

const DEFAULT_LINE_LABEL_KEY: Record<LineStyleId, string> = {
  result: "controlChart.spc.result",
  mean: "controlChart.spc.mean",
  actionCalc: "controlChart.key.actionCalc",
  alertCalc: "controlChart.key.alertCalc",
  alertCfg: "controlChart.key.alertLimit",
  actionCfg: "controlChart.key.actionLimit",
  p95: "controlChart.key.percentile",
  p99: "controlChart.key.percentile",
  spec: "controlChart.spc.specification",
  normalCurve: "controlChart.spc.normalCurve",
  monthlyMax: "controlChart.spc.monthlyMaximum",
  monthlyMedian: "controlChart.spc.monthlyMedian"
};

// What the bars show differs per chart: results, a count of results, or a mean.
const BAR_LABEL_KEY: Partial<Record<Exclude<ChartKind, "imr">, string>> = {
  histogram: "controlChart.spc.results",
  monthly: "controlChart.spc.monthlyMean"
};

const LINE_POINT_KINDS = new Set<Exclude<ChartKind, "imr">>(["individuals", "movingRange", "run", "area"]);
const MARKER_POINT_KINDS = new Set<Exclude<ChartKind, "imr">>(["individuals", "movingRange", "run", "scatter", "area", "bar"]);

export function buildChartKeyModel(
  kinds: Exclude<ChartKind, "imr">[],
  result: ControlChartResult,
  options: ChartKeyOptions
): ChartKeyModel {
  const shapeSet = new Set<MarkerKind>();
  const lineMap = new Map<LineStyleId, KeyLineItem>();
  let hasExcludedNote = false;
  let hasRuleNumberNote = false;
  let hasChangedLimitNote = false;
  let note: PercentileNote | null = null;
  let hasActionUpper = false;
  let hasActionLower = false;
  let hasAlertUpper = false;
  let hasAlertLower = false;
  const stats = result.statistics;
  const L = stats.limits;

  const ensureLine = (styleId: LineStyleId, labelKey = DEFAULT_LINE_LABEL_KEY[styleId]): KeyLineItem => {
    let item = lineMap.get(styleId);
    if (!item) {
      item = { styleId, labelKey, compactParts: [] };
      lineMap.set(styleId, item);
    } else if (labelKey !== DEFAULT_LINE_LABEL_KEY[styleId] && item.labelKey === DEFAULT_LINE_LABEL_KEY[styleId]) {
      item.labelKey = labelKey;
    }
    return item;
  };

  const addPart = (styleId: LineStyleId, part: CompactValuePart) => {
    const item = ensureLine(styleId);
    if (!item.compactParts.some((p) => p.labelKey === part.labelKey)) {
      item.compactParts.push(part);
    }
  };

  const addConfiguredLines = () => {
    if (!options.showConfiguredLimits) return;
    const alert = configuredSeriesMeta(result.points, "alertLimit");
    const action = configuredSeriesMeta(result.points, "actionLimit");
    const spec = configuredSeriesMeta(result.points, "specLimit");
    if (alert) {
      addPart("alertCfg", { labelKey: "controlChart.key.alertLimit", value: fmt(alert.lastValue), changed: alert.changed, ended: alert.ended });
      if (alert.changed) hasChangedLimitNote = true;
    }
    if (action) {
      addPart("actionCfg", { labelKey: "controlChart.key.actionLimit", value: fmt(action.lastValue), changed: action.changed, ended: action.ended });
      if (action.changed) hasChangedLimitNote = true;
    }
    if (spec) {
      addPart("spec", { labelKey: "controlChart.spc.specShort", value: fmt(spec.lastValue), changed: spec.changed, ended: spec.ended });
      if (spec.changed) hasChangedLimitNote = true;
    }
  };

  const addPercentileLines = (kind: Exclude<ChartKind, "imr">) => {
    for (const line of percentileLines(kind, result, options.showPercentiles)) {
      const labelParams = { value: line.percentile };
      ensureLine(line.styleId).labelParams = labelParams;
      addPart(line.styleId, { labelKey: "controlChart.key.percentile", labelParams, value: fmt(line.value) });
    }
    note ??= percentileNote(kind, result, options.showPercentiles);
  };

  const byPercentile = kinds.includes("individuals") ? limitPercentiles(result) : null;
  const isMovingRangeOnly = kinds.length === 1 && kinds[0] === "movingRange";

  for (const kind of kinds) {
    if (kind === "histogram") {
      if (stats.histogram.length === 0) continue;
      shapeSet.add("barSwatch");
      if (stats.histogram.some((b) => b.expectedCount != null)) ensureLine("normalCurve");
      if (stats.mean != null) addPart("mean", { labelKey: "controlChart.spc.mean", value: fmt(stats.mean) });
      if (stats.capability.lsl != null) addPart("spec", { labelKey: "controlChart.spc.specShort", value: fmt(stats.capability.lsl) });
      if (stats.capability.usl != null) addPart("spec", { labelKey: "controlChart.spc.specShort", value: fmt(stats.capability.usl) });
      continue;
    }

    if (kind === "boxplot") {
      if (result.monthly.length === 0) continue;
      shapeSet.add("boxPlot");
      shapeSet.add("boxMedian");
      if (result.monthly.some((m) => m.box.outliers.length > 0)) shapeSet.add("boxOutlier");
      if (options.showConfiguredLimits) {
        if (result.currentLimits.alert != null) addPart("alertCfg", { labelKey: "controlChart.key.alertLimit", value: fmt(result.currentLimits.alert) });
        if (result.currentLimits.action != null) addPart("actionCfg", { labelKey: "controlChart.key.actionLimit", value: fmt(result.currentLimits.action) });
      }
      continue;
    }

    if (kind === "monthly") {
      if (result.monthly.length === 0) continue;
      shapeSet.add("barSwatch");
      ensureLine("monthlyMax");
      ensureLine("monthlyMedian");
      if (options.showConfiguredLimits) {
        if (result.currentLimits.alert != null) addPart("alertCfg", { labelKey: "controlChart.key.alertLimit", value: fmt(result.currentLimits.alert) });
        if (result.currentLimits.action != null) addPart("actionCfg", { labelKey: "controlChart.key.actionLimit", value: fmt(result.currentLimits.action) });
      }
      continue;
    }

    // Point-based kinds: empty points produce no key.
    if (result.points.length === 0) continue;

    if (kind === "bar") {
      shapeSet.add("barSwatch");
    }

    if (MARKER_POINT_KINDS.has(kind)) {
      const valueKey: "value" | "movingRange" = kind === "movingRange" ? "movingRange" : "value";
      for (const p of result.points) {
        if (valueKey === "movingRange" && p.movingRange == null) continue;
        const marker = markerKindFor(p, valueKey);
        if (kind === "bar") {
          if (marker !== "normal") shapeSet.add(marker);
        } else {
          shapeSet.add(marker);
        }
        if (!p.inCalculation) {
          hasExcludedNote = true;
        }
        if (options.showRuleNumbers && valueKey === "value" && p.rules.length > 0) {
          hasRuleNumberNote = true;
        }
      }
    }

    if (LINE_POINT_KINDS.has(kind)) {
      ensureLine("result", isMovingRangeOnly ? "controlChart.spc.movingRange" : "controlChart.spc.result");
    }

    if (kind === "individuals") {
      if (stats.mean != null) addPart("mean", { labelKey: "controlChart.spc.mean", value: fmt(stats.mean) });
      if (L.actionUpper != null) {
        hasActionUpper = true;
        addPart("actionCalc", byPercentile
          ? { labelKey: "controlChart.key.percentile", labelParams: { value: byPercentile.action }, value: fmt(L.actionUpper) }
          : { labelKey: "controlChart.key.uclOnly", value: fmt(L.actionUpper) });
      }
      if (options.showLowerLimits && L.actionLower != null) {
        hasActionLower = true;
        addPart("actionCalc", { labelKey: "controlChart.key.lclOnly", value: fmt(L.actionLower) });
      }
      if (L.alertUpper != null && !sameLimitPercentile(result)) {
        hasAlertUpper = true;
        addPart("alertCalc", byPercentile
          ? { labelKey: "controlChart.key.percentile", labelParams: { value: byPercentile.alert }, value: fmt(L.alertUpper) }
          : { labelKey: "controlChart.key.plus2slOnly", value: fmt(L.alertUpper) });
      }
      if (options.showLowerLimits && L.alertLower != null) {
        hasAlertLower = true;
        addPart("alertCalc", { labelKey: "controlChart.key.minus2slOnly", value: fmt(L.alertLower) });
      }
      addConfiguredLines();
      addPercentileLines(kind);
    } else if (kind === "movingRange") {
      if (stats.movingRangeMean != null) {
        addPart("mean", { labelKey: isMovingRangeOnly ? "controlChart.spc.mean" : "controlChart.key.mrMean", value: fmt(stats.movingRangeMean) });
      }
      if (stats.movingRangeUcl != null) {
        hasActionUpper = true;
        addPart("actionCalc", { labelKey: "controlChart.key.mrUcl", value: fmt(stats.movingRangeUcl) });
      }
      if (stats.movingRangeLcl != null && stats.movingRangeLcl > 0) {
        hasActionLower = true;
        addPart("actionCalc", { labelKey: "controlChart.key.mrLcl", value: fmt(stats.movingRangeLcl) });
      }
    } else {
      if (stats.mean != null) addPart("mean", { labelKey: "controlChart.spc.mean", value: fmt(stats.mean) });
      addConfiguredLines();
      addPercentileLines(kind);
    }
  }

  // Exact upper/lower naming for actionCalc and alertCalc.
  const actionLine = lineMap.get("actionCalc");
  if (actionLine) {
    actionLine.labelKey = hasActionUpper && hasActionLower
      ? "controlChart.key.actionCalc"
      : hasActionUpper
        ? "controlChart.key.uclOnly"
        : "controlChart.key.lclOnly";
  }
  const alertLine = lineMap.get("alertCalc");
  if (alertLine) {
    alertLine.labelKey = hasAlertUpper && hasAlertLower
      ? "controlChart.key.alertCalc"
      : hasAlertUpper
        ? "controlChart.key.plus2slOnly"
        : "controlChart.key.minus2slOnly";
  }
  // With the percentile method the same two lines are percentiles, not sigma
  // limits. The moving range chart below keeps its own UCL in the same style.
  if (byPercentile) {
    if (actionLine && L.actionUpper != null) {
      const range = actionLine.compactParts.map((p) => p.labelKey);
      actionLine.labelKey = range.includes("controlChart.key.mrLcl")
        ? "controlChart.key.percentileMrLimits"
        : range.includes("controlChart.key.mrUcl")
          ? "controlChart.key.percentileMrUcl"
          : "controlChart.key.percentile";
      actionLine.labelParams = { value: byPercentile.action };
    }
    if (alertLine) {
      alertLine.labelKey = "controlChart.key.percentile";
      alertLine.labelParams = { value: byPercentile.alert };
    }
  }

  return {
    shapes: MARKER_KEY_ORDER.filter((k) => shapeSet.has(k)).map((kind) => ({
      kind,
      labelKey: (kind === "barSwatch" ? kinds.map((k) => BAR_LABEL_KEY[k]).find(Boolean) : undefined) ?? MARKER_LABEL_KEY[kind]
    })),
    hasExcludedNote,
    hasRuleNumberNote,
    lines: LINE_ORDER.filter((id) => lineMap.has(id)).map((id) => lineMap.get(id)!),
    hasChangedLimitNote,
    percentileNote: note
  };
}

export interface PositionedKeyShape {
  kind: MarkerKind;
  label: string;
  x: number;
  cx: number;
  y: number;
  textX: number;
}

export interface PositionedKeyNote {
  label: string;
  x: number;
  y: number;
}

export interface PositionedKeyLine {
  styleId: LineStyleId;
  label: string;
  x: number;
  y: number;
  textX: number;
}

export interface CaptureKeyLayout {
  height: number;
  shapes: PositionedKeyShape[];
  excludedNote: PositionedKeyNote | null;
  ruleNote: PositionedKeyNote | null;
  lines: PositionedKeyLine[];
  changedNote: PositionedKeyNote | null;
  percentileNote: PositionedKeyNote | null;
}

function approxWidth(text: string, fontSize: number): number {
  return Math.ceil(text.length * fontSize * 0.56);
}

export function layoutCaptureKey(
  model: ChartKeyModel,
  svgWidth: number,
  plotLeft: number,
  fontSize: number,
  translate: (key: string, params?: KeyLabelParams) => string,
  topOffset = 8
): CaptureKeyLayout {
  const rowHeight = 24;
  const itemGap = 18;
  const shapeSwatchW = 24;
  const lineSwatchW = 28;
  const rightPad = 12;
  const maxX = Math.max(plotLeft + 200, svgWidth - rightPad);

  let y = topOffset;
  const shapes: PositionedKeyShape[] = [];
  let excludedNote: PositionedKeyNote | null = null;
  let ruleNote: PositionedKeyNote | null = null;

  if (model.shapes.length > 0 || model.hasExcludedNote || model.hasRuleNumberNote) {
    let x = plotLeft;
    for (const s of model.shapes) {
      const label = translate(s.labelKey);
      const width = shapeSwatchW + approxWidth(label, fontSize) + itemGap;
      if (x > plotLeft && x + width > maxX) {
        x = plotLeft;
        y += rowHeight;
      }
      shapes.push({
        kind: s.kind,
        label,
        x,
        cx: x + 9,
        y: y + rowHeight / 2,
        textX: x + shapeSwatchW
      });
      x += width;
    }
    if (model.hasExcludedNote) {
      const label = translate("controlChart.key.excludedHollowNote");
      const width = approxWidth(label, fontSize) + itemGap;
      if (x > plotLeft && x + width > maxX) {
        x = plotLeft;
        y += rowHeight;
      }
      excludedNote = { label, x, y: y + rowHeight / 2 };
      x += width;
    }
    if (model.hasRuleNumberNote) {
      const label = translate("controlChart.key.ruleNumberNote");
      const width = approxWidth(label, fontSize) + itemGap;
      if (x > plotLeft && x + width > maxX) {
        x = plotLeft;
        y += rowHeight;
      }
      ruleNote = { label, x, y: y + rowHeight / 2 };
    }
    y += rowHeight + 2;
  }

  const lines: PositionedKeyLine[] = [];
  if (model.lines.length > 0) {
    let x = plotLeft;
    for (const l of model.lines) {
      const label = translate(l.labelKey, l.labelParams);
      const width = lineSwatchW + approxWidth(label, fontSize) + itemGap;
      if (x > plotLeft && x + width > maxX) {
        x = plotLeft;
        y += rowHeight;
      }
      lines.push({
        styleId: l.styleId,
        label,
        x,
        y: y + rowHeight / 2,
        textX: x + lineSwatchW
      });
      x += width;
    }
    y += rowHeight;
  }

  let changedNote: PositionedKeyNote | null = null;
  if (model.hasChangedLimitNote) {
    changedNote = {
      label: translate("controlChart.key.changedLimitNote"),
      x: plotLeft,
      y: y + rowHeight / 2
    };
    y += rowHeight;
  }

  let percentileNotePlace: PositionedKeyNote | null = null;
  if (model.percentileNote) {
    percentileNotePlace = {
      label: translate(model.percentileNote.labelKey, { count: model.percentileNote.count }),
      x: plotLeft,
      y: y + rowHeight / 2
    };
    y += rowHeight;
  }

  return {
    height: y === topOffset ? 0 : y + 6,
    shapes,
    excludedNote,
    ruleNote,
    lines,
    changedNote,
    percentileNote: percentileNotePlace
  };
}
