import { Alert, Autocomplete, Button, Chip, Stack, TextField, Tooltip, type SxProps, type Theme } from "@mui/material";
import { useTestDefinitions, TestDefinitionOption } from "../hooks/useTestDefinitions";
import { useTranslation } from "../i18n";
import type { ExternalTestDefs } from "./TestCodePicker";

interface TestCodePickerMultiProps {
  value: string[];
  onChange: (codes: string[]) => void;
  label?: string;
  sx?: SxProps<Theme>;
  editableCodes?: Set<string>;
  ownershipUnknown?: boolean;
  testDefs?: ExternalTestDefs;
}

function TestCodePickerMultiInner({
  value,
  onChange,
  label = "Assigned Tests",
  sx,
  editableCodes,
  ownershipUnknown = false,
  defs
}: Omit<TestCodePickerMultiProps, "testDefs"> & { defs: ExternalTestDefs }) {
  const { t } = useTranslation("common");
  const { options, error, reload } = defs;
  const activeOptions = defs.activeOptions ?? options.filter((o) => o.isActive);

  if (error) {
    return (
      <Stack spacing={1} sx={sx}>
        <Alert
          severity="error"
          role="alert"
          action={
            <Button color="inherit" size="small" onClick={() => void reload().catch(() => {})}>
              {t("actions.retry")}
            </Button>
          }
        >
          {t("components.testCodePicker.loadFailed", { defaultValue: "Could not load the test list." })}
        </Alert>
        {value.length > 0 && (
          <Stack direction="row" spacing={0.5} sx={{ flexWrap: "wrap", rowGap: 0.5 }}>
            {value.map((code) => (
              <Chip key={code} label={code} size="small" />
            ))}
          </Stack>
        )}
      </Stack>
    );
  }

  // Looked up against the full list (not just activeOptions) so tests
  // already assigned before being frozen still render as tags.
  const selected = options.filter((o) => value.includes(o.code));

  // If ownership is unknown, do not offer any new editable options.
  const availableOptions = ownershipUnknown
    ? []
    : editableCodes
      ? activeOptions.filter((o) => editableCodes.has(o.code))
      : activeOptions;

  return (
    <Autocomplete<TestDefinitionOption, true, false, false>
      multiple
      size="small"
      sx={sx}
      disabled={ownershipUnknown}
      options={availableOptions}
      value={selected}
      noOptionsText="No such test. Add it in Test Master first."
      getOptionLabel={(o) => `${o.code}: ${o.displayName}`}
      isOptionEqualToValue={(o, v) => o.code === v.code}
      onChange={(_e, newValue) => {
        if (ownershipUnknown) return;
        const codes = newValue.map((item) => item.code);
        // Preserve locked codes from other labs that cannot be removed
        if (editableCodes) {
          for (const code of value) {
            if (!editableCodes.has(code) && !codes.includes(code)) {
              codes.push(code);
            }
          }
        }
        onChange(codes);
      }}
      renderOption={(props, option) => (
        <li {...props} key={option.code}>
          {`${option.code}: ${option.displayName}`}
        </li>
      )}
      renderValue={(tagValue, getItemProps) =>
        tagValue.map((option, index) => {
          const { key, onDelete, ...chipProps } = getItemProps({ index });
          const isLocked = ownershipUnknown || (editableCodes ? !editableCodes.has(option.code) : false);
          if (isLocked) {
            const sectionName = ownershipUnknown
              ? ""
              : (option.section?.name || "Owned by another laboratory");
            return sectionName ? (
              <Tooltip title={sectionName} key={key}>
                <span>
                  <Chip label={option.code} size="small" {...chipProps} />
                </span>
              </Tooltip>
            ) : (
              <Chip label={option.code} size="small" key={key} {...chipProps} />
            );
          }
          return <Chip label={option.code} size="small" key={key} onDelete={onDelete} {...chipProps} />;
        })
      }
      renderInput={(params) => <TextField {...params} label={label} placeholder="e.g. TAMC, PATHOGEN_ECOLI" />}
    />
  );
}

function TestCodePickerMultiWithHook(props: Omit<TestCodePickerMultiProps, "testDefs">) {
  const defs = useTestDefinitions();
  return <TestCodePickerMultiInner {...props} defs={defs} />;
}

// Multi-select version of TestCodePicker - for screens that assign
// several tests at once (an Item's AssignedTests, a WaterSamplingPoint's
// AssignedTestCodes). Same Test Master source; it only chooses existing
// tests (tests are created on the Test Master page). Not freeSolo, so typed
// text can never be emitted as a code.
export function TestCodePickerMulti({ testDefs, ...props }: TestCodePickerMultiProps) {
  if (testDefs) return <TestCodePickerMultiInner {...props} defs={testDefs} />;
  return <TestCodePickerMultiWithHook {...props} />;
}
