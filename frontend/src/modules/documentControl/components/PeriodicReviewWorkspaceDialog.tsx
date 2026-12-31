import { useCallback, useEffect, useRef, useState } from "react";
import { Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, CircularProgress, TextField, Typography } from "@mui/material";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { useTranslation } from "../../../i18n";
import { useAuth } from "../../../contexts/AuthContext";
import { statusLabel } from "../../../theme/statusTokens";
import { StatusBadge, ToneBadge } from "../../../components/StatusBadge";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { AppDialog } from "../../../components/AppDialog";
import { formatUtcDateTime, formatLabCalendarDate } from "../../../utils/formatDate";
import { periodicReviewService } from "../services/periodicReviewService";
import { toActionError, type DocumentActionError } from "../documentActionError";
import type { PeriodicReviewOutcome, PeriodicReviewWorkspaceDto } from "../types/documentControlTypes";
import { ActionErrorAlert } from "./ActionErrorAlert";
import { FactList } from "./FactList";
import { PdfPane, pdfSource } from "./workspace/PdfPane";
import { WorkspaceWindow } from "./workspace/WorkspaceWindow";
import { DecisionChoices } from "./workspace/DecisionChoices";

interface PeriodicReviewWorkspaceDialogProps {
  open: boolean;
  taskId: number | null;
  onClose: () => void;
  onSuccess: () => void;
  onTriggerCreateRevision?: (masterId: number, originatingTaskId: number) => void;
}

const target = { minHeight: { xs: 44, sm: 36 } } as const;

// One window per task: nothing typed, chosen or loaded for one task is ever carried to another.
export function PeriodicReviewWorkspaceDialog(props: PeriodicReviewWorkspaceDialogProps) {
  return <PeriodicReviewWorkspace key={props.taskId ?? "none"} {...props} />;
}

function PeriodicReviewWorkspace({ open, taskId, onClose, onSuccess, onTriggerCreateRevision }: PeriodicReviewWorkspaceDialogProps) {
  const { t } = useTranslation("documentControl");
  const { userId } = useAuth();
  const [loading, setLoading] = useState(false);
  const [workspace, setWorkspace] = useState<PeriodicReviewWorkspaceDto | null>(null);
  const [failure, setFailure] = useState<DocumentActionError | null>(null);
  const [saving, setSaving] = useState(false);

  const [pageNumber, setPageNumber] = useState("");
  const [sectionNumber, setSectionNumber] = useState("");
  const [noteText, setNoteText] = useState("");

  const [outcome, setOutcome] = useState<PeriodicReviewOutcome | null>(null);
  const [summary, setSummary] = useState("");
  const [confirming, setConfirming] = useState(false);
  // The newest load failed: what is shown may be out of date, so nothing is written on it.
  const [stale, setStale] = useState(false);

  const loadRef = useRef(0);
  const load = useCallback(async (id: number) => {
    const current = ++loadRef.current;
    setLoading(true);
    try {
      const data = await periodicReviewService.getWorkspace(id);
      if (current === loadRef.current) {
        setWorkspace(data);
        setStale(false);
      }
    } catch (err: unknown) {
      if (current === loadRef.current) {
        setStale(true);
        setFailure(toActionError(err, t("periodicReview.loadError")));
      }
    } finally {
      if (current === loadRef.current) setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    loadRef.current++;
    setWorkspace(null);
    setFailure(null);
    setPageNumber("");
    setSectionNumber("");
    setNoteText("");
    setOutcome(null);
    setSummary("");
    setConfirming(false);
    if (open && taskId) void load(taskId);
  }, [open, taskId, load]);

  if (!open || taskId === null) return null;

  const task = workspace?.task;
  const revision = workspace?.revision;
  const master = workspace?.master;
  const findings = workspace?.findings ?? [];
  const openNotes = findings.filter((f) => f.status === "Open").length;
  const closed = task?.status === "Completed" || task?.status === "Cancelled";
  const isAuthor = revision?.createdByUserId === userId;
  // Who may act is the server's answer; a half-loaded or out-of-date task takes no write.
  const actions = stale ? null : workspace?.actions;
  const canNote = !!actions?.canRecordNotes;
  const canComplete = !!actions?.canComplete;
  const readOnlyReason = workspace?.actions?.reason;
  const reload = () => {
    setFailure(null);
    void load(taskId);
  };

  const addFinding = async () => {
    setSaving(true);
    setFailure(null);
    try {
      await periodicReviewService.addFinding(taskId, {
        pageNumber: pageNumber ? parseInt(pageNumber, 10) : undefined,
        sectionNumber: sectionNumber.trim() || undefined,
        noteText: noteText.trim()
      }, workspace?.task.version);
      setPageNumber("");
      setSectionNumber("");
      setNoteText("");
      await load(taskId);
    } catch (err: unknown) {
      setFailure(toActionError(err, t("periodicReview.addNoteError")));
    } finally {
      setSaving(false);
    }
  };

  const resolveFinding = async (findingId: number) => {
    setSaving(true);
    setFailure(null);
    try {
      await periodicReviewService.resolveFinding(taskId, findingId, workspace?.task.version);
      await load(taskId);
    } catch (err: unknown) {
      setFailure(toActionError(err, t("periodicReview.resolveError")));
    } finally {
      setSaving(false);
    }
  };

  const complete = async () => {
    if (!outcome || !workspace) return;
    setSaving(true);
    setFailure(null);
    try {
      const completed = await periodicReviewService.completeReview(taskId, { outcome, reviewSummary: summary.trim() }, workspace.task.version);
      setConfirming(false);
      onSuccess();
      onClose();
      if (outcome === "RevisionRequired") onTriggerCreateRevision?.(workspace.master.id, completed.id);
    } catch (err: unknown) {
      // The window behind keeps the outcome and the summary and shows why.
      setConfirming(false);
      setFailure(toActionError(err, t("periodicReview.completeError")));
    } finally {
      setSaving(false);
    }
  };

  const outcomeLabel = (value: PeriodicReviewOutcome) => t(`detail.periodicReview.outcomes.${value}`);
  const effect = (value: PeriodicReviewOutcome) =>
    value === "RemainsValid"
      ? t("periodicReview.effect.RemainsValid", { months: task?.reviewCycleMonths, number: revision?.revisionNumber })
      : value === "RevisionRequired"
        ? t("periodicReview.effect.RevisionRequired", { count: openNotes, number: revision?.revisionNumber, code: master?.companyDocumentCode })
        : t("periodicReview.effect.ObsolescenceRecommended", { number: revision?.revisionNumber });

  const panelLabel = t("periodicReview.panelTab", { count: findings.length });

  const panel = !workspace ? (
    loading ? (
      <Box role="status" sx={{ textAlign: "center", py: 4 }}>
        <CircularProgress size={32} aria-hidden="true" />
        <Typography variant="body2">{t("workspace.loading")}</Typography>
      </Box>
    ) : (
      <LoadErrorAlert message={failure?.message ?? t("periodicReview.loadError")} onRetry={reload} />
    )
  ) : (
    <>
      <ActionErrorAlert failure={failure} onReload={reload} />
      {stale && <LoadErrorAlert message={t("periodicReview.loadError")} onRetry={reload} />}
      {isAuthor && !closed && <Alert severity="warning">{t("periodicReview.sodWarning", { rev: revision?.revisionNumber })}</Alert>}
      {!isAuthor && (readOnlyReason === "Permission" || readOnlyReason === "NotAssigned" || readOnlyReason === "Void") && (
        <Alert severity="info">{t(`periodicReview.readOnly.${readOnlyReason}`, { name: workspace.task.assignedReviewerFullName })}</Alert>
      )}
      <FactList facts={[
        { label: t("periodicReview.meta.microLimsId"), value: workspace.master.microLimsDocumentId },
        {
          label: t("periodicReview.meta.reviewDueDate"),
          value: (
            <Box component="span" sx={{ display: "inline-flex", flexWrap: "wrap", gap: 1, alignItems: "center" }}>
              {formatLabCalendarDate(workspace.task.scheduledDueDate)}
              {workspace.task.isOverdue && !closed && <ToneBadge tone="detected" shape="attention" label={t("periodicReview.meta.overdue")} />}
            </Box>
          )
        },
        { label: t("periodicReview.meta.reviewCycle"), value: t("common.months", { count: workspace.task.reviewCycleMonths }) },
        ...(closed && workspace.task.outcome
          ? [
              { label: t("periodicReview.history.columns.outcome"), value: outcomeLabel(workspace.task.outcome) },
              { label: t("periodicReview.history.columns.summaryNotes"), value: workspace.task.reviewSummary }
            ]
          : [])
      ]} />

      <Accordion defaultExpanded variant="outlined" disableGutters>
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Typography component="span" variant="subtitle2" sx={{ fontWeight: 700 }}>{t("periodicReview.tabs.notesAndFindings", { count: findings.length })}</Typography>
        </AccordionSummary>
        <AccordionDetails sx={{ display: "grid", gap: 1.5 }}>
          {findings.length === 0 && <Typography variant="body2" sx={{ color: "text.secondary" }}>{t("periodicReview.findings.empty")}</Typography>}
          <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1 }}>
            {findings.map((f) => (
              <Box component="li" key={f.id} sx={{ border: 1, borderColor: "divider", borderRadius: 1, p: 1.25, display: "grid", gap: 0.5, justifyItems: "start" }}>
                <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, alignItems: "center" }}>
                  <ToneBadge tone={f.status === "Resolved" ? "notDetected" : "inconclusive"} label={statusLabel(f.status, t)} />
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    {[
                      f.pageNumber ? t("technicalReview.findings.pageLabel", { page: f.pageNumber }) : "",
                      f.sectionNumber ? t("technicalReview.findings.sectionLabel", { section: f.sectionNumber }) : ""
                    ].filter(Boolean).join(" · ")}
                  </Typography>
                </Box>
                <Typography variant="body2">{f.noteText}</Typography>
                <Typography variant="caption" sx={{ color: "text.secondary" }}>{f.createdByFullName} · {formatUtcDateTime(f.createdAt)}</Typography>
                {canNote && f.status === "Open" && (
                  <Button type="button" variant="outlined" size="small" disabled={saving || loading} onClick={() => void resolveFinding(f.id)} sx={target}
                    aria-label={t("common.namedControl", { action: t("periodicReview.findings.markResolvedTooltip"), subject: f.noteText })}>
                    {t("periodicReview.findings.markResolvedTooltip")}
                  </Button>
                )}
              </Box>
            ))}
          </Box>
          {canNote && (
            <Box component="section" aria-label={t("periodicReview.findings.recordTitle")} sx={{ display: "grid", gap: 1, justifyItems: "start" }}>
              <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1, width: "100%" }}>
                <TextField size="small" label={t("periodicReview.findings.pageLabel")} type="number" value={pageNumber} onChange={(e) => setPageNumber(e.target.value)} />
                <TextField size="small" label={t("periodicReview.findings.sectionLabel")} value={sectionNumber} onChange={(e) => setSectionNumber(e.target.value)} />
              </Box>
              <TextField
                size="small"
                multiline
                minRows={2}
                fullWidth
                required
                label={t("periodicReview.findings.noteLabel")}
                placeholder={t("periodicReview.findings.notePlaceholder")}
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                helperText={t("periodicReview.findings.noteHelp")}
              />
              <Button type="button" variant="outlined" size="small" disabled={saving || loading || noteText.trim().length < 5} onClick={() => void addFinding()} sx={target}>
                {t("periodicReview.findings.addNote")}
              </Button>
            </Box>
          )}
        </AccordionDetails>
      </Accordion>

      <Accordion variant="outlined" disableGutters>
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Typography component="span" variant="subtitle2" sx={{ fontWeight: 700 }}>{t("periodicReview.tabs.historicalReviews", { count: workspace.historicalReviews.length })}</Typography>
        </AccordionSummary>
        <AccordionDetails sx={{ display: "grid", gap: 1 }}>
          {workspace.historicalReviews.length === 0 && <Typography variant="body2" sx={{ color: "text.secondary" }}>{t("periodicReview.history.empty")}</Typography>}
          {workspace.historicalReviews.map((h) => (
            <Box key={h.id}>
              <Typography variant="body2" sx={{ fontWeight: 700 }}>
                {[t("common.rev", { number: h.revisionNumber }), h.outcome ? outcomeLabel(h.outcome) : statusLabel(h.status, t)].join(" · ")}
              </Typography>
              <Typography variant="caption" sx={{ display: "block", color: "text.secondary" }}>
                {[h.completedByFullName || h.assignedReviewerFullName, h.completedAt ? formatUtcDateTime(h.completedAt) : formatLabCalendarDate(h.createdAt), t("periodicReview.history.notesCount", { count: h.totalFindingsCount })].filter(Boolean).join(" · ")}
              </Typography>
              {h.reviewSummary && <Typography variant="body2">{h.reviewSummary}</Typography>}
            </Box>
          ))}
        </AccordionDetails>
      </Accordion>
    </>
  );

  const ready = !!outcome && summary.trim().length >= 10;
  const decision = canComplete
    ? {
        fields: (
          <>
            <DecisionChoices<PeriodicReviewOutcome>
              label={t("periodicReview.decision.title")}
              value={outcome}
              onChange={setOutcome}
              disabled={saving}
              choices={(["RemainsValid", "RevisionRequired", "ObsolescenceRecommended"] as const).map((value) => ({ value, label: outcomeLabel(value) }))}
            />
            <TextField
              size="small"
              multiline
              maxRows={4}
              fullWidth
              required
              label={t("periodicReview.decision.summaryLabel")}
              placeholder={t("periodicReview.decision.summaryPlaceholder")}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              helperText={t("periodicReview.decision.summaryHelp", { count: summary.trim().length })}
            />
            {outcome && <Typography variant="body2">{effect(outcome)}</Typography>}
          </>
        ),
        submit: (
          <Button type="button" variant="contained" disabled={!ready || saving || loading} onClick={() => setConfirming(true)} sx={target}>
            {t("periodicReview.decision.submit")}
          </Button>
        )
      }
    : null;

  return (
    <>
      <WorkspaceWindow
        open={open}
        title={t("periodicReview.title")}
        shortTitle={master?.companyDocumentCode ?? ""}
        badges={task && (
          <>
            <StatusBadge status={task.status} label={statusLabel(task.status, t)} />
            {task.isOverdue && !closed && <ToneBadge tone="detected" shape="attention" label={t("periodicReview.reviewOverdue")} />}
          </>
        )}
        subtitle={master && revision && task && [
          t("periodicReview.subtitle", { code: master.companyDocumentCode, title: master.title, rev: revision.revisionNumber }),
          task.assignedReviewerFullName
            ? t(task.assignedReviewerUserId === userId ? "technicalReview.reviewerYou" : "technicalReview.reviewer", { name: task.assignedReviewerFullName })
            : t("periodicReview.meta.unassigned")
        ].join(" · ")}
        onClose={onClose}
        dirty={!!(noteText || pageNumber || sectionNumber || summary || outcome)}
        busy={saving}
        closeLabel={t("periodicReview.closeWorkspace")}
        pdf={(onFullScreen) => (
          <PdfPane
            current={pdfSource(revision, workspace?.controlledPdf)}
            label={revision ? t("periodicReview.effectivePdf", { number: revision.revisionNumber }) : ""}
            onFullScreen={onFullScreen}
          />
        )}
        panel={panel}
        panelLabel={panelLabel}
        decision={decision}
        alert={failure ? <ActionErrorAlert failure={failure} onReload={reload} /> : null}
      />

      <AppDialog
        open={confirming && !!outcome && canComplete}
        title={t("periodicReview.confirm.title")}
        onClose={() => setConfirming(false)}
        busy={saving}
        actions={
          <>
            <Button type="button" color="inherit" onClick={() => setConfirming(false)} disabled={saving} sx={target}>{t("periodicReview.confirm.back")}</Button>
            <Button type="button" variant="contained" onClick={() => void complete()} disabled={saving} sx={target}>{t("periodicReview.confirm.complete")}</Button>
          </>
        }
      >
        {outcome && (
          <Box sx={{ display: "grid", gap: 1.5 }}>
            <Typography variant="caption" sx={{ color: "text.secondary" }}>{master?.companyDocumentCode} · {t("common.rev", { number: revision?.revisionNumber })}</Typography>
            <FactList facts={[
              { label: t("periodicReview.history.columns.outcome"), value: outcomeLabel(outcome) },
              { label: t("periodicReview.confirm.summary"), value: summary.trim() },
              { label: t("periodicReview.confirm.openNotes"), value: openNotes }
            ]} />
            <Alert severity="warning">
              <strong>{t("periodicReview.confirm.closes")}</strong> {effect(outcome)}
            </Alert>
          </Box>
        )}
      </AppDialog>
    </>
  );
}
