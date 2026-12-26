import { useEffect, useRef, useState } from "react";
import { Alert, Autocomplete, Button, Checkbox, FormControlLabel, Stack, TextField } from "@mui/material";
import { Link } from "react-router-dom";
import { useTranslation } from "../../../i18n";
import { useApi } from "../../../hooks/useApi";
import { useHasPermission } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import type { LaboratorySection } from "../../../services/laboratorySectionService";
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { FormDialog } from "../../../components/lab/FormDialog";
import { RegisterTable } from "../../../components/lab/RegisterTable";
import { SectionTitle } from "../../../components/SectionTitle";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { TableSkeleton } from "../../../components/TableSkeleton";
import { getErrorMessage } from "../../../utils/errorMessage";
import { reportBuilderService, type SavedReport, type SavedReportList } from "./reportBuilderService";
import { ReportDraftGuard } from "./ReportDraftGuard";
import { ScheduleDialog } from "./ScheduleDialog";

export function MyReportsPage() {
  const { t } = useTranslation("reports");
  const { data, loading, error, reload } = useApi<SavedReportList>("/reports/saved");
  const canShare = useHasPermission(PERMISSIONS.REPORTS_SHARE);
  const [scheduleReport, setScheduleReport] = useState<SavedReport>();
  const [shareReport, setShareReport] = useState<SavedReport>();
  const [deleting, setDeleting] = useState<SavedReport>();
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string>();
  const [copiedName, setCopiedName] = useState("");
  const copyRequest = useRef<AbortController | null>(null);
  useEffect(() => () => copyRequest.current?.abort(), []);

  async function copy(report: SavedReport) {
    const controller = new AbortController();
    copyRequest.current = controller;
    setBusy(true);
    try {
      const copied = await reportBuilderService.copy(report.id, controller.signal);
      if (!controller.signal.aborted) {
        setActionError(undefined);
        setCopiedName(copied.name);
        reload();
      }
    } catch (failure) {
      if (!controller.signal.aborted) setActionError(getErrorMessage(failure, t("myReports.actionFailed")));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      copyRequest.current = null;
    }
  }

  async function remove(report: SavedReport) {
    setBusy(true);
    try {
      await reportBuilderService.delete(report);
      setDeleting(undefined);
      setActionError(undefined);
      reload();
    } catch (failure) {
      setActionError(getErrorMessage(failure, t("myReports.actionFailed")));
    } finally {
      setBusy(false);
    }
  }

  // Keep the list (and the status line) mounted while it reloads after an action.
  if (loading && !data) return <TableSkeleton />;
  if (error) return <LoadErrorAlert message={error} onRetry={reload} />;

  return <Stack spacing={2}>
    {actionError && !deleting && <Alert severity="error">{actionError}</Alert>}
    <div role="status" aria-live="polite">{copiedName && t("myReports.copied", { name: copiedName })}</div>
    {[
      { id: 0, title: t("myReports.mine"), empty: t("myReports.mineEmpty"), rows: data?.mine ?? [], truncated: data?.mineTruncated },
      { id: 1, title: t("myReports.shared"), empty: t("myReports.sharedEmpty"), rows: data?.sharedWithMe ?? [], truncated: data?.sharedTruncated }
    ].map(({ id, title, empty, rows, truncated }) => <Stack spacing={1} key={id}>
      <SectionTitle>{title}</SectionTitle>
      {truncated && <Alert severity="info">{t("myReports.truncated")}</Alert>}
      <RegisterTable rows={rows} getRowId={row => row.id} empty={{ title: empty }}
        columns={[
          { key: "name", label: t("myReports.name"), sortValue: row => row.name,
            render: row => <Link to={`/reports/saved/${row.id}`}>{row.name}</Link> },
          { key: "owner", label: t("myReports.owner"), render: row => row.ownerName },
          { key: "actions", label: t("myReports.actions"), sortable: false, render: row => <Stack direction="row" sx={{ flexWrap: "wrap" }}>
            <Button disabled={busy} onClick={() => void copy(row)}>{t("myReports.copy")}</Button>
            {row.isMine && <>
              <Button disabled={busy} onClick={() => setScheduleReport(row)}>{t("schedule.title")}</Button>
              {((canShare && row.canShare) || row.shares.length > 0) &&
                <Button disabled={busy} onClick={() => setShareReport(row)}>{t("myReports.share")}</Button>}
              <Button disabled={busy} onClick={() => { setActionError(undefined); setDeleting(row); }}>{t("myReports.delete")}</Button>
            </>}
          </Stack> }
        ]} />
    </Stack>)}
    {deleting && <ConfirmationDialog open destructive loading={busy}
      title={t("myReports.deleteTitle")} confirmText={t("myReports.delete")}
      message={<>{t("myReports.deletePrompt", { name: deleting.name })}{actionError && <Alert severity="error">{actionError}</Alert>}</>}
      onCancel={() => setDeleting(undefined)} onConfirm={() => void remove(deleting)} />}
    {shareReport && <ShareDialog initial={shareReport} canShare={canShare} onClose={() => setShareReport(undefined)} onSaved={reload} />}
    {scheduleReport && <ScheduleDialog reportId={scheduleReport.id} reportName={scheduleReport.name} canShare={canShare} onClose={() => setScheduleReport(undefined)} />}
  </Stack>;
}

// The owner may always remove a share (it only reduces exposure and the server
// allows it); adding one still needs Reports.Share, so `canShare` only gates
// the controls that add exposure.
function ShareDialog({ initial, canShare, onClose, onSaved }: {
  initial: SavedReport; canShare: boolean; onClose: () => void; onSaved: () => void;
}) {
  const { t } = useTranslation("reports");
  const canShareEveryone = useHasPermission(PERMISSIONS.SECTIONS_VIEW_ALL);
  const sections = useApi<LaboratorySection[]>("/org/my-sections");
  const [report, setReport] = useState(initial);
  const [labs, setLabs] = useState<LaboratorySection[]>([]);
  const [everyone, setEveryone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [discard, setDiscard] = useState(false);

  async function change(shareId?: number) {
    setBusy(true);
    try {
      const sectionId = report.shares.find(share => share.id === shareId)?.sectionId;
      const saved = shareId === undefined
        ? await reportBuilderService.share(report, { everyone: canShareEveryone && everyone, sectionIds: labs.map(lab => lab.sectionId) })
        : await reportBuilderService.unshare(report, sectionId == null ? { everyone: true } : { sectionIds: [sectionId] });
      setReport(saved);
      setError(undefined);
      if (shareId === undefined) {
        setLabs([]);
        setEveryone(false);
      }
    } catch (failure) {
      setError(getErrorMessage(failure, t("myReports.actionFailed")));
    } finally {
      setBusy(false);
    }
  }

  function close() {
    if (report !== initial) onSaved();
    onClose();
  }

  return <>
    <ReportDraftGuard dirty={labs.length > 0 || everyone} />
    <FormDialog open title={t("myReports.shareTitle", { name: report.name })} error={error}
      onClose={() => { if (!busy && !discard) { if (labs.length || everyone) setDiscard(true); else close(); } }}
      onSubmit={() => change()} submitLabel={t("myReports.share")} submitting={busy}
      submitDisabled={!canShare || ((!canShareEveryone || !everyone) && labs.length === 0)}>
      {canShare && sections.error && <LoadErrorAlert message={sections.error} onRetry={sections.reload} />}
      {canShare && <Autocomplete multiple options={(sections.data ?? []).filter(lab => !report.shares.some(share => share.sectionId === lab.sectionId))}
        disabled={busy || Boolean(sections.error)} loading={sections.loading} value={labs} onChange={(_, value) => setLabs(value)}
        getOptionKey={lab => lab.sectionId} getOptionLabel={lab => lab.sectionName}
        isOptionEqualToValue={(a, b) => a.sectionId === b.sectionId}
        renderInput={params => <TextField {...params} label={t("schedule.labs")} />} />}
      {canShare && canShareEveryone && !report.shares.some(share => share.sectionId === null) &&
        <FormControlLabel label={t("myReports.everyone")} control={<Checkbox checked={everyone} disabled={busy}
          onChange={(_, checked) => setEveryone(checked)} />} />}
      {report.shares.map(share => (
        <Button key={share.id} type="button" disabled={busy} onClick={() => void change(share.id)}>
          {t("myReports.unshareTarget", { target: share.sectionName ?? t("myReports.everyone") })}
        </Button>
      ))}
    </FormDialog>
    <ConfirmationDialog open={discard} destructive title={t("builder.discardTitle")} message={t("builder.discardMessage")}
      confirmText={t("builder.discard")} onCancel={() => setDiscard(false)} onConfirm={close} />
  </>;
}
