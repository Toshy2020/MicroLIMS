import { useState, type FormEvent } from "react";
import { Alert, Button, Stack, TextField } from "@mui/material";
import { FloatingDialog } from "../../components/FloatingDialog";
import { useTranslation } from "../../i18n";
import type { QaApproval } from "../../services/erpService";
import { getErrorMessage } from "../../utils/errorMessage";

export function isQaApprovalRequired(error: unknown) {
  const details = (error as { response?: { data?: { errorDetails?: { code: string }[] } } } | null)
    ?.response?.data?.errorDetails;
  return details?.some(detail => detail.code === "Erp.CorrectionApprovalRequired") === true;
}

export function QaApprovalDialog({ title, meaning, onCancel, onConfirm }: {
  title: string;
  meaning: string;
  onCancel: () => void;
  onConfirm: (approval: QaApproval) => Promise<void>;
}) {
  const { t } = useTranslation("admin");
  const { t: common } = useTranslation("common");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function sign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !username.trim() || !password || !reason.trim()) return;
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

  return <FloatingDialog open title={title} onClose={() => { if (!busy) onCancel(); }} actions={<>
    <Button autoFocus disabled={busy} onClick={onCancel}>{common("actions.cancel")}</Button>
    <Button form="qa-approval-form" type="submit" loading={busy} variant="contained" disabled={!username.trim() || !password || !reason.trim()}>
      {common("actions.sign")}
    </Button>
  </>}>
    <Stack component="form" id="qa-approval-form" spacing={2} onSubmit={sign}>
      <Alert severity="info">{meaning}</Alert>
      {error && <Alert severity="error">{error}</Alert>}
      <TextField required label={t("erp.qaUsername")} autoComplete="off" value={username} onChange={e => setUsername(e.target.value)} />
      <TextField required label={t("erp.qaPassword")} type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} />
      <TextField required label={t("erp.reason")} value={reason} onChange={e => setReason(e.target.value)}
        slotProps={{ htmlInput: { maxLength: 1000 } }} multiline minRows={2} />
    </Stack>
  </FloatingDialog>;
}
