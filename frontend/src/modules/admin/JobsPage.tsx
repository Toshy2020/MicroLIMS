import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Drawer, IconButton,
  TablePagination, TextField, Typography
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { toast } from "sonner";
import { PageHeader } from "../../components/PageHeader";
import { LoadingSpinner } from "../../components/LoadingSpinner";
import { DetailTable, type DetailColumn } from "../../components/lab";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";
import { getErrorMessage } from "../../utils/errorMessage";
import { i18n, useTranslation } from "../../i18n";
import { BackgroundJobRun, BackgroundJobRunPage, BackgroundJobService, BackgroundJobStatus } from "./services/BackgroundJobService";

const tl = (key: string, options?: Record<string, unknown>): string => i18n.t(key, { ns: "admin", ...options });

function OutcomeChip({ run }: { run: BackgroundJobRun | null }) {
  const { t } = useTranslation("admin");
  if (!run) return <Chip size="small" label={t("jobs.noRuns")} />;
  const color = run.outcome === "Succeeded" ? "success" : run.outcome === "Failed" ? "error" : run.outcome === "Running" ? "info" : "default";
  return <Chip size="small" color={color} label={run.outcome} />;
}

// Status of the background workers. Housekeeping jobs can be run by hand (with a reason, audited);
// GxP jobs change laboratory records and are shown for status only.
export function JobsPage() {
  const { t } = useTranslation("admin");
  const { t: tc } = useTranslation("common");
  const when = useCallback((v: string | null) => (v ? formatDateTimeWithTimeZone(v) : t("common.never")), [t]);
  const [jobs, setJobs] = useState<BackgroundJobStatus[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [runTarget, setRunTarget] = useState<BackgroundJobStatus | null>(null);
  const [reason, setReason] = useState("");
  const [running, setRunning] = useState(false);
  const [historyJob, setHistoryJob] = useState<BackgroundJobStatus | null>(null);
  const [history, setHistory] = useState<BackgroundJobRunPage | null>(null);
  const [historyPage, setHistoryPage] = useState(0);

  const load = useCallback(() => {
    BackgroundJobService.list().then(setJobs).catch(() => setError(tl("jobs.loadError")));
  }, []);
  useEffect(load, [load]);

  useEffect(() => {
    if (!historyJob) return;
    setHistory(null);
    BackgroundJobService.runs(historyJob.name, historyPage + 1, 20).then(setHistory).catch(() => toast.error(tl("jobs.historyError")));
  }, [historyJob, historyPage]);

  const confirmRun = async () => {
    if (!runTarget || !reason.trim()) return;
    setRunning(true);
    try {
      const run = await BackgroundJobService.run(runTarget.name, reason.trim());
      if (run.outcome === "Failed") toast.error(t("jobs.failedToast", { name: runTarget.name, error: run.error ?? t("jobs.unknownError") }));
      else toast.success(t("jobs.finished", { name: runTarget.name }));
      setRunTarget(null);
      setReason("");
      load();
    } catch (err) {
      toast.error(getErrorMessage(err, t("jobs.runError")));
    } finally {
      setRunning(false);
    }
  };

  const jobColumns = useMemo<DetailColumn<BackgroundJobStatus>[]>(() => [
    {
      key: "job",
      label: t("jobs.job"),
      render: (job) => (
        <>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>{job.name}</Typography>
          <Typography variant="caption" color="text.secondary">{job.description}</Typography>
        </>
      )
    },
    {
      key: "type",
      label: t("jobs.type"),
      render: (job) => (
        <Box component="span" title={job.classificationReason}>
          <Chip size="small" variant="outlined" label={job.classification === "Gxp" ? t("jobs.gxpStatusOnly") : t("jobs.housekeeping")} />
        </Box>
      )
    },
    {
      key: "schedule",
      label: t("jobs.schedule"),
      render: (job) => job.schedule
    },
    {
      key: "lastRun",
      label: t("jobs.lastRun"),
      render: (job) => (
        <>
          {job.runningNow ? <Chip size="small" color="info" label={t("jobs.runningNow")} /> : <OutcomeChip run={job.lastRun} />}
          {job.lastRun && <Typography variant="caption" sx={{ display: "block" }}>{when(job.lastRun.startedAt)}</Typography>}
        </>
      )
    },
    {
      key: "lastSuccess",
      label: t("jobs.lastSuccess"),
      render: (job) => when(job.lastSuccessAt)
    },
    {
      key: "lastFailure",
      label: t("jobs.lastFailure"),
      render: (job) => when(job.lastFailureAt)
    },
    {
      key: "actions",
      label: t("common.actions"),
      render: (job) => (
        <Box sx={{ display: "flex", gap: 1 }}>
          <Button size="small" onClick={() => { setHistoryPage(0); setHistoryJob(job); }}>{t("jobs.history")}</Button>
          {job.canRunManually && (
            <Button size="small" variant="outlined" disabled={job.runningNow} onClick={() => { setReason(""); setRunTarget(job); }}>
              {t("jobs.runNow")}
            </Button>
          )}
        </Box>
      )
    }
  ], [t, when]);

  const historyColumns = useMemo<DetailColumn<BackgroundJobRun>[]>(() => [
    {
      key: "started",
      label: t("jobs.started"),
      render: (r) => when(r.startedAt)
    },
    {
      key: "outcome",
      label: t("jobs.outcome"),
      render: (r) => (
        <>
          <OutcomeChip run={r} />
          {r.error && <Typography variant="caption" color="error" sx={{ display: "block" }}>{r.error}</Typography>}
        </>
      )
    },
    {
      key: "items",
      label: t("jobs.items"),
      render: (r) => r.itemsProcessed ?? ""
    },
    {
      key: "trigger",
      label: t("jobs.trigger"),
      render: (r) => (
        <>
          {r.triggeredBy}
          {r.reason && <Typography variant="caption" sx={{ display: "block" }}>{r.reason}</Typography>}
        </>
      )
    }
  ], [t, when]);

  return (
    <>
      <PageHeader title={t("jobs.title")} subtitle={t("jobs.subtitle")} />
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {!jobs && !error && <LoadingSpinner />}
      {jobs && (
        <DetailTable
          label={t("jobs.table")}
          columns={jobColumns}
          rows={jobs}
          getRowId={(job) => job.name}
          hover={false}
        />
      )}

      <Dialog open={!!runTarget} onClose={running ? undefined : () => setRunTarget(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{t("jobs.runTitle", { name: runTarget?.name ?? "" })}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 2 }}>
            {t("jobs.runIntro")}
          </Typography>
          <TextField
            label={t("common.reason")} value={reason} onChange={(e) => setReason(e.target.value)}
            fullWidth multiline minRows={2} required slotProps={{ htmlInput: { maxLength: 500 } }} autoFocus
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRunTarget(null)} disabled={running}>{tc("actions.cancel")}</Button>
          <Button variant="contained" onClick={confirmRun} disabled={running || !reason.trim()}>{t("jobs.runNow")}</Button>
        </DialogActions>
      </Dialog>

      <Drawer anchor="right" open={!!historyJob} onClose={() => setHistoryJob(null)}>
        <Box sx={{ width: { xs: "100vw", sm: 560 }, p: 2 }} role="region" aria-label={t("jobs.historyRegion")}>
          <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", mb: 1 }}>
            <Typography variant="h6" component="h2">{t("jobs.runsTitle", { name: historyJob?.name ?? "" })}</Typography>
            <IconButton aria-label={tc("actions.close")} onClick={() => setHistoryJob(null)}><CloseIcon /></IconButton>
          </Box>
          {!history && <LoadingSpinner />}
          {history && (
            <>
              <DetailTable
                label={t("jobs.historyTable")}
                columns={historyColumns}
                rows={history.items}
                getRowId={(r) => r.id}
                emptyTitle={t("jobs.noRunsRecorded")}
                hover={false}
              />
              <TablePagination
                component="div" count={history.totalCount} page={historyPage} rowsPerPage={20} rowsPerPageOptions={[20]}
                onPageChange={(_, p) => setHistoryPage(p)}
              />
            </>
          )}
        </Box>
      </Drawer>
    </>
  );
}
