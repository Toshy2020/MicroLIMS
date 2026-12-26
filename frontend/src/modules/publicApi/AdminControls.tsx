import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Alert, Button, Stack, TextField, Tooltip } from "@mui/material";
import { toast } from "sonner";
import { ConfirmationDialog } from "../../components/ConfirmationDialog";
import { FloatingDialog } from "../../components/FloatingDialog";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { useTranslation } from "../../i18n";
import { pageSize } from "../../services/publicApiService";
import { monospaceFontFamily } from "../../theme/palette";
import { isAxiosError } from "axios";
import { getErrorMessage, hasServerCode } from "../../utils/errorMessage";
import { formatUtcDateTime } from "../../utils/formatDate";

// A time from the API in UTC with its zone. A value that cannot be read is shown as received.
export function utcTime(value: string | null | undefined, options?: { seconds?: boolean }) {
  return value && Number.isNaN(Date.parse(value)) ? value : formatUtcDateTime(value, options);
}

// Nothing closes while saving, a failed save keeps every entry, and Cancel is focused when destructive.
// Passing `dirty` opts in to asking before typed entries are discarded; without it the dialog closes at once.
// Reload is offered for a 409 and for the refusal codes in `reloadCodes`.
export function ActionDialog({ title, onClose, onSave, onReload, reloadCodes, reloadFailedMessage, children, disabled, action, destructive, dirty }: {
  title: string; onClose: () => void; onSave: () => Promise<void>; onReload?: () => void | Promise<void>;
  reloadCodes?: string[]; reloadFailedMessage?: string;
  children: ReactNode; disabled?: boolean; action?: string; destructive?: boolean; dirty?: boolean;
}) {
  const { t } = useTranslation(["publicApi", "common"]);
  const id = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const guard = useDiscardGuard(dirty ?? false, onClose);
  const close = dirty === undefined ? onClose : guard.requestClose;
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || disabled) return;
    setBusy(true);
    setError("");
    setConflict(false);
    try {
      await onSave();
    } catch (failure) {
      const message = getErrorMessage(failure, t("actionFailed"));
      setConflict((isAxiosError(failure) && failure.response?.status === 409)
        || !!reloadCodes?.some((code) => hasServerCode(failure, code)));
      setError(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  }
  async function handleReload() {
    if (!onReload || busy) return;
    setBusy(true);
    try {
      await onReload();
      setError("");
      setConflict(false);
    } catch (failure) {
      // The Reload button stays, so it can be tried again.
      setError(getErrorMessage(failure, reloadFailedMessage ?? t("actionFailed")));
    } finally {
      setBusy(false);
    }
  }
  // Cancel takes the focus when a destructive dialog opens, but not from someone already typing in it.
  const focusCancel = () => {
    if (!document.activeElement?.matches("input, textarea")) cancelRef.current?.focus();
  };
  return <><FloatingDialog open busy={busy} title={title} onClose={() => { if (!busy) close(); }}
    onEntered={destructive ? focusCancel : undefined} actions={<>
    <Button ref={cancelRef} autoFocus={destructive} disabled={busy} onClick={close}>{t("cancel")}</Button>
    <Button form={id} type="submit" variant="contained" color={destructive ? "error" : "primary"} disabled={disabled} loading={busy}>{action ?? t("save")}</Button>
  </>}>
    <Stack component="form" id={id} spacing={2} onSubmit={submit}>
      {error && (
        <Alert
          severity="error"
          action={conflict && onReload ? (
            <Button color="inherit" size="small" onClick={() => void handleReload()}>
              {t("common:components.recordChangedBanner.reload")}
            </Button>
          ) : undefined}
        >
          {error}
        </Alert>
      )}
      {children}
    </Stack>
  </FloatingDialog>
  {dirty !== undefined && guard.confirmation}</>;
}

export function ReasonDialog({ title, onClose, onSave }: {
  title: string; onClose: () => void; onSave: (reason: string) => Promise<void>;
}) {
  const { t } = useTranslation("publicApi");
  const [reason, setReason] = useState("");
  return <ActionDialog title={title} action={t("revoke")} destructive dirty={reason !== ""} onClose={onClose} disabled={!reason.trim()} onSave={() => onSave(reason.trim())}>
    <TextField label={t("reason")} required multiline value={reason} onChange={e => setReason(e.target.value)}
      slotProps={{ htmlInput: { maxLength: 1000 } }} />
  </ActionDialog>;
}

export function OneTimeSecret({ label, secret, onClose, onMask }: { label: string; secret: string; onClose: () => void; onMask: () => void }) {
  const { t } = useTranslation("publicApi");
  const value = secret;
  const [asking, setAsking] = useState(false);
  async function copy() {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      toast.success(t("copied"));
    } catch {
      toast.error(t("copyFailed"));
    }
  }
  // Escape, a click outside and the close button must not lose an unmasked value silently; Done closes directly.
  return <><FloatingDialog open title={label} onClose={() => { if (value) setAsking(true); else onClose(); }} actions={<>
    <Button disabled={!value} onClick={() => void copy()}>{t("copy")}</Button>
    <Button disabled={!value} onClick={onMask}>{t("mask")}</Button>
    <Button onClick={onClose}>{t("done")}</Button>
  </>}>
    <Stack spacing={2}>
      <Alert severity="info">{t("oneTime")}</Alert>
      <TextField fullWidth label={label} value={value || "••••••••"} slotProps={{
        input: { readOnly: true, sx: { fontFamily: monospaceFontFamily } },
      }} />
    </Stack>
  </FloatingDialog>
  <ConfirmationDialog open={asking} destructive title={t("secretCloseTitle")} message={t("secretCloseMessage")}
    confirmText={t("secretCloseConfirm")} onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); onClose(); }} />
  </>;
}

export function CursorPager<T extends { id: number }>({ data, cursor, onNext, onBack }: {
  data: { rows: T[]; loading: boolean }; cursor: number; onNext: (cursor: number) => void; onBack: () => void;
}) {
  const { t } = useTranslation("publicApi");
  if (cursor === 0 && data.rows.length !== pageSize) return null;
  return <Stack direction="row" spacing={1}>
    <Button disabled={!cursor || data.loading} onClick={onBack}>{t("previous")}</Button>
    <Button disabled={data.rows.length < pageSize} onClick={() => onNext(data.rows[data.rows.length - 1].id)}>{t("next")}</Button>
  </Stack>;
}

export function useCursor() {
  const [history, setHistory] = useState([0]);
  return {
    cursor: history[history.length - 1],
    onNext: (cursor: number) => setHistory(previous => [...previous, cursor]),
    onBack: () => setHistory(previous => previous.length > 1 ? previous.slice(0, -1) : previous),
    reset: () => setHistory([0]),
  };
}

// The typed expiry fields are local time; this says which zone that is.
export function expiryZoneHelp(t: (key: string, options: { zone: string }) => string) {
  return t("expiresZone", { zone: Intl.DateTimeFormat().resolvedOptions().timeZone });
}

export function Overflow({ value, mono }: { value: string; mono?: boolean }) {
  if (!value) return null;
  return <Tooltip title={value}><span style={{
    display: "block", lineHeight: "24px", maxWidth: "28ch", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
    fontFamily: mono ? monospaceFontFamily : undefined,
  }} tabIndex={0}>{value}</span></Tooltip>;
}
