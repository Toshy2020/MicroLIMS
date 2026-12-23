import { useTranslation } from "../../../i18n";
import { Paper } from "@mui/material";
import SpeedIcon from "@mui/icons-material/Speed";
import TrendingUpIcon from "@mui/icons-material/TrendingUp";
import AssignmentTurnedInIcon from "@mui/icons-material/AssignmentTurnedIn";
import { KpiStrip, type SummaryTile } from "../../../components/lab";
import { SectionTitle } from "../../../components/SectionTitle";
import { AnalystMetrics } from "../types/dashboard";
import { useDashboardLab } from "../DashboardLabContext";

interface AnalystPerformancePanelProps {
  metrics: AnalystMetrics | null;
}

export function AnalystPerformancePanel({ metrics }: AnalystPerformancePanelProps) {
  const { t } = useTranslation("dashboard");
  const lab = useDashboardLab();

  const onTimeRate = metrics?.onTimeReadingRate ?? 100;
  const trailing7d = metrics?.trailing7DayVolume ?? 0;
  const activeOrders = metrics?.activeAssignedOrders ?? 0;

  const tiles: SummaryTile[] = [
    // On-time reading is an incubation figure - Microbiology only.
    ...(!lab.isPhyschem
      ? [
          {
            id: "onTimeRate",
            label: t("performance.onTimeRate"),
            value: `${onTimeRate}%`,
            tone: "action" as const,
            icon: <SpeedIcon />
          }
        ]
      : []),
    {
      id: "completedVolume",
      label: t("performance.completedVolume"),
      value: trailing7d,
      tone: "info",
      icon: <TrendingUpIcon />
    },
    {
      id: "activeOrders",
      label: t("performance.activeOrders"),
      value: activeOrders,
      tone: "purple",
      icon: <AssignmentTurnedInIcon />
    }
  ];

  return (
    <Paper sx={{ p: 2.5, height: "100%", display: "flex", flexDirection: "column" }}>
      <SectionTitle>{t("performance.title")}</SectionTitle>
      <KpiStrip
        noMargin
        columns={{ xs: 1, sm: tiles.length, md: tiles.length }}
        tiles={tiles}
      />
    </Paper>
  );
}
