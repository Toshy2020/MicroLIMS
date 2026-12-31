import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Box, Button, Checkbox, CircularProgress, FormControlLabel, Tab, Tabs, TextField, Typography } from "@mui/material";
import { useTranslation } from "../../../i18n";
import { statusLabel } from "../../../theme/statusTokens";
import { StatusBadge, ToneBadge } from "../../../components/StatusBadge";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { formatUtcDateTime, formatLabCalendarDate } from "../../../utils/formatDate";
import { documentReviewService } from "../services/documentReviewService";
import { documentRevisionService } from "../services/documentRevisionService";
import { toActionError, type DocumentActionError } from "../documentActionError";
import { activeFile } from "../record/recordModel";
import type {
  DocumentReviewFindingDto,
  DocumentReviewTaskDto,
  DocumentRevisionDto,
  RevisionChangeItemDto,
  RevisionImpactAssessmentDto
} from "../types/documentControlTypes";
import { ActionErrorAlert } from "./ActionErrorAlert";
import { DocumentFormDialog } from "./DocumentFormDialog";
import { PdfPane, pdfSource } from "./workspace/PdfPane";
import { WorkspaceWindow } from "./workspace/WorkspaceWindow";
import { DecisionChoices } from "./workspace/DecisionChoices";
import { ChangeItemList, ImpactSummary } from "./workspace/RevisionEvidence";

interface Props {
  taskId: number;
  code: string;
  documentTitle: string;
  // The revision the task is about, and the one in use beside it.
  revision: DocumentRevisionDto | null;
  effective: DocumentRevisionDto | null;
  currentUserId: number;
  onClose: () => void;
  onTaskUpdated: () => void;
}

type Decision = "CompleteReview" | "ReturnForCorrection";

const target = { minHeight: { xs: 44, sm: 34 } } as const;

// One window per task: the task, the decision, the notes and the answers are never carried to another one.
export function TechnicalReviewDialog(props: Props) {
  return <TechnicalReviewWorkspace key={props.taskId} {...props} />;
}

function TechnicalReviewWorkspace({
  taskId, code, documentTitle, revision, effective, currentUserId, onClose, onTaskUpdated
}: Props) {
  const { t } = useTranslation("documentControl");
  const [task, setTask] = useState<DocumentReviewTaskDto | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rounds, setRounds] = useState<DocumentReviewTaskDto[]>([]);
  // null: could not be read.
  const [items, setItems] = useState<RevisionChangeItemDto[] | null>([]);
  const [impact, setImpact] = useState<RevisionImpactAssessmentDto | null | undefined>(null);
  const [tab, setTab] = useState<"findings" | "items" | "impact">("findings");
  const [failure, setFailure] = useState<DocumentActionError | null>(null);
  // The two small windows keep their own refusals: none of them speaks for another.
  const [addFailure, setAddFailure] = useState<DocumentActionError | null>(null);
  const [checkFailure, setCheckFailure] = useState<DocumentActionError | null>(null);
  // A load is running: what is shown may be out of date, so nothing is decided on it.
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [decision, setDecision] = useState<Decision | null>(null);
  const [notes, setNotes] = useState("");
  const [answers, setAnswers] = useState<Record<number, string>>({});

  const [adding, setAdding] = useState(false);
  const [page, setPage] = useState("");
  const [section, setSection] = useState("");
  const [comment, setComment] = useState("");
  const [mandatory, setMandatory] = useState(true);
  const [checking, setChecking] = useState<{ finding: DocumentReviewFindingDto; action: "verify" | "reopen" } | null>(null);
  const [checkNotes, setCheckNotes] = useState("");

  const loadRef = useRef(0);
  const load = useCallback(async () => {
    const current = ++loadRef.current;
    setLoadError(null);
    setLoading(true);
    let loaded: DocumentReviewTaskDto;
    try {
      loaded = await documentReviewService.getReviewTaskById(taskId);
    } catch (err: unknown) {
      if (current === loadRef.current) {
        setLoadError(toActionError(err, t("workspace.taskLoadError")).message);
        setLoading(false);
      }
      return;
    }
    if (current !== loadRef.current) return;
    setTask(loaded);
    setLoading(false);
    const [others, changes, assessment] = await Promise.all([
      documentReviewService.getReviewTasksByRevisionId(loaded.documentRevisionId).catch(() => []),
      documentRevisionService.getChangeItems(loaded.documentRevisionId).catch(() => null),
      documentRevisionService.getImpactAssessment(loaded.documentRevisionId).catch(() => undefined)
    ]);
    if (current !== loadRef.current) return;
    setRounds(Array.isArray(others) ? others : []);
    setItems(Array.isArray(changes) ? changes : null);
    setImpact(assessment);
  }, [taskId, t]);

  useEffect(() => {
    void load();
    return () => {
      loadRef.current++;
    };
  }, [load]);

  const open = task?.status === "Pending" || task?.status === "InProgress";
  const isAuthor = !!task && (currentUserId === (revision?.createdByUserId ?? task.assignedByUserId));
  const isReviewer = !!task && currentUserId === task.assignedReviewerUserId;
  // What this person may do is the server's answer (who reviews, who answers, in which state).
  const reviewing = !!task?.canDecide && open;
  const returned = task?.status === "ReturnedForCorrection";
  const answering = !!task?.canAnswer;
  const findings = task?.findings ?? [];
  const blocking = task?.openMandatoryFindingsCount ?? 0;

  // Every write: keep what was typed on a refusal, load the task again on success.
  const run = async (write: () => Promise<unknown>, fallback: string, done?: () => void, refused = setFailure) => {
    setSaving(true);
    refused(null);
    try {
      await write();
      done?.();
      await load();
      onTaskUpdated();
    } catch (err: unknown) {
      refused(toActionError(err, fallback));
    } finally {
      setSaving(false);
    }
  };

  const addFinding = () =>
    run(
      () => documentReviewService.addReviewFinding(taskId, {
        pageNumber: page ? Number(page) : null,
        sectionNumber: section.trim() || null,
        commentText: comment.trim(),
        isMandatory: mandatory
      }),
      t("technicalReview.addFindingError"),
      () => {
        setAdding(false);
        setPage("");
        setSection("");
        setComment("");
        setMandatory(true);
      },
      setAddFailure
    );

  const respond = (id: number) =>
    run(
      () => documentReviewService.respondToFinding(id, { response: (answers[id] ?? "").trim() }),
      t("technicalReview.respondError"),
      () => setAnswers(({ [id]: _sent, ...rest }) => rest)
    );

  const check = () => {
    if (!checking) return;
    const { finding, action } = checking;
    return run(
      () => action === "verify"
        ? documentReviewService.verifyFinding(finding.id, { verificationNotes: checkNotes.trim() || undefined })
        : documentReviewService.reopenFinding(finding.id, checkNotes.trim()),
      action === "verify" ? t("technicalReview.verifyError") : t("technicalReview.reopenError"),
      () => {
        setChecking(null);
        setCheckNotes("");
      },
      setCheckFailure
    );
  };

  const decide = async () => {
    if (!decision || !task) return;
    setSaving(true);
    setFailure(null);
    try {
      await documentReviewService.decideReview(taskId, { decision, reviewNotes: notes.trim() || undefined }, task.version);
      onTaskUpdated();
      onClose();
    } catch (err: unknown) {
      setFailure(toActionError(err, t("technicalReview.decideError")));
    } finally {
      setSaving(false);
    }
  };

  const dirty = !!decision || !!notes.trim() || !!comment.trim() || Object.values(answers).some((a) => a.trim());

  const statusBadge = (status: DocumentReviewFindingDto["status"]) => {
    const label = (key: string) => t(`technicalReview.findingStatuses.${key}`);
    switch (status) {
      case "Open":
        return <ToneBadge tone="detected" shape="attention" label={label(status)} />;
      case "AuthorResponded":
        return <ToneBadge tone="inconclusive" shape="info" label={label(status)} />;
      case "ReviewerVerified":
        return <ToneBadge tone="info" label={label(status)} />;
      case "Resolved":
        return <ToneBadge tone="notDetected" label={label(status)} />;
      default:
        return <StatusBadge status={status} />;
    }
  };

  // A repeated control names its finding.
  const named = (action: string, finding: DocumentReviewFindingDto) => t("common.namedControl", { action, subject: finding.commentText });

  const findingCard = (finding: DocumentReviewFindingDto) => {
    const where = [
      finding.pageNumber ? t("technicalReview.findings.pageLabel", { page: finding.pageNumber }) : "",
      finding.sectionNumber ? t("technicalReview.findings.sectionLabel", { section: finding.sectionNumber }) : ""
    ].filter(Boolean).join(" · ");
    const unresolved = finding.isMandatory && finding.status !== "Resolved";
    return (
      <Box
        component="li"
        key={finding.id}
        aria-label={t("technicalReview.findings.cardName", { text: finding.commentText })}
        sx={{ border: 1, borderColor: "divider", borderRadius: 1, p: 1.25, display: "grid", gap: 0.5, ...(unresolved && { borderInlineStartWidth: 4, borderInlineStartColor: "warning.main" }) }}
      >
        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, alignItems: "center" }}>
          {finding.isMandatory && <ToneBadge tone="inconclusive" shape="warning" label={t("technicalReview.findings.mandatory")} />}
          {statusBadge(finding.status)}
          {where && <Typography variant="body2" sx={{ fontWeight: 700 }}>{where}</Typography>}
        </Box>
        <Typography variant="body2">{finding.commentText}</Typography>
        <Typography variant="caption" sx={{ color: "text.secondary" }}>
          {finding.createdByFullName} · {formatUtcDateTime(finding.createdAt)}
        </Typography>
        {finding.authorResponse && (
          <Typography variant="body2" sx={{ bgcolor: "action.hover", borderRadius: 1, p: 1 }}>
            <strong>{t("technicalReview.findings.authorResponse", { username: finding.authorResponseUsername })}</strong> {finding.authorResponse}
          </Typography>
        )}
        {finding.reviewerVerificationNotes && (
          <Typography variant="body2" sx={{ bgcolor: "action.hover", borderRadius: 1, p: 1 }}>
            <strong>{t("technicalReview.findings.reviewerVerification")}</strong> {finding.reviewerVerificationNotes}
          </Typography>
        )}
        {finding.canRespond && finding.status === "Open" && (
          <Box sx={{ display: "grid", gap: 1, justifyItems: "start" }}>
            <TextField
              label={t("technicalReview.respondModal.label")}
              placeholder={t("technicalReview.respondModal.placeholder")}
              multiline
              minRows={2}
              fullWidth
              required
              slotProps={{ htmlInput: { "aria-label": named(t("technicalReview.respondModal.label"), finding) } }}
              value={answers[finding.id] ?? ""}
              onChange={(e) => setAnswers((all) => ({ ...all, [finding.id]: e.target.value }))}
            />
            <Button type="button" variant="contained" size="small" disabled={saving || !(answers[finding.id] ?? "").trim()} onClick={() => void respond(finding.id)} sx={target} aria-label={named(t("technicalReview.findings.respond"), finding)}>
              {t("technicalReview.findings.respond")}
            </Button>
          </Box>
        )}
        {(finding.canVerify || finding.canResolve || finding.canReopen) && (
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
            {finding.canVerify && (
              <Button type="button" variant="contained" size="small" disabled={saving} onClick={() => { setCheckNotes(""); setChecking({ finding, action: "verify" }); }} sx={target} aria-label={named(t("technicalReview.findings.verify"), finding)}>
                {t("technicalReview.findings.verify")}
              </Button>
            )}
            {finding.canResolve && (
              <Button type="button" variant="contained" size="small" disabled={saving} onClick={() => void run(() => documentReviewService.resolveFinding(finding.id), t("technicalReview.resolveError"))} sx={target} aria-label={named(t("technicalReview.findings.resolve"), finding)}>
                {t("technicalReview.findings.resolve")}
              </Button>
            )}
            {finding.canReopen && (
              <Button type="button" variant="outlined" size="small" disabled={saving} onClick={() => { setCheckNotes(""); setChecking({ finding, action: "reopen" }); }} sx={target} aria-label={named(t("technicalReview.findings.reopen"), finding)}>
                {t("technicalReview.findings.reopen")}
              </Button>
            )}
          </Box>
        )}
      </Box>
    );
  };

  // Newest round first; inside a round what still blocks comes first.
  const roundNumbers = [...new Set(findings.map((f) => f.reviewCycleNumber ?? 1))].sort((a, b) => b - a);
  const rank = (f: DocumentReviewFindingDto) => (f.status === "Resolved" ? 2 : f.isMandatory ? 0 : 1);
  const roundTitle = (number: number) => {
    const round = [...rounds, ...(task ? [task] : [])].find((r) => r.reviewCycleNumber === number);
    let detail = "";
    if (round && round.id === task?.id && open) detail = t("technicalReview.rounds.thisTask", { date: formatLabCalendarDate(round.assignedAt) });
    else if (round?.status === "ReturnedForCorrection" && round.decisionAt) detail = t("technicalReview.rounds.returned", { date: formatLabCalendarDate(round.decisionAt) });
    else if (round?.status === "Completed" && round.decisionAt) detail = t("technicalReview.rounds.completed", { date: formatLabCalendarDate(round.decisionAt) });
    return [t("technicalReview.rounds.title", { number }), detail].filter(Boolean).join(" · ");
  };

  const panelLabel = t("technicalReview.findings.tab", { count: findings.length });

  const panel = loadError ? (
    <LoadErrorAlert message={loadError} onRetry={() => void load()} />
  ) : !task ? (
    <Box role="status" sx={{ textAlign: "center", py: 4 }}>
      <CircularProgress size={32} aria-hidden="true" />
      <Typography variant="body2">{t("workspace.loading")}</Typography>
    </Box>
  ) : (
    <>
      <ActionErrorAlert failure={failure} onReload={() => { setFailure(null); void load(); }} />
      {isAuthor && open && (
        <Alert severity="warning">
          <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>{t("technicalReview.sodTitle")}</Typography>
          <Typography variant="caption">{t("technicalReview.sodBody")}</Typography>
        </Alert>
      )}
      {answering && returned && <Alert severity="info">{t("technicalReview.answerThenSubmit")}</Alert>}
      {task.submissionNotes && (
        <Typography variant="body2" sx={{ bgcolor: "action.hover", borderRadius: 1, p: 1.25 }}>
          <strong>{t("technicalReview.overview.submissionNotes")}</strong> {task.submissionNotes}
        </Typography>
      )}
      {task.reviewNotes && (
        <Typography variant="body2" sx={{ bgcolor: "action.hover", borderRadius: 1, p: 1.25 }}>
          <strong>{t("technicalReview.reviewNotes")}</strong> {task.reviewNotes}
        </Typography>
      )}

      <Tabs value={tab} onChange={(_, next: typeof tab) => setTab(next)} variant="scrollable" aria-label={t("technicalReview.tabs.label")}>
        <Tab value="findings" label={panelLabel} sx={target} />
        <Tab value="items" label={items ? t("technicalReview.tabs.items", { count: items.length }) : t("technicalReview.tabs.itemsUnknown")} sx={target} />
        <Tab value="impact" label={t("technicalReview.tabs.impact")} sx={target} />
      </Tabs>

      {tab === "findings" && (
        <>
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
            <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 700 }}>{t("technicalReview.findings.heading")}</Typography>
            {reviewing && (
              <Button type="button" variant="outlined" size="small" onClick={() => setAdding(true)} sx={target}>{t("technicalReview.toolbar.addFinding")}</Button>
            )}
          </Box>
          {blocking > 0 && <Alert severity="warning">{t("technicalReview.blocked", { count: blocking })}</Alert>}
          {findings.length === 0 && <Typography variant="body2" sx={{ color: "text.secondary" }}>{t("technicalReview.findings.empty")}</Typography>}
          {roundNumbers.map((number) => (
            <Box component="section" key={number} aria-label={t("technicalReview.rounds.title", { number })}>
              <Typography variant="caption" component="h4" sx={{ m: 0, mb: 0.75, color: "text.secondary", fontWeight: 700 }}>{roundTitle(number)}</Typography>
              <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1 }}>
                {findings.filter((f) => (f.reviewCycleNumber ?? 1) === number).sort((a, b) => rank(a) - rank(b)).map(findingCard)}
              </Box>
            </Box>
          ))}
        </>
      )}
      {tab === "items" && (items ? <ChangeItemList items={items} /> : <LoadErrorAlert message={t("technicalReview.itemsFailed")} onRetry={() => void load()} />)}
      {tab === "impact" && (impact === undefined ? <LoadErrorAlert message={t("technicalReview.impactFailed")} onRetry={() => void load()} /> : <ImpactSummary assessment={impact} />)}
    </>
  );

  const decisionArea = reviewing && !loadError
    ? {
        fields: (
          <>
            <DecisionChoices<Decision>
              label={t("workspace.decision")}
              value={decision}
              onChange={setDecision}
              disabled={saving || loading}
              choices={[
                { value: "CompleteReview", label: t("technicalReview.toolbar.completeReview"), refused: blocking > 0, refusal: t("technicalReview.completeRefused", { count: blocking }) },
                { value: "ReturnForCorrection", label: t("technicalReview.toolbar.return") }
              ]}
            />
            {decision && (
              <>
                <Typography variant="body2">{decision === "CompleteReview" ? t("technicalReview.decisionModal.completeInfo") : t("technicalReview.decisionModal.returnInfo")}</Typography>
                <TextField label={t("technicalReview.decisionModal.notesLabel")} placeholder={t("technicalReview.decisionModal.notesPlaceholder")} multiline maxRows={4} size="small" fullWidth value={notes} onChange={(e) => setNotes(e.target.value)} />
              </>
            )}
          </>
        ),
        submit: (
          <Button type="button" variant="contained" disabled={!decision || saving || loading || (decision === "CompleteReview" && blocking > 0)} onClick={() => void decide()} sx={target}>
            {decision === "CompleteReview"
              ? t("technicalReview.toolbar.completeReview")
              : decision === "ReturnForCorrection" ? t("technicalReview.toolbar.return") : t("workspace.chooseDecision")}
          </Button>
        )
      }
    : null;

  const title = returned ? t("technicalReview.windowReturned") : t("technicalReview.windowTitle");

  return (
    <>
      <WorkspaceWindow
        open
        title={title}
        shortTitle={code}
        badges={task && (
          <>
            {returned && revision && <StatusBadge status={revision.revisionStatus} />}
            <StatusBadge status={task.status} label={statusLabel(task.status, t)} />
          </>
        )}
        subtitle={task && [
          code,
          t("workspace.revisionNamed", { number: task.revisionNumber }),
          documentTitle,
          answering && returned
            ? t("technicalReview.returnedBy", { name: task.decisionByUsername ?? task.assignedReviewerFullName, date: task.decisionAt ? formatLabCalendarDate(task.decisionAt) : "" })
            : t(isReviewer ? "technicalReview.reviewerYou" : "technicalReview.reviewer", { name: task.assignedReviewerFullName }),
          open && task.dueDate ? t("workspace.due", { date: formatLabCalendarDate(task.dueDate) }) : ""
        ].filter(Boolean).join(" · ")}
        onClose={onClose}
        dirty={dirty}
        busy={saving}
        closeLabel={t("workspace.close")}
        pdf={(onFullScreen) => (
          <PdfPane
            current={pdfSource(revision, activeFile(revision, "ControlledPdf"))}
            previous={pdfSource(effective, activeFile(effective, "ControlledPdf"))}
            label={revision
              ? t(returned ? "technicalReview.returnedPdf" : open ? "technicalReview.underReview" : "technicalReview.reviewed", { number: revision.revisionNumber })
              : ""}
            wordSource={activeFile(revision, "SourceFile")}
            onFullScreen={onFullScreen}
          />
        )}
        panel={panel}
        panelLabel={panelLabel}
        decision={decisionArea}
        alert={failure ? <ActionErrorAlert failure={failure} onReload={() => { setFailure(null); void load(); }} /> : null}
        note={task && !reviewing && open ? t("technicalReview.onlyReviewer") : undefined}
      />

      <DocumentFormDialog
        open={adding}
        title={t("technicalReview.addModal.title")}
        onClose={() => { setAdding(false); setPage(""); setSection(""); setComment(""); setMandatory(true); setAddFailure(null); }}
        onSubmit={() => void addFinding()}
        submitLabel={t("technicalReview.addModal.submit")}
        submitting={saving}
        submitDisabled={!comment.trim()}
        dirty={!!(comment || page || section)}
        failure={addFailure}
        onReload={() => { setAddFailure(null); void load(); }}
      >
        <Box sx={{ display: "flex", gap: 2 }}>
          <TextField label={t("technicalReview.addModal.pageLabel")} type="number" value={page} onChange={(e) => setPage(e.target.value)} sx={{ width: 120 }} />
          <TextField label={t("technicalReview.addModal.sectionLabel")} placeholder={t("technicalReview.addModal.sectionPlaceholder")} value={section} onChange={(e) => setSection(e.target.value)} fullWidth />
        </Box>
        <TextField label={t("technicalReview.addModal.commentLabel")} placeholder={t("technicalReview.addModal.commentPlaceholder")} multiline minRows={4} required fullWidth value={comment} onChange={(e) => setComment(e.target.value)} />
        <FormControlLabel control={<Checkbox checked={mandatory} onChange={(e) => setMandatory(e.target.checked)} />} label={t("technicalReview.addModal.mandatoryLabel")} />
      </DocumentFormDialog>

      <DocumentFormDialog
        open={!!checking}
        title={checking?.action === "reopen" ? t("technicalReview.reopenModal.title") : t("technicalReview.verifyModal.title")}
        subtitle={checking?.finding.commentText}
        onClose={() => { setChecking(null); setCheckNotes(""); setCheckFailure(null); }}
        onSubmit={() => void check()}
        submitLabel={checking?.action === "reopen" ? t("technicalReview.findings.reopen") : t("technicalReview.verifyModal.submit")}
        submitting={saving}
        submitDisabled={checking?.action === "reopen" && !checkNotes.trim()}
        dirty={!!checkNotes}
        failure={checkFailure}
        onReload={() => { setCheckFailure(null); void load(); }}
      >
        <TextField
          label={checking?.action === "reopen" ? t("technicalReview.reopenModal.label") : t("technicalReview.verifyModal.label")}
          placeholder={checking?.action === "reopen" ? undefined : t("technicalReview.verifyModal.placeholder")}
          multiline
          minRows={3}
          fullWidth
          required={checking?.action === "reopen"}
          value={checkNotes}
          onChange={(e) => setCheckNotes(e.target.value)}
        />
      </DocumentFormDialog>
    </>
  );
}
