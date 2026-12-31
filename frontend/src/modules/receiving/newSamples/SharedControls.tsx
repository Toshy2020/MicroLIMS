import { useState } from "react";
import { Autocomplete, Box, MenuItem, TextField } from "@mui/material";
import { CustomerPicker } from "../../../components/CustomerPicker";
import { DateTimeField24 } from "../../../components/DateTimeField24";
import { useTranslation } from "../../../i18n";
import type { SharedKey, SharedValues } from "./model";
import type { MasterData } from "./useMasterData";

interface Props {
  field: SharedKey;
  value: SharedValues[SharedKey];
  master: MasterData;
  // The accessible name ("Sampled by, all samples" or "Sampled by, sample 3").
  name: string;
  error?: boolean;
  describedBy?: string;
  disabled?: boolean;
  // Every edit, and the moment the user has finished one.
  onChange: (value: SharedValues[SharedKey]) => void;
  onCommit?: (value: SharedValues[SharedKey]) => void;
  // "Sampled at" only: the date or time is partly typed.
  onIncomplete?: (incomplete: boolean) => void;
}

// The one control for each value that samples share; used by the shared box and by a sample's own value.
export function SharedControl({ field, value, master, name, error, describedBy, disabled, onChange, onCommit, onIncomplete }: Props) {
  const { t } = useTranslation("receiving");
  const [open, setOpen] = useState(false);
  const inputProps = { "aria-label": name, "aria-describedby": describedBy };
  const pick = (next: SharedValues[SharedKey]) => {
    onChange(next);
    onCommit?.(next);
  };

  if (field === "causeOfTestingId") {
    return (
      <TextField select size="small" fullWidth value={value ?? ""} error={error} disabled={disabled}
        onChange={(e) => pick(e.target.value === "" ? "" : Number(e.target.value))}
        slotProps={{ select: { displayEmpty: true, SelectDisplayProps: inputProps } }}>
        <MenuItem value="">
          <em>{t("grid.causePlaceholder")}</em>
        </MenuItem>
        {master.causes.map((c) => (
          <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>
        ))}
      </TextField>
    );
  }
  if (field === "sampledBy") {
    return (
      <Autocomplete freeSolo size="small" disabled={disabled} open={open} onOpen={() => setOpen(true)} onClose={() => setOpen(false)}
        options={master.samplers.map((s) => s.name)}
        inputValue={String(value ?? "")}
        onInputChange={(_, next, reason) => {
          if (reason === "input" || reason === "clear") onChange(next);
        }}
        onChange={(_, next) => {
          if (typeof next === "string") pick(next);
        }}
        // What is in the field now, not what it held when this list was drawn.
        onBlur={(e) => onCommit?.((e.target as HTMLInputElement).value)}
        renderInput={(params) => (
          <TextField {...params} error={error} placeholder={t("grid.sampledByPlaceholder")}
            slotProps={{ ...params.slotProps, htmlInput: { ...params.slotProps.htmlInput, ...inputProps } }} />
        )}
      />
    );
  }
  if (field === "customerId") {
    return (
      <CustomerPicker row={undefined} options={{ rows: master.customers, loading: false }} value={(value as number | null) ?? null}
        existing={value as number | null} disabled={disabled} onChange={pick} label={name} invalid={error} describedBy={describedBy} />
    );
  }
  return (
    // Committed when focus leaves both parts, not while the calendar is open.
    <Box onBlur={(e) => {
      const next = e.relatedTarget as HTMLElement | null;
      if (next && (e.currentTarget.contains(next) || next.closest(".MuiPickerPopper-root, .MuiPopover-root, .MuiPickersPopper-root"))) return;
      onCommit?.(String(value ?? ""));
    }}>
      <DateTimeField24 value={String(value ?? "")} onChange={onChange} onIncompleteChange={onIncomplete} disabled={disabled} error={error}
        dateAriaLabel={name} ariaDescribedBy={describedBy} />
    </Box>
  );
}
