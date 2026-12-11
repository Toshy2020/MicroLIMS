import { TextField } from "@mui/material";
import type { ReactNode } from "react";

export function BuilderSelect<T extends string>({
  label, value, onChange, children, disabled
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <TextField select size="small" label={label} value={value} disabled={disabled}
      onChange={event => onChange(event.target.value as T)}
      slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}
      sx={{ minWidth: 180 }}>
      {children}
    </TextField>
  );
}

export const editorRow = { flexWrap: "wrap", gap: 1, alignItems: "center" } as const;
