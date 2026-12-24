import { useTranslation } from "../../i18n";
import { useEffect, useState } from "react";
import { Alert, Grid, Button, Paper, Stack, Typography } from "@mui/material";
import ScienceOutlinedIcon from "@mui/icons-material/ScienceOutlined";
import { Link } from "react-router-dom";
import { useAuth } from "../../contexts/AuthContext";
import { PageHeader } from "../../components/PageHeader";
import RefreshIcon from "@mui/icons-material/Refresh";
import { DashboardStateGate } from "./components/DashboardStateGate";
import { useDashboardSummary } from "./hooks/useDashboardSummary";
import { DashboardService } from "./services/DashboardService";
import { myWorkService } from "../myWork/services/myWorkService";
import type { MyWorkSummary } from "../myWork/myWorkTypes";
import { IncubationOverviewRow, AnalystMetrics } from "./types/dashboard";
import { AnalystWorkSummary } from "./components/AnalystWorkSummary";
import { IncubationObservationPanel } from "./components/IncubationObservationPanel";
import { CompletedTodayPanel } from "./components/CompletedTodayPanel";
import { AnalystPerformancePanel } from "./components/AnalystPerformancePanel";
import { useDashboardLab } from "./DashboardLabContext";

interface AnalystBoardState {
  key: string;
  incubations: IncubationOverviewRow[] | null;
  incError: boolean;
  metrics: AnalystMetrics | null;
  metError: boolean;
  workSummary: MyWorkSummary | null;
  workError: boolean;
}

export function AnalystDashboardPage() {
  const { t } = useTranslation("dashboard");
  const { username, fullName } = useAuth();
  const displayName = fullName ?? username ?? t("analyst.fallbackName");
  const lab = useDashboardLab();
  const labKey = lab.code ?? "";

  // useApi already tracks the error; this page used to destructure only
  // `data` and gate on `!summary`, so a failed request left the screen as a
  // spinner forever.
  const { data: summary, loading: summaryLoading, error: summaryError, reload: reloadSummary } = useDashboardSummary(lab.code);

  const [board, setBoard] = useState<AnalystBoardState | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);

  const isCurrent = board !== null && board.key === labKey;
  const currentLoading = loading || !isCurrent;
  const incubations = isCurrent ? board.incubations : null;
  const incError = isCurrent ? board.incError : false;
  const metrics = isCurrent ? board.metrics : null;
  const metError = isCurrent ? board.metError : false;
  const workSummary = isCurrent ? board.workSummary : null;
  const workError = isCurrent ? board.workError : false;
  const hasPartialFailure = incError || metError || workError || summaryError !== null;

  const reload = () => {
    setReloadKey((k) => k + 1);
    reloadSummary();
  };

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    setLoading(true);

    // These are supplementary, so a failure degrades their panels rather
    // than blanking the dashboard - but it is NOT silent. Swallowing them into
    // [] and null made a dead endpoint look like "nothing is incubating",
    // which on a GMP board is worse than an error.
    // Incubations are Microbiology work; a Physicochemical view skips them.
    Promise.allSettled([
      lab.isPhyschem ? Promise.resolve([] as IncubationOverviewRow[]) : DashboardService.getIncubationOverview(true, lab.code),
      DashboardService.getAnalystMetrics(lab.code, controller.signal),
      myWorkService.summary(controller.signal)
    ]).then(([incResult, metResult, workResult]) => {
      if (cancelled || controller.signal.aborted) return;
      const nextIncOk = incResult.status === "fulfilled" && Array.isArray(incResult.value);
      const nextMetOk = metResult.status === "fulfilled" && metResult.value != null;
      const nextWorkOk = workResult.status === "fulfilled" && workResult.value != null;

      setBoard({
        key: labKey,
        incubations: nextIncOk ? incResult.value : null,
        incError: !nextIncOk,
        metrics: nextMetOk ? metResult.value : null,
        metError: !nextMetOk,
        workSummary: nextWorkOk ? workResult.value : null,
        workError: !nextWorkOk
      });
      setLoading(false);
    });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [reloadKey, lab.code, lab.isPhyschem, labKey]);

  if (!summary) {
    return (
      <DashboardStateGate loading={summaryLoading} error={summaryError} hasData={false} onRetry={reload}>
        {null}
      </DashboardStateGate>
    );
  }

  return (
    <>
      <PageHeader
        title={t("analyst.welcome", { name: displayName })}
        subtitle={lab.code ? t("analyst.subtitleLab", { lab: t(`labName.${lab.code}`) }) : t("analyst.subtitle")}
      >
        <Button
          variant="outlined"
          onClick={reload}
          disabled={currentLoading}
          startIcon={<RefreshIcon />}
        >
          {t("common.refresh")}
        </Button>
        <Button
          component={Link}
          to={lab.workspace()}
          variant="contained"
          startIcon={<ScienceOutlinedIcon />}
        >
          {t("analyst.workspace")}
        </Button>
      </PageHeader>

      {hasPartialFailure && (
        <Alert
          severity="warning"
          sx={{ mb: 2, borderRadius: 2 }}
          action={
            <Button size="small" color="inherit" onClick={reload} sx={{ textTransform: "none", fontWeight: 600 }}>
              {t("common.retry")}
            </Button>
          }
        >
          {lab.isPhyschem
            ? t("analyst.partialPhyschem")
            : t("analyst.partialMicro")}
        </Alert>
      )}

      {/* Tier 1: KPI Work Summary Strip */}
      <AnalystWorkSummary
        overdueCount={workSummary?.complete ? workSummary.overdue : null}
        dueNowCount={workSummary?.complete ? workSummary.now : null}
        readyToReadCount={summary.readyToReadCount}
      />

      {/* Tier 2: Link to My Work queue */}
      <Paper variant="outlined" sx={{ p: 2, mb: 2, borderRadius: 2 }}>
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={1.5}
          sx={{ alignItems: { sm: "center" }, justifyContent: "space-between" }}
        >
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            Your prioritized tests, reviews, and tasks live in My Work.
          </Typography>
          <Button
            component={Link}
            to="/my-work"
            variant="contained"
            sx={{ textTransform: "none", fontWeight: 600 }}
          >
            {workSummary?.complete && workSummary.total !== null ? t("analyst.openMyWorkCount", { n: workSummary.total }) : t("analyst.openMyWork")}
          </Button>
        </Stack>
      </Paper>

      {/* Tier 3: (Microbiology) Incubation Monitoring */}
      {!lab.isPhyschem && (
        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid size={{ xs: 12 }}>
            <IncubationObservationPanel rows={incubations} loading={currentLoading} error={incError} />
          </Grid>
        </Grid>
      )}

      {/* Tier 5: Daily Throughput & Operational Metrics */}
      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid
          size={{
            xs: 12,
            md: 6
          }}>
          <CompletedTodayPanel metrics={metrics} loading={currentLoading} error={metError} />
        </Grid>
        <Grid
          size={{
            xs: 12,
            md: 6
          }}>
          <AnalystPerformancePanel metrics={metrics} loading={currentLoading} error={metError} />
        </Grid>
      </Grid>
    </>
  );
}
