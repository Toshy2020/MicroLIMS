import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Box, Button, Chip, Drawer, IconButton,
  TablePagination, TextField, Typography
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { toast } from "sonner";
import { PageHeader } from "../../components/PageHeader";
import { LoadingSpinner } from "../../components/LoadingSpinner";
import { LoadErrorAlert } from "../../components/LoadErrorAlert";
import { ToneBadge } from "../../components/StatusBadge";
import { DetailTable, FormDialog, type DetailColumn } from "../../components/lab";
import type { StatusTone } from "../../theme/statusTokens";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";
import { getErrorMessage } from "../../utils/errorMessage";
import { i18n, useTranslation } from "../../i18n";
import { BackgroundJobRun, BackgroundJobRunPage, BackgroundJobService, BackgroundJobStatus } from "./services/BackgroundJobService";

const tl = (key: string, options?: Record<string, unknown>): string => i18n.t(key, { ns: "admin", ...options });

const OUTCOME_TONE: Record<BackgroundJobRun["outcome"], StatusTone> = {
  Succeeded: "notDetected",
  Failed: "detected",
  Running: "info",
  Skipped: "pending"
};

function OutcomeBadge({ run }: { run: BackgroundJobRun | null }) {
  const { t } = useTranslation("admin");
  if (!run) return <ToneBadge tone="pending" label={t("jobs.noRuns")} />;
  return <ToneBadge tone={OUTCOME_TONE[run.outcome]} label={run.outcome} />;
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
  const [historyError, setHistoryError] = useState(false);
  const [historyPage, setHistoryPage] = useState(0);
  const historyRequest = useRef(0);
  const runGuard = useDiscardGuard(reason !== "", () => setRunTarget(null));

  const load = useCallback(() => {
    BackgroundJobService.list().then(setJobs).catch(() => setError(tl("jobs.loadError")));
  }, []);
  useEffect(load, [load]);

  const loadHistory = useCallback((jobName: string, page: number) => {
    const request = ++historyRequest.current;
    setHistory(null);
    setHistoryError(false);
    BackgroundJobService.runs(jobName, page + 1, 20)
      .then((res) => { if (request === historyRequest.current) setHistory(res); })
      .catch(() => { if (request === historyRequest.current) setHistoryError(true); });
  }, []);

  useEffect(() => {
    if (!historyJob) {
      historyRequest.current += 1;
      return;
    }
    loadHistory(historyJob.name, historyPage);
  }, [historyJob, historyPage, loadHistory]);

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
        <Box title={job.classificationReason}>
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
          {job.runningNow ? <ToneBadge tone="info" label={t("jobs.runningNow")} /> : <OutcomeBadge run={job.lastRun} />}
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
          <OutcomeBadge run={r} />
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
      {error && <LoadErrorAlert message={error} sx={{ mb: 2 }} />}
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

      <FormDialog
        open={!!runTarget}
        title={t("jobs.runTitle", { name: runTarget?.name ?? "" })}
        onClose={runGuard.requestClose}
        onSubmit={confirmRun}
        submitLabel={t("jobs.runNow")}
        submitting={running}
        submitDisabled={!reason.trim()}
        maxWidth="xs"
      >
        <Typography variant="body2">
          {t("jobs.runIntro")}
        </Typography>
        <TextField
          label={t("common.reason")} value={reason} onChange={(e) => setReason(e.target.value)}
          fullWidth multiline minRows={2} required slotProps={{ htmlInput: { maxLength: 500 } }} autoFocus
        />
      </FormDialog>
      {runGuard.confirmation}

      <Drawer anchor="right" open={!!historyJob} onClose={() => setHistoryJob(null)}>
        <Box sx={{ width: { xs: "100vw", sm: 560 }, p: 2 }} role="region" aria-label={t("jobs.historyRegion")}>
          <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", mb: 1 }}>
            <Typography variant="h6" component="h2">{t("jobs.runsTitle", { name: historyJob?.name ?? "" })}</Typography>
            <IconButton aria-label={tc("actions.close")} onClick={() => setHistoryJob(null)}><CloseIcon /></IconButton>
          </Box>
          {!history && !historyError && <LoadingSpinner />}
          {historyError && historyJob && (
            <LoadErrorAlert
              message={t("jobs.historyError")}
              onRetry={() => loadHistory(historyJob.name, historyPage)}
            />
          )}
          {history && !historyError && (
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
