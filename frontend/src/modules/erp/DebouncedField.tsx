import { useEffect, useState } from "react";
import { TextField, type TextFieldProps } from "@mui/material";
import { useFilterSearch } from "../../components/lab/useFilterSearch";

// A filter field that asks for results once, after typing pauses. A value `invalid` refuses is explained and
// clears the filter, so the rows never stay filtered by an earlier value than the one shown.
export function DebouncedField({ value, onSearch, invalid, numeric, ...props }: Omit<TextFieldProps, "value" | "onChange" | "error" | "helperText" | "slotProps"> & {
  value: string;
  onSearch: (value: string) => void;
  invalid?: (value: string) => string | undefined;
  numeric?: boolean;
}) {
  const [refused, setRefused] = useState<string>();
  const field = useFilterSearch({ search: value, onSearch: next => {
    if (invalid?.(next)) {
      setRefused(next);
      onSearch("");
    } else onSearch(next);
  } });
  // A value from the address replaces the refused text.
  useEffect(() => { if (value) setRefused(undefined); }, [value]);
  const text = refused !== undefined && !value ? refused : field.text;
  const problem = invalid?.(text);
  return <TextField size="small" {...props} value={text}
    onChange={event => { setRefused(undefined); field.onChange(event.target.value); }}
    onFocus={field.onFocus} onBlur={field.onBlur} error={!!problem} helperText={problem}
    slotProps={{ htmlInput: { onKeyDown: field.onKeyDown, inputMode: numeric ? "numeric" : undefined },
      inputLabel: props.type === "date" ? { shrink: true } : undefined }} />;
}
