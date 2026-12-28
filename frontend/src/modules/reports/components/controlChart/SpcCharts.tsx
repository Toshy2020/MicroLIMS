import { cloneElement, useMemo } from "react";
import { Box, Paper, Typography, useMediaQuery, useTheme } from "@mui/material";
import {
  Area, Bar, BarRectangleItem, BarShapeProps, CartesianGrid, Cell, ComposedChart, DotItemDotProps, Line,
  ReferenceLine, ResponsiveContainer, Tooltip as RechartsTooltip, TooltipContentProps, XAxis, YAxis
} from "recharts";
import { withUnit } from "../../../../utils/reportedValue";
import { formatDateTimeWithTimeZone, formatLabDate } from "../../../../utils/formatDate";
import { statusLabel } from "../../../../theme/statusTokens";
import { useTranslation } from "../../../../i18n";
import { ChartKind, ControlChartPoint, ControlChartResult, HistogramBin, MonthlyBox } from "../../types/controlChartTypes";
import { buildChartKeyModel, layoutCaptureKey } from "./chartKey";
import {
  CAPTURE_FONT_SIZE,
  CAPTURE_RIGHT_MARGIN,
  CAPTURE_TITLE_FONT_SIZE,
  CAPTURE_TITLE_HEIGHT,
  COMPACT_FONT_SIZE,
  COMPACT_PLOT_LEFT_MARGIN,
  COMPACT_RIGHT_MARGIN,
  COMPACT_Y_AXIS_WIDTH,
  DESKTOP_RIGHT_MARGIN,
  LINE_STYLES,
  PLOT_LEFT_MARGIN,
  SCREEN_FONT_SIZE,
  X_AXIS_PADDING,
  Y_AXIS_WIDTH,
  isOutsideLevel,
  markerKindFor,
  type LineStyleId,
  type SpcPalette
} from "./chartStyles";
import { extractLimitEntries, fmt, type LimitLabelNames } from "./limitLabels";
import { percentileLines, sameLimitPercentile } from "./percentileLines";
import {
  CaptureKeySvgContent,
  LimitLabelOverlay,
  MarkerShape,
  RuleNumberLabel,
  SpcCaptureKeySvg,
  SpcUnifiedKey
} from "./SpcChartParts";

// Draws the server-computed control chart, capability and distribution
// results. No statistic is derived here - every limit, σ, moving range,
// rule flag, bin and quartile arrives in ControlChartResult.

export { fmt, SpcCaptureKeySvg, SpcUnifiedKey, buildChartKeyModel };

export interface SpcChartOptions {
  showLowerLimits: boolean;
  showConfiguredLimits: boolean;
  showRuleNumbers: boolean;
  showValueLabels: boolean;
  // P95 and P99 of the results, for information next to the limits.
  showPercentiles?: boolean;
}

interface SpcChartProps {
  kind: Exclude<ChartKind, "imr">;
  result: ControlChartResult;
  options: SpcChartOptions;
  height?: number;
  // A fixed pixel width renders without ResponsiveContainer, synchronously -
  // used to capture charts off-screen for a report.
  width?: number;
  // Suppresses the key when a parent renders one shared key below multiple charts (e.g. I-MR).
  hideKey?: boolean;
  // Title drawn inside the SVG in capture mode.
  svgTitle?: string;
  onPointClick?: (point: ControlChartPoint) => void;
}

export function useSpcColors(): SpcPalette {
  const theme = useTheme();
  const s = theme.custom.status;
  return {
    result: theme.custom.chartPalette[0],
    mean: s.notDetected.text,
    action: s.detected.text,
    alert: theme.custom.chartPalette[6] ?? s.info.text,
    configuredAlert: s.inconclusive.text,
    configuredAction: s.purple.text,
    spec: s.detected.text,
    flagged: s.detected.text,
    ink: theme.palette.text.primary,
    muted: theme.palette.text.secondary,
    grid: theme.palette.divider,
    paper: theme.palette.background.paper,
    level: {
      WithinLimit: theme.custom.chartPalette[0],
      AlertLevel: s.inconclusive.text,
      ActionLevel: s.action.text,
      OutOfSpecification: s.detected.text,
      NotApplicable: s.pending.text
    }
  };
}

interface Row extends ControlChartPoint {
  label: string;
  index: number;
  flagged: boolean;
}

const POS_TOP = "top" as const;
const POS_INSIDE_LEFT = "insideLeft" as const;
const POS_INSIDE_BOTTOM = "insideBottom" as const;
const ANCHOR_MIDDLE = "middle" as const;
const STYLE_MEAN: LineStyleId = "mean";
const STYLE_ACTION_CALC: LineStyleId = "actionCalc";
const STYLE_ALERT_CFG: LineStyleId = "alertCfg";
const STYLE_ACTION_CFG: LineStyleId = "actionCfg";
const STYLE_SPEC: LineStyleId = "spec";
const KEY_MEAN = "mean";
const KEY_MR_MEAN = "mrMean";
const KEY_MR_UCL = "mrUcl";
const KEY_MR_LCL = "mrLcl";
const KEY_CUR_ALERT = "curAlert";
const KEY_CUR_ACTION = "curAction";
const LSL_CODE = "LSL";
const USL_CODE = "USL";

function buildYAxisLabel(value: string, fontSize: number, fill: string, compact: boolean) {
  if (compact) return undefined;
  return {
    value,
    angle: -90,
    position: POS_INSIDE_LEFT,
    offset: 2,
    style: { textAnchor: ANCHOR_MIDDLE, fontSize, fill }
  };
}

function useLimitLabelNames(): LimitLabelNames {
  const { t } = useTranslation("reports");
  return {
    mean: "X̄",
    mrMean: "MR̄",
    genericMean: t("controlChart.spc.mean"),
    ucl: "UCL",
    lcl: "LCL",
    plus2sl: "+2SL",
    minus2sl: "−2SL",
    alertLimit: t("controlChart.spc.alertLimit"),
    actionLimit: t("controlChart.spc.actionLimit"),
    alertShort: t("controlChart.spc.alertShort"),
    actionShort: t("controlChart.spc.actionShort"),
    spec: t("controlChart.spc.specShort"),
    specShort: t("controlChart.spc.specShort"),
    endedSuffix: t("controlChart.spc.endedSuffix"),
    latestSuffix: t("controlChart.spc.latestSuffix")
  };
}

function styledRefLine(key: string, y: number | null | undefined, color: string, styleId: LineStyleId, show = true) {
  if (y == null || !show) return null;
  const spec = LINE_STYLES[styleId];
  return (
    <ReferenceLine
      key={key}
      y={y}
      stroke={color}
      strokeWidth={spec.strokeWidth}
      strokeDasharray={spec.strokeDasharray}
      strokeLinecap={spec.strokeLinecap}
      ifOverflow="extendDomain"
    />
  );
}

// Recharts injects the tooltip's own props (active, payload, ...) into an
// element passed as `content`; `unit` and `mrMode` are the ones we pass.
function PointTooltip({ active, payload, unit, mrMode }: Partial<TooltipContentProps> & { unit: string | null; mrMode: boolean }) {
  const { t } = useTranslation("reports");
  const { t: tCommon } = useTranslation("common");
  if (!active || !payload?.length) return null;
  const p = payload[0].payload as Row;
  return (
    <Paper sx={{ p: 1.25, fontSize: 12 }}>
      <Typography sx={{ fontWeight: 700, fontSize: 12 }}>{formatDateTimeWithTimeZone(p.date)} · {p.referenceNumber}</Typography>
      <Typography sx={{ fontSize: 12 }}>
        {t("controlChart.spc.resultLabel")} <strong>{withUnit(p.reportedValue, unit)}</strong>{p.isImputed ? t("controlChart.spc.plottedAt", { value: fmt(p.value) }) : ""}
      </Typography>
      {mrMode && (
        <>
          <Typography sx={{ fontSize: 12 }}>{t("controlChart.spc.movingRangeLabel")} <strong>{fmt(p.movingRange)}</strong></Typography>
          <Typography sx={{ fontSize: 12, fontWeight: p.movingRangeOutsideLimits ? 600 : undefined, color: p.movingRangeOutsideLimits ? "error.main" : undefined }}>
            {t("controlChart.spc.mrStatusLabel")} {p.movingRange == null ? "—" : p.movingRangeOutsideLimits ? t("controlChart.spc.mrOutsideLabel") : t("controlChart.spc.mrWithinLabel")}
          </Typography>
        </>
      )}
      <Typography sx={{ fontSize: 12 }}>
        {t("controlChart.spc.levelLabel")} {p.resultLevel === "NotApplicable" ? "—" : statusLabel(p.resultLevel, tCommon)}
      </Typography>
      {!p.inCalculation && <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("controlChart.spc.outsideWindow")}</Typography>}
      {p.rules.length > 0 && (
        <Typography sx={{ fontSize: 12, color: "error.main", fontWeight: 600 }}>{t("controlChart.spc.failedTests", { rules: p.rules.join(", ") })}</Typography>
      )}
    </Paper>
  );
}

// Minitab convention: a failing point is a red square with its test number.
// Limit-level states (Alert, Action, OOS) and moving-range violations carry
// their own distinct shape; combined states sit inside an 18 px red square frame.
function makeDot(
  c: SpcPalette,
  opts: SpcChartOptions,
  onClick?: (p: ControlChartPoint) => void,
  valueKey: "value" | "movingRange" = "value",
  ruleSize = 13
) {
  return (props: DotItemDotProps) => {
    const { cx, cy, key } = props;
    const payload = props.payload as Row | undefined;
    if (cx == null || cy == null || payload?.[valueKey] == null) return <g key={key} />;
    const kind = markerKindFor(payload, valueKey);
    const hasRule = valueKey === "value" && payload.rules.length > 0;
    const outsideLevel = valueKey === "value" && isOutsideLevel(payload.resultLevel);
    const faded = !payload.inCalculation;
    return (
      <g key={key} style={{ cursor: onClick ? "pointer" : undefined }} onClick={() => onClick?.(payload)}>
        <MarkerShape cx={cx} cy={cy} kind={kind} c={c} faded={faded} />
        {hasRule && opts.showRuleNumbers && (
          <RuleNumberLabel x={cx} y={cy - (outsideLevel ? 13 : 9)} text={payload.rules.join(",")} fontSize={ruleSize} c={c} />
        )}
      </g>
    );
  };
}

function ChartFrame({ children, height, width }: { children: React.ReactElement<{ width?: number; height?: number }>; height: number; width?: number }) {
  if (width) return <Box sx={{ width, height }}>{cloneElement(children, { width, height })}</Box>;
  return (
    <Box sx={{ width: "100%", height }}>
      <ResponsiveContainer width="100%" height="100%">{children}</ResponsiveContainer>
    </Box>
  );
}

function defaultSvgTitle(kind: Exclude<ChartKind, "imr">, t: (key: string) => string): string {
  if (kind === "individuals") return t("controlChart.spc.titleIndividuals");
  if (kind === "movingRange") return t("controlChart.spc.titleMovingRange");
  return t(`controlChart.chartKinds.${kind}.label`);
}

function SvgTitleNode({ x, title, c }: { x: number; title?: string; c: SpcPalette }) {
  if (!title) return null;
  return (
    <text x={x} y={18} fontSize={CAPTURE_TITLE_FONT_SIZE} fontWeight={700} fill={c.ink} data-chart-title="svg">
      {title}
    </text>
  );
}

export function SpcChart({
  kind,
  result,
  options,
  height = 360,
  width,
  hideKey = false,
  svgTitle,
  onPointClick
}: SpcChartProps) {
  const { t } = useTranslation("reports");
  const theme = useTheme();
  const isSmallScreen = useMediaQuery(theme.breakpoints.down("sm"));
  const compact = !width && isSmallScreen;
  const c = useSpcColors();
  const labelNames = useLimitLabelNames();

  const rows: Row[] = useMemo(
    () => result.points.map((p, index) => ({ ...p, index, label: formatLabDate(p.date), flagged: p.rules.length > 0 })),
    [result.points]
  );
  const stats = result.statistics;
  const L = stats.limits;
  const showLabel = options.showValueLabels;

  const fontSize = width ? CAPTURE_FONT_SIZE : compact ? COMPACT_FONT_SIZE : SCREEN_FONT_SIZE;
  const ruleSize = width ? CAPTURE_FONT_SIZE : compact ? COMPACT_FONT_SIZE : SCREEN_FONT_SIZE;
  const yAxisWidth = compact ? COMPACT_Y_AXIS_WIDTH : Y_AXIS_WIDTH;
  const leftMargin = compact ? COMPACT_PLOT_LEFT_MARGIN : PLOT_LEFT_MARGIN;
  const rightMargin = compact ? COMPACT_RIGHT_MARGIN : (width ? CAPTURE_RIGHT_MARGIN : DESKTOP_RIGHT_MARGIN);
  const plotLeft = leftMargin + yAxisWidth;

  const resolvedTitle = width ? (svgTitle ?? defaultSvgTitle(kind, t)) : undefined;
  const titleBand = resolvedTitle ? CAPTURE_TITLE_HEIGHT : 0;

  const keyModel = useMemo(
    () => buildChartKeyModel([kind], result, options),
    [kind, result, options]
  );
  const captureKeyLayout = useMemo(
    () => (!hideKey && width ? layoutCaptureKey(keyModel, width, plotLeft, fontSize, t, height + 6) : null),
    [hideKey, width, keyModel, plotLeft, fontSize, t, height]
  );
  // captureKeyLayout.height is the exact bottom Y coordinate of the key including bottom padding.
  const safeKeyBand = captureKeyLayout && captureKeyLayout.height > 0
    ? Math.max(0, captureKeyLayout.height - height)
    : 0;
  const frameHeight = height + safeKeyBand;

  const hasSpecialMarker = rows.some((r) => markerKindFor(r, kind === "movingRange" ? "movingRange" : "value") !== "normal");
  const hasRuleLabels = kind !== "histogram" && kind !== "boxplot" && kind !== "monthly"
    && options.showRuleNumbers && rows.some((r) => r.rules.length > 0);
  const barTopReserve = kind === "bar" ? (hasRuleLabels ? 56 : hasSpecialMarker ? 28 : 0) : 0;

  const margin = {
    top: titleBand + 14 + barTopReserve,
    right: rightMargin,
    left: leftMargin,
    bottom: 8 + safeKeyBand
  };

  const limitEntries = useMemo(
    () => extractLimitEntries(kind, result, options, labelNames),
    [kind, result, options, labelNames]
  );

  const svgKeyNode = captureKeyLayout && captureKeyLayout.height > 0 ? (
    <CaptureKeySvgContent
      model={keyModel}
      svgWidth={width!}
      plotLeft={plotLeft}
      topOffset={height + 6}
      fontSize={fontSize}
      c={c}
    />
  ) : null;

  const htmlKeyNode = !hideKey && !width ? <SpcUnifiedKey model={keyModel} c={c} compact={compact} /> : null;
  const svgTitleNode = <SvgTitleNode x={plotLeft} title={resolvedTitle} c={c} />;

  const yAxisLabel = (value: string) => buildYAxisLabel(value, fontSize, c.muted, compact);
  const axisTick = { fontSize, fill: c.muted };

  // Several samples are tested on one day, so the date label is not unique.
  // Key the axis by the row's unique index and show the date through the tick formatter.
  const xAxisProps = {
    dataKey: "index",
    tick: axisTick,
    minTickGap: 16,
    padding: { left: X_AXIS_PADDING, right: X_AXIS_PADDING },
    tickFormatter: (value: unknown) => rows[Number(value)]?.label ?? ""
  };

  const yAxisPadding = { top: hasRuleLabels && kind !== "bar" ? 26 : 12, bottom: 10 };

  if (rows.length === 0 && kind !== "histogram") {
    return (
      <Box sx={{ height, display: "flex", alignItems: "center", justifyContent: "center", color: "text.secondary", fontSize: 13 }}>
        {t("controlChart.spc.noNumericResults", { test: result.testDisplayName, subject: result.subjectName })}
      </Box>
    );
  }

  const makeIsolatedLimitDot = (
    key: "alertLimit" | "actionLimit" | "specLimit",
    color: string,
    styleId: LineStyleId
  ) => {
    const spec = LINE_STYLES[styleId];
    return (dotProps: DotItemDotProps) => {
      const { cx, cy, index, key: reactKey } = dotProps;
      if (cx == null || cy == null || index == null) return <g key={reactKey} />;
      if (rows[index]?.[key] == null) return <g key={reactKey} />;
      const hasPrev = index > 0 && rows[index - 1]?.[key] != null;
      const hasNext = index < rows.length - 1 && rows[index + 1]?.[key] != null;
      if (hasPrev || hasNext) return <g key={reactKey} />;
      return (
        <line
          key={reactKey}
          x1={cx - 8}
          x2={cx + 8}
          y1={cy}
          y2={cy}
          stroke={color}
          strokeWidth={spec.strokeWidth}
          strokeDasharray={spec.strokeDasharray}
          strokeLinecap={spec.strokeLinecap}
          data-isolated-limit={key}
        />
      );
    };
  };

  const configuredLines = options.showConfiguredLimits
    ? [
        <Line key="cfgAlert" type="stepAfter" dataKey="alertLimit" name={t("controlChart.spc.alertLimit")}
          stroke={c.configuredAlert} {...LINE_STYLES.alertCfg}
          dot={makeIsolatedLimitDot("alertLimit", c.configuredAlert, "alertCfg")} isAnimationActive={false} />,
        <Line key="cfgAction" type="stepAfter" dataKey="actionLimit" name={t("controlChart.spc.actionLimit")}
          stroke={c.configuredAction} {...LINE_STYLES.actionCfg}
          dot={makeIsolatedLimitDot("actionLimit", c.configuredAction, "actionCfg")} isAnimationActive={false} />,
        <Line key="cfgSpec" type="stepAfter" dataKey="specLimit" name={t("controlChart.spc.specification")}
          stroke={c.spec} {...LINE_STYLES.spec}
          dot={makeIsolatedLimitDot("specLimit", c.spec, "spec")} isAnimationActive={false} />
      ]
    : [];

  // Drawn first, so that a limit with the same value stays visible on top.
  const referencePercentileLines = percentileLines(kind, result, options.showPercentiles)
    .map((line) => styledRefLine(line.styleId, line.value, c.muted, line.styleId));

  const calcLimitLines = () => [
    styledRefLine("mean", stats.mean, c.mean, "mean"),
    styledRefLine("ucl", L.actionUpper, c.action, "actionCalc"),
    styledRefLine("alertUpper", L.alertUpper, c.alert, "alertCalc", !sameLimitPercentile(result)),
    styledRefLine("alertLower", L.alertLower, c.alert, "alertCalc", options.showLowerLimits),
    styledRefLine("lcl", L.actionLower, c.action, "actionCalc", options.showLowerLimits)
  ];

  const limitOverlay = (
    <LimitLabelOverlay
      entries={limitEntries}
      c={c}
      fontSize={fontSize}
      rightMargin={rightMargin}
      showValueLabels={showLabel}
      compact={compact}
      titleBand={titleBand}
      endedSuffix={labelNames.endedSuffix ?? ""}
    />
  );

  const tooltip = <RechartsTooltip content={<PointTooltip unit={result.unit} mrMode={kind === "movingRange"} />} />;

  const renderBarWithMarker = (props: BarShapeProps) => {
    const { x, y, width: bw, height: bh } = props;
    const row = props.payload as Row;
    const fill = row.flagged ? c.flagged : c.level[row.resultLevel] ?? c.result;
    const markerKind = markerKindFor(row, "value");
    const topY = Math.min(y, y + bh);
    const barHeight = Math.abs(bh);
    const cx = x + bw / 2;
    const markerY = Math.max(12, topY - 12);
    const hasRule = row.rules.length > 0;
    const outsideLevel = isOutsideLevel(row.resultLevel);
    return (
      <g style={{ cursor: onPointClick ? "pointer" : undefined }}>
        <rect x={x} y={topY} width={bw} height={barHeight} rx={Math.min(4, barHeight / 2)} fill={fill} />
        {markerKind !== "normal" && <MarkerShape cx={cx} cy={markerY} kind={markerKind} c={c} faded={!row.inCalculation} />}
        {hasRule && options.showRuleNumbers && (
          <RuleNumberLabel x={cx} y={markerY - (outsideLevel ? 13 : 9)} text={row.rules.join(",")} fontSize={ruleSize} c={c} />
        )}
      </g>
    );
  };

  switch (kind) {
    case "individuals":
      return (
        <>
          <ChartFrame height={frameHeight} width={width}>
            <ComposedChart accessibilityLayer={false} data={rows} margin={margin}>
              <CartesianGrid vertical horizontal stroke={c.grid} />
              <XAxis {...xAxisProps} />
              <YAxis width={yAxisWidth} tick={axisTick} padding={yAxisPadding} label={yAxisLabel(result.unit ?? "")} />
              {tooltip}
              {referencePercentileLines}
              {calcLimitLines()}
              {configuredLines}
              <Line type="linear" dataKey="value" name={t("controlChart.spc.result")}
                stroke={c.result} {...LINE_STYLES.result}
                dot={makeDot(c, options, onPointClick, "value", ruleSize)} activeDot={false} isAnimationActive={false} />
              {limitOverlay}
              {svgTitleNode}
              {svgKeyNode}
            </ComposedChart>
          </ChartFrame>
          {htmlKeyNode}
        </>
      );

    case "movingRange":
      return (
        <>
          <ChartFrame height={frameHeight} width={width}>
            <ComposedChart accessibilityLayer={false} data={rows} margin={margin}>
              <CartesianGrid vertical horizontal stroke={c.grid} />
              <XAxis {...xAxisProps} />
              <YAxis width={yAxisWidth} tick={axisTick} padding={yAxisPadding} label={yAxisLabel(t("controlChart.spc.movingRange"))} />
              {tooltip}
              {styledRefLine(KEY_MR_MEAN, stats.movingRangeMean, c.mean, STYLE_MEAN)}
              {styledRefLine(KEY_MR_UCL, stats.movingRangeUcl, c.action, STYLE_ACTION_CALC)}
              {styledRefLine(KEY_MR_LCL, stats.movingRangeLcl && stats.movingRangeLcl > 0 ? stats.movingRangeLcl : null, c.action, STYLE_ACTION_CALC)}
              <Line type="linear" dataKey="movingRange" name={t("controlChart.spc.movingRange")}
                stroke={c.result} {...LINE_STYLES.result}
                dot={makeDot(c, options, onPointClick, "movingRange", ruleSize)} activeDot={false} isAnimationActive={false} />
              {limitOverlay}
              {svgTitleNode}
              {svgKeyNode}
            </ComposedChart>
          </ChartFrame>
          {htmlKeyNode}
        </>
      );

    case "run":
    case "scatter":
    case "area":
      return (
        <>
          <ChartFrame height={frameHeight} width={width}>
            <ComposedChart accessibilityLayer={false} data={rows} margin={margin}>
              <CartesianGrid vertical horizontal stroke={c.grid} />
              <XAxis {...xAxisProps} />
              <YAxis width={yAxisWidth} tick={axisTick} padding={yAxisPadding} label={yAxisLabel(result.unit ?? "")} domain={[0, "auto"]} />
              {tooltip}
              {referencePercentileLines}
              {styledRefLine(KEY_MEAN, stats.mean, c.mean, STYLE_MEAN)}
              {configuredLines}
              {kind === "area" ? (
                <Area type="monotone" dataKey="value" name={t("controlChart.spc.result")} stroke={c.result} strokeWidth={LINE_STYLES.result.strokeWidth} fill={c.result} fillOpacity={0.18}
                  dot={makeDot(c, options, onPointClick, "value", ruleSize)} isAnimationActive={false} />
              ) : (
                <Line type={kind === "run" ? "monotone" : "linear"} dataKey="value" name={t("controlChart.spc.result")}
                  stroke={kind === "scatter" ? "none" : c.result} strokeWidth={kind === "scatter" ? 0 : LINE_STYLES.result.strokeWidth}
                  dot={makeDot(c, options, onPointClick, "value", ruleSize)} activeDot={false} isAnimationActive={false} />
              )}
              {limitOverlay}
              {svgTitleNode}
              {svgKeyNode}
            </ComposedChart>
          </ChartFrame>
          {htmlKeyNode}
        </>
      );

    case "bar":
      return (
        <>
          <ChartFrame height={frameHeight} width={width}>
            <ComposedChart accessibilityLayer={false} data={rows} margin={margin}>
              <CartesianGrid vertical horizontal stroke={c.grid} />
              <XAxis {...xAxisProps} />
              <YAxis width={yAxisWidth} tick={axisTick} padding={{ top: 0, bottom: 0 }} label={yAxisLabel(result.unit ?? "")} domain={[0, "auto"]} />
              {tooltip}
              {referencePercentileLines}
              {styledRefLine(KEY_MEAN, stats.mean, c.mean, STYLE_MEAN)}
              {configuredLines}
              <Bar dataKey="value" name={t("controlChart.spc.result")} maxBarSize={24} shape={renderBarWithMarker} isAnimationActive={false} onClick={(d: BarRectangleItem) => onPointClick?.(d.payload as ControlChartPoint)}>
                {rows.map((r) => (
                  <Cell key={r.recordId} fill={r.flagged ? c.flagged : c.level[r.resultLevel] ?? c.result} cursor={onPointClick ? "pointer" : undefined} />
                ))}
              </Bar>
              {limitOverlay}
              {svgTitleNode}
              {svgKeyNode}
            </ComposedChart>
          </ChartFrame>
          {htmlKeyNode}
        </>
      );

    case "histogram":
      return (
        <>
          <HistogramChart
            result={result} colors={c} height={frameHeight} width={width} showLabel={showLabel}
            fontSize={fontSize} yAxisWidth={yAxisWidth} leftMargin={leftMargin} titleBand={titleBand}
            bottomExtra={safeKeyBand} svgTitleNode={svgTitleNode} svgKeyNode={svgKeyNode} compact={compact}
          />
          {htmlKeyNode}
        </>
      );

    case "boxplot":
      return (
        <>
          <MonthlyBoxPlot
            result={result} colors={c} height={frameHeight} width={width} options={options}
            fontSize={fontSize} yAxisWidth={yAxisWidth} leftMargin={leftMargin} rightMargin={rightMargin}
            titleBand={titleBand} bottomExtra={safeKeyBand} limitOverlay={limitOverlay}
            svgTitleNode={svgTitleNode} svgKeyNode={svgKeyNode} compact={compact}
          />
          {htmlKeyNode}
        </>
      );

    case "monthly":
      return (
        <>
          <MonthlySummaryChart
            result={result} colors={c} height={frameHeight} width={width} options={options}
            fontSize={fontSize} yAxisWidth={yAxisWidth} leftMargin={leftMargin} rightMargin={rightMargin}
            titleBand={titleBand} bottomExtra={safeKeyBand} limitOverlay={limitOverlay}
            svgTitleNode={svgTitleNode} svgKeyNode={svgKeyNode} compact={compact}
          />
          {htmlKeyNode}
        </>
      );
  }
}

// ---- Capability histogram ------------------------------------------------

function HistogramChart({
  result, colors: c, height, width, showLabel, fontSize, yAxisWidth, leftMargin, titleBand, bottomExtra, svgTitleNode, svgKeyNode, compact
}: {
  result: ControlChartResult; colors: SpcPalette; height: number; width?: number; showLabel: boolean;
  fontSize: number; yAxisWidth: number; leftMargin: number; titleBand: number; bottomExtra: number;
  svgTitleNode: React.ReactNode; svgKeyNode: React.ReactNode; compact: boolean;
}) {
  const { t } = useTranslation("reports");
  const bins = result.statistics.histogram;
  const cap = result.statistics.capability;
  const data = bins.map((b) => ({ ...b, mid: (b.from + b.to) / 2, range: `${fmt(b.from)} – ${fmt(b.to)}` }));
  if (data.length === 0) return null;
  const binWidth = bins[0].to - bins[0].from;
  const lo = Math.min(bins[0].from, cap.lsl ?? Infinity);
  const hi = Math.max(bins[bins.length - 1].to, cap.usl ?? -Infinity);
  const ref = (x: number | null, color: string, text: string, styleId: LineStyleId) =>
    x == null ? null : (
      <ReferenceLine
        key={text} x={x} stroke={color} {...LINE_STYLES[styleId]}
        label={{ value: showLabel ? `${text} = ${fmt(x)}` : text, position: POS_TOP, fontSize, fill: c.ink }}
      />
    );

  return (
    <ChartFrame height={height} width={width}>
      <ComposedChart accessibilityLayer={false} data={data} margin={{ top: titleBand + 24, right: 24, left: leftMargin, bottom: 14 + bottomExtra }} barCategoryGap={1}>
        <CartesianGrid vertical horizontal stroke={c.grid} />
        <XAxis dataKey="mid" type="number" domain={[lo - binWidth / 2, hi + binWidth / 2]} tick={{ fontSize, fill: c.muted }}
          tickFormatter={(v) => fmt(v, 1)} label={{ value: result.unit ?? "", position: POS_INSIDE_BOTTOM, offset: -6, fontSize, fill: c.muted }} />
        <YAxis width={yAxisWidth} allowDecimals={false} tick={{ fontSize, fill: c.muted }}
          label={buildYAxisLabel(t("controlChart.spc.frequency"), fontSize, c.muted, compact)} />
        <RechartsTooltip
          content={({ active, payload }: TooltipContentProps) => {
            if (!active || !payload?.length) return null;
            const b = payload[0].payload as HistogramBin & { range: string };
            return (
              <Paper sx={{ p: 1.25, fontSize: 12 }}>
                <Typography sx={{ fontSize: 12, fontWeight: 700 }}>{b.range}</Typography>
                <Typography sx={{ fontSize: 12 }}>{t("controlChart.spc.resultsLabel")} <strong>{b.count}</strong></Typography>
                {b.expectedCount != null && <Typography sx={{ fontSize: 12 }}>{t("controlChart.spc.normalFit")} {fmt(b.expectedCount, 1)}</Typography>}
              </Paper>
            );
          }}
        />
        <Bar dataKey="count" name={t("controlChart.spc.results")} fill={c.result} fillOpacity={0.75} isAnimationActive={false} />
        <Line type="monotone" dataKey="expectedCount" name={t("controlChart.spc.normalCurve")} stroke={c.mean} {...LINE_STYLES.normalCurve} dot={false} isAnimationActive={false} />
        {ref(cap.lsl, c.spec, LSL_CODE, STYLE_SPEC)}
        {ref(cap.usl, c.spec, USL_CODE, STYLE_SPEC)}
        {ref(result.statistics.mean, c.mean, t("controlChart.spc.mean"), STYLE_MEAN)}
        {svgTitleNode}
        {svgKeyNode}
      </ComposedChart>
    </ChartFrame>
  );
}

// ---- Box plot by month -----------------------------------------------------

function MonthlyBoxPlot({
  result, colors: c, height, width, options, fontSize, yAxisWidth, leftMargin, rightMargin, titleBand, bottomExtra, limitOverlay, svgTitleNode, svgKeyNode, compact
}: {
  result: ControlChartResult; colors: SpcPalette; height: number; width?: number; options: SpcChartOptions;
  fontSize: number; yAxisWidth: number; leftMargin: number; rightMargin: number; titleBand: number; bottomExtra: number;
  limitOverlay: React.ReactNode; svgTitleNode: React.ReactNode; svgKeyNode: React.ReactNode; compact: boolean;
}) {
  const { t } = useTranslation("reports");
  const data = result.monthly.map((m) => ({ ...m, span: [m.box.min, m.box.max] as [number, number] }));

  const shape = (props: BarShapeProps) => {
    const { x, y, width: bwRaw, height: h } = props;
    const b = (props.payload as MonthlyBox).box;
    const range = b.max - b.min;
    const py = (v: number) => (range === 0 ? y : y + (h * (b.max - v)) / range);
    const cx = x + bwRaw / 2;
    const bw = Math.min(bwRaw * 0.6, 42);
    return (
      <g>
        <line x1={cx} x2={cx} y1={py(b.upperWhisker)} y2={py(b.q3)} stroke={c.result} strokeWidth={1.5} />
        <line x1={cx} x2={cx} y1={py(b.q1)} y2={py(b.lowerWhisker)} stroke={c.result} strokeWidth={1.5} />
        <line x1={cx - bw / 4} x2={cx + bw / 4} y1={py(b.upperWhisker)} y2={py(b.upperWhisker)} stroke={c.result} strokeWidth={1.5} />
        <line x1={cx - bw / 4} x2={cx + bw / 4} y1={py(b.lowerWhisker)} y2={py(b.lowerWhisker)} stroke={c.result} strokeWidth={1.5} />
        <rect x={cx - bw / 2} y={py(b.q3)} width={bw} height={Math.max(1, py(b.q1) - py(b.q3))} fill={c.result} fillOpacity={0.2} stroke={c.result} strokeWidth={1.5} />
        <line x1={cx - bw / 2} x2={cx + bw / 2} y1={py(b.median)} y2={py(b.median)} stroke={c.mean} strokeWidth={2.5} />
        {b.outliers.map((o, i) => (
          <circle key={i} cx={cx} cy={py(o)} r={3.5} fill={c.paper} stroke={c.flagged} strokeWidth={1.5} />
        ))}
      </g>
    );
  };

  return (
    <ChartFrame height={height} width={width}>
      <ComposedChart accessibilityLayer={false} data={data} margin={{ top: titleBand + 14, right: rightMargin, left: leftMargin, bottom: 8 + bottomExtra }}>
        <CartesianGrid vertical horizontal stroke={c.grid} />
        <XAxis dataKey="month" tick={{ fontSize, fill: c.muted }} />
        <YAxis width={yAxisWidth} tick={{ fontSize, fill: c.muted }} domain={[0, "auto"]}
          label={buildYAxisLabel(result.unit ?? "", fontSize, c.muted, compact)} />
        <RechartsTooltip
          content={({ active, payload }: TooltipContentProps) => {
            if (!active || !payload?.length) return null;
            const m = payload[0].payload as MonthlyBox;
            return (
              <Paper sx={{ p: 1.25, fontSize: 12 }}>
                <Typography sx={{ fontSize: 12, fontWeight: 700 }}>{m.month} · n={m.count}</Typography>
                <Typography sx={{ fontSize: 12 }}>{t("controlChart.spc.boxTooltipSummary", { median: fmt(m.box.median), q1: fmt(m.box.q1), q3: fmt(m.box.q3) })}</Typography>
                <Typography sx={{ fontSize: 12 }}>{t("controlChart.spc.boxTooltipRange", { min: fmt(m.box.min), max: fmt(m.box.max), mean: fmt(m.mean) })}</Typography>
                {m.box.outliers.length > 0 && <Typography sx={{ fontSize: 12, color: "error.main" }}>{t("controlChart.spc.outliers", { outliers: m.box.outliers.map((o) => fmt(o)).join(", ") })}</Typography>}
              </Paper>
            );
          }}
        />
        {styledRefLine(KEY_CUR_ALERT, result.currentLimits.alert, c.configuredAlert, STYLE_ALERT_CFG, options.showConfiguredLimits)}
        {styledRefLine(KEY_CUR_ACTION, result.currentLimits.action, c.configuredAction, STYLE_ACTION_CFG, options.showConfiguredLimits)}
        <Bar dataKey="span" name={t("controlChart.spc.monthlyDistribution")} shape={shape} isAnimationActive={false} />
        {limitOverlay}
        {svgTitleNode}
        {svgKeyNode}
      </ComposedChart>
    </ChartFrame>
  );
}

// ---- Monthly summary -------------------------------------------------------

function MonthlySummaryChart({
  result, colors: c, height, width, options, fontSize, yAxisWidth, leftMargin, rightMargin, titleBand, bottomExtra, limitOverlay, svgTitleNode, svgKeyNode, compact
}: {
  result: ControlChartResult; colors: SpcPalette; height: number; width?: number; options: SpcChartOptions;
  fontSize: number; yAxisWidth: number; leftMargin: number; rightMargin: number; titleBand: number; bottomExtra: number;
  limitOverlay: React.ReactNode; svgTitleNode: React.ReactNode; svgKeyNode: React.ReactNode; compact: boolean;
}) {
  const { t } = useTranslation("reports");
  const data = result.monthly.map((m) => ({ month: m.month, mean: m.mean, max: m.box.max, median: m.box.median, count: m.count }));
  return (
    <ChartFrame height={height} width={width}>
      <ComposedChart accessibilityLayer={false} data={data} margin={{ top: titleBand + 14, right: rightMargin, left: leftMargin, bottom: 8 + bottomExtra }}>
        <CartesianGrid vertical horizontal stroke={c.grid} />
        <XAxis dataKey="month" tick={{ fontSize, fill: c.muted }} />
        <YAxis width={yAxisWidth} tick={{ fontSize, fill: c.muted }} domain={[0, "auto"]}
          label={buildYAxisLabel(result.unit ?? "", fontSize, c.muted, compact)} />
        <RechartsTooltip formatter={(v) => fmt(Number(v))} />
        <Bar dataKey="mean" name={t("controlChart.spc.monthlyMean")} fill={c.result} fillOpacity={0.75} isAnimationActive={false} />
        <Line type="monotone" dataKey="max" name={t("controlChart.spc.monthlyMaximum")} stroke={c.action} {...LINE_STYLES.monthlyMax} isAnimationActive={false} />
        <Line type="monotone" dataKey="median" name={t("controlChart.spc.monthlyMedian")} stroke={c.mean} {...LINE_STYLES.monthlyMedian} isAnimationActive={false} />
        {styledRefLine(KEY_CUR_ALERT, result.currentLimits.alert, c.configuredAlert, STYLE_ALERT_CFG, options.showConfiguredLimits)}
        {styledRefLine(KEY_CUR_ACTION, result.currentLimits.action, c.configuredAction, STYLE_ACTION_CFG, options.showConfiguredLimits)}
        {limitOverlay}
        {svgTitleNode}
        {svgKeyNode}
      </ComposedChart>
    </ChartFrame>
  );
}
