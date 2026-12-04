import { useTheme } from "@mui/material";
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export interface TrendSeries {
  label: string; points: { months: number; value: number }[];
}
export interface TrendBound { label: string; value: number }

// Chart placement keywords, not interface text.
const AXIS_LABEL_POSITION = "insideBottom";
const LIMIT_LABEL_POSITION = "insideBottomRight";
export function TrendPlot({ series, boundaries, monthLabel, unit }: {
  series: TrendSeries[]; boundaries: TrendBound[]; monthLabel: string; unit: string;
}) {
  const theme = useTheme();
  return <ResponsiveContainer width="100%" height={320}>
    <LineChart margin={{ left: 15, right: 30, bottom: 20, top: 15 }}>
      <CartesianGrid stroke={theme.palette.divider} />
      <XAxis dataKey="months" type="number" allowDecimals={false}
        tick={{ fill: theme.palette.text.secondary }} label={{ value: monthLabel, position: AXIS_LABEL_POSITION, offset: -12 }} />
      <YAxis type="number" unit={unit ? ` ${unit}` : undefined} domain={["auto", "auto"]}
        tick={{ fill: theme.palette.text.secondary }} />
      <Tooltip contentStyle={{ background: theme.palette.background.paper, color: theme.palette.text.primary }} />
      <Legend verticalAlign="top" />
      {boundaries.map((limit, index) => <ReferenceLine key={index} y={limit.value} ifOverflow="extendDomain"
        stroke={theme.custom.status.action.text} strokeDasharray="5 3"
        label={{ value: limit.label, fill: theme.custom.status.action.text, position: LIMIT_LABEL_POSITION }} />)}
      {series.map((line, index) => <Line key={line.label} data={line.points} dataKey="value" name={line.label}
        stroke={theme.custom.chartPalette[index % theme.custom.chartPalette.length]} strokeWidth={2}
        strokeDasharray={index % 2 ? "5 4" : undefined} isAnimationActive={false} />)}
    </LineChart>
  </ResponsiveContainer>;
}
