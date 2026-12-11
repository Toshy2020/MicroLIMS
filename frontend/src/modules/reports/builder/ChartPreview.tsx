import { Box, Typography, useTheme } from "@mui/material";
import { Bar, BarChart, CartesianGrid, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useTranslation } from "../../../i18n";
import { displayCell } from "./PreviewTable";
import type { ReportRun } from "./reportBuilderService";

export function ChartPreview({ result }: { result: ReportRun }) {
  const { t } = useTranslation("reports");
  const theme = useTheme();
  const chart = result.spec.chart;
  if (!chart || !result.spec.groupBy.includes(chart.x) || !result.rows.length) return null;
  const xIndex = result.columns.findIndex(field => field.key === chart.x);
  const yIndex = result.columns.findIndex(field => field.key === chart.y && field.type === "Number");
  if (xIndex < 0 || yIndex < 0) return null;

  const x = result.columns[xIndex];
  const y = result.columns[yIndex];
  const marks = theme.palette.text.primary;
  const data = result.rows.map(row => ({
    category: displayCell(row[xIndex], x, result.timeZoneId) || t("builder.emptyCategory"),
    value: row[yIndex]
  }));
  const name = t("builder.chartName", { type: t(`builder.chartTypes.${chart.type}`), x: x.label, y: y.label });
  const axes = <>
    <CartesianGrid stroke={theme.palette.divider} />
    <XAxis dataKey="category" tick={{ fill: marks }} />
    <YAxis tick={{ fill: marks }} />
    <Tooltip />
  </>;
  return (
    <Box component="figure" sx={{ m: 0 }}>
      <Typography component="figcaption">{t("builder.chartSummary", { x: x.label, y: y.label, count: data.length })}</Typography>
      <Box role="img" aria-label={name} sx={{ height: 320, width: "100%" }}>
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          {chart.type === "Bar" ? (
            <BarChart data={data} accessibilityLayer={false}>{axes}<Bar dataKey="value" name={y.label} fill={marks} /></BarChart>
          ) : chart.type === "Line" ? (
            <LineChart data={data} accessibilityLayer={false}>{axes}<Line dataKey="value" name={y.label} stroke={marks} strokeWidth={2} /></LineChart>
          ) : (
            <PieChart accessibilityLayer={false}>
              <Pie data={data} nameKey="category" dataKey="value" fill={marks} stroke={theme.palette.background.paper}
                label={({ name, value }) => `${name} (${value})`} labelLine={{ stroke: marks }} />
              <Tooltip />
            </PieChart>
          )}
        </ResponsiveContainer>
      </Box>
    </Box>
  );
}
