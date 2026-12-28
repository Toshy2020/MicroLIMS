import { useCallback, useState } from "react";
import { Alert, Button, Skeleton, Stack, Typography } from "@mui/material";
import { isAxiosError } from "axios";
import { PartialOutageBanner, RecordHeader } from "../../components/lab";
import { FloatingDialog } from "../../components/FloatingDialog";
import { SignatureDialog, type SignatureDetails } from "../../components/SignatureDialog";
import { StatusBadge } from "../../components/StatusBadge";
import { useAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n";
import type { OrganismOption } from "../../hooks/useOrganisms";
import { masterDataOptions } from "../../services/masterDataOptions";
import { identificationService, type AttemptDto, type IdentificationChoice, type IdentificationQueueItem } from "../../services/identificationService";
import { getErrorMessage, hasServerCode } from "../../utils/errorMessage";
import { formatUtcDateTime } from "../../utils/formatDate";
import { useRetentionRead } from "../retention/useRetentionRead";
import { AttemptCard } from "./AttemptCard";
import { FactList } from "./FactList";
import { Freshness } from "./Freshness";
import { IdentificationDialog } from "./IdentificationDialog";
import { IdentificationChoiceDialog } from "./IdentificationChoiceDialog";
import { QaApprovals } from "./IdentificationManifestations";
import { useKeptRead } from "./useKeptRead";
import { SentForSignatureAlert, SignatureRequestNotice } from "../signatureRequests/SignatureRequestNotice";
import type { RequiredSigner } from "../../services/signatureRequestService";

const REPLACEMENT_REQUIRED = "Identification.ReplacementSignatureRequired";

// Choices that make the attempt the final identity when the Section Head approves them.
const ACCEPTING_CHOICES: IdentificationChoice[] = ["Accept", "GenusOnly", "NotIdentified", "MorphologyOnly"];

export function IsolateDetail({ id, canRecord, queueItem, onClose }: {
  id: number; canRecord: boolean; queueItem?: IdentificationQueueItem; onClose: () => void;
}) {
  const { t } = useTranslation(["identification", "signatureRequests"]);
  const { username } = useAuth();
  const [page, setPage] = useState(1);
  const [recording, setRecording] = useState(false);
  const [choosing, setChoosing] = useState<{ attempt: AttemptDto; propose: boolean }>();
  const [accepting, setAccepting] = useState(false);
  // Windows keep the attempt they were opened on; its facts and versions come from the latest read.
  const [error, setError] = useState<{ message: string; conflict: boolean }>();
  const [signing, setSigning] = useState<{ attempt: AttemptDto; approve: boolean }>();
  const [sectionHeadUsername, setSectionHeadUsername] = useState("");
  const [comment, setComment] = useState("");
  const [waitingRequest, setWaitingRequest] = useState<{
    requestId: number;
    requiredSigner: RequiredSigner;
    deliveryWarning: string | null;
  } | null>(null);
  const load = useCallback((signal: AbortSignal) => identificationService.getIsolate(id, page, 25, signal), [id, page]);
  const read = useKeptRead(load);
  const loadOrganisms = useCallback((signal: AbortSignal): Promise<OrganismOption[]> => masterDataOptions.getOrganisms(signal), []);
  const organismsRead = useRetentionRead(loadOrganisms);
  const options = organismsRead.result?.data ?? [];
  const rows = read.data?.attempts ?? [];
  const isolate = read.data?.isolate;
  const replacementContext = read.data?.replacementContext;
  const canEdit = canRecord && isolate?.voidedAtUtc === null;

  // Reads the record again behind whatever is open. Nothing typed is dropped and nothing is sent again.
  function reload() {
    setError(undefined);
    read.retry();
  }

  const latest = (attempt: AttemptDto) => rows.find((row) => row.id === attempt.id) ?? attempt;
  const isolateVoided = !!isolate?.voidedAtUtc;
  // Why an open window cannot sign or save now; undefined when it can.
  const blocked = (stillOpen: boolean, message: string) => read.error ? t("notRefreshed")
    : read.loading ? t("refreshing") : stillOpen && !isolateVoided ? undefined : message;

  // Offered for a first identity only; with a final identity the analyst proposes and a Section Head signs.
  async function accept(attempt: AttemptDto) {
    if (!isolate) return;
    setAccepting(true);
    setError(undefined);
    try {
      await identificationService.accept(attempt.id, isolate.version);
      read.retry();
    } catch (failure) {
      setError({ message: getErrorMessage(failure, t("writeError")),
        conflict: isAxiosError(failure) && failure.response?.status === 409 });
    } finally {
      setAccepting(false);
    }
  }

  // The mapped organism comes from the server; the list is the fallback, and a missing name says so.
  const organismName = (attempt: AttemptDto) => attempt.organismName
    ?? options.find((organism) => organism.id === attempt.organismId)?.scientificName
    ?? (attempt.organismId === null ? undefined : t("organismUnavailable"));
  const identityOf = (attempt: AttemptDto) => attempt.chosenGenus ?? attempt.genusOnly ?? organismName(attempt) ?? "—";
  const currentIdentity = () => isolate?.finalIdentity?.organismOrGenus
    ?? (isolate?.finalIdentity?.choice ? t(`choices.${isolate.finalIdentity.choice}`) : "—");

  function signatureDetails(attempt: AttemptDto, decision: "Confirm" | "Reject" | "Replace"): SignatureDetails {
    return {
      facts: [
        { label: t("isolate"), value: isolate?.number ?? "—" },
        { label: t("decision"), value: t(`decisions.${decision}`) },
        { label: t("organismOrGenus"), value: identityOf(attempt) },
        { label: t("choice"), value: attempt.analystChoice ? t(`choices.${attempt.analystChoice}`) : t("noChoice") },
        ...(decision === "Confirm" && (attempt.analystChoice === "Repeat" || attempt.analystChoice === "OtherMethod")
          ? [{ label: t("finalIdentity"), value: t("notChanged") }] : []),
        ...(decision === "Replace" ? [
          { label: t("currentIdentity"), value: currentIdentity() },
          { label: t("newIdentity"), value: attempt.identityText ?? identityOf(attempt) }
        ] : [])
      ]
    };
  }

  const usernameField = { label: t("sectionHeadUsername"), value: sectionHeadUsername, onChange: setSectionHeadUsername,
    hint: t("sectionHeadUsernameHint") };
  // As the server refuses it: while a replacement waits for QA its attempt takes no decision, and no attempt of
  // the isolate can be accepted.
  const waitingReplacements = (read.data?.waitingRequests ?? []).filter((r) => r.kind === "IdentificationReplacement");
  const waitingBlock = (attempt: AttemptDto, approve: boolean) => {
    if (waitingReplacements.some((r) => r.entityId == null || r.entityId === attempt.id)) return t("replacementWaitingBlocked");
    return approve && waitingReplacements.length > 0 && !!attempt.analystChoice && ACCEPTING_CHOICES.includes(attempt.analystChoice)
      ? t("replacementWaitingAcceptBlocked") : undefined;
  };
  const signingAttempt = signing && latest(signing.attempt);
  // Confirming an accepting choice on an isolate that already has another final identity replaces it, before the
  // section review too: the signer signs the replace statement. A decided record also needs the replacement
  // signature data (and, for an ERP sample, QA), which the server's replacement context says.
  const replaces = !!signing?.approve && !!signingAttempt?.analystChoice
    && ACCEPTING_CHOICES.includes(signingAttempt.analystChoice)
    && !!isolate && isolate.finalAttemptId !== null && isolate.finalAttemptId !== signingAttempt.id;
  const sectionHeadSigns = replaces && !!replacementContext?.signatureRequired;
  const signingDecision = replaces ? "Replace" : signing?.approve ? "Confirm" : "Reject";
  const choosingAttempt = choosing && latest(choosing.attempt);
  const retryRead = read.error ? { label: t("retry"), onClick: read.retry } : undefined;
  const final = isolate?.finalIdentity;
  const finalRow = rows.find((row) => row.id === isolate?.finalAttemptId);

  return (
    <FloatingDialog open busy={accepting} onClose={onClose} title={isolate ? t("isolateNamed", { number: isolate.number }) : t("isolateDetails")} maxWidth="lg">
      <Stack spacing={2}>
        {error && (
          <Alert severity="error" action={error.conflict ? <Button color="inherit" onClick={reload}>{t("reload")}</Button> : undefined}>
            {error.message}
          </Alert>
        )}
        {waitingRequest && (
          <SentForSignatureAlert
            requestId={waitingRequest.requestId}
            requiredSigner={waitingRequest.requiredSigner}
            deliveryWarning={waitingRequest.deliveryWarning}
            onClose={() => setWaitingRequest(null)}
          />
        )}
        <SignatureRequestNotice requests={read.data?.waitingRequests} />
        {organismsRead.result?.error ? <PartialOutageBanner sources={[t("organismList")]} onRetry={organismsRead.retry} /> : null}
        <Freshness read={read} />
        {read.error && !isolate ? (
          <Alert severity="error" action={<Button onClick={read.retry}>{t("retry")}</Button>}>
            {getErrorMessage(read.error, t("isolateReadError"))}
          </Alert>
        ) : null}
        {!isolate && !read.error && <Skeleton variant="rectangular" height={160} role="status" aria-label={t("isolateDetails")} />}
        {isolate && (
          <>
            <RecordHeader headingLevel="span" kind={t("isolate")} identifier={isolate.number}
              badges={isolate.voidedAtUtc ? [<StatusBadge key="voided" status="VoidedIsolate" label={t("voided")} />] : []} />
            <FactList facts={[
              { label: t("medium"), value: isolate.medium },
              { label: t("plateRef"), value: isolate.plateRef },
              { label: t("colonyDescription"), value: isolate.colonyDescription },
              { label: t("pickedBy"), value: isolate.pickedByName },
              { label: t("pickedAt"), value: formatUtcDateTime(isolate.pickedAtUtc) },
              { label: t("finalIdentity"), value: isolate.finalAttemptId === null ? t("noFinalIdentity")
                : final?.organismOrGenus ?? (final?.choice ? t(`choices.${final.choice}`) : finalRow ? identityOf(finalRow) : "—") },
              { label: t("voidReason"), value: isolate.voidReason }
            ]} />
          </>
        )}
        {canEdit && <Button disabled={!read.fresh} onClick={() => setRecording(true)}>{t("recordAttempt")}</Button>}
        {read.data && !rows.length && <Typography color="text.secondary">{t("noAttempts")}</Typography>}
        {/* Newest first within the page the server returned. */}
        {[...rows].reverse().map((row) => (
          <AttemptCard key={row.id} attempt={row} isFinal={row.id === isolate?.finalAttemptId}
            mappedIdentity={identityOf(row)}
            actions={(headingId) => (
              <>
                {canEdit && row.status === "Proposed" && isolate.finalAttemptId === null && (
                  <Button variant="outlined" aria-describedby={headingId} disabled={accepting || !read.fresh}
                    onClick={() => void accept(row)}>{t("acceptAttempt")}</Button>
                )}
                {canEdit && row.status === "Proposed" && !row.analystChoice && isolate.finalAttemptId !== null
                  && (row.organismId !== null || !!row.genusOnly) && (
                  <Button variant="outlined" aria-describedby={headingId} disabled={!read.fresh}
                    onClick={() => setChoosing({ attempt: row, propose: true })}>{t("proposeIdentity")}</Button>
                )}
                {canEdit && !row.analystChoice && ["Pending", "Proposed", "AwaitingConfirmation"].includes(row.status) && (
                  <Button variant="outlined" aria-describedby={headingId} disabled={!read.fresh}
                    onClick={() => setChoosing({ attempt: row, propose: false })}>{t("chooseAttempt")}</Button>
                )}
                {row.status === "AwaitingConfirmation" && row.id === queueItem?.attemptId && row.analystChoice && (() => {
                  const waitingReason = waitingBlock(row, false) ?? waitingBlock(row, true);
                  return (
                    <>
                      {[true, false].map((approve) => (
                        <Button key={String(approve)} variant={approve ? "contained" : "outlined"} color={approve ? "primary" : "error"}
                          aria-describedby={headingId} disabled={!read.fresh || !!waitingBlock(row, approve)}
                          onClick={() => {
                            setComment("");
                            setSectionHeadUsername("");
                            setSigning({ attempt: row, approve });
                          }}>{t(approve ? "confirmAttempt" : "rejectAttempt")}</Button>
                      ))}
                      {waitingReason && (
                        <Typography variant="caption" role="status" sx={{ color: "text.secondary" }}>
                          {waitingReason}
                        </Typography>
                      )}
                    </>
                  );
                })()}
              </>
            )} />
        ))}
        <QaApprovals approvals={read.data?.sampleQaApprovals} />
        {(page > 1 || rows.length >= 25) && (
          <Stack direction="row" spacing={1}>
            <Button disabled={page === 1 || read.loading} onClick={() => setPage(page - 1)}>{t("previous")}</Button>
            <Button disabled={rows.length < 25 || read.loading} onClick={() => setPage(page + 1)}>{t("next")}</Button>
          </Stack>
        )}
      </Stack>
      {recording && isolate && <IdentificationDialog isolateId={id} isolateNumber={isolate.number} onClose={() => setRecording(false)}
        onRecorded={() => { setRecording(false); read.retry(); }} />}
      {choosing && choosingAttempt && isolate && <IdentificationChoiceDialog attempt={choosingAttempt}
        propose={choosing.propose} isolateNumber={isolate.number} isolateVersion={isolate.version}
        replacing={isolate.finalAttemptId === null ? undefined : {
          current: currentIdentity(), proposed: choosingAttempt.identityText ?? identityOf(choosingAttempt)
        }}
        onClose={() => setChoosing(undefined)} onReload={reload} onRetry={retryRead?.onClick}
        blockedReason={blocked(!choosingAttempt.analystChoice
          && ["Pending", "Proposed", "AwaitingConfirmation"].includes(choosingAttempt.status), t("noLongerRecordable"))}
        onChosen={() => { setChoosing(undefined); read.retry(); }} />}
      {signing && signingAttempt && isolate && queueItem && (
        <SignatureDialog open
          meaningStatement={replaces ? replacementContext?.signatureMeaning ?? ""
            : signing.approve ? queueItem.signatureMeaning : queueItem.rejectSignatureMeaning}
          showComment commentRequired commentFieldRequired askBeforeDiscard onReload={reload}
          reloadCodes={[REPLACEMENT_REQUIRED, "SignatureRequest.MeaningChanged"]}
          warning={replaces && replacementContext?.qaApprovalRequired ? t("signatureRequests:qaRequiredNotice") : undefined}
          blockedReason={blocked(signingAttempt.status === "AwaitingConfirmation" && !!signingAttempt.analystChoice,
            t("noLongerSignable")) ?? waitingBlock(signingAttempt, signing.approve)}
          blockedAction={retryRead}
          details={signatureDetails(signingAttempt, signingDecision)}
          stepName={t(`signContext.${signingDecision}`, { number: isolate.number })}
          confirmLabel={replaces && replacementContext?.qaApprovalRequired
            ? t("signatureRequests:signAndSendToQa") : t(`signConfirm.${signingDecision}`)}
          confirmColor={signing.approve ? "primary" : "error"}
          // A replacement names its signer; without a session username it is typed, never sent empty.
          signerUsername={sectionHeadSigns && !username?.trim() ? usernameField : undefined}
          commentLabel={t("decisionReason")} comment={comment} onCommentChange={setComment}
          onCancel={() => setSigning(undefined)}
          onConfirm={async (password) => {
            const reason = comment.trim();
            try {
              const outcome = await identificationService.confirm(signingAttempt.id, isolate.version, {
                approve: signing.approve, password, comment: sectionHeadSigns ? null : reason,
                attemptVersion: signingAttempt.version,
                replacement: sectionHeadSigns ? {
                  sectionHeadUsername: (username?.trim() || sectionHeadUsername).trim(), password, reason,
                  sampleVersion: replacementContext?.sampleVersion ?? queueItem.sampleVersion
                } : null,
                ...(replaces && replacementContext?.signatureMeaningCode
                  ? { expectedMeaning: replacementContext.signatureMeaningCode }
                  : {})
              });
              setSigning(undefined);
              if (outcome.kind === "waiting") {
                setWaitingRequest({
                  requestId: outcome.requestId,
                  requiredSigner: outcome.request.requiredSigner,
                  deliveryWarning: outcome.deliveryWarning
                });
              }
              read.retry();
            } catch (err) {
              if (hasServerCode(err, "SignatureRequest.MeaningChanged")) {
                read.retry();
              }
              throw err;
            }
          }} />
      )}
    </FloatingDialog>
  );
}
