import { useEffect, useState } from "react";
import { Alert, Box, Button, Stack, TextField, Tooltip, Typography } from "@mui/material";
import { toast } from "sonner";
import { FloatingDialog } from "../../components/FloatingDialog";
import { RegisterTable } from "../../components/lab/RegisterTable";
import { useTranslation } from "../../i18n";
import { monospaceFontFamily } from "../../theme/palette";
import { erpService, type CorrectionTask } from "../../services/erpService";
import { getErrorMessage } from "../../utils/errorMessage";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";

export function ManualCorrectionTasks() {
  const { t } = useTranslation("admin");
  const { t: common } = useTranslation("common");
  const [rows, setRows] = useState<CorrectionTask[]>([]);
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [task, setTask] = useState<CorrectionTask>();
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setLoadError("");
    erpService.tasks(page, abort.signal).then(result => {
      if (abort.signal.aborted) return;
      if (result.length === 0 && page > 1) setPage(page - 1);
      else setRows(result);
    }).catch(failure => {
      if (abort.signal.aborted) return;
      const message = getErrorMessage(failure, t("erp.loadFailed"));
      setLoadError(message);
      toast.error(message);
    }).finally(() => {
      if (!abort.signal.aborted) setLoading(false);
    });
    return () => abort.abort();
  }, [page, revision, t]);

  async function closeTask() {
    if (!task || !comment.trim()) return;
    setBusy(true);
    setError("");
    try {
      await erpService.closeTask(task, comment.trim());
      setTask(undefined);
      if (rows.length === 1 && page > 1) setPage(page - 1);
      else setRevision(value => value + 1);
    } catch (failure) {
      setError(getErrorMessage(failure, t("erp.actionFailed")));
    } finally {
      setBusy(false);
    }
  }

  return <Stack spacing={2} component="section" aria-labelledby="sap-correction-tasks">
    <Typography component="h2" variant="h6" id="sap-correction-tasks">{t("erp.tasks")}</Typography>
    {loadError && <Alert severity="error" action={<Button onClick={() => setRevision(value => value + 1)}>{common("actions.retry")}</Button>}>{loadError}</Alert>}
    <RegisterTable rows={rows} loading={loading} getRowId={row => row.id} empty={{ title: t("erp.noTasks") }}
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
    {task && <FloatingDialog open busy={busy} title={t("erp.closeTask")} onClose={() => { if (!busy) setTask(undefined); }} actions={<>
      <Button autoFocus disabled={busy} onClick={() => setTask(undefined)}>{common("actions.cancel")}</Button>
      <Button loading={busy} disabled={!comment.trim()} variant="contained" onClick={() => void closeTask()}>{t("erp.closeTask")}</Button>
    </>}>
      <Stack spacing={2}>
        {error && <Alert severity="error">{error}</Alert>}
        <Typography component="bdi" dir="ltr" sx={{ fontFamily: monospaceFontFamily }}>{task.inspectionLotNumber}</Typography>
        <TextField required label={t("erp.closeComment")} value={comment} onChange={e => setComment(e.target.value)}
          multiline minRows={2} slotProps={{ htmlInput: { maxLength: 2000 } }} />
      </Stack>
    </FloatingDialog>}
  </Stack>;
}
