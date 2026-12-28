import { useEffect, useRef, useState } from "react";
import { Alert, Box, Button, Chip, Divider, Paper, Stack, TextField, Typography } from "@mui/material";
import { isAxiosError } from "axios";
import { toast } from "sonner";
import { FormDialog, RecordHeader } from "../../components/lab";
import { Ltr } from "../../components/Ltr";
import { SectionTitle } from "../../components/SectionTitle";
import { SignatureDialog } from "../../components/SignatureDialog";
import { StatusBadge } from "../../components/StatusBadge";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { useTranslation } from "../../i18n";
import {
  signatureRequestService,
  type SignatureRequestChange,
  type SignatureRequestDto,
  type SignatureRequestSignature
} from "../../services/signatureRequestService";
import { serverMessage } from "../../utils/errorMessage";
import { formatLabCalendarDate, formatUtcDateTime } from "../../utils/formatDate";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_REASON_LENGTH = 1000;
// A change with more entries than this is counted, not listed, in the signing window.
const LISTED_IN_SIGNATURE = 5;

function formatChangeValue(
  change: SignatureRequestChange,
  value: string | null,
  t: (key: string, options?: Record<string, unknown>) => string
): string | null {
  if (value === null) {
    return change.field === "customer" ? t("fields.noCustomer") : null;
  }
  if (change.field === "closure") {
    return t(`monitoring:deviations.closure.${value}`, { defaultValue: value });
  }
  if (change.field === "status") {
    return t(`common:statuses.${value}`, { defaultValue: value });
  }
  if (ISO_DATE.test(value)) {
    return formatLabCalendarDate(value);
  }
  return value;
}

function SignatureBlock({
  signature,
  emptyLabel
}: {
  signature: SignatureRequestSignature | null;
  emptyLabel?: string;
}) {
  if (!signature) {
    return emptyLabel ? (
      <Typography variant="body2" sx={{ color: "text.secondary" }}>
        {emptyLabel}
      </Typography>
    ) : null;
  }
  return (
    <Stack spacing={0.75}>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        {signature.printedName}
        {signature.roleName ? (
          <Typography component="span" variant="body2" sx={{ color: "text.secondary", fontWeight: 400 }}>
            {` · ${signature.roleName}`}
          </Typography>
        ) : null}
      </Typography>
      <Typography variant="caption" sx={{ color: "text.secondary", fontVariantNumeric: "tabular-nums" }}>
        <Ltr>{formatUtcDateTime(signature.signedAtUtc)}</Ltr>
      </Typography>
      <Box
        component="span"
        lang="en"
        dir="ltr"
        sx={{
          display: "block",
          px: 1.5,
          py: 1,
          borderRadius: 1,
          border: 1,
          borderColor: "divider",
          bgcolor: "background.default",
          fontSize: 13
        }}
      >
        {signature.meaningText}
      </Box>
    </Stack>
  );
}

export interface SignatureRequestDetailProps {
  request: SignatureRequestDto;
  onUpdated: (next: SignatureRequestDto) => void;
  onReload: () => void;
}

export function SignatureRequestDetail({ request, onUpdated, onReload }: SignatureRequestDetailProps) {
  const { t } = useTranslation(["signatureRequests", "common", "monitoring"]);
  const [signing, setSigning] = useState(false);
  // The request as it was when the signing window opened: what it shows is what is signed. Kept after the
  // window closes, so it does not change while it fades.
  const [signed, setSigned] = useState<SignatureRequestDto | null>(null);
  const [signReason, setSignReason] = useState("");
  const [refusing, setRefusing] = useState(false);
  const [refuseReason, setRefuseReason] = useState("");
  const [refuseError, setRefuseError] = useState<string | null>(null);
  const [refuseConflict, setRefuseConflict] = useState(false);
  const [refuseBusy, setRefuseBusy] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [withdrawReason, setWithdrawReason] = useState("");
  const [withdrawError, setWithdrawError] = useState<string | null>(null);
  const [withdrawConflict, setWithdrawConflict] = useState(false);
  const [withdrawBusy, setWithdrawBusy] = useState(false);
  const statusNoticeRef = useRef<HTMLDivElement | null>(null);
  const focusStatusAfterDecisionRef = useRef(false);

  useEffect(() => {
    if (focusStatusAfterDecisionRef.current && request.status !== "Waiting") {
      focusStatusAfterDecisionRef.current = false;
      statusNoticeRef.current?.focus();
    }
  }, [request.status]);

  const refuseGuard = useDiscardGuard(Boolean(refuseReason.trim()), () => {
    setRefusing(false);
    setRefuseReason("");
    setRefuseError(null);
    setRefuseConflict(false);
  });
  const withdrawGuard = useDiscardGuard(Boolean(withdrawReason.trim()), () => {
    setWithdrawing(false);
    setWithdrawReason("");
    setWithdrawError(null);
    setWithdrawConflict(false);
  });

  const kindLabel = t(`kinds.${request.kind}`, { defaultValue: request.kind });
  const signerLabel = t(`signers.${request.requiredSigner}`, { defaultValue: request.requiredSigner });
  const isWaiting = request.status === "Waiting";
  const hasActions = request.canSign || request.canRefuse || request.canWithdraw;

  const handleSignConfirm = async (password: string) => {
    if (!signed) return;
    const updated = await signatureRequestService.sign(signed.id, signed.version, password, signReason.trim());
    setSigning(false);
    setSignReason("");
    focusStatusAfterDecisionRef.current = true;
    toast.success(t("toasts.signed"));
    onUpdated(updated);
  };

  const handleRefuseSubmit = async () => {
    const trimmed = refuseReason.trim();
    if (!trimmed || refuseBusy) return;
    setRefuseBusy(true);
    setRefuseError(null);
    setRefuseConflict(false);
    try {
      const updated = await signatureRequestService.refuse(request.id, request.version, trimmed);
      setRefusing(false);
      setRefuseReason("");
      focusStatusAfterDecisionRef.current = true;
      toast.success(t("toasts.refused"));
      onUpdated(updated);
    } catch (err: unknown) {
      const conflict = isAxiosError(err) && err.response?.status === 409;
      setRefuseConflict(conflict);
      setRefuseError(conflict ? t("states.conflict") : (serverMessage(err) ?? t("refuseDialog.failed")));
    } finally {
      setRefuseBusy(false);
    }
  };

  const handleWithdrawSubmit = async () => {
    const trimmed = withdrawReason.trim();
    if (!trimmed || withdrawBusy) return;
    setWithdrawBusy(true);
    setWithdrawError(null);
    setWithdrawConflict(false);
    try {
      const updated = await signatureRequestService.withdraw(request.id, request.version, trimmed);
      setWithdrawing(false);
      setWithdrawReason("");
      focusStatusAfterDecisionRef.current = true;
      toast.success(t("toasts.withdrawn"));
      onUpdated(updated);
    } catch (err: unknown) {
      const conflict = isAxiosError(err) && err.response?.status === 409;
      setWithdrawConflict(conflict);
      setWithdrawError(conflict ? t("states.conflict") : (serverMessage(err) ?? t("withdrawDialog.failed")));
    } finally {
      setWithdrawBusy(false);
    }
  };

  const signatureFacts = (target: SignatureRequestDto) => [
    { label: t("signDialog.record"), value: target.subjectSummary },
    { label: t("signDialog.requestId"), value: `#${target.id}` },
    { label: t("fields.requestedBy"), value: target.requestedByName ?? `#${target.requestedByUserId}` },
    ...target.changes.flatMap((change) => {
      const oldText = formatChangeValue(change, change.oldValue, t);
      const newText = formatChangeValue(change, change.newValue, t);
      const items = change.items ?? [];
      const transition = change.oldValue !== null || (change.field === "customer" && change.newValue !== null);
      const value = items.length > 0
        ? items.length > LISTED_IN_SIGNATURE ? String(items.length) : items.join("\n")
        : transition && oldText !== null && newText !== null ? `${oldText} ${t("fields.arrow")} ${newText}`
          : newText ?? oldText;
      return value ? [{ label: change.label, value }] : [];
    }),
    { label: t("fields.requesterReason"), value: target.reason }
  ];

  const readOnlyNotice = () => {
    switch (request.status) {
      case "Signed":
        return <Alert severity="success" role="status">{t("states.readOnlySigned")}</Alert>;
      case "Refused":
        return <Alert severity="error" role="status">{t("states.readOnlyRefused")}</Alert>;
      case "Withdrawn":
        return <Alert severity="info" role="status">{t("states.readOnlyWithdrawn")}</Alert>;
      case "Outdated":
        return <Alert severity="warning" role="status">{t("states.readOnlyOutdated")}</Alert>;
      default:
        return hasActions ? null : (
          <Alert severity="info" role="status">
            {request.canWithdraw
              ? t("states.waitingForOther", { signer: signerLabel })
              : t("states.cannotDecide")}
          </Alert>
        );
    }
  };

  return (
    <Stack spacing={2.5}>
      <RecordHeader
        headingLevel="span"
        kind={kindLabel}
        identifier={request.subjectSummary}
        badges={[<StatusBadge key="status" status={request.status} />]}
        actions={[
          {
            key: "reload",
            element: (
              <Button variant="outlined" size="small" onClick={onReload}>
                {t("reload")}
              </Button>
            )
          }
        ]}
      />

      {request.deliveryWarning && (
        <Alert severity="warning" role="status">
          <Typography variant="subtitle2" component="span" sx={{ display: "block", fontWeight: 700 }}>
            {t("deliveryWarningTitle")}
          </Typography>
          {request.deliveryWarning}
        </Alert>
      )}

      {(() => {
        const notice = readOnlyNotice();
        return notice ? (
          <Box ref={statusNoticeRef} tabIndex={-1} sx={{ outline: "none" }}>
            {notice}
          </Box>
        ) : null;
      })()}

      {isWaiting && request.canWithdraw && !request.canSign && (
        <Alert severity="info" role="status">
          {t("states.waitingForOther", { signer: signerLabel })}
        </Alert>
      )}

      <Paper variant="outlined" sx={{ p: { xs: 2, sm: 2.5 } }}>
        <SectionTitle flush>{t("sections.changes")}</SectionTitle>
        {request.changes.length === 0 ? (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {t("noChanges")}
          </Typography>
        ) : (
          <Box
            component="dl"
            sx={{
              m: 0,
              mt: 1.5,
              display: "grid",
              gridTemplateColumns: { xs: "1fr", sm: "minmax(140px, 220px) 1fr" },
              columnGap: 2,
              rowGap: 1.25
            }}
          >
            {request.changes.map((change) => {
              const oldText = formatChangeValue(change, change.oldValue, t);
              const newText = formatChangeValue(change, change.newValue, t);
              const hasTransition = change.oldValue !== null || (change.field === "customer" && change.newValue !== null);
              return (
                <Box key={change.field} sx={{ display: "contents" }}>
                  <Typography component="dt" variant="body2" sx={{ color: "text.secondary", fontWeight: 500 }}>
                    {change.label}
                  </Typography>
                  <Typography
                    component="dd"
                    variant="body2"
                    sx={{ m: 0, overflowWrap: "anywhere", fontVariantNumeric: "tabular-nums" }}
                  >
                    {change.items && change.items.length > 0 ? (
                      <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: "wrap" }}>
                        {change.items.map((item) => (
                          <Chip key={item} size="small" label={<Ltr>{item}</Ltr>} variant="outlined" />
                        ))}
                      </Stack>
                    ) : hasTransition && oldText !== null && newText !== null ? (
                      <>
                        <Ltr>{oldText}</Ltr> {t("fields.arrow")} <strong><Ltr>{newText}</Ltr></strong>
                      </>
                    ) : (
                      <Ltr>{newText ?? oldText ?? "—"}</Ltr>
                    )}
                  </Typography>
                </Box>
              );
            })}
          </Box>
        )}
      </Paper>

      <Paper variant="outlined" sx={{ p: { xs: 2, sm: 2.5 } }}>
        <SectionTitle flush>{t("sections.firstPerson")}</SectionTitle>
        <Box
          component="dl"
          sx={{
            m: 0,
            mt: 1.5,
            display: "grid",
            gridTemplateColumns: { xs: "1fr", sm: "minmax(140px, 220px) 1fr" },
            columnGap: 2,
            rowGap: 1.25
          }}
        >
          <Typography component="dt" variant="body2" sx={{ color: "text.secondary", fontWeight: 500 }}>
            {t("fields.requestedBy")}
          </Typography>
          <Typography component="dd" variant="body2" sx={{ m: 0 }}>
            {request.requestedByName ?? `#${request.requestedByUserId}`}
          </Typography>

          <Typography component="dt" variant="body2" sx={{ color: "text.secondary", fontWeight: 500 }}>
            {t("fields.requestedAt")}
          </Typography>
          <Typography component="dd" variant="body2" sx={{ m: 0, fontVariantNumeric: "tabular-nums" }}>
            <Ltr>{formatUtcDateTime(request.requestedAtUtc)}</Ltr>
          </Typography>

          {isWaiting && (
            <>
              <Typography component="dt" variant="body2" sx={{ color: "text.secondary", fontWeight: 500 }}>
                {t("fields.waitingFor")}
              </Typography>
              <Typography component="dd" variant="body2" sx={{ m: 0 }}>
                {signerLabel}
              </Typography>
            </>
          )}

          <Typography component="dt" variant="body2" sx={{ color: "text.secondary", fontWeight: 500 }}>
            {t("fields.requesterReason")}
          </Typography>
          <Typography component="dd" variant="body2" sx={{ m: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {request.reason}
          </Typography>

          <Typography component="dt" variant="body2" sx={{ color: "text.secondary", fontWeight: 500 }}>
            {t("fields.firstSignature")}
          </Typography>
          <Box component="dd" sx={{ m: 0 }}>
            <SignatureBlock
              signature={request.firstSignature}
              emptyLabel={request.firstSignatureId === null ? t("fields.noFirstSignature") : undefined}
            />
          </Box>
        </Box>
      </Paper>

      {!isWaiting && (
        <Paper variant="outlined" sx={{ p: { xs: 2, sm: 2.5 } }}>
          <SectionTitle flush>{t("sections.decision")}</SectionTitle>
          <Box
            component="dl"
            sx={{
              m: 0,
              mt: 1.5,
              display: "grid",
              gridTemplateColumns: { xs: "1fr", sm: "minmax(140px, 220px) 1fr" },
              columnGap: 2,
              rowGap: 1.25
            }}
          >
            <Typography component="dt" variant="body2" sx={{ color: "text.secondary", fontWeight: 500 }}>
              {t("fields.decidedBy")}
            </Typography>
            <Typography component="dd" variant="body2" sx={{ m: 0 }}>
              {request.decidedByName ?? (request.decidedByUserId ? `#${request.decidedByUserId}` : "—")}
            </Typography>

            <Typography component="dt" variant="body2" sx={{ color: "text.secondary", fontWeight: 500 }}>
              {t("fields.decidedAt")}
            </Typography>
            <Typography component="dd" variant="body2" sx={{ m: 0, fontVariantNumeric: "tabular-nums" }}>
              <Ltr>{formatUtcDateTime(request.decidedAtUtc)}</Ltr>
            </Typography>

            <Typography component="dt" variant="body2" sx={{ color: "text.secondary", fontWeight: 500 }}>
              {t("fields.decisionReason")}
            </Typography>
            <Typography component="dd" variant="body2" sx={{ m: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
              {request.decisionReason ?? "—"}
            </Typography>
          </Box>

          {request.secondSignature && (
            <>
              <Divider sx={{ my: 2 }} />
              <SectionTitle flush>{t("sections.secondSignature")}</SectionTitle>
              <Box sx={{ mt: 1.25 }}>
                <SignatureBlock signature={request.secondSignature} />
              </Box>
            </>
          )}
        </Paper>
      )}

      {isWaiting && hasActions && (
        <Stack direction={{ xs: "column-reverse", sm: "row" }} spacing={1.5} sx={{ justifyContent: "flex-end" }}>
          {request.canWithdraw && (
            <Button
              variant="outlined"
              color="warning"
              onClick={() => {
                setWithdrawError(null);
                setWithdrawConflict(false);
                setWithdrawing(true);
              }}
            >
              {t("actions.withdraw")}
            </Button>
          )}
          {request.canRefuse && (
            <Button
              variant="outlined"
              color="error"
              sx={(theme) => ({ color: theme.custom.status.detected.text, borderColor: theme.custom.status.detected.text })}
              onClick={() => {
                setRefuseError(null);
                setRefuseConflict(false);
                setRefusing(true);
              }}
            >
              {t("actions.refuse")}
            </Button>
          )}
          {request.canSign && (
            <Button
              variant="contained"
              color="primary"
              onClick={() => {
                setSigned(request);
                setSigning(true);
              }}
            >
              {t("actions.sign")}
            </Button>
          )}
        </Stack>
      )}

      <SignatureDialog
        open={signing}
        details={signed ? { facts: signatureFacts(signed) } : undefined}
        stepName={signed ? t(`kinds.${signed.kind}`, { defaultValue: signed.kind }) : undefined}
        confirmLabel={t("actions.sign")}
        confirmColor={signed?.kind === "SampleVoid" ? "error" : "primary"}
        meaningStatement={signed?.secondSignatureMeaningText ?? ""}
        showComment
        commentRequired
        commentFieldRequired
        commentLabel={t("signDialog.reasonLabel")}
        comment={signReason}
        onCommentChange={setSignReason}
        askBeforeDiscard
        onReload={() => {
          setSigning(false);
          onReload();
        }}
        onCancel={() => {
          setSigning(false);
          setSignReason("");
        }}
        onConfirm={handleSignConfirm}
      />

      <FormDialog
        open={refusing}
        destructive
        title={t("refuseDialog.title")}
        submitLabel={t("refuseDialog.submit")}
        submitDisabled={!refuseReason.trim()}
        submitting={refuseBusy}
        error={refuseError}
        onClose={refuseGuard.requestClose}
        onSubmit={handleRefuseSubmit}
      >
        <Stack spacing={2}>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {t("refuseDialog.description")}
          </Typography>
          {refuseConflict && (
            <Button variant="outlined" size="small" onClick={() => { setRefusing(false); onReload(); }} sx={{ alignSelf: "flex-start" }}>
              {t("reload")}
            </Button>
          )}
          <TextField
            label={t("refuseDialog.reasonLabel")}
            required
            multiline
            minRows={3}
            value={refuseReason}
            onChange={(e) => setRefuseReason(e.target.value)}
            slotProps={{ htmlInput: { maxLength: MAX_REASON_LENGTH } }}
          />
        </Stack>
      </FormDialog>
      {refuseGuard.confirmation}

      <FormDialog
        open={withdrawing}
        destructive
        title={t("withdrawDialog.title")}
        submitLabel={t("withdrawDialog.submit")}
        submitDisabled={!withdrawReason.trim()}
        submitting={withdrawBusy}
        error={withdrawError}
        onClose={withdrawGuard.requestClose}
        onSubmit={handleWithdrawSubmit}
      >
        <Stack spacing={2}>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {t("withdrawDialog.description")}
          </Typography>
          {withdrawConflict && (
            <Button variant="outlined" size="small" onClick={() => { setWithdrawing(false); onReload(); }} sx={{ alignSelf: "flex-start" }}>
              {t("reload")}
            </Button>
          )}
          <TextField
            label={t("withdrawDialog.reasonLabel")}
            required
            multiline
            minRows={3}
            value={withdrawReason}
            onChange={(e) => setWithdrawReason(e.target.value)}
            slotProps={{ htmlInput: { maxLength: MAX_REASON_LENGTH } }}
          />
        </Stack>
      </FormDialog>
      {withdrawGuard.confirmation}
    </Stack>
  );
}
