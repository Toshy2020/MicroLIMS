import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Alert, Button, MenuItem, Skeleton, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip } from "@mui/material";
import { toast } from "sonner";
import { ConfirmationDialog } from "../../components/ConfirmationDialog";
import { FloatingDialog } from "../../components/FloatingDialog";
import { ToneBadge } from "../../components/StatusBadge";
import { EmptyState } from "../../components/lab/EmptyState";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { useTranslation } from "../../i18n";
import { pageSize, publicApiService, type Customer } from "../../services/publicApiService";
import { monospaceFontFamily } from "../../theme/palette";
import { getErrorMessage } from "../../utils/errorMessage";
import { formatUtcDateTime } from "../../utils/formatDate";

// A time from the API in UTC with its zone. A value that cannot be read is shown as received.
export function utcTime(value: string | null | undefined, options?: { seconds?: boolean }) {
  return value && Number.isNaN(Date.parse(value)) ? value : formatUtcDateTime(value, options);
}

export function useRows<T>(load: (signal: AbortSignal) => Promise<T[]>, revision = 0, enabled = true, announce = true) {
  const { t } = useTranslation("publicApi");
  const [result, setResult] = useState<{ load: typeof load; revision: number; rows: T[]; error?: string }>();
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    load(controller.signal).then(rows => {
      if (!controller.signal.aborted) setResult({ load, revision, rows });
    }).catch(error => {
      if (controller.signal.aborted) return;
      const message = getErrorMessage(error, t("loadFailed"));
      setResult({ load, revision, rows: [], error: message });
      if (announce) toast.error(message);
    });
    return () => controller.abort();
  }, [load, revision, t, enabled, announce]);
  const current = result?.load === load && result.revision === revision ? result : undefined;
  return { rows: current?.rows ?? [], error: current?.error, loading: enabled && !current };
}

interface CustomerOptions { rows: Customer[]; loading: boolean; error?: string }

interface CustomerSelectProps {
  value: number | null;
  onChange: (value: number | null) => void;
  required?: boolean;
  disabled?: boolean;
  existing?: number | null;
  clearable?: boolean;
  row?: number;
}

export function CustomerSelect(props: CustomerSelectProps) {
  const options = useRows(publicApiService.activeCustomers);
  return <CustomerPicker {...props} options={options} />;
}

export function CustomerPicker({ value, onChange, required, disabled, existing, row, clearable = true, options }: CustomerSelectProps & {
  options: CustomerOptions;
}) {
  const { t } = useTranslation("publicApi");
  const { rows, error, loading } = options;
  return <TextField select fullWidth size={row ? "small" : "medium"} label={row ? t("customerRow", { row }) : t("customer")} value={value ?? ""} required={required}
    disabled={disabled || loading || !!error} error={!!error}
    helperText={error ?? (loading ? t("loading") : undefined)}
    onChange={event => onChange(event.target.value ? Number(event.target.value) : null)}>
    <MenuItem value="" disabled={required || !clearable}>{t("none")}</MenuItem>
    {existing != null && !rows.some(row => row.id === existing) &&
      <MenuItem value={existing} disabled>{t("assignedCustomer", { id: existing })}</MenuItem>}
    {rows.map(row => <MenuItem key={row.id} value={row.id}>{row.code} · {row.name}</MenuItem>)}
  </TextField>;
}

// Nothing closes while saving, a failed save keeps every entry, and Cancel is focused when destructive.
// Passing `dirty` opts in to asking before typed entries are discarded; without it the dialog closes at once.
export function ActionDialog({ title, onClose, onSave, children, disabled, action, destructive, dirty }: {
  title: string; onClose: () => void; onSave: () => Promise<void>;
  children: ReactNode; disabled?: boolean; action?: string; destructive?: boolean; dirty?: boolean;
}) {
  const { t } = useTranslation("publicApi");
  const id = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const guard = useDiscardGuard(dirty ?? false, onClose);
  const close = dirty === undefined ? onClose : guard.requestClose;
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || disabled) return;
    setBusy(true);
    setError("");
    try {
      await onSave();
    } catch (failure) {
      const message = getErrorMessage(failure, t("actionFailed"));
      setError(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  }
  return <><FloatingDialog open busy={busy} title={title} onClose={() => { if (!busy) close(); }}
    onEntered={destructive ? () => cancelRef.current?.focus() : undefined} actions={<>
    <Button ref={cancelRef} autoFocus={destructive} disabled={busy} onClick={close}>{t("cancel")}</Button>
    <Button form={id} type="submit" variant="contained" color={destructive ? "error" : "primary"} disabled={disabled} loading={busy}>{action ?? t("save")}</Button>
  </>}>
    <Stack component="form" id={id} spacing={2} onSubmit={submit}>
      {error && <Alert severity="error">{error}</Alert>}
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

// Kept only for CustomersPage; the public API pages use DetailTable with CursorPager. Remove when
// that page moves to the shared table.
export function Register<T extends { id: number }>({ data, columns, cells, cursor, onNext, onBack, onRetry }: {
  data: { rows: T[]; loading: boolean; error?: string }; columns: string[]; cells: (row: T) => ReactNode;
  cursor: number; onNext: (cursor: number) => void; onBack: () => void; onRetry: () => void;
}) {
  const { t } = useTranslation("publicApi");
  return <Stack spacing={1}>
    {data.loading ? <Skeleton variant="rounded" height={120} aria-label={t("loading")} /> :
      data.error ? <Alert severity="error" action={<Button onClick={onRetry}>{t("retry")}</Button>}>{data.error}</Alert> :
      data.rows.length === 0 ? <EmptyState title={t("empty")} /> :
      <TableContainer><Table size="small" sx={{ "& td": { fontVariantNumeric: "tabular-nums" } }}>
        <TableHead><TableRow>{columns.map(column => <TableCell key={column} scope="col">{column}</TableCell>)}</TableRow></TableHead>
        <TableBody>{data.rows.map(row => <TableRow key={row.id} hover>{cells(row)}</TableRow>)}</TableBody>
      </Table></TableContainer>}
    <CursorPager data={data} cursor={cursor} onNext={onNext} onBack={onBack} />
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

export function Status({ label, tone }: { label: string; tone: "notDetected" | "pending" | "action" | "info" }) {
  return <ToneBadge label={label} tone={tone} />;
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
