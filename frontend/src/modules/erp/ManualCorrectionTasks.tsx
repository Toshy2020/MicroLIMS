import { useEffect, useRef, useState } from "react";
import { Alert, Box, Button, Stack, TextField, Tooltip, Typography } from "@mui/material";
import { FloatingDialog } from "../../components/FloatingDialog";
import { RegisterTable } from "../../components/lab/RegisterTable";
import { useTranslation } from "../../i18n";
import { monospaceFontFamily } from "../../theme/palette";
import { erpService, type CorrectionTask } from "../../services/erpService";
import { getErrorMessage } from "../../utils/errorMessage";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";

export type CorrectionTasksState = "unknown" | "empty" | "tasks" | "failed";

interface ManualCorrectionTasksProps {
  // Changes when the page asks for the tasks to be read again.
  refreshToken?: number;
  onStateChange?: (state: CorrectionTasksState) => void;
  // Called when closing the last task removed the section and focus was lost with it.
  onSectionRemoved?: () => void;
}

// Shown only when there are open tasks or they could not be loaded.
export function ManualCorrectionTasks({ refreshToken = 0, onStateChange, onSectionRemoved }: ManualCorrectionTasksProps = {}) {
  const { t } = useTranslation("admin");
  const { t: common } = useTranslation("common");
  const [rows, setRows] = useState<CorrectionTask[]>([]);
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const closedRef = useRef(false);
  const [loadError, setLoadError] = useState("");
  const [task, setTask] = useState<CorrectionTask>();
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const abort = new AbortController();
    // A failed load stays on screen, with its busy Retry, until the next one answers.
    setLoading(true);
    erpService.tasks(page, abort.signal).then(result => {
      if (abort.signal.aborted) return;
      setLoadError("");
      if (result.length === 0 && page > 1) setPage(page - 1);
      else { setRows(result); setLoaded(true); }
    }).catch(failure => {
      if (abort.signal.aborted) return;
      const message = getErrorMessage(failure, t("erp.loadFailed"));
      setLoadError(message);
    }).finally(() => {
      if (!abort.signal.aborted) setLoading(false);
    });
    return () => abort.abort();
  }, [page, revision, refreshToken, t]);

  const hasRows = rows.length > 0 || page > 1;
  const visible = !!loadError || (loaded && hasRows);
  // Unknown while any read is out: an earlier answer is not taken for the current one.
  const state: CorrectionTasksState =
    loading ? "unknown" : loadError ? "failed" : !loaded ? "unknown" : hasRows ? "tasks" : "empty";
  useEffect(() => { onStateChange?.(state); }, [state, onStateChange]);

  useEffect(() => {
    if (loading || !closedRef.current) return;
    closedRef.current = false;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    if (headingRef.current) headingRef.current.focus();
    else onSectionRemoved?.();
  }, [loading, rows, onSectionRemoved]);

  const discard = () => {
    closedRef.current = true;
    setTask(undefined);
  };
  const guard = useDiscardGuard(comment.trim() !== "", discard);
  const cancelTask = () => {
    if (!busy) guard.requestClose();
  };

  async function closeTask() {
    if (!task || !comment.trim()) return;
    setBusy(true);
    setError("");
    try {
      await erpService.closeTask(task, comment.trim());
      closedRef.current = true;
      setTask(undefined);
      if (rows.length === 1 && page > 1) setPage(page - 1);
      else setRevision(value => value + 1);
    } catch (failure) {
      setError(getErrorMessage(failure, t("erp.actionFailed")));
    } finally {
      setBusy(false);
    }
  }

  const retry = () => {
    if (loading) return;
    closedRef.current = true;
    setRevision(value => value + 1);
  };

  // The open window stays even when a refresh empties the list: a typed comment is never dropped silently.
  return <>
  {visible && <Stack spacing={2} component="section" aria-labelledby="sap-correction-tasks">
    <Typography component="h2" variant="h6" id="sap-correction-tasks" ref={headingRef} tabIndex={-1}>{t("erp.tasks")}</Typography>
    {loadError && <Alert severity="error" action={<Button onClick={retry} aria-busy={loading || undefined} aria-disabled={loading || undefined}>{common("actions.retry")}</Button>}>{loadError}</Alert>}
    {loaded && hasRows && <>
    <RegisterTable rows={rows} loading={loading && rows.length === 0} getRowId={row => row.id} empty={{ title: t("erp.noTasks") }}
      columns={[
        { key: "inspectionLotNumber", label: t("erp.lot"), nowrap: true, render: row =>
          <Box component="bdi" dir="ltr" sx={{ fontFamily: monospaceFontFamily }}>{row.inspectionLotNumber}</Box> },
        { key: "sampleId", label: t("erp.sampleId"), numeric: true, render: row =>
          <Box component="bdi" dir="ltr" sx={{ fontFamily: monospaceFontFamily }}>{row.sampleId}</Box> },
        { key: "createdAtUtc", label: t("erp.timestamp"), numeric: true, render: row => formatDateTimeWithTimeZone(row.createdAtUtc) },
        { key: "reason", label: t("erp.reason"), render: row =>
          <Tooltip title={row.reason}><Typography tabIndex={0} variant="body2" noWrap sx={{ maxWidth: 320 }}>{row.reason}</Typography></Tooltip> },
      ]}
      rowActions={row => [{ label: t("erp.closeTask"), disabled: busy || loading || !!loadError, onClick: () => { setTask(row); setError(""); setComment(""); } }]} />
    <Stack direction="row" spacing={1} sx={{ justifyContent: "flex-end" }}>
      <Button disabled={page === 1 || loading} onClick={() => setPage(page - 1)}>{t("erp.previous")}</Button>
      <Button disabled={rows.length < 25 || loading || !!loadError} onClick={() => setPage(page + 1)}>{t("erp.next")}</Button>
    </Stack>
    </>}
  </Stack>}
    {task && <FloatingDialog open busy={busy} title={t("erp.closeTask")} onClose={cancelTask} actions={<>
      <Button autoFocus disabled={busy} onClick={cancelTask}>{common("actions.cancel")}</Button>
      <Button loading={busy} disabled={!comment.trim()} variant="contained" onClick={() => void closeTask()}>{t("erp.closeTask")}</Button>
    </>}>
      <Stack spacing={2}>
        {error && <Alert severity="error">{error}</Alert>}
        <Typography component="bdi" dir="ltr" sx={{ fontFamily: monospaceFontFamily }}>{task.inspectionLotNumber}</Typography>
        <TextField required label={t("erp.closeComment")} value={comment} onChange={e => setComment(e.target.value)}
          multiline minRows={2} slotProps={{ htmlInput: { maxLength: 2000 } }} />
      </Stack>
    </FloatingDialog>}
    {guard.confirmation}
  </>;
}
