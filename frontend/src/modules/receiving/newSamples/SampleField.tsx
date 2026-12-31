import type { ReactNode } from "react";
import { Box, Typography } from "@mui/material";

export const fieldId = (rowId: string, control: string) => `f-${rowId}-${control}`;
export const errorId = (rowId: string, control: string) => `${fieldId(rowId, control)}-error`;

interface Props {
  rowId: string;
  // The control's name, used by focus, keyboard and paste.
  control: string;
  caption: string;
  required?: boolean;
  // Compact rows show the captions once, in the column head.
  hideCaption?: boolean;
  error?: string;
  hint?: string;
  children: ReactNode;
}

// One field of a sample. The control inside carries its own accessible name ("Batch number, sample 3"),
// so the visible caption is hidden from screen readers to avoid reading it twice.
export function SampleField({ rowId, control, caption, required, hideCaption, error, hint, children }: Props) {
  return (
    <Box id={fieldId(rowId, control)} data-row={rowId} data-field={control} sx={{ minWidth: 0, scrollMarginTop: 128, scrollMarginBottom: 96 }}>
      {!hideCaption && (
        <Typography component="span" aria-hidden="true" variant="caption" sx={{ display: "block", color: "text.secondary", fontWeight: 600 }}>
          {caption}
          {required && " *"}
        </Typography>
      )}
      {children}
      {hint && !error && (
        <Typography variant="caption" sx={{ display: "block", color: "text.secondary" }}>
          {hint}
        </Typography>
      )}
      {error && (
        <Typography id={errorId(rowId, control)} variant="caption" sx={{ display: "block", color: "error.main" }}>
          {error}
        </Typography>
      )}
    </Box>
  );
}

// Focuses the control of a field: the input, combobox, date section or first button inside it.
export function focusField(rowId: string, control: string): boolean {
  const box = document.getElementById(fieldId(rowId, control));
  const target = box?.querySelector<HTMLElement>(
    '[role="spinbutton"], [role="combobox"], input:not([tabindex="-1"]):not([aria-hidden="true"]):not([type="file"]):not(:disabled), button:not(:disabled), label[tabindex="0"]'
  );
  target?.focus();
  return Boolean(target);
}
