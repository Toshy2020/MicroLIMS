import { useTranslation } from "../../../i18n";
import { Alert, Paper, Box, Typography, Stack, LinearProgress, Skeleton, useTheme } from "@mui/material";
import HourglassEmptyIcon from "@mui/icons-material/HourglassEmpty";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import { IncubationOverviewRow } from "../types/dashboard";
import { SectionTitle } from "../../../components/SectionTitle";
import { brandColors } from "../../../theme";
import { useDashboardLab } from "../DashboardLabContext";

interface IncubationObservationPanelProps {
  rows: IncubationOverviewRow[] | null;
  loading?: boolean;
  error?: boolean;
}

export function IncubationObservationPanel({ rows, loading = false, error = false }: IncubationObservationPanelProps) {
  const { t } = useTranslation("dashboard");
  const theme = useTheme();
  const lab = useDashboardLab();

  return (
    <Paper
      sx={{ p: 2.5, height: "100%", display: "flex", flexDirection: "column" }}
      aria-busy={loading ? true : undefined}
    >
      <SectionTitle
        tabs={[
          {
            label: t("observation.openWorkspace"),
            to: lab.workspace()
          }
        ]}
      >
        {t("observation.title")}
      </SectionTitle>

      {loading ? (
        <Stack spacing={1.5} sx={{ flex: 1 }}>
          <Skeleton variant="rounded" height={68} />
          <Skeleton variant="rounded" height={68} />
        </Stack>
      ) : error || rows === null ? (
        <Alert severity="error">{t("observation.loadError")}</Alert>
      ) : (
        <Stack spacing={2} sx={{ flex: 1 }}>
          {rows.map((r) => {
            const total = r.readyToRead + r.incubating;
            const readyPercent = total === 0 ? 0 : (r.readyToRead / total) * 100;

            return (
              <Box
                key={r.testCode}
                sx={{
                  p: 1.5,
                  borderRadius: 1.5,
                  border: "1px solid",
                  borderColor: theme.palette.divider,
                  bgcolor: theme.palette.mode === "dark" ? "rgba(255,255,255,0.02)" : "rgba(0,0,0,0.01)"
                }}
              >
                <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 1 }}>
                  <Typography sx={{ fontSize: 13, fontWeight: 700 }}>
                    {r.testCode}
                  </Typography>
                  <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.secondary" }}>
                    {t("observation.activeTests", { count: total })}
                  </Typography>
                </Box>

                <LinearProgress
                  variant="determinate"
                  value={readyPercent}
                  sx={{
                    height: 8,
                    borderRadius: 4,
                    bgcolor: theme.custom.status.purple.bg,
                    "& .MuiLinearProgress-bar": {
                      bgcolor: brandColors.sectionTitle,
                      borderRadius: 4
                    }
                  }}
                />

                <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mt: 1 }}>
                  <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                    <CheckCircleIcon sx={{ fontSize: 14, color: brandColors.ok }} />
                    <Typography sx={{ fontSize: 12, fontWeight: 600, color: brandColors.ok }}>
                      {t("observation.readyToRead", { count: r.readyToRead })}
                    </Typography>
                  </Box>

                  <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                    <HourglassEmptyIcon sx={{ fontSize: 14, color: "text.secondary" }} />
                    <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                      {t("observation.incubating", { count: r.incubating })}
                    </Typography>
                  </Box>
                </Box>
              </Box>
            );
          })}

          {rows.length === 0 && (
            <Box sx={{ py: 3, textAlign: "center" }}>
              <Typography sx={{ fontSize: 13, color: "text.secondary" }}>
                {t("observation.empty")}
              </Typography>
            </Box>
          )}
        </Stack>
      )}
    </Paper>
  );
}
