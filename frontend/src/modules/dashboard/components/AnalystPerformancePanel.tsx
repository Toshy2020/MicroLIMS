import { useTranslation } from "../../../i18n";
import { Alert, Paper } from "@mui/material";
import SpeedIcon from "@mui/icons-material/Speed";
import TrendingUpIcon from "@mui/icons-material/TrendingUp";
import AssignmentTurnedInIcon from "@mui/icons-material/AssignmentTurnedIn";
import { KpiStrip, type SummaryTile } from "../../../components/lab";
import { SectionTitle } from "../../../components/SectionTitle";
import { AnalystMetrics } from "../types/dashboard";
import { useDashboardLab } from "../DashboardLabContext";

interface AnalystPerformancePanelProps {
  metrics: AnalystMetrics | null;
  loading?: boolean;
  error?: boolean;
}

export function AnalystPerformancePanel({ metrics, loading = false, error = false }: AnalystPerformancePanelProps) {
  const { t } = useTranslation("dashboard");
  const lab = useDashboardLab();

  const isBlank = loading || metrics === null;
  const onTimeTile: SummaryTile =
    isBlank
      ? {
          id: "onTimeRate",
          label: t("performance.onTimeRate"),
          value: null,
          tone: "action",
          icon: <SpeedIcon />
        }
      : metrics.onTimeReadingRate == null
        ? {
            id: "onTimeRate",
            label: t("performance.onTimeRate"),
            value: t("performance.noData"),
            valueSize: "text",
            tone: "action",
            icon: <SpeedIcon />
          }
        : {
            id: "onTimeRate",
            label: t("performance.onTimeRate"),
            value: `${metrics.onTimeReadingRate}%`,
            tone: "action",
            icon: <SpeedIcon />
          };

  const tiles: SummaryTile[] = [
    // On-time reading is an incubation figure - Microbiology only.
    ...(!lab.isPhyschem ? [onTimeTile] : []),
    {
      id: "completedVolume",
      label: t("performance.completedVolume"),
      value: isBlank ? null : metrics.trailing7DayVolume,
      tone: "info",
      icon: <TrendingUpIcon />
    },
    {
      id: "activeOrders",
      label: t("performance.activeOrders"),
      value: isBlank ? null : metrics.activeAssignedOrders,
      tone: "purple",
      icon: <AssignmentTurnedInIcon />
    }
  ];

  return (
    <Paper
      sx={{ p: 2.5, height: "100%", display: "flex", flexDirection: "column" }}
      aria-busy={loading ? true : undefined}
    >
      <SectionTitle>{t("performance.title")}</SectionTitle>
      {loading ? (
        <KpiStrip
          noMargin
          columns={{ xs: 1, sm: tiles.length, md: tiles.length }}
          tiles={tiles}
        />
      ) : error ? (
        <Alert severity="error">{t("performance.loadError")}</Alert>
      ) : (
        <KpiStrip
          noMargin
          columns={{ xs: 1, sm: tiles.length, md: tiles.length }}
          tiles={tiles}
        />
      )}
    </Paper>
  );
}
