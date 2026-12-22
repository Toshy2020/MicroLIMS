import { useId } from "react";
import { FormControl, InputLabel, MenuItem, Select } from "@mui/material";
import { useTranslation } from "../i18n";

export interface LabScopeOption {
  code: string;
  name: string;
}

export interface LabScopeSelectProps {
  /** Currently selected lab code, or null for all assigned laboratories. */
  value: string | null;
  options: readonly LabScopeOption[];
  /** Text of the "all" choice: users who may view every laboratory see different wording. */
  allLabel: string;
  /** Called with a lab code, or null when "All assigned laboratories" is chosen. */
  onChange: (nextCode: string | null) => void;
}

/**
 * Shared laboratory scope chooser shown only when the user belongs to two or
 * more laboratories. Selecting "All assigned laboratories" passes null so the
 * page removes ?lab= from the address while preserving every other query param.
 */
export function LabScopeSelect({ value, options, allLabel, onChange }: LabScopeSelectProps) {
  const { t } = useTranslation("common");
  const labelId = useId();
  if (options.length < 2) return null;

  return (
    <FormControl size="small" sx={{ minWidth: 220 }}>
      <InputLabel id={labelId} shrink>{t("scope.laboratorySelectLabel")}</InputLabel>
      <Select
        labelId={labelId}
        displayEmpty
        notched
        label={t("scope.laboratorySelectLabel")}
        value={value ?? ""}
        onChange={(e) => {
          const next = e.target.value;
          onChange(next ? next : null);
        }}
      >
        <MenuItem value="">{allLabel}</MenuItem>
        {options.map((opt) => (
          <MenuItem key={opt.code} value={opt.code}>
            {opt.name}
          </MenuItem>
        ))}
      </Select>
    </FormControl>
  );
}
