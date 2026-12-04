import { useState } from "react";
import { Alert, Box, Button, Chip, MenuItem, Skeleton, TextField, Tooltip } from "@mui/material";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "../../i18n";
import { FormDialog } from "../../components/lab/FormDialog";
import { monospaceFontFamily } from "../../theme/palette";
import { statusTone } from "../../theme/statusTokens";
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

export function Ellipsis({ value }: { value: string }) {
  return <Tooltip title={value}><Box component="span" sx={{
    display: "block", maxWidth: 280, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap"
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

export function Choice({ label, value, onChange, items, optional = false, error, helperText }: {
  label: string; value: string; onChange: (next: string) => void; items: { value: string; label: string }[]; optional?: boolean;
  error?: boolean; helperText?: string;
}) {
  const { t } = useTranslation("stability");
  return <TextField select required={!optional} label={label} value={value} onChange={e => onChange(e.target.value)}
    error={error} helperText={helperText}
    slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}>
    <option value="">{t("select")}</option>
    {items.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
  </TextField>;
}

export function Signatures({ signatures }: { signatures: Signature[] }) {
  const { t } = useTranslation("stability");
  return signatures.length ? <Box component="ul">
    {signatures.map(s => <li key={s.id}>
      <strong>{s.signer}</strong>{" · "}
      <time dateTime={s.signedAtUtc} style={numericStyle}>{t("utcTime", { time: s.signedAtUtc.replace(/T/u, " ").replace(/Z$/u, "") })}</time>
      {" · "}{s.meaningText}{s.comment && <> · {s.comment}</>}
    </li>)}
  </Box> : <Box role="status">{t("noSignatures")}</Box>;
}

export function StabilityForm({ title, submitLabel, children, submit, close, disabled }: {
  title: string; submitLabel: string; children: ReactNode; submit: () => Promise<void>; close: () => void; disabled?: boolean;
}) {
  const { t } = useTranslation("stability");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function save() {
    setBusy(true);
    setError(undefined);
    try { await submit(); }
    catch (e) { setError(serverMessage(e) ?? t("saveError")); }
    finally { setBusy(false); }
  }
  return <FormDialog open title={title} onClose={close} onSubmit={save} submitLabel={submitLabel}
    submitting={busy} submitDisabled={disabled} error={error}>{children}</FormDialog>;
}

export function StudyLink({ id, number }: { id: number; number: string }) {
  return <Button component={Link} to={protocolPath(id)} sx={idStyle}>{number}</Button>;
}

export function TestChoice({ codes, selected, onChange }: {
  codes: string[]; selected: string[]; onChange: (next: string[]) => void;
}) {
  const { t } = useTranslation("stability");
  if (codes.length === 0) {
    return <TestCodes selected={selected} onChange={onChange} />;
  }
  return <TextField select label={t("tests")} value={selected}
    slotProps={{ select: { multiple: true, onChange: e => {
      const value = e.target.value;
      if (typeof value === "string") onChange(value.split(","));
      else if (Array.isArray(value)) onChange(value.filter((code): code is string => typeof code === "string"));
    } } }}>
    {[...new Set([...codes, ...selected])].map(code => <MenuItem key={code} value={code}>{code}</MenuItem>)}
  </TextField>;
}

function TestCodes({ selected, onChange }: { selected: string[]; onChange: (next: string[]) => void }) {
  const { t } = useTranslation("stability");
  const [text, setText] = useState(selected.join(", "));
  return <TextField label={t("tests")} helperText={t("testCodesHelp")} value={text} onChange={e => {
    setText(e.target.value);
    onChange(e.target.value.split(",").map(code => code.trim()).filter(Boolean));
  }} />;
}
