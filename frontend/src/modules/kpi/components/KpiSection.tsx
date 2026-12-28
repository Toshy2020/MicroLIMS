import { useId } from "react";
import { Box, Button, Grid, Paper, Stack, Typography, useTheme } from "@mui/material";
import { ChartDataTable, ChartWithTable } from "../../../components/ChartWithTable";
import { DetailTable, type DetailColumn } from "../../../components/lab/DetailTable";
import { SectionTitle } from "../../../components/SectionTitle";
import {
  CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip as RechartsTooltip, XAxis, YAxis
} from "recharts";
import type { KpiEntry, KpiSeriesPoint } from "../types/kpiTypes";
import { entryView, formatExtras, formatKpiValue, scaleKpiValue } from "../utils/kpiFormat";
import { KpiChips } from "./KpiTile";
import { useTranslation } from "../../../i18n";
import { kpiName } from "../utils/kpiText";

const secondary = { fontSize: 12, color: "text.secondary" } as const;
const Y_AXIS_LABEL_POSITION = "insideLeft" as const;

// Median and P90 per stage; the server sends them in stage order.
function StageBars({ points, unit }: { points: KpiSeriesPoint[]; unit: string }) {
  const { t } = useTranslation("kpi");
  const theme = useTheme();
  const max = Math.max(...points.map((p) => p.secondary ?? p.value ?? 0), 0.0001);
  const medianColor = theme.custom.chartSequential[3];
  const p90Color = theme.custom.chartSequential[1];
  return (
    <Stack spacing={1.25}>
      <Stack direction="row" spacing={2} useFlexGap sx={{ flexWrap: "wrap", alignItems: "center" }} aria-hidden="true">
        <Stack direction="row" spacing={0.5} sx={{ alignItems: "center" }}>
          <Box sx={{ width: 12, height: 8, borderRadius: 0.5, bgcolor: medianColor }} />
          <Typography sx={secondary}>{t("section.stageMedianKey")}</Typography>
        </Stack>
        <Stack direction="row" spacing={0.5} sx={{ alignItems: "center" }}>
          <Box sx={{ width: 12, height: 8, borderRadius: 0.5, bgcolor: p90Color }} />
          <Typography sx={secondary}>{t("section.stageP90Key")}</Typography>
        </Stack>
      </Stack>
      {points.map((p) => (
        <Box key={p.label}>
          <Typography sx={{ fontSize: 12.5, fontWeight: 600 }}>{p.label}</Typography>
          <Box sx={{ position: "relative", height: 10, borderRadius: 1, bgcolor: "action.hover" }}>
            <Box sx={{ position: "absolute", inset: 0, width: `${((p.secondary ?? 0) / max) * 100}%`, borderRadius: 1, bgcolor: p90Color }} />
            <Box sx={{ position: "absolute", inset: 0, width: `${((p.value ?? 0) / max) * 100}%`, borderRadius: 1, bgcolor: medianColor }} />
          </Box>
          <Typography sx={secondary}>
            {t("section.stageMedian", { median: formatKpiValue(unit, p.value, t), p90: formatKpiValue(unit, p.secondary, t), n: p.n })}
          </Typography>
        </Box>
      ))}
    </Stack>
  );
}

const BUCKETS = [
  { label: "within50", header: "buckets.within50" },
  { label: "50to100", header: "buckets.between" },
  { label: "over100", header: "buckets.over100" }
];

function StageChart({ points, unit, name, headingId }: ChartProps) {
  const { t } = useTranslation("kpi");
  const columns: DetailColumn<KpiSeriesPoint>[] = [
    { key: "stage", label: t("section.columns.stage"), render: (p) => p.label },
    { key: "median", label: t("section.columns.median"), numeric: true, render: (p) => formatKpiValue(unit, p.value, t) },
    { key: "p90", label: t("section.columns.p90"), numeric: true, render: (p) => formatKpiValue(unit, p.secondary, t) },
    { key: "n", label: t("section.columns.n"), numeric: true, render: (p) => p.n }
  ];
  return (
    <ChartWithTable
      describedBy={headingId}
      summary={t("section.stageSummary", { count: points.length, unit })}
      chartLabel={t("section.stageChart", { name })}
      table={<ChartDataTable label={t("section.plottedValues", { name })} columns={columns} rows={points} />}
    >
      <StageBars points={points} unit={unit} />
    </ChartWithTable>
  );
}

// A missing bucket prints a dash: the page does not invent a zero count.
function AgingTable({ points, name }: { points: KpiSeriesPoint[]; name: string }) {
  const { t } = useTranslation("kpi");
  const stages = Array.from(new Set(points.map((p) => p.group ?? "All")));
  const cell = (stage: string, bucket: string) => {
    const v = points.find((p) => (p.group ?? "All") === stage && p.label === bucket)?.value;
    return v == null ? "—" : Math.round(v);
  };
  const columns: DetailColumn<string>[] = [
    { key: "stage", label: t("aging.stage"), render: (stage) => stage },
    ...BUCKETS.map((b): DetailColumn<string> => ({ key: b.label, label: t(b.header), numeric: true, render: (stage) => cell(stage, b.label) }))
  ];
  return <DetailTable label={name} columns={columns} rows={stages} getRowId={(stage) => stage} />;
}

// By test code, never by person.
function ReturnsList({ points, name }: { points: KpiSeriesPoint[]; name: string }) {
  const { t } = useTranslation("kpi");
  const columns: DetailColumn<KpiSeriesPoint>[] = [
    { key: "test", label: t("returns.test"), render: (p) => p.label },
    { key: "returns", label: t("returns.returns"), numeric: true, render: (p) => (p.value == null ? "—" : Math.round(p.value)) }
  ];
  return <DetailTable label={name} columns={columns} rows={points} getRowId={(p) => p.label} />;
}

interface ChartProps { points: KpiSeriesPoint[]; unit: string; name: string; headingId: string }

// Monthly points, in server order. Straight segments: a curve would show values that were never measured.
function TrendLine({ points, unit, name, headingId }: ChartProps) {
  const { t } = useTranslation("kpi");
  const theme = useTheme();
  if (points.length < 2) return <Typography sx={secondary}>{t("section.notEnoughPoints")}</Typography>;
  const data = points.map((p) => ({ label: p.label, value: p.value == null ? null : scaleKpiValue(unit, p.value) }));
  const latest = points[points.length - 1];
  const columns: DetailColumn<KpiSeriesPoint>[] = [
    { key: "month", label: t("section.columns.month"), render: (p) => p.label },
    { key: "value", label: t("section.columns.value"), numeric: true, render: (p) => formatKpiValue(unit, p.value, t) },
    { key: "n", label: t("section.columns.n"), numeric: true, render: (p) => p.n }
  ];
  return (
    <ChartWithTable
      describedBy={headingId}
      summary={t("section.trendSummary", { month: latest.label, value: formatKpiValue(unit, latest.value, t), months: points.length })}
      chartLabel={t("section.trendChart", { name })}
      table={<ChartDataTable label={t("section.plottedValues", { name })} columns={columns} rows={points} />}
    >
    <Box sx={{ height: 150 }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} accessibilityLayer={false} margin={{ left: 12, right: 8, top: 8, bottom: 4 }}>
          <CartesianGrid vertical={false} stroke={theme.palette.divider} />
          <XAxis dataKey="label" tick={{ fontSize: 12, fill: theme.palette.text.secondary }} />
          <YAxis
            width={52}
            tick={{ fontSize: 12, fill: theme.palette.text.secondary }}
            label={unit ? { value: unit, angle: -90, position: Y_AXIS_LABEL_POSITION, fontSize: 12, fill: theme.palette.text.secondary } : undefined}
          />
          <RechartsTooltip formatter={(v) => (v == null || typeof v === "boolean" ? "—" : unit ? `${v} ${unit}` : String(v))} />
          <Line type="linear" dataKey="value" stroke={theme.custom.status.info.text} connectNulls={false} />
        </LineChart>
      </ResponsiveContainer>
    </Box>
    </ChartWithTable>
  );
}

function SeriesBlock({ entry, name, headingId }: { entry: KpiEntry; name: string; headingId: string }) {
  const points = entry.result?.series ?? [];
  if (points.length === 0) return null;
  switch (entry.key) {
    case "stage-tat": return <StageChart points={points} unit={entry.unit} name={name} headingId={headingId} />;
    case "backlog-aging": return <AgingTable points={points} name={name} />;
    case "returns-by-test": return <ReturnsList points={points} name={name} />;
    default: return <TrendLine points={points} unit={entry.unit} name={name} headingId={headingId} />;
  }
}

function Panel({ entry, onOpenRecords }: { entry: KpiEntry; onOpenRecords(key: string): void }) {
  const { t } = useTranslation("kpi");
  const theme = useTheme();
  const view = entryView(entry, t);
  const name = kpiName(t, entry.key, entry.name);
  const headingId = useId();
  return (
    <Paper sx={{ p: 2, height: "100%", minWidth: 0 }}>
      <Stack direction="row" useFlexGap sx={{ justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 1 }}>
        <Box id={headingId} sx={{ minWidth: 0 }}><SectionTitle level={3} flush>{name}</SectionTitle></Box>
        {view.kind !== "error" && (
          <Button size="small" onClick={() => onOpenRecords(entry.key)} aria-label={t("section.showRecordsFor", { name })}>
            {t("section.records")}
          </Button>
        )}
      </Stack>
      {view.kind === "error" && (
        <Typography role="alert" sx={{ fontSize: 13, color: theme.custom.status.detected.text }}>
          {t("section.errorDetail", { message: view.message })}
        </Typography>
      )}
      {view.kind === "noData" && (
        <>
          <Typography sx={{ fontSize: 13, color: "text.secondary", mb: 1 }}>{t("section.noData")}</Typography>
          <KpiChips result={view.result} />
        </>
      )}
      {view.kind === "value" && (
        <Stack spacing={1}>
          {formatExtras(entry, t).map((x) => (
            <Typography key={x.label} sx={secondary}>{x.label} {x.text}</Typography>
          ))}
          {view.muted && <Typography sx={secondary}>{t("shared.tooFew")}</Typography>}
          {/* A count panel with no series (for example no returns in the period) must still say something. */}
          {view.result.series.length === 0 && view.text !== "" && (
            <>
              <Typography sx={{ fontSize: 18, fontWeight: 700 }}>{view.text}</Typography>
              {view.result.value === 0 && <Typography sx={secondary}>{t("section.nonePeriod")}</Typography>}
            </>
          )}
          <SeriesBlock entry={entry} name={name} headingId={headingId} />
          <KpiChips result={view.result} />
        </Stack>
      )}
    </Paper>
  );
}

interface KpiSectionProps {
  title: string;
  entries: KpiEntry[];
  onOpenRecords(key: string): void;
}

export function KpiSection({ title, entries, onOpenRecords }: KpiSectionProps) {
  if (entries.length === 0) return null;
  return (
    <Box component="section" aria-label={title} sx={{ mb: 3 }}>
      <SectionTitle flush>{title}</SectionTitle>
      <Grid container spacing={2}>
        {entries.map((e) => (
          <Grid key={e.key} size={{ xs: 12, md: 6 }}>
            <Panel entry={e} onOpenRecords={onOpenRecords} />
          </Grid>
        ))}
      </Grid>
    </Box>
  );
}
