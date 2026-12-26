import type { ControlChartPoint } from "../../types/controlChartTypes";

// Shared layout constants, stroke patterns and marker definitions for SPC charts.
// Used by plotting, right-side limit label swatches and the unified key so all
// three stay in lockstep without duplicating numbers or dash patterns.

export const CAPTURE_FONT_SIZE = 13;
export const SCREEN_FONT_SIZE = 13;
export const COMPACT_FONT_SIZE = 12;
export const CAPTURE_TITLE_FONT_SIZE = 15;
export const CAPTURE_TITLE_HEIGHT = 28;

export const Y_AXIS_WIDTH = 76;
export const COMPACT_Y_AXIS_WIDTH = 56;
export const PLOT_LEFT_MARGIN = 16;
export const COMPACT_PLOT_LEFT_MARGIN = 8;
export const PLOT_LEFT_EDGE_PX = PLOT_LEFT_MARGIN + Y_AXIS_WIDTH; // 92 px

export const DESKTOP_RIGHT_MARGIN = 212;
export const CAPTURE_RIGHT_MARGIN = 212;
export const COMPACT_RIGHT_MARGIN = 76;

export const X_AXIS_PADDING = 16;
export const LABEL_MIN_GAP_PX = 16;
export const LABEL_LINE_HEIGHT = 15;
export const LEADER_MOVE_THRESHOLD_PX = 1.5;

export type LineStyleId =
  | "result"
  | "mean"
  | "actionCalc"
  | "alertCalc"
  | "alertCfg"
  | "actionCfg"
  | "p95"
  | "p99"
  | "spec"
  | "normalCurve"
  | "monthlyMax"
  | "monthlyMedian";

export interface LineStrokeSpec {
  strokeWidth: number;
  strokeDasharray?: string;
  strokeLinecap?: "butt" | "round" | "square";
}

// Every line style is distinguishable without colour (UCL and mean share a thin
// solid stroke and are told apart by their right-side labels).
export const LINE_STYLES: Record<LineStyleId, LineStrokeSpec> = {
  result: { strokeWidth: 2, strokeLinecap: "round" },
  mean: { strokeWidth: 1.5, strokeLinecap: "butt" },
  actionCalc: { strokeWidth: 1.5, strokeLinecap: "butt" },
  alertCalc: { strokeWidth: 1.5, strokeDasharray: "10 5", strokeLinecap: "butt" },
  alertCfg: { strokeWidth: 1.5, strokeDasharray: "4 3", strokeLinecap: "butt" },
  actionCfg: { strokeWidth: 1.5, strokeDasharray: "8 3 2 3", strokeLinecap: "butt" },
  p95: { strokeWidth: 1.5, strokeDasharray: "8 2 2 2 2 2", strokeLinecap: "butt" },
  p99: { strokeWidth: 1.5, strokeDasharray: "8 2 2 2 2 2 2 2", strokeLinecap: "butt" },
  spec: { strokeWidth: 2, strokeDasharray: "2 4", strokeLinecap: "round" },
  normalCurve: { strokeWidth: 2, strokeDasharray: "6 3", strokeLinecap: "round" },
  monthlyMax: { strokeWidth: 2, strokeLinecap: "round" },
  monthlyMedian: { strokeWidth: 1.5, strokeDasharray: "4 3", strokeLinecap: "butt" }
};

export type OutsideLevel = "AlertLevel" | "ActionLevel" | "OutOfSpecification";

export type MarkerKind =
  | "normal"
  | "excluded"
  | "rule"
  | "alert"
  | "action"
  | "oos"
  | "rule-alert"
  | "rule-action"
  | "rule-oos"
  | "mr-outside"
  | "barSwatch"
  | "boxPlot"
  | "boxMedian"
  | "boxOutlier";

export function isOutsideLevel(level: string): level is OutsideLevel {
  return level === "AlertLevel" || level === "ActionLevel" || level === "OutOfSpecification";
}

export function markerKindFor(
  p: Pick<ControlChartPoint, "rules" | "resultLevel" | "movingRangeOutsideLimits">,
  valueKey: "value" | "movingRange"
): Exclude<MarkerKind, "excluded"> {
  if (valueKey === "movingRange") {
    return p.movingRangeOutsideLimits === true ? "mr-outside" : "normal";
  }
  const hasRule = p.rules.length > 0;
  const level = p.resultLevel;
  if (hasRule && isOutsideLevel(level)) {
    if (level === "AlertLevel") return "rule-alert";
    if (level === "ActionLevel") return "rule-action";
    return "rule-oos";
  }
  if (hasRule) return "rule";
  if (level === "AlertLevel") return "alert";
  if (level === "ActionLevel") return "action";
  if (level === "OutOfSpecification") return "oos";
  return "normal";
}

export const MARKER_KEY_ORDER: MarkerKind[] = [
  "normal",
  "barSwatch",
  "boxPlot",
  "boxMedian",
  "boxOutlier",
  "excluded",
  "rule",
  "alert",
  "action",
  "oos",
  "rule-alert",
  "rule-action",
  "rule-oos",
  "mr-outside"
];

export const MARKER_LABEL_KEY: Record<MarkerKind, string> = {
  normal: "controlChart.markers.normal",
  barSwatch: "controlChart.spc.result",
  boxPlot: "controlChart.key.boxPlot",
  boxMedian: "controlChart.key.boxMedian",
  boxOutlier: "controlChart.key.boxOutlier",
  excluded: "controlChart.markers.excluded",
  rule: "controlChart.markers.ruleFailed",
  alert: "controlChart.markers.alertLevel",
  action: "controlChart.markers.actionLevel",
  oos: "controlChart.markers.oos",
  "rule-alert": "controlChart.markers.ruleAndAlert",
  "rule-action": "controlChart.markers.ruleAndAction",
  "rule-oos": "controlChart.markers.ruleAndOos",
  "mr-outside": "controlChart.markers.mrOutside"
};

export interface SpcPalette {
  result: string;
  mean: string;
  action: string;
  alert: string;
  configuredAlert: string;
  configuredAction: string;
  spec: string;
  flagged: string;
  ink: string;
  muted: string;
  grid: string;
  paper: string;
  level: Record<string, string>;
}

export function lineColorFor(styleId: LineStyleId, c: SpcPalette): string {
  switch (styleId) {
    case "result": return c.result;
    case "mean":
    case "normalCurve":
    case "monthlyMedian": return c.mean;
    case "actionCalc":
    case "monthlyMax": return c.action;
    case "alertCalc": return c.alert;
    case "alertCfg": return c.configuredAlert;
    case "actionCfg": return c.configuredAction;
    case "p95":
    case "p99": return c.muted;
    case "spec": return c.spec;
  }
}
