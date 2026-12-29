import { Alert, Autocomplete, Button, Chip, Stack, TextField, Tooltip } from "@mui/material";
import { useTranslation } from "../../../../i18n";
import { useTestDefinitions } from "../../../../hooks/useTestDefinitions";
import type { ExternalTestDefs } from "../../../../components/TestCodePicker";

interface PathogenPickerProps {
  value: string[];
  onChange: (codes: string[]) => void;
  editableCodes?: Set<string>;
  ownershipUnknown?: boolean;
  testDefs?: ExternalTestDefs;
}

function PathogenPickerInner({
  value,
  onChange,
  editableCodes,
  ownershipUnknown = false,
  defs
}: Omit<PathogenPickerProps, "testDefs"> & { defs: ExternalTestDefs }) {
  const { t } = useTranslation("labConfig");
  const { options, error, reload } = defs;

  if (error) {
    return (
      <Stack spacing={1}>
        <Alert
          severity="error"
          role="alert"
          action={
            <Button color="inherit" size="small" onClick={() => void reload().catch(() => {})}>
              {t("afterCleaning.page.retry")}
            </Button>
          }
        >
          {t("afterCleaning.prep.testDefsLoadError")}
        </Alert>
        {value.length > 0 && (
          <Stack direction="row" spacing={0.5} sx={{ flexWrap: "wrap", rowGap: 0.5 }}>
            {value.map((code) => (
              <Chip key={code} size="small" label={code} />
            ))}
          </Stack>
        )}
      </Stack>
    );
  }

  const pathogens = options.filter((o) => o.workflowType === "Observation" && (o.isActive || value.includes(o.code)));
  const availablePathogens = ownershipUnknown
    ? []
    : pathogens.filter((o) => !editableCodes || editableCodes.has(o.code));

  const label = (code: string) => {
    const o = options.find((x) => x.code === code);
    return o?.displayName && o.displayName !== code ? `${o.displayName} (${code})` : code;
  };

  return (
    <Autocomplete
      multiple
      size="small"
      disabled={ownershipUnknown}
      options={availablePathogens.map((o) => o.code)}
      value={value}
      onChange={(_, codes) => {
        if (ownershipUnknown) return;
        if (editableCodes) {
          const locked = value.filter((c) => !editableCodes.has(c));
          const merged = Array.from(new Set([...locked, ...codes]));
          onChange(merged);
        } else {
          onChange(codes);
        }
      }}
      getOptionLabel={label}
      filterSelectedOptions
      renderValue={(codes, getItemProps) =>
        codes.map((code, index) => {
          const { key, ...itemProps } = getItemProps({ index });
          const isLocked = ownershipUnknown || (editableCodes ? !editableCodes.has(code) : false);
          if (isLocked) {
            const { onDelete: _onDelete, ...chipProps } = itemProps;
            if (ownershipUnknown) {
              return <Chip key={key} size="small" label={label(code)} {...chipProps} />;
            }
            const opt = options.find((x) => x.code === code);
            const sectionName = opt?.section?.name || t("places.otherLabReadOnly", { defaultValue: "Owned by another laboratory" });
            return (
              <Tooltip key={key} title={sectionName}>
                <span>
                  <Chip size="small" label={label(code)} {...chipProps} />
                </span>
              </Tooltip>
            );
          }
          return <Chip key={key} size="small" label={label(code)} {...itemProps} />;
        })
      }
      renderInput={(params) => (
        <TextField {...params} label={t("afterCleaning.pathogen.label")} placeholder={value.length === 0 ? t("afterCleaning.pathogen.placeholder") : undefined} />
      )}
      noOptionsText={t("afterCleaning.pathogen.noOptions")}
    />
  );
}

function PathogenPickerWithHook(props: Omit<PathogenPickerProps, "testDefs">) {
  const defs = useTestDefinitions();
  return <PathogenPickerInner {...props} defs={defs} />;
}

// Multi-select limited to pathogen tests (Test Master workflow type
// "Observation"). Codes already configured stay visible even if the test
// has since been frozen.
export function PathogenPicker({ testDefs, ...props }: PathogenPickerProps) {
  if (testDefs) return <PathogenPickerInner {...props} defs={testDefs} />;
  return <PathogenPickerWithHook {...props} />;
}
