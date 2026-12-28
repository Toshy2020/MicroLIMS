import { MenuItem, TextField } from "@mui/material";
import { useRows } from "../hooks/useRows";
import { useTranslation } from "../i18n";
import { publicApiService, type Customer } from "../services/publicApiService";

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

// Picks an active customer, loading the list itself.
export function CustomerSelect(props: CustomerSelectProps) {
  const options = useRows(publicApiService.activeCustomers);
  return <CustomerPicker {...props} options={options} />;
}

// The same picker for a caller that loads the list once for many rows.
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
