import { useMemo } from "react";
import { Alert, Autocomplete, Button, Stack, TextField, type SxProps, type Theme } from "@mui/material";
import { useTestDefinitions, TestDefinitionOption } from "../hooks/useTestDefinitions";

export interface ExternalTestDefs {
  options: TestDefinitionOption[];
  activeOptions?: TestDefinitionOption[];
  loading?: boolean;
  error?: boolean;
  reload: () => Promise<void>;
}

interface TestCodePickerProps {
  value: string;
  onChange: (code: string) => void;
  label?: string;
  size?: "small" | "medium";
  sx?: SxProps<Theme>;
  editableCodes?: Set<string>;
  required?: boolean;
  // For a caller editing a stored reference: frozen tests are offered too and labelled, a stored
  // code stays shown when the list does not hold it, and a failed load is said and can be retried.
  stored?: { frozen: string; loadFailed: string; retry: string };
  testDefs?: ExternalTestDefs;
}

function TestCodePickerInner({
  value,
  onChange,
  label = "Test",
  size = "small",
  sx,
  editableCodes,
  required,
  stored,
  defs
}: Omit<TestCodePickerProps, "testDefs"> & { defs: ExternalTestDefs }) {
  const { options, error, reload } = defs;
  const activeOptions = defs.activeOptions ?? options.filter((o) => o.isActive);
  // Looked up against the full list (not just activeOptions) so a value
  // already assigned to a since-frozen test still displays correctly.
  const unlisted = useMemo<TestDefinitionOption | null>(
    () => (value ? { id: 0, code: value, displayName: "", isActive: true, workflowType: "" } : null), [value]);
  const selected = options.find((o) => o.code === value) ?? (stored ? unlisted : null);
  const offered = stored ? options : activeOptions;
  const labelOf = (o: TestDefinitionOption) => {
    if (!o.displayName) return o.code;
    return `${o.code}: ${o.displayName}${stored && !o.isActive ? ` (${stored.frozen})` : ""}`;
  };

  // If editableCodes is passed, only offer options inside the set.
  const availableOptions = editableCodes
    ? offered.filter((o) => editableCodes.has(o.code))
    : offered;
  const loadFailed = stored && error;

  const picker = (
    <Autocomplete<TestDefinitionOption, false, false, false>
      size={size}
      sx={sx}
      options={availableOptions}
      value={selected}
      noOptionsText={loadFailed ? stored.loadFailed : "No such test. Add it in Test Master first."}
      getOptionLabel={labelOf}
      isOptionEqualToValue={(o, v) => o.code === v.code}
      onChange={(_e, newValue) => {
        onChange(newValue ? newValue.code : "");
      }}
      renderOption={(props, option) => (
        <li {...props} key={option.code}>
          {labelOf(option)}
        </li>
      )}
      renderInput={(params) => <TextField {...params} required={required} label={label} placeholder="e.g. TAMC, PATHOGEN_ECOLI" />}
    />
  );

  if (!stored) return picker;
  // The same wrapper with and without the error, so a retry does not remount the field.
  return (
    <Stack spacing={1}>
      {picker}
      {loadFailed && <Alert severity="error" action={<Button color="inherit" onClick={() => void reload().catch(() => undefined)}>{stored.retry}</Button>}>
        {stored.loadFailed}
      </Alert>}
    </Stack>
  );
}

function TestCodePickerWithHook(props: Omit<TestCodePickerProps, "testDefs">) {
  const defs = useTestDefinitions();
  return <TestCodePickerInner {...props} defs={defs} />;
}

// Single TestCode picker sourced from the Test Master (GET
// /masterdata/test-definitions). It only chooses tests that already exist;
// tests are created on the Test Master page, so a mistyped code can never
// become a regulated master record from here. The Autocomplete is not
// freeSolo, so typed text can never be emitted as a code.
export function TestCodePicker({ testDefs, ...props }: TestCodePickerProps) {
  if (testDefs) return <TestCodePickerInner {...props} defs={testDefs} />;
  return <TestCodePickerWithHook {...props} />;
}
