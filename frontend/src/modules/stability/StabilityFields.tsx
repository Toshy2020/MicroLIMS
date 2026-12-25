import { useId, useState } from "react";
import { Alert, Box, Button, Chip, MenuItem, Skeleton, TextField, Tooltip } from "@mui/material";
import { visuallyHidden } from "@mui/utils";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "../../i18n";
import { FormDialog } from "../../components/lab/FormDialog";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { monospaceFontFamily } from "../../theme/palette";
import { statusTone } from "../../theme/statusTokens";
import { formatUtcDateTime } from "../../utils/formatDate";
import { serverMessage } from "../../utils/errorMessage";
import type { ProtocolDetail, Signature } from "../../services/stabilityService";

export const idStyle = { fontFamily: monospaceFontFamily, fontVariantNumeric: "tabular-nums" };
export const numericStyle = { fontVariantNumeric: "tabular-nums" };
export const protocolPath = (id: number) => `/stability/studies/${id}`;

export function studyConditionLabel(condition: ProtocolDetail["conditions"][number], catalogLabel?: string) {
  return [condition.conditionLabel || catalogLabel || condition.storageConditionId, condition.pack, condition.orientation]
    .filter(Boolean).join(" / ");
}

export function Status({ value }: { value: string }) {
  const { t } = useTranslation("stability");
  const tone = statusTone(value === "Active" ? "StabilityActive" : value);
  return <Chip size="small" label={t(`status.${value}`, { defaultValue: value })}
    sx={theme => ({
      bgcolor: theme.custom.status[tone].bg, color: theme.custom.status[tone].text,
      border: 1, borderColor: theme.custom.status[tone].border
    })} />;
}

export function ReadState({ error, retry }: { error?: unknown; retry?: () => void }) {
  const { t } = useTranslation("stability");
  return error
    ? <Alert severity="error" action={retry && <Button onClick={retry}>{t("common:actions.retry")}</Button>}>
        {serverMessage(error) ?? t("loadError")}
      </Alert>
    : <Box role="status" aria-label={t("loading")}><Skeleton height={48} /><Skeleton height={48} /></Box>;
}

// A refused action stays on screen until the user dismisses it or tries again.
export function ActionError({ message, onClose }: { message?: string; onClose: () => void }) {
  return message ? <Alert severity="error" onClose={onClose}>{message}</Alert> : null;
}

export function Ellipsis({ value, width = 280 }: { value: string; width?: number }) {
  return <Tooltip title={value}><Box component="span" sx={{
    display: "block", maxWidth: width, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap"
  }}>{value}</Box></Tooltip>;
}

export function NumberField({ label, value, onChange, optional = false, error, helperText }: {
  label: string; value: number | null; onChange: (value: number | null) => void; optional?: boolean;
  error?: boolean; helperText?: string;
}) {
  return <TextField required={!optional} label={label} type="number" value={value ?? ""}
    error={error} helperText={helperText}
    slotProps={{ htmlInput: { step: "any" } }}
    onChange={e => onChange(e.target.value === "" ? null : Number(e.target.value))} />;
}

export function Choice({ label, value, onChange, items, optional = false, error, helperText, emptyLabel }: {
  label: string; value: string; onChange: (next: string) => void; items: { value: string; label: string }[]; optional?: boolean;
  error?: boolean; helperText?: string; emptyLabel?: string;
}) {
  const { t } = useTranslation("stability");
  return <TextField select required={!optional} label={label} value={value} onChange={e => onChange(e.target.value)}
    error={error} helperText={helperText}
    slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}>
    <option value="">{emptyLabel ?? t("select")}</option>
    {items.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
  </TextField>;
}

export function Signatures({ signatures }: { signatures: Signature[] }) {
  const { t } = useTranslation("stability");
  return signatures.length ? <Box component="ul">
    {signatures.map(s => <li key={s.id}>
      <strong>{s.signer}</strong>{" · "}
      <time dateTime={s.signedAtUtc} style={numericStyle}>{formatUtcDateTime(s.signedAtUtc, { seconds: true })}</time>
      {" · "}{s.meaningText}{s.comment && <> · {s.comment}</>}
    </li>)}
  </Box> : <Box role="status">{t("noSignatures")}</Box>;
}

// `dirty` says whether anything was entered: closing then asks first, so typed text is never lost by Escape or Cancel.
export function StabilityForm({ title, submitLabel, children, submit, close, disabled, dirty }: {
  title: string; submitLabel: string; children: ReactNode; submit: () => Promise<void>; close: () => void; disabled?: boolean; dirty: boolean;
}) {
  const { t } = useTranslation("stability");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const { requestClose, confirmation } = useDiscardGuard(dirty, close);
  async function save() {
    setBusy(true);
    setError(undefined);
    try { await submit(); }
    catch (e) { setError(serverMessage(e) ?? t("saveError")); }
    finally { setBusy(false); }
  }
  return <>
    <FormDialog open title={title} onClose={requestClose} onSubmit={save} submitLabel={submitLabel}
      submitting={busy} submitDisabled={disabled} error={error}>{children}</FormDialog>
    {confirmation}
  </>;
}

export function StudyLink({ id, number }: { id: number; number: string }) {
  return <Button component={Link} to={protocolPath(id)} sx={{ ...idStyle, whiteSpace: "nowrap" }}>{number}</Button>;
}

// `name` is the accessible name where the field sits in a table row or card and must say which row it belongs to.
export function TestChoice({ codes, selected, onChange, name, hideLabel = false }: {
  codes: string[]; selected: string[]; onChange: (next: string[]) => void; name?: string; hideLabel?: boolean;
}) {
  const { t } = useTranslation("stability");
  const nameId = useId();
  if (codes.length === 0) {
    return <TestCodes selected={selected} onChange={onChange} name={name} hideLabel={hideLabel} />;
  }
  return <>
    {name && <span id={nameId} style={visuallyHidden}>{name}</span>}
    <TextField select size={name ? "small" : undefined} fullWidth={Boolean(name)} label={hideLabel ? undefined : t("tests")} value={selected}
    slotProps={{ select: { multiple: true, ...(name ? { labelId: nameId } : {}), onChange: e => {
      const value = e.target.value;
      if (typeof value === "string") onChange(value.split(","));
      else if (Array.isArray(value)) onChange(value.filter((code): code is string => typeof code === "string"));
    } } }}>
    {[...new Set([...codes, ...selected])].map(code => <MenuItem key={code} value={code}>{code}</MenuItem>)}
    </TextField>
  </>;
}

function TestCodes({ selected, onChange, name, hideLabel }: {
  selected: string[]; onChange: (next: string[]) => void; name?: string; hideLabel?: boolean;
}) {
  const { t } = useTranslation("stability");
  const [text, setText] = useState(selected.join(", "));
  return <TextField label={hideLabel ? undefined : t("tests")} helperText={t("testCodesHelp")} value={text}
    slotProps={{ htmlInput: { "aria-label": name } }} onChange={e => {
    setText(e.target.value);
    onChange(e.target.value.split(",").map(code => code.trim()).filter(Boolean));
  }} />;
}
