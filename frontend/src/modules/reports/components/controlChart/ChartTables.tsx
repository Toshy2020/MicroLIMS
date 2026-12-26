import { Box, Link } from "@mui/material";
import { ChartDataTable } from "../../../../components/ChartWithTable";
import type { DetailColumn } from "../../../../components/lab/DetailTable";
import { StatusBadge } from "../../../../components/StatusBadge";
import { useTranslation } from "../../../../i18n";
import { monospaceFontFamily } from "../../../../theme/palette";
import { formatDateTimeWithTimeZone } from "../../../../utils/formatDate";
import { ChartKind, ControlChartPoint, ControlChartResult, HistogramBin, MonthlyBox } from "../../types/controlChartTypes";
import { fmt } from "./SpcCharts";

export type PlotKind = Exclude<ChartKind, "imr">;

// A button that opens the record behind a result: the keyboard way to what a click on a point or row does.
export function RecordLink({ reference, onOpen }: { reference: string; onOpen: () => void }) {
  return (
    <Link component="button" type="button" underline="always" onClick={(e) => { e.stopPropagation(); onOpen(); }}
      sx={{ fontSize: 13, minHeight: 24, fontFamily: monospaceFontFamily, whiteSpace: "nowrap" }}>
      {reference}
    </Link>
  );
}

// The one-line summary under a chart's title.
export function useChartSummary() {
  const { t } = useTranslation("reports");
  return (kind: PlotKind, result: ControlChartResult) => {
    switch (kind) {
      case "histogram":
        return t("controlChart.summaries.histogram", { count: result.statistics.count, ranges: result.statistics.histogram.length });
      case "boxplot":
      case "monthly":
        return t("controlChart.summaries.months", { count: result.monthly.length });
      case "movingRange":
        return [
          t("controlChart.summaries.movingRange", { count: result.points.length, mean: fmt(result.statistics.movingRangeMean) }),
          t("controlChart.summaries.outsideMr", { count: result.points.filter((p) => p.movingRangeOutsideLimits === true).length })
        ].join(", ");
      default: {
        const outsideCount = result.points.filter(
          (p) => p.resultLevel === "AlertLevel" || p.resultLevel === "ActionLevel" || p.resultLevel === "OutOfSpecification"
        ).length;
        return [
          t("controlChart.summaries.results", { count: result.points.length }),
          t("controlChart.summaries.flagged", { count: result.points.filter((p) => p.rules.length > 0).length }),
          t("controlChart.summaries.outsideLevel", { count: outsideCount })
        ].join(", ");
      }
    }
  };
}

// The values plotted by each chart type, exactly as the server sent them.
export function ChartValues({ kind, result, label, showPercentiles, onOpenRecord }: {
  kind: PlotKind; result: ControlChartResult; label: string; showPercentiles?: boolean; onOpenRecord: (recordId: number) => void;
}) {
  const { t } = useTranslation("reports");
  const head = (key: string) => t(`controlChart.values.${key}`);
  const col = <T,>(key: string, render: (row: T) => React.ReactNode, numeric = true): DetailColumn<T> =>
    ({ key, label: head(key), numeric, render });

  if (kind === "histogram") {
    return <ChartDataTable<HistogramBin> label={label} rows={result.statistics.histogram} columns={[
      col("range", (b) => `${fmt(b.from)} – ${fmt(b.to)}`, false),
      col("count", (b) => b.count),
      col("normalFit", (b) => fmt(b.expectedCount, 1))
    ]} />;
  }
  if (kind === "boxplot") {
    return <ChartDataTable<MonthlyBox> label={label} rows={result.monthly} columns={[
      col("month", (m) => m.month, false),
      col("n", (m) => m.count),
      col("min", (m) => fmt(m.box.min)),
      col("lowerWhisker", (m) => fmt(m.box.lowerWhisker)),
      col("q1", (m) => fmt(m.box.q1)),
      col("median", (m) => fmt(m.box.median)),
      col("q3", (m) => fmt(m.box.q3)),
      col("upperWhisker", (m) => fmt(m.box.upperWhisker)),
      col("max", (m) => fmt(m.box.max)),
      col("outliers", (m) => m.box.outliers.map((o) => fmt(o)).join(", ") || "—")
    ]} />;
  }
  if (kind === "monthly") {
    return <ChartDataTable<MonthlyBox> label={label} rows={result.monthly} columns={[
      col("month", (m) => m.month, false),
      col("n", (m) => m.count),
      col("mean", (m) => fmt(m.mean)),
      col("median", (m) => fmt(m.box.median)),
      col("max", (m) => fmt(m.box.max)),
      col("alert", () => fmt(result.currentLimits.alert)),
      col("action", () => fmt(result.currentLimits.action))
    ]} />;
  }

  const shared: DetailColumn<ControlChartPoint>[] = [
    col("date", (p) => <Box component="span" sx={{ whiteSpace: "nowrap" }}>{formatDateTimeWithTimeZone(p.date)}</Box>, false),
    col("reference", (p) => <RecordLink reference={p.referenceNumber} onOpen={() => onOpenRecord(p.recordId)} />, false),
    col("result", (p) => `${p.reportedValue}${p.isImputed ? t("controlChart.spc.plottedAt", { value: fmt(p.value) }) : ""}`)
  ];
  const columns = kind === "movingRange"
    ? [
      ...shared,
      col<ControlChartPoint>("movingRange", (p) => fmt(p.movingRange)),
      col<ControlChartPoint>(
        "mrStatus",
        (p) => (p.movingRange == null
          ? "—"
          : p.movingRangeOutsideLimits
            ? t("controlChart.spc.mrOutsideLabel")
            : t("controlChart.spc.mrWithinLabel")),
        false
      )
    ]
    : [
      ...shared,
      col<ControlChartPoint>("level", (p) => (p.resultLevel === "NotApplicable" ? "—" : <StatusBadge status={p.resultLevel} />), false),
      col<ControlChartPoint>("failedRules", (p) => p.rules.join(", ") || "—", false),
      col<ControlChartPoint>("alert", (p) => fmt(p.alertLimit)),
      col<ControlChartPoint>("action", (p) => fmt(p.actionLimit)),
      col<ControlChartPoint>("specification", (p) => fmt(p.specLimit)),
      ...(showPercentiles && result.statistics.referencePercentiles
        ? [
          col<ControlChartPoint>("p95", () => fmt(result.statistics.referencePercentiles?.p95)),
          col<ControlChartPoint>("p99", () => fmt(result.statistics.referencePercentiles?.p99))
        ]
        : [])
    ];
  return <ChartDataTable<ControlChartPoint> label={label} rows={result.points} columns={columns} />;
}
