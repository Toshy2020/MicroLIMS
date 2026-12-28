import { useState } from "react";
import type { ReactNode } from "react";
import { Alert, Box, Button, Skeleton, TextField, Tooltip } from "@mui/material";
import { FormDialog } from "../../components/lab/FormDialog";
import { StatusBadge } from "../../components/StatusBadge";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { useTranslation } from "../../i18n";
import { monospaceFontFamily } from "../../theme/palette";
import { serverMessage } from "../../utils/errorMessage";
import { formatUtcDateTime } from "../../utils/formatDate";

export const idStyle = { fontFamily: monospaceFontFamily, fontVariantNumeric: "tabular-nums" };
export const numericStyle = { fontVariantNumeric: "tabular-nums" };

export const formatUtcTimestamp = (iso: string) => formatUtcDateTime(iso, { seconds: true });

export function RetentionStatus({ value }: { value: string }) {
  const { t } = useTranslation("retention");
  return <StatusBadge status={value} label={t(`status.${value}`, { defaultValue: value })} />;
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

export function Ellipsis({ value, maxWidth = 260 }: { value: string; maxWidth?: number }) {
  return (
    <Tooltip title={value}>
      <Box
        component="span"
        sx={{
          display: "block",
          maxWidth,
          overflow: "hidden",
          textOverflow: "ellipsis",
          // A phone has no hover for the tooltip: the whole value wraps there.
          whiteSpace: { xs: "normal", sm: "nowrap" }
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
  helperText,
  emptyLabel
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  items: { value: string; label: string }[];
  optional?: boolean;
  disabled?: boolean;
  error?: boolean;
  helperText?: string;
  /** What the empty choice of a filter means, e.g. "All statuses". */
  emptyLabel?: string;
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
      <option value="">{emptyLabel ?? t("select")}</option>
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
  destructive = false,
  dirty
}: {
  title: string;
  submitLabel: string;
  children: ReactNode;
  submit: () => Promise<void>;
  close: () => void;
  disabled?: boolean;
  maxWidth?: "xs" | "sm" | "md" | "lg";
  destructive?: boolean;
  /** Typed or chosen entries differ from what the window opened with. */
  dirty: boolean;
}) {
  const { t } = useTranslation("retention");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const guard = useDiscardGuard(dirty, close);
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
    <>
    <FormDialog
      open
      title={title}
      maxWidth={maxWidth}
      onClose={guard.requestClose}
      onSubmit={save}
      submitLabel={submitLabel}
      submitting={busy}
      submitDisabled={disabled}
      destructive={destructive}
      error={error}
    >
      {children}
    </FormDialog>
    {guard.confirmation}
    </>
  );
}
