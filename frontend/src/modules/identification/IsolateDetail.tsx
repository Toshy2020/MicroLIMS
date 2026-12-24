import { useCallback, useState } from "react";
import { Alert, Button, Chip, Stack } from "@mui/material";
import { PartialOutageBanner, RegisterTable } from "../../components/lab";
import { FloatingDialog } from "../../components/FloatingDialog";
import { SignatureDialog } from "../../components/SignatureDialog";
import { useAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n";
import type { OrganismOption } from "../../hooks/useOrganisms";
import { masterDataOptions } from "../../services/masterDataOptions";
import { identificationService, type AttemptDto, type IdentificationChoice, type IdentificationQueueItem } from "../../services/identificationService";
import { statusTone } from "../../theme/statusTokens";
import { getErrorMessage } from "../../utils/errorMessage";
import { useRetentionRead } from "../retention/useRetentionRead";
import { IdentificationDialog } from "./IdentificationDialog";
import { IdentificationChoiceDialog } from "./IdentificationChoiceDialog";
import { IdentificationManifestations, QaApprovals } from "./IdentificationManifestations";

// Choices that make the attempt the final identity when the Section Head approves them.
const ACCEPTING_CHOICES: IdentificationChoice[] = ["Accept", "GenusOnly", "NotIdentified", "MorphologyOnly"];

export function IsolateDetail({ id, canRecord, queueItem, onClose }: {
  id: number; canRecord: boolean; queueItem?: IdentificationQueueItem; onClose: () => void;
}) {
  const { t } = useTranslation("identification");
  const { username } = useAuth();
  const [page, setPage] = useState(1);
  const [recording, setRecording] = useState(false);
  const [choosing, setChoosing] = useState<AttemptDto>();
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState<string>();
  // A confirmation that replaces a final identity needs the replacement and QA signatures in the same
  // signing step; the server's replacement context tells us so before the dialog opens.
  const [signing, setSigning] = useState<{ attempt: AttemptDto; approve: boolean; replacement: boolean; qa: boolean }>();
  const [proposedReplacement, setProposedReplacement] = useState<AttemptDto>();
  const [sectionHeadUsername, setSectionHeadUsername] = useState("");
  const [comment, setComment] = useState("");
  const [qaReason, setQaReason] = useState("");
  const load = useCallback((signal: AbortSignal) => identificationService.getIsolate(id, page, 25, signal), [id, page]);
  const { result, retry } = useRetentionRead(load);
  const loadOrganisms = useCallback((signal: AbortSignal): Promise<OrganismOption[]> => masterDataOptions.getOrganisms(signal), []);
  const organismsRead = useRetentionRead(loadOrganisms);
  const options = organismsRead.result?.data ?? [];
  const rows = result?.data?.attempts ?? [];
  const isolate = result?.data?.isolate;
  const replacementContext = result?.data?.replacementContext;
  const canEdit = canRecord && isolate?.voidedAtUtc === null;

  async function accept(attempt: AttemptDto) {
    if (!isolate) return;
    if (replacementContext?.signatureRequired) {
      setSectionHeadUsername("");
      setComment("");
      setQaReason("");
      setProposedReplacement(attempt);
      return;
    }
    setAccepting(true);
    setError(undefined);
    try {
      await identificationService.accept(attempt.id, isolate.version);
      retry();
    } catch (failure) {
      setError(getErrorMessage(failure, t("writeError")));
    } finally {
      setAccepting(false);
    }
  }

  return (
    <FloatingDialog open busy={accepting} onClose={onClose} title={isolate?.number ?? t("isolateDetails")} maxWidth="lg">
      <Stack spacing={2}>
        {error && <Alert severity="error">{error}</Alert>}
        {organismsRead.result?.error ? <PartialOutageBanner sources={[t("organismList")]} onRetry={organismsRead.retry} /> : null}
        {canEdit && <Button onClick={() => setRecording(true)}>{t("recordAttempt")}</Button>}
        {result?.error ? (
          <Alert severity="error" action={<Button onClick={retry}>{t("retry")}</Button>}>
            {getErrorMessage(result.error, t("isolateReadError"))}
          </Alert>
        ) : (
          <RegisterTable tableKey="identification.attempts" rows={rows} loading={!result} getRowId={(row) => row.id}
            empty={{ title: t("noAttempts") }}
            columns={[
              { key: "method", label: t("method"), render: (row) => t(`methods.${row.method}`) },
              { key: "reportedName", label: t("attemptFields.reportedName") },
              { key: "organismId", label: t("mappedIdentity"), render: (row) => row.chosenGenus ?? row.genusOnly
                ?? options.find((organism) => organism.id === row.organismId)?.scientificName },
              { key: "confidence", label: t("attemptFields.confidence"), numeric: true },
              { key: "appliedMinConfidence", label: t("appliedThreshold"), numeric: true },
              { key: "status", label: t("attemptStatus"), render: (row) => (
                <Chip label={t(`statuses.${row.status}`)} size="small" sx={(theme) => {
                  const tone = theme.custom.status[statusTone(row.status)];
                  return { backgroundColor: tone.bg, color: tone.text, border: "1px solid", borderColor: tone.border };
                }} />
              ) },
              { key: "analystChoice", label: t("choice"), render: (row) => row.analystChoice && t(`choices.${row.analystChoice}`) },
              { key: "choiceReason", label: t("choiceReason") },
              { key: "chosenByName", label: t("chosenByName") },
              { key: "confirmedAtUtc", label: t("signatureMeaning"), render: (row) => (
                <IdentificationManifestations signatures={row.signatures} />
              ) },
              { key: "finalIdentity", label: t("finalIdentity"), render: (row) => row.id === isolate?.finalAttemptId ? t("currentFinal") : null }
            ]}
            rowActions={(row) => [
              ...(canEdit && row.status === "Proposed"
                ? [{ label: t("acceptAttempt"), onClick: () => void accept(row), disabled: accepting }] : []),
              ...(canEdit && !row.analystChoice && ["Pending", "Proposed", "AwaitingConfirmation"].includes(row.status)
                ? [{ label: t("chooseAttempt"), onClick: () => setChoosing(row) }] : []),
              ...(row.status === "AwaitingConfirmation" && row.id === queueItem?.attemptId && row.analystChoice
                ? [true, false].map((approve) => ({
                  label: t(approve ? "confirmAttempt" : "rejectAttempt"),
                  onClick: () => {
                    setComment("");
                    setQaReason("");
                    const replaces = approve && !!row.analystChoice && ACCEPTING_CHOICES.includes(row.analystChoice)
                      && !!replacementContext?.signatureRequired;
                    setSigning({ attempt: row, approve, replacement: replaces,
                      qa: replaces && !!replacementContext?.qaApprovalRequired });
                  }
                })) : [])
            ]}
          />
        )}
        <QaApprovals approvals={result?.data?.sampleQaApprovals} />
        <Stack direction="row" spacing={1}>
          <Button disabled={page === 1 || !result} onClick={() => setPage(page - 1)}>{t("previous")}</Button>
          <Button disabled={rows.length < 25} onClick={() => setPage(page + 1)}>{t("next")}</Button>
        </Stack>
      </Stack>
      {recording && <IdentificationDialog isolateId={id} onClose={() => setRecording(false)}
        onRecorded={() => { setRecording(false); retry(); }} />}
      {choosing && isolate && <IdentificationChoiceDialog attempt={choosing} isolateVersion={isolate.version} onClose={() => setChoosing(undefined)}
        onChosen={() => { setChoosing(undefined); retry(); }} />}
      {proposedReplacement && isolate && replacementContext && (
        <SignatureDialog open meaningStatement={replacementContext.signatureMeaning} showComment commentRequired
          signerUsername={{ label: t("sectionHeadUsername"), value: sectionHeadUsername, onChange: setSectionHeadUsername,
            hint: t("sectionHeadUsernameHint") }}
          commentLabel={t("replacementReason")} comment={comment} onCommentChange={setComment}
          requireSecondSigner={replacementContext.qaApprovalRequired} secondSignerHint={t("qaSignature")}
          secondSignerReason={{ label: t("qaReason"), value: qaReason, onChange: setQaReason }}
          onCancel={() => setProposedReplacement(undefined)}
          onConfirm={async (password, qa) => {
            await identificationService.accept(proposedReplacement.id, isolate.version, {
              sectionHeadUsername: sectionHeadUsername.trim(), password, reason: comment.trim(),
              sampleVersion: replacementContext.sampleVersion,
              qaApproval: qa ? { qaUsername: qa.username, qaPassword: qa.password, reason: qaReason.trim() } : null
            });
            setProposedReplacement(undefined);
            retry();
          }} />
      )}
      {signing && isolate && queueItem && (
        <SignatureDialog open meaningStatement={queueItem.signatureMeaning} showComment commentRequired
          commentLabel={t("choiceReason")} comment={comment} onCommentChange={setComment}
          requireSecondSigner={signing.qa} secondSignerHint={t("qaSignature")}
          secondSignerReason={{ label: t("qaReason"), value: qaReason, onChange: setQaReason }}
          onCancel={() => setSigning(undefined)}
          onConfirm={async (password, qa) => {
            const reason = comment.trim();
            await identificationService.confirm(signing.attempt.id, isolate.version, {
              approve: signing.approve, password, comment: signing.replacement ? null : reason, attemptVersion: signing.attempt.version,
              replacement: signing.replacement ? {
                sectionHeadUsername: username ?? "", password, reason, sampleVersion: replacementContext?.sampleVersion ?? queueItem.sampleVersion,
                qaApproval: qa ? { qaUsername: qa.username, qaPassword: qa.password, reason: qaReason.trim() } : null
              } : null
            });
            setSigning(undefined);
            retry();
          }} />
      )}
    </FloatingDialog>
  );
}
