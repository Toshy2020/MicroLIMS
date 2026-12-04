import { useState } from "react";
import type { ReactNode } from "react";
import { Alert, Box, Button, Chip, Skeleton, TextField, Tooltip } from "@mui/material";
import { FormDialog } from "../../components/lab/FormDialog";
import { useTranslation } from "../../i18n";
import { monospaceFontFamily } from "../../theme/palette";
import { statusTone } from "../../theme/statusTokens";
import { serverMessage } from "../../utils/errorMessage";

export const idStyle = { fontFamily: monospaceFontFamily, fontVariantNumeric: "tabular-nums" };
export const numericStyle = { fontVariantNumeric: "tabular-nums" };

export function formatUtcTimestamp(iso: string): string {
  const trimmed = iso.trim();
  const normalized = trimmed.replace("T", " ").replace(/(\.\d+)?(Z|\+00:00)$/u, "");
  return `${normalized} UTC`;
}

export function RetentionStatus({ value }: { value: string }) {
  const { t } = useTranslation("retention");
  const tone = statusTone(value);
  return (
    <Chip
      size="small"
      label={t(`status.${value}`, { defaultValue: value })}
      sx={(theme) => ({
        bgcolor: theme.custom.status[tone].bg,
        color: theme.custom.status[tone].text,
        border: 1,
        borderColor: theme.custom.status[tone].border
      })}
    />
  );
}

export function ReadState({ error, retry }: { error?: unknown; retry?: () => void }) {
  const { t } = useTranslation("retention");
  return error ? (
    <Alert severity="error" action={retry && <Button onClick={retry}>{t("common:actions.retry")}</Button>}>
      {serverMessage(error) ?? t("loadError")}
    </Alert>
  ) : (
    <Box role="status" aria-label={t("loading")}>
      <Skeleton height={48} />
      <Skeleton height={48} />
    </Box>
  );
}

export function Ellipsis({ value }: { value: string }) {
  return (
    <Tooltip title={value}>
      <Box
        component="span"
        sx={{
          display: "block",
          maxWidth: 260,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap"
        }}
      >
        {value}
      </Box>
    </Tooltip>
  );
}

export function Choice({
  label,
  value,
  onChange,
  items,
  optional = false,
  disabled = false,
  error,
  helperText
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  items: { value: string; label: string }[];
  optional?: boolean;
  disabled?: boolean;
  error?: boolean;
  helperText?: string;
}) {
  const { t } = useTranslation("retention");
  return (
    <TextField
      select
      required={!optional}
      disabled={disabled}
      label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      error={error}
      helperText={helperText}
      slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}
    >
      <option value="">{t("select")}</option>
      {items.map((item) => (
        <option key={item.value} value={item.value}>
          {item.label}
        </option>
      ))}
    </TextField>
  );
}

export function RetentionForm({
  title,
  submitLabel,
  children,
  submit,
  close,
  disabled,
  maxWidth = "sm",
  destructive = false
}: {
  title: string;
  submitLabel: string;
  children: ReactNode;
  submit: () => Promise<void>;
  close: () => void;
  disabled?: boolean;
  maxWidth?: "xs" | "sm" | "md" | "lg";
  destructive?: boolean;
}) {
  const { t } = useTranslation("retention");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      await submit();
    } catch (e) {
      setError(serverMessage(e) ?? t("saveError"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <FormDialog
      open
      title={title}
      maxWidth={maxWidth}
      onClose={close}
      onSubmit={save}
      submitLabel={submitLabel}
      submitting={busy}
      submitDisabled={disabled}
      destructive={destructive}
      error={error}
    >
      {children}
    </FormDialog>
  );
}
