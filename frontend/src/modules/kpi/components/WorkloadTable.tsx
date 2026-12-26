import { useMemo } from "react";
import { Alert, Box, Button, LinearProgress, Paper, Stack, Typography } from "@mui/material";
import { RegisterTable, type RegisterColumn } from "../../../components/lab/RegisterTable";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { SectionTitle } from "../../../components/SectionTitle";
import { ToneBadge } from "../../../components/StatusBadge";
import type { StatusTone } from "../../../theme/statusTokens";
import type { AnalystWorkload, AnalystWorkloadRow } from "../types/workloadTypes";
import { formatRatio, formatUnits, sortByName } from "../utils/kpiFormat";
import { useTranslation } from "../../../i18n";

type SortKey =
  | "capacityUnits" | "deliveredUnits" | "utilisation" | "openUnits"
  | "forwardLoad" | "weightedOnTime" | "weightedRightFirstTime";

const WARN: StatusTone = "inconclusive";
const INFO: StatusTone = "info";

const METRIC_COLUMNS: { key: SortKey; label: string }[] = [
  { key: "capacityUnits", label: "workload.columns.capacityUnits" },
  { key: "deliveredUnits", label: "workload.columns.deliveredUnits" },
  { key: "utilisation", label: "workload.columns.utilisation" },
  { key: "openUnits", label: "workload.columns.openUnits" },
  { key: "forwardLoad", label: "workload.columns.forwardLoad" },
  { key: "weightedOnTime", label: "workload.columns.weightedOnTime" },
  { key: "weightedRightFirstTime", label: "workload.columns.weightedRightFirstTime" }
];

interface WorkloadTableProps {
  data: AnalystWorkload | null;
  loading: boolean;
  error: string | null;
  onRetry?(): void;
  onOpenTests(userId: number): void;
}

export function WorkloadTable({ data, loading, error, onRetry, onOpenTests }: WorkloadTableProps) {
  const { t } = useTranslation("kpi");
  const rows = useMemo(() => sortByName(data?.rows ?? []), [data]);

  if (!data && !loading && !error) return null;

  const badge = (label: string, tone: StatusTone) => <ToneBadge key={label} tone={tone} label={label} wrap />;

  const renderMetric = (r: AnalystWorkloadRow, key: SortKey) => {
    switch (key) {
      case "capacityUnits": return formatUnits(r.capacityUnits);
      case "openUnits": return formatUnits(r.openUnits);
      case "deliveredUnits":
        return (
          <>
            {formatUnits(r.deliveredUnits)}
            <Typography component="span" sx={{ display: "block", fontSize: 12, color: "text.secondary" }}>
              {t("workload.testsCount", { count: r.deliveredTests })}
            </Typography>
          </>
        );
      case "utilisation":
        return (
          <>
            {formatRatio(r.utilisation)}
            {r.utilisationCheckProfile && <> {badge(t("workload.checkProfile"), INFO)}</>}
          </>
        );
      case "forwardLoad":
        return (
          <>
            {formatRatio(r.forwardLoad)}
            {r.forwardLoadOverCapacity && <> {badge(t("workload.overCapacity"), WARN)}</>}
          </>
        );
      case "weightedOnTime": return formatRatio(r.weightedOnTime);
      case "weightedRightFirstTime": return formatRatio(r.weightedRightFirstTime);
    }
  };

  const columns: RegisterColumn<AnalystWorkloadRow>[] = [
    {
      key: "fullName",
      label: t("workload.analyst"),
      sortable: false,
      render: (r) => (
        <Button
          size="small"
          onClick={() => onOpenTests(r.userId)}
          aria-label={t("workload.showTestsFor", { name: r.fullName })}
          sx={{ textTransform: "none", fontWeight: 600, textAlign: "start", justifyContent: "flex-start", minWidth: 0, px: 0.5 }}
        >
          {r.fullName}
        </Button>
      )
    },
    ...METRIC_COLUMNS.map((c): RegisterColumn<AnalystWorkloadRow> => ({
      key: c.key,
      label: t(c.label),
      numeric: true,
      sortable: true,
      sortValue: (r) => r[c.key],
      render: (r) => renderMetric(r, c.key)
    })),
    {
      key: "gaps",
      label: t("workload.gaps"),
      sortable: false,
      render: (r) => (
        <Stack useFlexGap sx={{ alignItems: "flex-start", gap: 0.5 }}>
          {r.unweightedTests > 0 && badge(t("workload.unweightedDelivered", { count: r.unweightedTests }), WARN)}
          {r.unweightedOpenTests > 0 && badge(t("workload.unweightedOpen", { count: r.unweightedOpenTests }), WARN)}
          {r.testsOnDefaultTarget > 0 && badge(t("workload.onDefaultTarget", { count: r.testsOnDefaultTarget }), WARN)}
        </Stack>
      )
    }
  ];

  return (
    <Paper component="section" aria-label={t("workload.title")} sx={{ p: 2, mb: 3 }}>
      <SectionTitle flush>{t("workload.title")}</SectionTitle>
      <Typography sx={{ fontSize: 12, color: "text.secondary", mb: 1.5 }}>
        {t("workload.intro")}
      </Typography>

      {loading && <LinearProgress sx={{ mb: 1 }} />}
      {error && <LoadErrorAlert message={error} onRetry={onRetry} sx={{ mb: 1 }} />}

      {data && (
        <Stack spacing={1}>
          {data.onlyOwnRow && <Alert severity="info">{t("workload.ownOnly")}</Alert>}
          {data.capacityUsesDefaults && (
            <Alert severity="info">{t("workload.capacityDefaults")}</Alert>
          )}
          {(data.unassignedOpenTests > 0 || data.gaps.length > 0) && (
            <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 0.5 }}>
              {data.unassignedOpenTests > 0 && badge(t("workload.unassigned", { count: data.unassignedOpenTests }), WARN)}
              {data.gaps.map((g) => badge(g.message, WARN))}
            </Stack>
          )}

          <Box
            sx={{
              "& .MuiTableCell-root": { px: 0.75 },
              "& .MuiTableCell-head": { whiteSpace: "normal", verticalAlign: "bottom", lineHeight: 1.25 },
              "& .MuiTableSortLabel-root": { alignItems: "flex-end" }
            }}
          >
            <RegisterTable
              label={t("workload.tableLabel")}
              scrollableRegionLabel={t("workload.tableLabel")}
              columns={columns}
              rows={rows}
              getRowId={(r) => r.userId}
              pageSize="all"
              empty={{ title: t("workload.noAnalysts") }}
            />
          </Box>
        </Stack>
      )}
    </Paper>
  );
}
