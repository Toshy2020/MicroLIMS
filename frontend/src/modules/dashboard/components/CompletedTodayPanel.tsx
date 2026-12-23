import { useTranslation } from "../../../i18n";
import { Alert, Paper } from "@mui/material";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutlined";
import MedicationLiquidIcon from "@mui/icons-material/MedicationLiquid";
import { KpiStrip, type SummaryTile } from "../../../components/lab";
import { SectionTitle } from "../../../components/SectionTitle";
import { AnalystMetrics } from "../types/dashboard";
import { useDashboardLab } from "../DashboardLabContext";

interface CompletedTodayPanelProps {
  metrics: AnalystMetrics | null;
  loading?: boolean;
  error?: boolean;
}

export function CompletedTodayPanel({ metrics, loading = false, error = false }: CompletedTodayPanelProps) {
  const { t } = useTranslation("dashboard");
  const lab = useDashboardLab();

  const isBlank = loading || metrics === null;

  const tiles: SummaryTile[] = [
    {
      id: "testsCompleted",
      label: t("completed.tests"),
      value: isBlank ? null : metrics.testsCompletedToday,
      tone: "notDetected",
      icon: <CheckCircleOutlineIcon />
    },
    // Prepared media are Microbiology material.
    ...(!lab.isPhyschem
      ? [
          {
            id: "mediaPrepared",
            label: t("completed.media"),
            value: isBlank ? null : metrics.mediaLotsPreparedToday,
            tone: "purple" as const,
            icon: <MedicationLiquidIcon />
          }
        ]
      : [])
  ];

  return (
    <Paper
      sx={{ p: 2.5, height: "100%", display: "flex", flexDirection: "column" }}
      aria-busy={loading ? true : undefined}
    >
      <SectionTitle>{t("completed.title")}</SectionTitle>
      {loading ? (
        <KpiStrip
          noMargin
          columns={{ xs: 1, sm: tiles.length, md: tiles.length }}
          tiles={tiles}
        />
      ) : error ? (
        <Alert severity="error">{t("completed.loadError")}</Alert>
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
