import { Box, Paper, Stack } from "@mui/material";
import { useTranslation } from "../../i18n";
import { ChartDataTable, ChartWithTable } from "../../components/ChartWithTable";
import { StatusBadge } from "../../components/StatusBadge";
import { EmptyState } from "../../components/lab";
import type { ProtocolDetail, ResultGrid, Trend } from "../../services/stabilityService";
import { TrendPlot, type TrendPointDatum } from "./TrendPlot";
import { idStyle } from "./StabilityFields";

function groupBy<T>(items: T[], key: (item: T) => string) {
  const result = new Map<string, T[]>();
  for (const item of items) {
    const group = key(item);
    const rows = result.get(group);
    if (rows) rows.push(item);
    else result.set(group, [item]);
  }
  return result;
}

const normalize = (value: string | null) => value ?? "";

export function TrendChart({ trend, limitSets = [], grids = [], test }: {
  trend: Trend; limitSets?: ProtocolDetail["limitSets"]; grids?: ResultGrid[]; test?: string;
}) {
  const { t } = useTranslation("stability");
  const groups = groupBy(trend.points, p => JSON.stringify([p.condition, normalize(p.parameter), normalize(p.unit), p.limitSetId]));
  if (!groups.size) return <EmptyState title={t("noTrend")} />;
  return <Stack spacing={2}>
    {[...groups].map(([key, points]) => {
      const { condition, parameter, unit, limitSetId } = points[0];
      const limits = trend.limits.filter(l => l.limitSetId === limitSetId
        && normalize(l.parameter) === normalize(parameter) && normalize(l.unit) === normalize(unit));
      const sequence = limitSets.find(set => set.id === limitSetId)?.sequence
        ?? trend.limits.find(limit => limit.limitSetId === limitSetId)?.sequence;
      const heading = t("trendGroup", {
        condition, parameter: [test, parameter].filter(Boolean).join(" · ") || t("test"), set: sequence ?? t("unavailable")
      });
      const series = [...groupBy(points, p => p.batch)].map(([label, batch]) => {
        // A time point where this test is scheduled but has no value stays in the series as a gap, so the line never
        // joins across it. A time point where the test is not scheduled is no gap.
        const planned = grids.filter(g => g.batch === label && g.condition === condition).flatMap(g => {
          const scheduled = new Set(g.rows.find(row => row.testCode === test)?.cells.map(cell => cell.timePointId));
          return g.columns.filter(column => scheduled.has(column.timePointId)).map(column => column.months);
        });
        // Only a time point between two values can be a gap: earlier and later ones would just stretch the axis.
        const reported = batch.map(p => p.months);
        const between = planned.filter(month => month > Math.min(...reported) && month < Math.max(...reported));
        const months = [...new Set([...between, ...reported])].sort((a, b) => a - b);
        return {
          label, points: months.flatMap<TrendPointDatum>(month => {
            const found = batch.filter(p => p.months === month);
            return found.length
              ? found.map(p => ({ months: month, value: p.value, resultStatus: p.resultStatus }))
              : [{ months: month, value: null }];
          })
        };
      });
      const oosCount = points.filter(p => p.resultStatus === "OutOfSpecification").length;
      const summary = [
        t("trendSummary", { batches: series.map(line => line.label).join(", ") }),
        ...(oosCount > 0 ? [t("trendOutside", { count: oosCount })] : []),
        ...limits.map(l => t("limitValue", { limit: l.limitText }))
      ].join(" ");
      const boundaries = limits.flatMap(l => ([
        ...(l.lower !== null ? [{ label: t("lowerLimit", { value: l.lower }), value: l.lower }] : []),
        ...(l.upper !== null ? [{ label: t("upperLimit", { value: l.upper }), value: l.upper }] : [])
      ]));
      return <Paper component="section" variant="outlined" key={key} sx={{ px: 2, pb: 2, minWidth: 0 }} aria-label={heading}>
        <ChartWithTable level={3} title={heading} summary={summary} chartLabel={t("trendChartLabel", { title: heading })}
          table={<ChartDataTable label={t("trendTableLabel", { title: heading })} rows={points} columns={[
            { key: "batch", label: t("batch"), render: row => <Box sx={idStyle}>{row.batch}</Box> },
            { key: "months", label: t("months"), numeric: true, render: row => row.months },
            { key: "value", label: t("value"), numeric: true, render: row => row.value },
            { key: "unit", label: t("unit"), render: row => row.unit },
            { key: "status", label: t("trendStatus"), render: row => (row.resultStatus ? <StatusBadge status={row.resultStatus} /> : "—") }
          ]} />}>
          <TrendPlot series={series} boundaries={boundaries} monthLabel={t("months")} unit={unit ?? ""} />
        </ChartWithTable>
      </Paper>;
    })}
  </Stack>;
}
