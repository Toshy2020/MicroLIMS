import { Box, Paper, Stack } from "@mui/material";
import { useTranslation } from "../../i18n";
import { EmptyState, RegisterTable } from "../../components/lab";
import { SectionTitle } from "../../components/SectionTitle";
import type { ProtocolDetail, Trend } from "../../services/stabilityService";
import { TrendPlot } from "./TrendPlot";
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

export function TrendChart({ trend, limitSets = [] }: { trend: Trend; limitSets?: ProtocolDetail["limitSets"] }) {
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
      const heading = t("trendGroup", { condition, parameter: parameter || t("test"), set: sequence ?? t("unavailable") });
      const series = [...groupBy(points, p => p.batch)].map(([label, batch]) => ({
        label, points: batch.map(({ months, value }) => ({ months, value })).sort((a, b) => a.months - b.months)
      }));
      const boundaries = limits.flatMap(l => ([
        ...(l.lower !== null ? [{ label: t("lowerLimit", { value: l.lower }), value: l.lower }] : []),
        ...(l.upper !== null ? [{ label: t("upperLimit", { value: l.upper }), value: l.upper }] : [])
      ]));
      return <Paper component="section" variant="outlined" key={key} sx={{ px: 2, pb: 2, minWidth: 0 }} aria-label={heading}>
        <SectionTitle>{heading}</SectionTitle>
        <TrendPlot series={series} boundaries={boundaries} monthLabel={t("months")} unit={unit ?? ""} />
        {limits.map((l, i) => <Box key={i}>{t("limitValue", { limit: l.limitText })}</Box>)}
        <RegisterTable rows={points} getRowId={row => points.indexOf(row)}
          empty={{ title: t("noTrend") }} columns={[
            { key: "batch", label: t("batch"), sortable: true, render: row => <Box sx={idStyle}>{row.batch}</Box> },
            { key: "months", label: t("months"), numeric: true, sortable: true },
            { key: "value", label: t("value"), numeric: true, sortable: true },
            { key: "unit", label: t("unit") }
          ]} />
      </Paper>;
    })}
  </Stack>;
}
