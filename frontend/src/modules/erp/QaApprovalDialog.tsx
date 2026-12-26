import { useState, type FormEvent, type ReactNode } from "react";
import { Alert, Box, Button, Stack, TextField, Typography } from "@mui/material";
import { FloatingDialog } from "../../components/FloatingDialog";
import { useOptionalAuth } from "../../contexts/AuthContext";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { useTranslation } from "../../i18n";
import type { QaApproval } from "../../services/erpService";
import { getErrorMessage } from "../../utils/errorMessage";
import { formatRoleName } from "../../utils/userDisplay";

export function isQaApprovalRequired(error: unknown) {
  const details = (error as { response?: { data?: { errorDetails?: { code: string }[] } } } | null)
    ?.response?.data?.errorDetails;
  return details?.some(detail => detail.code === "Erp.CorrectionApprovalRequired") === true;
}

export interface ApprovalFact { label: string; value: ReactNode }

export function QaApprovalDialog({ title, meaning, meaningLoading, onRetryMeaning, context, facts, waiting, ownSignature, onCancel, onConfirm }: {
  title: string;
  meaning: string;
  meaningLoading?: boolean;
  onRetryMeaning?: () => void;
  context?: string;
  // What is being approved.
  facts?: ApprovalFact[];
  // A fact still on its way: signing stays blocked. With onRetry it failed.
  waiting?: { message: string; onRetry?: () => void };
  // The signed-in user is the only signer the server accepts (releasing a held message).
  // Otherwise a different QA person signs at this screen.
  ownSignature?: boolean;
  onCancel: () => void;
  onConfirm: (approval: QaApproval) => Promise<void>;
}) {
  const { t, i18n } = useTranslation(["admin", "common"]);
  const auth = useOptionalAuth();
  const [typedUsername, setTypedUsername] = useState("");
  const [password, setPassword] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const username = ownSignature ? auth?.username ?? "" : typedUsername;
  const complete = !waiting && !!meaning.trim() && !!username.trim() && !!password && !!reason.trim();
  const guard = useDiscardGuard(!!(typedUsername || password || reason), onCancel);
  const close = () => { if (!busy) guard.requestClose(); };

  async function sign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !complete) return;
    const submittedPassword = password;
    setPassword("");
    setBusy(true);
    setError("");
    try {
      await onConfirm({ qaUsername: username.trim(), qaPassword: submittedPassword, reason: reason.trim() });
    } catch (failure) {
      setError(getErrorMessage(failure, t("erp.actionFailed")));
    } finally {
      setBusy(false);
    }
  }

  return <><FloatingDialog open busy={busy} title={title} onClose={close} actions={<>
    <Button autoFocus disabled={busy} onClick={close}>{t("common:actions.cancel")}</Button>
    <Button form="qa-approval-form" type="submit" loading={busy} variant="contained" disabled={!complete}>
      {t("common:actions.sign")}
    </Button>
  </>}>
    <Stack component="form" id="qa-approval-form" spacing={2} onSubmit={sign}>
      {facts && <Box component="dl" sx={{ m: 0, display: "grid", gridTemplateColumns: { xs: "1fr", sm: "max-content 1fr" }, columnGap: 2, rowGap: 0.5 }}>
        {facts.map(fact => <Box key={fact.label} sx={{ display: "contents" }}>
          <Typography component="dt" variant="body2" sx={{ color: "text.secondary" }}>{fact.label}</Typography>
          <Typography component="dd" variant="body2" sx={{ m: 0, overflowWrap: "anywhere", fontVariantNumeric: "tabular-nums" }}>{fact.value}</Typography>
        </Box>)}
      </Box>}
      {waiting && (waiting.onRetry
        ? <Alert severity="error" action={<Button color="inherit" onClick={waiting.onRetry}>{t("common:actions.retry")}</Button>}>{waiting.message}</Alert>
        : <Alert severity="info" role="status">{waiting.message}</Alert>)}
      {context && <Typography variant="body2">{context}</Typography>}
      {meaningLoading && !meaning.trim()
        ? <Alert severity="info" role="status">{t("erp.meaningLoading")}</Alert>
        : meaning.trim()
          // The recorded statement is English: it stays left-to-right, and Arabic readers are told so.
          ? <Box>
            <Alert severity="info"><Box component="span" lang="en" dir="ltr" sx={{ display: "block" }}>{meaning}</Box></Alert>
            {i18n.language === "ar" && <Typography variant="body2" sx={{ color: "text.secondary" }}>{t("common:signature.englishRecorded")}</Typography>}
          </Box>
          : <Box>
            <Alert severity="error">{t("common:signature.meaningUnavailable")}</Alert>
            {onRetryMeaning && <Button onClick={onRetryMeaning}>{t("erp.retryMeaning")}</Button>}
          </Box>}
      {error && <Alert severity="error">{error}</Alert>}
      {ownSignature
        ? <Box>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>{t("erp.signer")}</Typography>
          <Typography variant="body1">{auth?.fullName || username}</Typography>
          <Typography variant="body2">{[formatRoleName(auth?.role, auth?.roleName, t), username].filter(Boolean).join(" · ")}</Typography>
        </Box>
        : <>
          <Typography variant="body2">{t("erp.otherSigner")}</Typography>
          <TextField required label={t("erp.qaUsername")} autoComplete="off" value={typedUsername} onChange={e => setTypedUsername(e.target.value)} />
        </>}
      <TextField required label={ownSignature ? t("erp.signingPassword") : t("erp.qaPassword")} type="password"
        autoComplete={ownSignature ? "current-password" : "off"} value={password} onChange={e => setPassword(e.target.value)} />
      <TextField required label={t("erp.reason")} value={reason} onChange={e => setReason(e.target.value)}
        slotProps={{ htmlInput: { maxLength: 1000 } }} multiline minRows={2} />
    </Stack>
  </FloatingDialog>
  {guard.confirmation}</>;
}
