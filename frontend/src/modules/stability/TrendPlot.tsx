import { useTheme } from "@mui/material";
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export interface TrendSeries {
  label: string; points: { months: number; value: number | null }[];
}
export interface TrendBound { label: string; value: number }

// Chart placement keywords, not interface text.
const AXIS_LABEL_POSITION = "insideBottom";
const LIMIT_LABEL_POSITION = "insideBottomRight";
const UNIT_LABEL_POSITION = "insideLeft";
// Batches differ by marker shape and line pattern as well as by colour.
const DASHES = [undefined, "6 4", "2 3", "10 3 2 3"];
const MARKERS = ["circle", "square", "triangle", "diamond"] as const;

function marker(shape: typeof MARKERS[number], color: string) {
  return function Marker({ cx, cy, value, index }: { cx?: number; cy?: number; value?: unknown; index?: number }) {
    if (cx === undefined || cy === undefined || value === null) return <g key={index} />;
    if (shape === "circle") return <circle key={index} cx={cx} cy={cy} r={4} fill={color} />;
    if (shape === "square") return <rect key={index} x={cx - 4} y={cy - 4} width={8} height={8} fill={color} />;
    const points = shape === "triangle" ? `${cx},${cy - 5} ${cx + 5},${cy + 4} ${cx - 5},${cy + 4}`
      : `${cx},${cy - 6} ${cx + 6},${cy} ${cx},${cy + 6} ${cx - 6},${cy}`;
    return <polygon key={index} points={points} fill={color} />;
  };
}
export function TrendPlot({ series, boundaries, monthLabel, unit }: {
  series: TrendSeries[]; boundaries: TrendBound[]; monthLabel: string; unit: string;
}) {
  const theme = useTheme();
  return <ResponsiveContainer width="100%" height={320}>
    <LineChart accessibilityLayer={false} margin={{ left: 25, right: 30, bottom: 20, top: 15 }}>
      <CartesianGrid stroke={theme.palette.divider} />
      <XAxis dataKey="months" type="number" allowDecimals={false}
        tick={{ fill: theme.palette.text.secondary }} label={{ value: monthLabel, position: AXIS_LABEL_POSITION, offset: -12 }} />
      <YAxis type="number" domain={["auto", "auto"]} tick={{ fill: theme.palette.text.secondary }}
        label={unit ? { value: unit, angle: -90, position: UNIT_LABEL_POSITION, offset: -12 } : undefined} />
      <Tooltip contentStyle={{ background: theme.palette.background.paper, color: theme.palette.text.primary }} />
      <Legend verticalAlign="top" />
      {boundaries.map((limit, index) => <ReferenceLine key={index} y={limit.value} ifOverflow="extendDomain"
        stroke={theme.custom.status.action.text} strokeDasharray="5 3"
        label={{ value: limit.label, fill: theme.custom.status.action.text, position: LIMIT_LABEL_POSITION }} />)}
      {series.map((line, index) => {
        const color = theme.custom.chartPalette[index % theme.custom.chartPalette.length];
        const shape = MARKERS[index % MARKERS.length];
        return <Line key={line.label} data={line.points} dataKey="value" name={line.label} type="linear" connectNulls={false}
          stroke={color} strokeWidth={2} strokeDasharray={DASHES[index % DASHES.length]} legendType={shape}
          dot={marker(shape, color)} isAnimationActive={false} />;
      })}
    </LineChart>
  </ResponsiveContainer>;
}
