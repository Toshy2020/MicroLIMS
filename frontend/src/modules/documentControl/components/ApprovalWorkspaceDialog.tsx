import React, { useState, useEffect, useRef } from "react";
import { Trans } from "react-i18next";
import { useTranslation } from "../../../i18n";
import { getErrorMessage, serverMessage } from "../../../utils/errorMessage";
import { useAuth } from "../../../contexts/AuthContext";
import { Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, CircularProgress, TextField, Typography } from "@mui/material";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { useActionAvailability } from "../../../hooks/useActionAvailability";
import { AvailabilityFailedNotice } from "../../../components/GatedAction";
import { documentApprovalService } from "../services/documentApprovalService";
import { ElectronicSignatureDialog } from "./ElectronicSignatureDialog";
import type {
  ApprovalDossierDto,
  DocumentApprovalDecision,
  DocumentApprovalTaskDto,
  DocumentRevisionDto,
  PeriodicReviewTaskDto
} from "../types/documentControlTypes";
import { ActionErrorAlert } from "./ActionErrorAlert";
import { toActionError } from "../documentActionError";
import { StatusBadge, ToneBadge } from "../../../components/StatusBadge";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { statusLabel } from "../../../theme/statusTokens";
import { DateField } from "../../../components/DateField";
import { formatUtcDateTime, formatLabCalendarDate } from "../../../utils/formatDate";
import { formatRoleName } from "../../../utils/userDisplay";
import { activeFile } from "../record/recordModel";
import { FactList, type Fact } from "./FactList";
import { PdfPane, pdfSource } from "./workspace/PdfPane";
import { WorkspaceWindow } from "./workspace/WorkspaceWindow";
import { DecisionChoices, type Choice } from "./workspace/DecisionChoices";
import { ChangeItemList, ImpactSummary } from "./workspace/RevisionEvidence";

interface ApprovalWorkspaceDialogProps {
  open: boolean;
  onClose: () => void;
  approvalTaskId: number;
  currentUserId: number;
  onDecisionExecuted: (updatedTask: DocumentApprovalTaskDto) => void;
  // The periodic review that recommended the obsolescence, when this task decides one.
  recommendation?: PeriodicReviewTaskDto | null;
  // The revision in use, to read beside the one awaiting approval.
  effective?: DocumentRevisionDto | null;
}

const target = { minHeight: { xs: 44, sm: 36 } } as const;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Accordion defaultExpanded variant="outlined" disableGutters>
      <AccordionSummary expandIcon={<ExpandMoreIcon />}>
        <Typography component="span" variant="subtitle2" sx={{ fontWeight: 700 }}>{title}</Typography>
      </AccordionSummary>
      <AccordionDetails>{children}</AccordionDetails>
    </Accordion>
  );
}

// satisfied undefined: the server did not say, so it is never shown as fulfilled.
function Checks({ lines }: { lines: { title: string; satisfied: boolean | undefined }[] }) {
  const { t } = useTranslation("documentControl");
  return (
    <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0 }}>
      {lines.map((line) => (
        <Box component="li" key={line.title} sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1, py: 0.75, borderBottom: 1, borderColor: "divider" }}>
          <Typography variant="body2">{line.title}</Typography>
          <ToneBadge
            tone={line.satisfied === undefined ? "inconclusive" : line.satisfied ? "notDetected" : "detected"}
            label={line.satisfied === undefined
              ? t("approval.readiness.unchecked")
              : line.satisfied ? t("approval.readiness.verified") : t("approval.readiness.failed")}
          />
        </Box>
      ))}
    </Box>
  );
}

// One window per task: nothing typed, chosen or loaded for one task is ever carried to another.
export const ApprovalWorkspaceDialog: React.FC<ApprovalWorkspaceDialogProps> = (props) => (
  <ApprovalWorkspace key={props.approvalTaskId} {...props} />
);

const ApprovalWorkspace: React.FC<ApprovalWorkspaceDialogProps> = ({
  open,
  onClose,
  approvalTaskId,
  currentUserId,
  onDecisionExecuted,
  recommendation,
  effective
}) => {
  const { t } = useTranslation("documentControl");
  // The server signs as the authenticated user (DocumentApprovalController -> SignAsync(userId)), so the
  // signature dialog names that user, never the task's assigned approver.
  const actor = useAuth();
  const [dossier, setDossier] = useState<ApprovalDossierDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // The newest load failed: what is on screen may be out of date, so nothing is decided on it.
  const [loadFailed, setLoadFailed] = useState(false);
  // Why the signature window was closed under the signer.
  const [signatureClosed, setSignatureClosed] = useState(false);

  // Decision state
  const [decisionMode, setDecisionMode] = useState<DocumentApprovalDecision | null>(null);
  const [decisionNotes, setDecisionNotes] = useState("");
  const [effectiveDateOverride, setEffectiveDateOverride] = useState("");
  // A date the approver typed is theirs: a reload does not put the task's date back over it.
  const dateTyped = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [showSignatureDialog, setShowSignatureDialog] = useState(false);
  // The task was saved by someone else after this window loaded it (409).
  const [conflict, setConflict] = useState(false);

  // The server's answer about approving this revision (and why not), once the dossier says which revision it is.
  const availability = useActionAvailability("document-revision", open ? (dossier?.revision.id ?? null) : null);
  const refreshAvailability = availability.refresh;

  useEffect(() => {
    if (open && approvalTaskId) {
      dateTyped.current = false;
      loadDossier();
      setDecisionMode(null);
      setDecisionNotes("");
      setEffectiveDateOverride("");
      setShowSignatureDialog(false);
    }
  }, [open, approvalTaskId]);

  // Only the answer to the newest load is shown.
  const loadRef = useRef(0);
  const loadDossier = async () => {
    const load = ++loadRef.current;
    try {
      setLoading(true);
      setError(null);
      setLoadFailed(false);
      setConflict(false);
      const data = await documentApprovalService.getApprovalDossier(approvalTaskId);
      if (load !== loadRef.current) return;
      setDossier(data);
      if (data.task.targetEffectiveDate && !dateTyped.current) {
        setEffectiveDateOverride(data.task.targetEffectiveDate.split("T")[0]);
      }
    } catch (err: unknown) {
      if (load === loadRef.current) {
        setLoadFailed(true);
        setError(serverMessage(err) ?? getErrorMessage(err, t("approval.loadError")));
      }
    } finally {
      if (load === loadRef.current) setLoading(false);
    }
  };

  const isObsolescence = dossier?.task.purpose === "Obsolescence";
  const needsReason = decisionMode === "ReturnForCorrection" || decisionMode === "Decline" || decisionMode === "KeepInUse";

  const handleExecuteDecision = async () => {
    if (!decisionMode) return;

    if (needsReason && decisionNotes.trim().length < 10) {
      setError(t("approval.mandatoryReasonError"));
      return;
    }

    if (decisionMode === "Approve") {
      setSignatureClosed(false);
      setShowSignatureDialog(true);
      return;
    }

    try {
      setSubmitting(true);
      setError(null);
      const updated = await documentApprovalService.executeApprovalDecision(
        approvalTaskId,
        {
          decision: decisionMode,
          decisionNotes: decisionNotes.trim() || undefined,
          effectiveDate: !isObsolescence && effectiveDateOverride
            ? new Date(effectiveDateOverride).toISOString()
            : undefined
        },
        dossier?.task.version
      );

      onDecisionExecuted(updated);
      onClose();
    } catch (err: unknown) {
      refreshAvailability();
      setConflict(toActionError(err, "").conflict);
      setError(serverMessage(err) ?? getErrorMessage(err, t("approval.executeError")));
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmSignature = async (password: string) => {
    let updated: DocumentApprovalTaskDto;
    try {
      updated = await documentApprovalService.signApproval(
        approvalTaskId,
        {
          password,
          decisionNotes: decisionNotes.trim() || undefined,
          effectiveDate: !isObsolescence && effectiveDateOverride
            ? new Date(effectiveDateOverride).toISOString()
            : undefined
        },
        dossier?.task.version
      );
    } catch (err) {
      refreshAvailability();
      throw err;
    }

    onDecisionExecuted(updated);
    onClose();
  };

  // What may be decided now: a whole, current answer about a pending task.
  const current = !loading && !loadFailed && dossier?.task.status === "Pending";
  const approveEntry = availability.get("document.approve");
  // Approving needs the server's yes: not while it is loading, and not when it could not be asked.
  const approvable = approveEntry?.allowed === true;
  // The signature window keeps a refusal on screen, but signs nothing once approving is no longer open.
  const canSign = current && approvable;

  if (!open) return null;

  const revision = dossier?.revision;
  const master = dossier?.master;
  const task = dossier?.task;
  const readiness = dossier?.readiness;
  const pending = task?.status === "Pending";
  const actorId = actor.userId ?? currentUserId;

  const approveRefused = approveEntry !== null && !approveEntry.allowed;
  const unsendable = !decisionMode || submitting || (decisionMode === "Approve" && !approvable)
    || (needsReason && decisionNotes.trim().length < 10);
  const choices: Choice<DocumentApprovalDecision>[] = isObsolescence
    ? [
        { value: "Approve", label: t("approval.decision.approveObsolescence"), refused: approveRefused, refusal: approveEntry?.reason },
        { value: "KeepInUse", label: t("approval.decision.keepInUse") }
      ]
    : [
        { value: "Approve", label: t("approval.decision.approveRevision"), refused: approveRefused, refusal: approveEntry?.reason },
        { value: "ReturnForCorrection", label: t("approval.decision.returnForCorrection") },
        { value: "Decline", label: t("approval.decision.declineCancel") }
      ];

  const reasonLabel = decisionMode === "KeepInUse"
    ? t("approval.decision.keepInUseReasonLabel")
    : decisionMode === "Decline" ? t("approval.decision.declineReasonLabel") : t("approval.decision.returnReasonLabel");

  const fields = (
    <>
      <DecisionChoices<DocumentApprovalDecision>
        label={t("workspace.decision")}
        choices={choices}
        value={decisionMode}
        onChange={setDecisionMode}
        disabled={submitting}
      />
      <AvailabilityFailedNotice availability={availability} />
      {decisionMode === "Approve" && revision && (
        <>
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
            {!isObsolescence && (
              <DateField
                label={t("approval.decision.effectiveDateLabel")}
                value={effectiveDateOverride}
                onChange={(v) => {
                  dateTyped.current = true;
                  setEffectiveDateOverride(v);
                }}
                size="small"
                sx={{ width: { xs: "100%", sm: 190 } }}
              />
            )}
            <TextField
              label={t("approval.decision.approvalNotesLabel")}
              multiline
              maxRows={3}
              size="small"
              value={decisionNotes}
              onChange={(e) => setDecisionNotes(e.target.value)}
              placeholder={t("approval.decision.approvalNotesPlaceholder")}
              sx={{ flex: 1, minWidth: 220 }}
            />
          </Box>
          <Typography variant="caption" sx={{ color: "text.secondary" }}>
            {isObsolescence
              ? t("approval.decision.obsoletingNote")
              : effectiveDateOverride && effectiveDateOverride > new Date().toISOString().slice(0, 10)
                // Calendar days in UTC, as the server compares them.
                ? t("approval.decision.futureEffectiveNote", { date: formatLabCalendarDate(effectiveDateOverride) })
                : t("approval.decision.immediateEffectiveNote")}
          </Typography>
        </>
      )}
      {needsReason && revision && (
        <>
          <Typography variant="body2">
            {decisionMode === "KeepInUse"
              ? t("approval.decision.keepInUseBody", { rev: revision.revisionNumber })
              : (
                <Trans
                  i18nKey={decisionMode === "Decline" ? "approval.decision.declineBody" : "approval.decision.returnBody"}
                  ns="documentControl"
                  components={{ strong: <strong /> }}
                />
              )}
          </Typography>
          <TextField
            label={reasonLabel}
            multiline
            maxRows={4}
            required
            size="small"
            fullWidth
            value={decisionNotes}
            onChange={(e) => setDecisionNotes(e.target.value)}
            helperText={t("approval.decision.charsRequired", { count: decisionNotes.trim().length })}
            error={decisionNotes.length > 0 && decisionNotes.trim().length < 10}
          />
        </>
      )}
    </>
  );

  const submit = (
    <Button
      type="button"
      variant="contained"
      color={decisionMode === "Decline" ? "error" : "primary"}
      onClick={() => void handleExecuteDecision()}
      disabled={unsendable}
      sx={target}
    >
      {submitting
        ? t("approval.decision.processing")
        : decisionMode === "Approve" ? t("approval.decision.signAndApprove")
          : decisionMode === "KeepInUse" ? t("approval.decision.keepInUse")
            : decisionMode === "Decline" ? t("approval.decision.confirmDecline")
              : decisionMode === "ReturnForCorrection" ? t("approval.decision.confirmReturn")
                : t("workspace.chooseDecision")}
    </Button>
  );

  const signature = dossier?.activeSignature;
  const sodBroken = readiness && !readiness.isSegregationOfDutiesSatisfied;

  const revisionFacts: Fact[] = revision && master
    ? [
        { label: t("approval.dossier.codeAndTitle"), value: `${master.companyDocumentCode} · ${master.title}` },
        { label: t("approval.dossier.revSeqNumber"), value: t("approval.dossier.revSeqValue", { rev: revision.revisionNumber, seq: revision.revisionSequence }) },
        { label: t("approval.dossier.classification"), value: t(`revisionType.${revision.revisionType}`, { defaultValue: revision.revisionType }) },
        { label: t("approval.dossier.reasonForRevision"), value: revision.reasonForRevision },
        ...(revision.changeReference ? [{ label: t("approval.dossier.changeReference"), value: revision.changeReference }] : [])
      ]
    : [];

  const notices = (
    <>
      {signatureClosed && <Alert severity="warning">{t("approval.signatureClosed")}</Alert>}
      {error && !loadFailed && <ActionErrorAlert failure={{ message: error, conflict }} onReload={() => void loadDossier()} />}
    </>
  );

  const panel = loading ? (
    <Box role="status" sx={{ textAlign: "center", py: 4 }}>
      <CircularProgress size={32} aria-hidden="true" />
      <Typography variant="body2">{t("workspace.loading")}</Typography>
    </Box>
  ) : loadFailed || !dossier || !revision || !master || !task || !readiness ? (
    <>
      {signatureClosed && <Alert severity="warning">{t("approval.signatureClosed")}</Alert>}
      <LoadErrorAlert message={error ?? t("approval.loadError")} onRetry={() => void loadDossier()} />
    </>
  ) : (
    <>
      {notices}

      {signature ? (
        <Alert severity="success">
          <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>{t("approval.signedBannerTitle")}</Typography>
          <Typography variant="caption" sx={{ display: "block" }}>
            <Trans
              i18nKey="approval.signedBannerDetails"
              ns="documentControl"
              values={{
                name: signature.userFullNameSnapshot,
                username: signature.usernameSnapshot,
                role: signature.roleNameSnapshot ?? formatRoleName(signature.roleSnapshot),
                meaning: signature.meaningText,
                timestamp: formatUtcDateTime(signature.signedAt)
              }}
              components={{ strong: <strong /> }}
            />
          </Typography>
        </Alert>
      ) : isObsolescence ? (
        <Alert severity="warning">
          <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>{t("approval.obsolescenceTitle")}</Typography>
          <Typography variant="body2">{t("approval.obsolescenceBody", { rev: revision.revisionNumber })}</Typography>
        </Alert>
      ) : (
        <Alert severity="info">
          <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>{t("approval.signatureNoticeTitle")}</Typography>
          <Typography variant="body2">{t("approval.signatureNoticeBody")}</Typography>
        </Alert>
      )}

      {sodBroken && (
        <Alert severity="error">
          <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>{t("approval.sodTitle")}</Typography>
          <Typography variant="caption">{isObsolescence ? t("approval.sodBodyObsolescence") : t("approval.sodBody")}</Typography>
        </Alert>
      )}
      {!readiness.isReady && readiness.validationErrors.length > 0 && (
        <Alert severity="error">
          <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>{t("approval.readiness.blockedTitle")}</Typography>
          <Box component="ul" sx={{ pl: 2, m: 0 }}>
            {readiness.validationErrors.map((message) => <li key={message}><Typography variant="caption">{message}</Typography></li>)}
          </Box>
        </Alert>
      )}

      {isObsolescence ? (
        <>
          <Section title={t("approval.sodSectionTitle")}>
            <Checks lines={[
              { title: t("approval.sodLines.notAuthor"), satisfied: readiness.isNotAuthor },
              { title: t("approval.sodLines.notTechnicalReviewer"), satisfied: readiness.isNotTechnicalReviewer },
              { title: t("approval.sodLines.notRecommender", { name: task.assignedByFullName }), satisfied: readiness.isNotRecommender }
            ]} />
          </Section>
          <Section title={t("approval.recommendedTitle")}>
            {recommendation && recommendation.completedByUserId === task.assignedByUserId ? (
              <FactList facts={[
                { label: t("approval.recommendedFacts.outcome"), value: t("approval.recommendedFacts.recommended") },
                { label: t("approval.recommendedFacts.by"), value: recommendation.completedByFullName },
                { label: t("approval.recommendedFacts.completed"), value: recommendation.completedAt ? formatUtcDateTime(recommendation.completedAt) : t("common.na") },
                { label: t("approval.recommendedFacts.summary"), value: recommendation.reviewSummary }
              ]} />
            ) : (
              <>
                <Alert severity="warning" sx={{ mb: 1 }}>{t("approval.recommendedUnavailable")}</Alert>
                <FactList facts={[{ label: t("approval.recommendedFacts.by"), value: task.assignedByFullName }]} />
              </>
            )}
          </Section>
          <Section title={t("approval.documentTitle")}>
            <FactList facts={[{ label: t("periodicReview.meta.microLimsId"), value: master.microLimsDocumentId }, ...revisionFacts]} />
          </Section>
        </>
      ) : (
        <>
          <Section title={t("approval.readiness.checklistTitle")}>
            <Checks lines={[
              { title: t("approval.readiness.checks.pdfAttached"), satisfied: readiness.hasActiveControlledPdf },
              { title: t("approval.readiness.checks.reviewCompleted"), satisfied: readiness.isTechnicalReviewCompleted },
              { title: t("approval.readiness.checks.findingsResolved"), satisfied: readiness.areMandatoryFindingsResolved },
              { title: t("approval.readiness.checks.impactCompleted"), satisfied: readiness.isImpactAssessmentCompleted },
              { title: t("approval.readiness.checks.changeItemsAddressed"), satisfied: readiness.areChangeItemsAddressed },
              { title: t("approval.readiness.checks.sodVerified"), satisfied: readiness.isSegregationOfDutiesSatisfied }
            ]} />
          </Section>
          <Section title={t("approval.dossier.metadataTitle")}>
            <FactList facts={revisionFacts} />
          </Section>
          <Section title={t("approval.dossier.sectionChangesTitle", { count: dossier.changeItems.length })}>
            <ChangeItemList items={dossier.changeItems} />
          </Section>
          <Section title={t("approval.dossier.impactTitle")}>
            <ImpactSummary assessment={dossier.impactAssessment} />
          </Section>
          <Section title={t("approval.dossier.reviewHistoryTitle")}>
            {dossier.reviewHistory.map((round) => (
              <Box key={round.id} sx={{ mb: 1 }}>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  {t("approval.dossier.reviewerLine", { name: round.assignedReviewerFullName, username: round.assignedReviewerUsername })}
                </Typography>
                <Typography variant="caption" sx={{ display: "block", color: "text.secondary" }}>
                  {t("approval.dossier.decisionLine", {
                    decision: round.decision === "CompleteReview"
                      ? statusLabel("Completed", t)
                      : round.decision === "ReturnForCorrection" ? statusLabel("ReturnedForCorrection", t) : round.decision ?? statusLabel(round.status, t),
                    date: round.decisionAt ? formatUtcDateTime(round.decisionAt) : t("common.na")
                  })}
                </Typography>
                <Typography variant="caption" sx={{ display: "block", color: "text.secondary" }}>
                  {t("approval.dossier.findingsSummary", { total: round.totalFindingsCount, openMandatory: round.openMandatoryFindingsCount })}
                </Typography>
                {round.reviewNotes && <Typography variant="caption" sx={{ display: "block" }}>{t("approval.dossier.notesLine", { notes: round.reviewNotes })}</Typography>}
              </Box>
            ))}
          </Section>
        </>
      )}

      {signature && (
        <Section title={t("approval.dossier.signatureRecordTitle")}>
          <FactList facts={[
            { label: t("approval.dossier.signerName"), value: signature.userFullNameSnapshot },
            { label: t("approval.dossier.username"), value: signature.usernameSnapshot },
            { label: t("approval.dossier.signerRole"), value: signature.roleNameSnapshot ?? formatRoleName(signature.roleSnapshot) },
            { label: t("approval.dossier.meaningOfSignature"), value: signature.meaningText },
            { label: t("approval.dossier.signedTimestamp"), value: formatUtcDateTime(signature.signedAt) },
            ...(signature.ipAddress ? [{ label: t("approval.dossier.signerIp"), value: signature.ipAddress }] : []),
            ...(signature.comment ? [{ label: t("approval.dossier.signatureNote"), value: signature.comment }] : [])
          ]} />
        </Section>
      )}
    </>
  );

  return (
    <>
      <WorkspaceWindow
        open={open}
        title={master && revision
          ? t(isObsolescence ? "approval.titleObsolescence" : "approval.title", { code: master.companyDocumentCode, rev: revision.revisionNumber })
          : t("approval.titleLoading")}
        shortTitle={master?.companyDocumentCode ?? ""}
        badges={task && readiness && (
          <>
            <StatusBadge status={task.status === "Pending" ? "AwaitingApproval" : task.status} />
            {isObsolescence
              ? revision?.revisionStatus && <StatusBadge status={revision.revisionStatus} label={t("detail.header.badge", { number: revision.revisionNumber, status: statusLabel(revision.revisionStatus, t).toLowerCase() })} />
              : pending && <ToneBadge tone={readiness.isReady ? "notDetected" : "inconclusive"} label={readiness.isReady ? t("approval.readiness.readyTitle") : t("approval.readiness.blockedTitle")} />}
          </>
        )}
        subtitle={task && master && [
          master.title,
          t(task.assignedApproverUserId === actorId ? "approval.approverYou" : "approval.approver", { name: task.assignedApproverFullName }),
          pending && task.dueDate ? t("workspace.due", { date: formatLabCalendarDate(task.dueDate) }) : ""
        ].filter(Boolean).join(" · ")}
        onClose={onClose}
        dirty={!!decisionNotes.trim() || dateTyped.current}
        busy={submitting}
        closeLabel={t("approval.decision.close")}
        pdf={(onFullScreen) => (
          <PdfPane
            current={pdfSource(revision, dossier?.controlledPdf)}
            previous={isObsolescence ? null : pdfSource(effective, activeFile(effective, "ControlledPdf"))}
            label={revision
              ? t(isObsolescence ? "approval.inUsePdf" : pending ? "approval.awaitingPdf" : "approval.decidedPdf", { number: revision.revisionNumber })
              : ""}
            wordSource={isObsolescence ? null : activeFile(revision, "SourceFile")}
            onFullScreen={onFullScreen}
          />
        )}
        panel={panel}
        panelLabel={t("approval.details")}
        decision={current && pending ? { fields, submit } : null}
        alert={signatureClosed || (error && !loadFailed) ? notices : null}
      />

      {dossier && (
        <ElectronicSignatureDialog
          open={showSignatureDialog}
          blockedReason={canSign ? undefined : t("approval.signBlocked")}
          onClose={() => setShowSignatureDialog(false)}
          onConfirm={handleConfirmSignature}
          onReload={() => {
            setShowSignatureDialog(false);
            setSignatureClosed(true);
            refreshAvailability();
            void loadDossier();
          }}
          meaningKey={isObsolescence ? "ObsolescenceApproved" : "Approved:DocumentRevision"}
          stepName={isObsolescence ? t("signatureDialog.stepNameObsolescence") : undefined}
          documentCode={dossier.master.companyDocumentCode}
          documentTitle={dossier.master.title}
          revisionNumber={dossier.revision.revisionNumber}
          assignedApprover={dossier.task.assignedApproverUserId === (actor.userId ?? currentUserId) ? undefined : {
            fullName: dossier.task.assignedApproverFullName,
            username: dossier.task.assignedApproverUsername
          }}
        />
      )}
    </>
  );
};
