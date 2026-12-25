import { useEffect, useState } from "react";
import { Box, Button, Link, Paper, Typography, useTheme } from "@mui/material";
import { KpiStrip, type SummaryTile } from "../../../components/lab";
import { DetailTable, type DetailColumn } from "../../../components/lab/DetailTable";
import { ChartDataTable, ChartWithTable } from "../../../components/ChartWithTable";
import { SectionTitle } from "../../../components/SectionTitle";
import { StatusBadge } from "../../../components/StatusBadge";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { OverviewDashboardData, OverviewKpiCardData, RecentResultItem } from "../types/reportingTypes";
import { OverviewService } from "../services/OverviewService";
import { monospaceFontFamily } from "../../../theme/palette";
import { Trans } from "react-i18next";
import { useTranslation } from "../../../i18n";
import { Ltr } from "../../../components/Ltr";
import { formatCount } from "../../../utils/formatCount";
import { getErrorMessage } from "../../../utils/errorMessage";
import { useFocusPageHeading } from "../../../hooks/useFocusHeading";

interface OverviewTabProps {
  fromDate?: string;
  toDate?: string;
  onNavigateTab: (tabIndex: number) => void;
}

type KpiSlot = "totalTests" | "approvedResults" | "pendingReview" | "pendingApproval" | "outOfSpec" | "alertActionLevel";

const KPI_SLOTS: KpiSlot[] = [
  "totalTests",
  "approvedResults",
  "pendingReview",
  "pendingApproval",
  "outOfSpec",
  "alertActionLevel"
];

const LOADING_TILES: SummaryTile[] = KPI_SLOTS.map((slot) => ({
  id: slot,
  label: "",
  value: null
}));

function buildOverviewTile(
  data: OverviewKpiCardData,
  slot: KpiSlot,
  t: (key: string) => string
): SummaryTile {
  const isError = data.variant === "error";
  const isWarning = data.variant === "warning";

  return {
    id: slot,
    label: t(`overview.kpi.${slot}`),
    value: data.value,
    tone: isError ? "detected" : isWarning ? "inconclusive" : undefined,
    alarm: isError || isWarning,
    tooltip: data.tooltip ? (slot === "outOfSpec" ? t("overview.kpi.outOfSpecTooltip") : data.tooltip) : undefined,
    delta: (
      <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
        {data.caption ? (
          <Trans
            i18nKey={`overview.kpi.caption.${data.caption.key}`}
            ns="reports"
            values={{ approved: formatCount(data.caption.approved ?? 0), total: formatCount(data.caption.total ?? 0) }}
            components={{ ltr: <Ltr>{null}</Ltr> }}
          />
        ) : (
          data.comparisonLabel
        )}
      </Typography>
    )
  };
}

interface Group {
  name: string;
  count: number;
  percentage?: number;
}

// One horizontal bar per group, in the server's order and one colour, with the full name and the count.
function Bars({ groups }: { groups: Group[] }) {
  const theme = useTheme();
  const longest = Math.max(1, ...groups.map((g) => g.count));
  return (
    <Box sx={{ display: "grid", gap: 1 }}>
      {groups.map((g, i) => (
        <Box key={i} sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 12, color: "text.secondary", overflowWrap: "anywhere" }}>{g.name}</Typography>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Box sx={{ width: `${(g.count / longest) * 100}%`, height: 12, borderRadius: "0 4px 4px 0", bgcolor: theme.palette.primary.main }} />
            </Box>
            <Typography sx={{ fontSize: 12, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{formatCount(g.count)}</Typography>
          </Box>
        </Box>
      ))}
    </Box>
  );
}

function GroupChart({ title, nameLabel, groups, percentages = false }: {
  title: string; nameLabel: string; groups: Group[]; percentages?: boolean;
}) {
  const { t } = useTranslation("reports");
  if (groups.length === 0) {
    return (
      <Paper sx={{ p: 2.5, minWidth: 0 }}>
        <SectionTitle flush>{title}</SectionTitle>
        <Typography sx={{ fontSize: 13, color: "text.secondary" }}>{t("overview.noMatchingRecords")}</Typography>
      </Paper>
    );
  }
  const largest = groups.reduce((a, b) => (b.count > a.count ? b : a));
  const columns: DetailColumn<Group>[] = [
    { key: "name", label: nameLabel, rowHeader: true, render: (g) => g.name },
    { key: "count", label: t("overview.results"), numeric: true, render: (g) => formatCount(g.count) },
    ...(percentages
      ? [{ key: "percentage", label: t("overview.percentage"), numeric: true, render: (g: Group) => `${g.percentage}%` }]
      : [])
  ];
  return (
    <Paper sx={{ p: 2.5, minWidth: 0 }}>
      <ChartWithTable title={title} summary={t("overview.largest", { name: largest.name, count: largest.count })}
        chartLabel={t("overview.barChartLabel", { title })} table={<ChartDataTable label={title} columns={columns} rows={groups} />}>
        <Bars groups={groups} />
      </ChartWithTable>
    </Paper>
  );
}

export function OverviewTab({ fromDate, toDate, onNavigateTab }: OverviewTabProps) {
  const { t } = useTranslation("reports");
  const theme = useTheme();
  const rangeKey = `${fromDate ?? ""}|${toDate ?? ""}`;
  const [result, setResult] = useState<{ key: string; data: OverviewDashboardData } | null>(null);
  const [errorState, setErrorState] = useState<{ key: string; err: unknown } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const data = result !== null && result.key === rangeKey ? result.data : null;
  const hasError = errorState !== null && errorState.key === rangeKey;
  const isLoading = !hasError && data === null;

  const readyKey = isLoading ? "loading" : hasError ? `error:${rangeKey}:${reloadKey}` : `ready:${rangeKey}:${reloadKey}`;
  const requestFocusHeading = useFocusPageHeading(readyKey);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    OverviewService.getOverviewData(fromDate, toDate, controller.signal)
      .then((nextData) => {
        if (!active || controller.signal.aborted) return;
        setResult({ key: rangeKey, data: nextData });
        setErrorState(null);
      })
      .catch((err: unknown) => {
        if (!active || controller.signal.aborted) return;
        setResult(null);
        setErrorState({ key: rangeKey, err });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [fromDate, toDate, reloadKey, rangeKey]);

  const handleRetry = () => {
    requestFocusHeading();
    setResult(null);
    setErrorState(null);
    setReloadKey((k) => k + 1);
  };

  if (isLoading) {
    return (
      <Box sx={{ pb: 3 }}>
        <KpiStrip loading columns={{ xs: 1, sm: 2, md: 6 }} tiles={LOADING_TILES} />
      </Box>
    );
  }

  if (hasError) {
    return (
      <Box sx={{ pb: 3 }}>
        <LoadErrorAlert message={getErrorMessage(errorState.err, t("overview.loadError"))} onRetry={handleRetry} />
      </Box>
    );
  }

  if (!data) return null;

  const recentColumns: DetailColumn<RecentResultItem>[] = [
    { key: "subject", label: t("overview.subjectRef"), render: (r) => (
      <>
        <Typography sx={{ fontSize: 13, fontWeight: 600 }}>{r.subjectName}</Typography>
        <Link component="button" type="button" underline="always" onClick={() => onNavigateTab(1)}
          aria-label={t("overview.openInSearch", { reference: r.referenceNumber })}
          sx={{ fontSize: 12, fontFamily: monospaceFontFamily, minHeight: 24, color: theme.palette.primary.main }}>
          {r.referenceNumber}
        </Link>
      </>
    ) },
    { key: "test", label: t("overview.test"), render: (r) => r.testDisplayName },
    { key: "date", label: t("overview.dateEntered"), render: (r) => r.dateEntered },
    { key: "enteredBy", label: t("overview.enteredBy"), render: (r) => r.enteredBy ?? t("overview.notRecorded") },
    { key: "status", label: t("overview.status"), render: (r) => <StatusBadge status={r.approvalStatus} /> }
  ];

  return (
    <Box sx={{ pb: 3 }}>
      {/* Top 6 KPI Cards */}
      <KpiStrip
        columns={{ xs: 1, sm: 2, md: 6 }}
        tiles={KPI_SLOTS.map((slot) => buildOverviewTile(data[slot], slot, t))}
      />

      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", lg: "repeat(3, minmax(0, 1fr))" }, gap: 2, alignItems: "start", mb: 1 }}>
        <GroupChart title={t("overview.resultsByCategory")} nameLabel={t("overview.category")} percentages
          groups={data.categoryDistribution.map((c) => ({ name: c.label, count: c.count, percentage: c.percentage }))} />
        <GroupChart title={t("overview.resultsByTest")} nameLabel={t("overview.test")}
          groups={data.testDistribution.map((x) => ({ name: x.testName, count: x.count }))} />
        <GroupChart title={t("overview.resultsByLocation")} nameLabel={t("overview.location")} percentages
          groups={data.locationDistribution.map((l) => ({ name: l.location, count: l.count, percentage: l.percentage }))} />
      </Box>

      <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 1 }}>
        <SectionTitle>{t("overview.recentResults")}</SectionTitle>
        <Button size="small" sx={{ mb: 1 }} onClick={() => onNavigateTab(1)}>{t("overview.viewInSearch")}</Button>
      </Box>
      <DetailTable label={t("overview.recentResults")} columns={recentColumns} rows={data.recentResults}
        getRowId={(r) => r.id} emptyTitle={t("overview.noMatchingRecords")} />

      <Typography variant="caption" sx={{ display: "block", color: "text.secondary", mt: 2 }}>
        {t("overview.sourceFootnote")}
      </Typography>
    </Box>
  );
}
