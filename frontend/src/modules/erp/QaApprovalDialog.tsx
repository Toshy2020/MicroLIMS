import { useState, type FormEvent } from "react";
import { Alert, Button, Stack, TextField, Typography } from "@mui/material";
import { FloatingDialog } from "../../components/FloatingDialog";
import { useTranslation } from "../../i18n";
import type { QaApproval } from "../../services/erpService";
import { getErrorMessage } from "../../utils/errorMessage";

export function isQaApprovalRequired(error: unknown) {
  const details = (error as { response?: { data?: { errorDetails?: { code: string }[] } } } | null)
    ?.response?.data?.errorDetails;
  return details?.some(detail => detail.code === "Erp.CorrectionApprovalRequired") === true;
}

export function QaApprovalDialog({ title, meaning, context, onCancel, onConfirm }: {
  title: string;
  meaning: string;
  context?: string;
  onCancel: () => void;
  onConfirm: (approval: QaApproval) => Promise<void>;
}) {
  const { t } = useTranslation(["admin", "common"]);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function sign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !meaning.trim() || !username.trim() || !password || !reason.trim()) return;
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

  return <FloatingDialog open busy={busy} title={title} onClose={() => { if (!busy) onCancel(); }} actions={<>
    <Button autoFocus disabled={busy} onClick={onCancel}>{t("common:actions.cancel")}</Button>
    <Button form="qa-approval-form" type="submit" loading={busy} variant="contained" disabled={!meaning.trim() || !username.trim() || !password || !reason.trim()}>
      {t("common:actions.sign")}
    </Button>
  </>}>
    <Stack component="form" id="qa-approval-form" spacing={2} onSubmit={sign}>
      {context && <Typography variant="body2">{context}</Typography>}
      <Alert severity={meaning.trim() ? "info" : "error"}>{meaning.trim() ? meaning : t("common:signature.meaningUnavailable")}</Alert>
      {error && <Alert severity="error">{error}</Alert>}
      <TextField required label={t("erp.qaUsername")} autoComplete="off" value={username} onChange={e => setUsername(e.target.value)} />
      <TextField required label={t("erp.qaPassword")} type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} />
      <TextField required label={t("erp.reason")} value={reason} onChange={e => setReason(e.target.value)}
        slotProps={{ htmlInput: { maxLength: 1000 } }} multiline minRows={2} />
    </Stack>
  </FloatingDialog>;
}
