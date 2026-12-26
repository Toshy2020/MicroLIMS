import { Box, Paper, Stack, Typography, useTheme } from "@mui/material";
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts";
import { useTranslation } from "../../i18n";
import { statusLabel } from "../../theme/statusTokens";

export interface TrendPointDatum {
  months: number;
  value: number | null;
  resultStatus?: string | null;
}

export interface TrendSeries {
  label: string;
  points: TrendPointDatum[];
}
export interface TrendBound { label: string; value: number }

// Chart placement keywords, not interface text.
const AXIS_LABEL_POSITION = "insideBottom";
const LIMIT_LABEL_POSITION = "insideBottomRight";
const UNIT_LABEL_POSITION = "insideLeft";
// Batches differ by marker shape and line pattern as well as by colour.
const DASHES = [undefined, "6 4", "2 3", "10 3 2 3"];
const MARKERS = ["circle", "square", "triangle", "diamond"] as const;

function marker(shape: typeof MARKERS[number], color: string, oosColor: string) {
  return function Marker({ cx, cy, value, index, payload }: {
    cx?: number; cy?: number; value?: unknown; index?: number; payload?: TrendPointDatum;
  }) {
    if (cx === undefined || cy === undefined || value === null) return <g key={index} />;
    const isOos = payload?.resultStatus === "OutOfSpecification";
    const shapeNode = shape === "circle" ? <circle cx={cx} cy={cy} r={4} fill={color} data-marker={shape} />
      : shape === "square" ? <rect x={cx - 4} y={cy - 4} width={8} height={8} fill={color} data-marker={shape} />
      : <polygon points={shape === "triangle"
          ? `${cx},${cy - 5} ${cx + 5},${cy + 4} ${cx - 5},${cy + 4}`
          : `${cx},${cy - 6} ${cx + 6},${cy} ${cx},${cy + 6} ${cx - 6},${cy}`} fill={color} data-marker={shape} />;
    if (!isOos) return <g key={index}>{shapeNode}</g>;
    return (
      <g key={index} data-oos="true">
        {shapeNode}
        <circle cx={cx} cy={cy} r={8.5} fill="none" stroke={oosColor} strokeWidth={2} data-marker="oos-ring" />
      </g>
    );
  };
}

function TrendTooltip({ active, payload, series, monthLabel, unit }: Partial<TooltipContentProps> & {
  series: TrendSeries[]; monthLabel: string; unit: string;
}) {
  const { t: tCommon } = useTranslation("common");
  if (!active || !payload?.length) return null;
  const hoveredMonth = (payload[0].payload as TrendPointDatum).months;
  const entries = series.flatMap((line) =>
    line.points
      .filter((p) => p.months === hoveredMonth && p.value !== null)
      .map((point) => ({ label: line.label, point }))
  );
  if (entries.length === 0) return null;
  return (
    <Paper sx={{ p: 1.25, fontSize: 12 }}>
      <Typography sx={{ fontSize: 12, fontWeight: 700, mb: entries.length > 1 ? 0.5 : 0 }}>
        {monthLabel} {hoveredMonth}
      </Typography>
      <Stack spacing={0.5}>
        {entries.map(({ label, point }, idx) => {
          const valueText = point.value === null ? "—" : unit ? `${point.value} ${unit}` : String(point.value);
          return (
            <Box key={`${label}-${idx}`}>
              <Typography sx={{ fontSize: 12 }}>
                <strong>{label}</strong>: {valueText}
              </Typography>
              {point.resultStatus && (
                <Typography sx={{
                  fontSize: 12,
                  fontWeight: point.resultStatus === "OutOfSpecification" ? 600 : undefined,
                  color: point.resultStatus === "OutOfSpecification" ? "error.main" : undefined
                }}>
                  {statusLabel(point.resultStatus, tCommon)}
                </Typography>
              )}
            </Box>
          );
        })}
      </Stack>
    </Paper>
  );
}

export function TrendPlot({ series, boundaries, monthLabel, unit }: {
  series: TrendSeries[]; boundaries: TrendBound[]; monthLabel: string; unit: string;
}) {
  const theme = useTheme();
  const { t } = useTranslation("stability");
  const oosColor = theme.custom.status.detected.text;
  const hasOos = series.some((line) => line.points.some((p) => p.resultStatus === "OutOfSpecification"));
  return (
    <Box sx={{ width: "100%" }}>
      {hasOos && (
        <Stack component="ul" direction="row" useFlexGap sx={{ listStyle: "none", m: 0, px: 1, pb: 0.5, gap: 1.5, alignItems: "center" }}>
          <Box component="li" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
            <svg width={20} height={20} viewBox="0 0 20 20" aria-hidden="true">
              <circle cx={10} cy={10} r={8} fill="none" stroke={oosColor} strokeWidth={2} />
            </svg>
            <Typography component="span" sx={{ fontSize: 12, color: "text.secondary" }}>
              {t("oosMarker")}
            </Typography>
          </Box>
        </Stack>
      )}
      <ResponsiveContainer width="100%" height={320}>
        <LineChart accessibilityLayer={false} margin={{ left: 25, right: 30, bottom: 20, top: 15 }}>
          <CartesianGrid stroke={theme.palette.divider} />
          <XAxis dataKey="months" type="number" allowDecimals={false}
            tick={{ fill: theme.palette.text.secondary }} label={{ value: monthLabel, position: AXIS_LABEL_POSITION, offset: -12 }} />
          <YAxis type="number" domain={["auto", "auto"]} tick={{ fill: theme.palette.text.secondary }}
            label={unit ? { value: unit, angle: -90, position: UNIT_LABEL_POSITION, offset: -12 } : undefined} />
          <Tooltip content={<TrendTooltip series={series} monthLabel={monthLabel} unit={unit} />} />
          <Legend verticalAlign="top" />
          {boundaries.map((limit, index) => <ReferenceLine key={index} y={limit.value} ifOverflow="extendDomain"
            stroke={theme.custom.status.action.text} strokeDasharray="5 3"
            label={{ value: limit.label, fill: theme.custom.status.action.text, position: LIMIT_LABEL_POSITION }} />)}
          {series.map((line, index) => {
            const color = theme.custom.chartPalette[index % theme.custom.chartPalette.length];
            const shape = MARKERS[index % MARKERS.length];
            return <Line key={line.label} data={line.points} dataKey="value" name={line.label} type="linear" connectNulls={false}
              stroke={color} strokeWidth={2} strokeDasharray={DASHES[index % DASHES.length]} legendType={shape}
              dot={marker(shape, color, oosColor)} isAnimationActive={false} />;
          })}
        </LineChart>
      </ResponsiveContainer>
    </Box>
  );
}
