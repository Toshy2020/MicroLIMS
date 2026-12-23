import { useTranslation } from "../../../i18n";
import { Paper } from "@mui/material";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutlined";
import MedicationLiquidIcon from "@mui/icons-material/MedicationLiquid";
import { KpiStrip, type SummaryTile } from "../../../components/lab";
import { SectionTitle } from "../../../components/SectionTitle";
import { AnalystMetrics } from "../types/dashboard";
import { useDashboardLab } from "../DashboardLabContext";

interface CompletedTodayPanelProps {
  metrics: AnalystMetrics | null;
}

export function CompletedTodayPanel({ metrics }: CompletedTodayPanelProps) {
  const { t } = useTranslation("dashboard");
  const lab = useDashboardLab();

  const testsCount = metrics?.testsCompletedToday ?? 0;
  const mediaCount = metrics?.mediaLotsPreparedToday ?? 0;

  const tiles: SummaryTile[] = [
    {
      id: "testsCompleted",
      label: t("completed.tests"),
      value: testsCount,
      tone: "notDetected",
      icon: <CheckCircleOutlineIcon />
    },
    // Prepared media are Microbiology material.
    ...(!lab.isPhyschem
      ? [
          {
            id: "mediaPrepared",
            label: t("completed.media"),
            value: mediaCount,
            tone: "purple" as const,
            icon: <MedicationLiquidIcon />
          }
        ]
      : [])
  ];

  return (
    <Paper sx={{ p: 2.5, height: "100%", display: "flex", flexDirection: "column" }}>
      <SectionTitle>{t("completed.title")}</SectionTitle>
      <KpiStrip
        noMargin
        columns={{ xs: 1, sm: tiles.length, md: tiles.length }}
        tiles={tiles}
      />
    </Paper>
  );
}
