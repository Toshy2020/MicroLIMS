import { useRef } from "react";
import { Box } from "@mui/material";
import type { SxProps, Theme } from "@mui/material";
import { useTranslation } from "../i18n";
import { DateField } from "./DateField";
import { TimeField24 } from "./TimeField24";

export function getLocalIsoString(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export interface DateTimeField24Props {
  /** "YYYY-MM-DDTHH:mm", or "" for no date-time. */
  value: string;
  /** Called with "YYYY-MM-DDTHH:mm", or "" when the date is cleared. */
  onChange: (value: string) => void;
  /** Called with true while the date or the time is only partly typed. */
  onIncompleteChange?: (incomplete: boolean) => void;
  /** Visible label for the date field (also used to build the default time aria-label). */
  label?: string;
  /** Accessible name for the date field when no visible label is provided. */
  dateAriaLabel?: string;
  /** Accessible name for the 24-hour time field. */
  timeAriaLabel?: string;
  required?: boolean;
  disabled?: boolean;
  error?: boolean;
  helperText?: string;
  // The element that describes the date (a refusal shown by the caller).
  ariaDescribedBy?: string;
  sx?: SxProps<Theme>;
}

/**
 * Combined date + 24-hour time input storing "YYYY-MM-DDTHH:mm" (or "")
 * without the browser's locale-dependent AM/PM rendering.
 */
export function DateTimeField24({
  value,
  onChange,
  onIncompleteChange,
  label,
  dateAriaLabel,
  timeAriaLabel,
  required,
  disabled,
  error,
  helperText,
  ariaDescribedBy,
  sx
}: DateTimeField24Props) {
  const { t } = useTranslation("common");
  const partial = useRef({ date: false, time: false });
  const report = (part: "date" | "time") =>
    onIncompleteChange &&
    ((incomplete: boolean) => {
      partial.current[part] = incomplete;
      onIncompleteChange(partial.current.date || partial.current.time);
    });
  const datePart = value.slice(0, 10);
  const timePart = value.slice(11, 16);
  const resolvedDateName = dateAriaLabel ?? label;
  const resolvedTimeAria =
    timeAriaLabel ?? (resolvedDateName ? t("dateTime.timeOf", { label: resolvedDateName }) : t("dateTime.time"));

  return (
    <Box
      sx={[
        { display: "flex", gap: 1, alignItems: "flex-start" },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : [])
      ]}
    >
      <DateField
        label={label}
        ariaLabel={dateAriaLabel}
        ariaDescribedBy={ariaDescribedBy}
        value={datePart}
        onChange={(d) => {
          const nextTime = timePart || "00:00";
          onChange(d ? `${d}T${nextTime}` : "");
        }}
        onIncompleteChange={report("date")}
        required={required}
        disabled={disabled}
        error={error}
        helperText={helperText}
        fullWidth
      />
      <TimeField24
        value={timePart}
        onChange={(time) => {
          const nextDate = datePart || getLocalIsoString().slice(0, 10);
          onChange(`${nextDate}T${time}`);
        }}
        onIncompleteChange={report("time")}
        ariaLabel={resolvedTimeAria}
        disabled={disabled}
        error={error}
        sx={{ minWidth: 115 }}
      />
    </Box>
  );
}
