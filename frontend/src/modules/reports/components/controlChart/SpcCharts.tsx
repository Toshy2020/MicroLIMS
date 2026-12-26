import { cloneElement, useMemo } from "react";
import { Box, Paper, Typography, useTheme } from "@mui/material";
import {
  Area, Bar, BarRectangleItem, BarShapeProps, CartesianGrid, Cell, ComposedChart, DotItemDotProps, Legend, Line,
  ReferenceLine, ResponsiveContainer, Tooltip as RechartsTooltip, TooltipContentProps, XAxis, YAxis
} from "recharts";
import { withUnit } from "../../../../utils/reportedValue";
import { formatDateTimeWithTimeZone } from "../../../../utils/formatDate";
import { useTranslation } from "../../../../i18n";
import { ChartKind, ControlChartPoint, ControlChartResult, HistogramBin, MonthlyBox } from "../../types/controlChartTypes";

// Draws the server-computed control chart, capability and distribution
// results. No statistic is derived here - every limit, σ, moving range,
// rule flag, bin and quartile arrives in ControlChartResult.

export interface SpcChartOptions {
  showLowerLimits: boolean;
  showConfiguredLimits: boolean;
  showRuleNumbers: boolean;
  showValueLabels: boolean;
}

interface SpcChartProps {
  kind: Exclude<ChartKind, "imr">;
  result: ControlChartResult;
  options: SpcChartOptions;
  height?: number;
  // A fixed pixel width renders without ResponsiveContainer, synchronously -
  // used to capture charts off-screen for a report.
  width?: number;
  onPointClick?: (point: ControlChartPoint) => void;
}

export function fmt(v: number | null | undefined, digits = 2): string {
  if (v == null || Number.isNaN(v)) return "—";
  return String(Number(v.toFixed(digits)));
}

// The axis is part of the chart picture captured into printed reports (printParity.test.tsx).
// Its two-digit year stays until the printed change has GMP sign-off.
function axisDateLabel(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" });
}

function useSpcColors() {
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
    muted: theme.palette.text.secondary,
    grid: theme.palette.divider,
    paper: theme.palette.background.paper,
    level: {
      WithinLimit: theme.custom.chartPalette[0],
      AlertLevel: s.inconclusive.text,
      ActionLevel: s.action.text,
      OutOfSpecification: s.detected.text,
      NotApplicable: s.pending.text
    } as Record<string, string>
  };
}

type Colors = ReturnType<typeof useSpcColors>;

interface Row extends ControlChartPoint {
  label: string;
  index: number;
  flagged: boolean;
}

// On screen no text is under 12 px. A fixed width is the report capture, whose pictures keep their sizes.
const textSize = (width?: number) => (width ? 11 : 12);
// On screen the legend takes the lines it needs, so on a phone it does not cover the plot.
const legendHeight = (width?: number) => (width ? 28 : undefined);

function limitLine(y: number | null | undefined, color: string, text: string,
  opts: { dashed?: boolean; show?: boolean; showLabel: boolean; size: number }) {
  if (y == null || opts.show === false) return null;
  return (
    <ReferenceLine
      key={text}
      y={y}
      stroke={color}
      strokeWidth={1.5}
      strokeDasharray={opts.dashed ? "6 4" : undefined}
      ifOverflow="extendDomain"
      label={opts.showLabel ? { value: `${text}=${fmt(y)}`, position: "right", fontSize: opts.size, fill: color } : undefined}
    />
  );
}

// Recharts injects the tooltip's own props (active, payload, ...) into an
// element passed as `content`; `unit` and `mrMode` are the ones we pass.
function PointTooltip({ active, payload, unit, mrMode }: Partial<TooltipContentProps> & { unit: string | null; mrMode: boolean }) {
  const { t } = useTranslation("reports");
  if (!active || !payload?.length) return null;
  const p = payload[0].payload as Row;
  return (
    <Paper sx={{ p: 1.25, fontSize: 12 }}>
      <Typography sx={{ fontWeight: 700, fontSize: 12 }}>{formatDateTimeWithTimeZone(p.date)} · {p.referenceNumber}</Typography>
      <Typography sx={{ fontSize: 12 }}>
        {t("controlChart.spc.resultLabel")} <strong>{withUnit(p.reportedValue, unit)}</strong>{p.isImputed ? t("controlChart.spc.plottedAt", { value: fmt(p.value) }) : ""}
      </Typography>
      {mrMode && <Typography sx={{ fontSize: 12 }}>{t("controlChart.spc.movingRangeLabel")} <strong>{fmt(p.movingRange)}</strong></Typography>}
      <Typography sx={{ fontSize: 12 }}>{t("controlChart.spc.levelLabel")} {p.resultLevel}</Typography>
      {!p.inCalculation && <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("controlChart.spc.outsideWindow")}</Typography>}
      {p.rules.length > 0 && (
        <Typography sx={{ fontSize: 12, color: "error.main", fontWeight: 600 }}>{t("controlChart.spc.failedTests", { rules: p.rules.join(", ") })}</Typography>
      )}
    </Paper>
  );
}

// Minitab convention: a failing point is a red square with its test number.
function makeDot(c: Colors, opts: SpcChartOptions, onClick?: (p: ControlChartPoint) => void, valueKey: "value" | "movingRange" = "value", ruleSize = 12) {
  return (props: DotItemDotProps) => {
    const { cx, cy, key } = props;
    const payload = props.payload as Row | undefined;
    if (cx == null || cy == null || payload?.[valueKey] == null) return <g key={key} />;
    const flagged = valueKey === "value" && payload.rules.length > 0;
    const faded = !payload.inCalculation;
    return (
      <g key={key} style={{ cursor: onClick ? "pointer" : undefined }} onClick={() => onClick?.(payload)}>
        {flagged ? (
          <rect x={cx - 4.5} y={cy - 4.5} width={9} height={9} fill={c.flagged} stroke={c.paper} strokeWidth={1} />
        ) : (
          <circle cx={cx} cy={cy} r={3.5} fill={faded ? c.paper : c.result} stroke={c.result} strokeWidth={1.5} />
        )}
        {flagged && opts.showRuleNumbers && (
          <text x={cx} y={cy - 9} textAnchor="middle" fontSize={ruleSize} fontWeight={700} fill={c.flagged}>
            {payload.rules.join(",")}
          </text>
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

export function SpcChart({ kind, result, options, height = 360, width, onPointClick }: SpcChartProps) {
  const { t } = useTranslation("reports");
  const c = useSpcColors();
  const rows: Row[] = useMemo(
    () => result.points.map((p, index) => ({ ...p, index, label: axisDateLabel(p.date), flagged: p.rules.length > 0 })),
    [result.points]
  );
  const stats = result.statistics;
  const L = stats.limits;
  const showLabel = options.showValueLabels;
  const size = textSize(width);
  const ruleSize = width ? 10 : 12;
  const margin = { top: 16, right: showLabel ? 92 : 24, left: 8, bottom: 8 };
  const yLabel = { value: result.unit ?? "", angle: -90, position: "insideLeft" as const, fontSize: 12, fill: c.muted };
  const axisTick = { fontSize: size, fill: c.muted };
  // Several samples are tested on one day, so the date label is not unique.
  // Recharts resolves a hovered point's tooltip row by the axis value, which for
  // a repeated date is the first sample of that day. Key the axis by the row's
  // unique index and show the date through the tick formatter instead.
  const xAxisProps = {
    dataKey: "index",
    tick: axisTick,
    minTickGap: 16,
    tickFormatter: (value: unknown) => rows[Number(value)]?.label ?? ""
  };

  if (rows.length === 0) {
    return (
      <Box sx={{ height, display: "flex", alignItems: "center", justifyContent: "center", color: "text.secondary", fontSize: 13 }}>
        {t("controlChart.spc.noNumericResults", { test: result.testDisplayName, subject: result.subjectName })}
      </Box>
    );
  }

  const configuredLines = options.showConfiguredLimits
    ? [
        <Line key="cfgAlert" type="stepAfter" dataKey="alertLimit" name={t("controlChart.spc.configuredAlert")} stroke={c.configuredAlert} strokeDasharray="6 4" strokeWidth={1.5} dot={false} isAnimationActive={false} connectNulls />,
        <Line key="cfgAction" type="stepAfter" dataKey="actionLimit" name={t("controlChart.spc.configuredAction")} stroke={c.configuredAction} strokeDasharray="6 4" strokeWidth={1.5} dot={false} isAnimationActive={false} connectNulls />,
        <Line key="cfgSpec" type="stepAfter" dataKey="specLimit" name={t("controlChart.spc.specification")} stroke={c.spec} strokeDasharray="2 3" strokeWidth={1.5} dot={false} isAnimationActive={false} connectNulls />
      ]
    : [];

  const calcLimitLines = (sigmaLabels: boolean) => [
    limitLine(stats.mean, c.mean, sigmaLabels ? "X̄" : t("controlChart.spc.mean"), { showLabel, size }),
    limitLine(L.actionUpper, c.action, sigmaLabels ? "UCL" : t("controlChart.spc.action"), { showLabel, size }),
    limitLine(L.alertUpper, c.alert, sigmaLabels ? "+2SL" : t("controlChart.spc.alert"), { showLabel, size }),
    limitLine(L.alertLower, c.alert, "-2SL", { showLabel, show: options.showLowerLimits, size }),
    limitLine(L.actionLower, c.action, "LCL", { showLabel, show: options.showLowerLimits, size })
  ];

  const tooltip = <RechartsTooltip content={<PointTooltip unit={result.unit} mrMode={kind === "movingRange"} />} />;
  const legend = <Legend verticalAlign="top" height={legendHeight(width)} wrapperStyle={{ fontSize: 12 }} />;

  switch (kind) {
    case "individuals":
      return (
        <ChartFrame height={height} width={width}>
          <ComposedChart accessibilityLayer={false} data={rows} margin={margin}>
            <CartesianGrid vertical={false} stroke={c.grid} />
            <XAxis {...xAxisProps} />
            <YAxis tick={axisTick} label={yLabel} />
            {tooltip}
            {legend}
            {calcLimitLines(true)}
            {configuredLines}
            <Line type="linear" dataKey="value" name={t("controlChart.spc.result")} stroke={c.result} strokeWidth={1.5}
              dot={makeDot(c, options, onPointClick, "value", ruleSize)} activeDot={false} isAnimationActive={false} />
          </ComposedChart>
        </ChartFrame>
      );

    case "movingRange":
      return (
        <ChartFrame height={height} width={width}>
          <ComposedChart accessibilityLayer={false} data={rows} margin={margin}>
            <CartesianGrid vertical={false} stroke={c.grid} />
            <XAxis {...xAxisProps} />
            <YAxis tick={axisTick} label={{ ...yLabel, value: t("controlChart.spc.movingRange") }} />
            {tooltip}
            {legend}
            {limitLine(stats.movingRangeMean, c.mean, "MR̄", { showLabel, size })}
            {limitLine(stats.movingRangeUcl, c.action, "UCL", { showLabel, size })}
            {limitLine(stats.movingRangeLcl && stats.movingRangeLcl > 0 ? stats.movingRangeLcl : null, c.action, "LCL", { showLabel, size })}
            <Line type="linear" dataKey="movingRange" name={t("controlChart.spc.movingRange")} stroke={c.result} strokeWidth={1.5}
              dot={makeDot(c, options, onPointClick, "movingRange", ruleSize)} activeDot={false} isAnimationActive={false} />
          </ComposedChart>
        </ChartFrame>
      );

    case "run":
    case "scatter":
    case "area":
      return (
        <ChartFrame height={height} width={width}>
          <ComposedChart accessibilityLayer={false} data={rows} margin={margin}>
            <CartesianGrid vertical={false} stroke={c.grid} />
            <XAxis {...xAxisProps} />
            <YAxis tick={axisTick} label={yLabel} domain={[0, "auto"]} />
            {tooltip}
            {legend}
            {limitLine(stats.mean, c.mean, t("controlChart.spc.mean"), { showLabel, size })}
            {configuredLines}
            {kind === "area" ? (
              <Area type="monotone" dataKey="value" name={t("controlChart.spc.result")} stroke={c.result} fill={c.result} fillOpacity={0.18}
                dot={makeDot(c, options, onPointClick, "value", ruleSize)} isAnimationActive={false} />
            ) : (
              <Line type={kind === "run" ? "monotone" : "linear"} dataKey="value" name={t("controlChart.spc.result")}
                stroke={kind === "scatter" ? "none" : c.result} strokeWidth={kind === "scatter" ? 0 : 2}
                dot={makeDot(c, options, onPointClick, "value", ruleSize)} activeDot={false} isAnimationActive={false} />
            )}
          </ComposedChart>
        </ChartFrame>
      );

    case "bar":
      return (
        <ChartFrame height={height} width={width}>
          <ComposedChart accessibilityLayer={false} data={rows} margin={margin}>
            <CartesianGrid vertical={false} stroke={c.grid} />
            <XAxis {...xAxisProps} />
            <YAxis tick={axisTick} label={yLabel} domain={[0, "auto"]} />
            {tooltip}
            {legend}
            {limitLine(stats.mean, c.mean, t("controlChart.spc.mean"), { showLabel, size })}
            {configuredLines}
            <Bar dataKey="value" name={t("controlChart.spc.result")} isAnimationActive={false} onClick={(d: BarRectangleItem) => onPointClick?.(d.payload as ControlChartPoint)}>
              {rows.map((r) => (
                <Cell key={r.recordId} fill={r.flagged ? c.flagged : c.level[r.resultLevel] ?? c.result} cursor={onPointClick ? "pointer" : undefined} />
              ))}
            </Bar>
          </ComposedChart>
        </ChartFrame>
      );

    case "histogram":
      return <HistogramChart result={result} colors={c} height={height} width={width} showLabel={showLabel} />;

    case "boxplot":
      return <MonthlyBoxPlot result={result} colors={c} height={height} width={width} options={options} />;

    case "monthly":
      return <MonthlySummaryChart result={result} colors={c} height={height} width={width} options={options} />;
  }
}

// ---- Capability histogram ------------------------------------------------

function HistogramChart({ result, colors: c, height, width, showLabel }: { result: ControlChartResult; colors: Colors; height: number; width?: number; showLabel: boolean }) {
  const { t } = useTranslation("reports");
  const bins = result.statistics.histogram;
  const cap = result.statistics.capability;
  const data = bins.map((b) => ({ ...b, mid: (b.from + b.to) / 2, range: `${fmt(b.from)} – ${fmt(b.to)}` }));
  if (data.length === 0) return null;
  const binWidth = bins[0].to - bins[0].from;
  const lo = Math.min(bins[0].from, cap.lsl ?? Infinity);
  const hi = Math.max(bins[bins.length - 1].to, cap.usl ?? -Infinity);
  const ref = (x: number | null, color: string, text: string, dashed = false) =>
    x == null ? null : (
      <ReferenceLine key={text} x={x} stroke={color} strokeWidth={1.75} strokeDasharray={dashed ? "6 4" : undefined}
        label={showLabel ? { value: `${text}=${fmt(x)}`, position: "top", fontSize: textSize(width), fill: color } : undefined} />
    );

  return (
    <ChartFrame height={height} width={width}>
        <ComposedChart accessibilityLayer={false} data={data} margin={{ top: 24, right: 24, left: 8, bottom: 8 }} barCategoryGap={1}>
          <CartesianGrid vertical={false} stroke={c.grid} />
          <XAxis dataKey="mid" type="number" domain={[lo - binWidth / 2, hi + binWidth / 2]} tick={{ fontSize: textSize(width), fill: c.muted }}
            tickFormatter={(v) => fmt(v, 1)} label={{ value: result.unit ?? "", position: "insideBottom", offset: -2, fontSize: 12, fill: c.muted }} />
          <YAxis allowDecimals={false} tick={{ fontSize: textSize(width), fill: c.muted }} label={{ value: t("controlChart.spc.frequency"), angle: -90, position: "insideLeft", fontSize: 12, fill: c.muted }} />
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
          <Legend verticalAlign="top" height={legendHeight(width)} wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="count" name={t("controlChart.spc.results")} fill={c.result} fillOpacity={0.75} isAnimationActive={false} />
          <Line type="monotone" dataKey="expectedCount" name={t("controlChart.spc.normalCurve")} stroke={c.mean} strokeWidth={2} dot={false} isAnimationActive={false} />
          {ref(cap.lsl, c.spec, "LSL")}
          {ref(cap.usl, c.spec, "USL")}
          {ref(result.statistics.mean, c.mean, t("controlChart.spc.mean"), true)}
        </ComposedChart>
    </ChartFrame>
  );
}

// ---- Box plot by month -----------------------------------------------------

function MonthlyBoxPlot({ result, colors: c, height, width, options }: { result: ControlChartResult; colors: Colors; height: number; width?: number; options: SpcChartOptions }) {
  const { t } = useTranslation("reports");
  // The bar spans min..max of the month; the shape maps quartiles into it
  // with the same linear scale, so whiskers, box and outliers line up.
  const data = result.monthly.map((m) => ({ ...m, span: [m.box.min, m.box.max] as [number, number] }));
  const showLabel = options.showValueLabels;

  const shape = (props: BarShapeProps) => {
    const { x, y, width, height: h } = props;
    const b = (props.payload as MonthlyBox).box;
    const range = b.max - b.min;
    const py = (v: number) => (range === 0 ? y : y + (h * (b.max - v)) / range);
    const cx = x + width / 2;
    const bw = Math.min(width * 0.6, 42);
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
        <ComposedChart accessibilityLayer={false} data={data} margin={{ top: 16, right: showLabel ? 92 : 24, left: 8, bottom: 8 }}>
          <CartesianGrid vertical={false} stroke={c.grid} />
          <XAxis dataKey="month" tick={{ fontSize: textSize(width), fill: c.muted }} />
          <YAxis tick={{ fontSize: textSize(width), fill: c.muted }} domain={[0, "auto"]} label={{ value: result.unit ?? "", angle: -90, position: "insideLeft", fontSize: 12, fill: c.muted }} />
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
          {options.showConfiguredLimits && limitLine(result.currentLimits.alert, c.configuredAlert, t("controlChart.spc.alert"), { dashed: true, showLabel, size: textSize(width) })}
          {options.showConfiguredLimits && limitLine(result.currentLimits.action, c.configuredAction, t("controlChart.spc.action"), { dashed: true, showLabel, size: textSize(width) })}
          <Bar dataKey="span" name={t("controlChart.spc.monthlyDistribution")} shape={shape} isAnimationActive={false} />
        </ComposedChart>
    </ChartFrame>
  );
}

// ---- Monthly summary -------------------------------------------------------

function MonthlySummaryChart({ result, colors: c, height, width, options }: { result: ControlChartResult; colors: Colors; height: number; width?: number; options: SpcChartOptions }) {
  const { t } = useTranslation("reports");
  const data = result.monthly.map((m) => ({ month: m.month, mean: m.mean, max: m.box.max, median: m.box.median, count: m.count }));
  const showLabel = options.showValueLabels;
  return (
    <ChartFrame height={height} width={width}>
        <ComposedChart accessibilityLayer={false} data={data} margin={{ top: 16, right: showLabel ? 92 : 24, left: 8, bottom: 8 }}>
          <CartesianGrid vertical={false} stroke={c.grid} />
          <XAxis dataKey="month" tick={{ fontSize: textSize(width), fill: c.muted }} />
          <YAxis tick={{ fontSize: textSize(width), fill: c.muted }} domain={[0, "auto"]} label={{ value: result.unit ?? "", angle: -90, position: "insideLeft", fontSize: 12, fill: c.muted }} />
          <RechartsTooltip formatter={(v) => fmt(Number(v))} />
          <Legend verticalAlign="top" height={legendHeight(width)} wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="mean" name={t("controlChart.spc.monthlyMean")} fill={c.result} fillOpacity={0.75} isAnimationActive={false} />
          <Line type="monotone" dataKey="max" name={t("controlChart.spc.monthlyMaximum")} stroke={c.action} strokeWidth={2} isAnimationActive={false} />
          <Line type="monotone" dataKey="median" name={t("controlChart.spc.monthlyMedian")} stroke={c.mean} strokeWidth={1.5} strokeDasharray="4 3" isAnimationActive={false} />
          {options.showConfiguredLimits && limitLine(result.currentLimits.alert, c.configuredAlert, t("controlChart.spc.alert"), { dashed: true, showLabel, size: textSize(width) })}
          {options.showConfiguredLimits && limitLine(result.currentLimits.action, c.configuredAction, t("controlChart.spc.action"), { dashed: true, showLabel, size: textSize(width) })}
        </ComposedChart>
    </ChartFrame>
  );
}
