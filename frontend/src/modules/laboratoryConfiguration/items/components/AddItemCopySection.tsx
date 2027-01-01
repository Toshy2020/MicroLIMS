import { Autocomplete, Box, Checkbox, FormControlLabel, Stack, TextField, Typography } from "@mui/material";
import { useTranslation } from "../../../../i18n";
import type { Item } from "../services/ItemService";

interface AddItemCopySectionProps {
  sourceOptions: Item[];
  sourceItem: Item | null;
  loadingSourceItems: boolean;
  showCopySection: boolean;
  copySpecifications: boolean;
  copyAutoAssignedTests: boolean;
  onEnsureLoaded: () => void;
  onPickSource: (item: Item | null) => void;
  onCopySpecificationsChange: (checked: boolean) => void;
  onCopyAutoAssignedTestsChange: (checked: boolean) => void;
}

export function AddItemCopySection({
  sourceOptions,
  sourceItem,
  loadingSourceItems,
  showCopySection,
  copySpecifications,
  copyAutoAssignedTests,
  onEnsureLoaded,
  onPickSource,
  onCopySpecificationsChange,
  onCopyAutoAssignedTestsChange
}: AddItemCopySectionProps) {
  const { t } = useTranslation("labConfig");
  return (
    <Box sx={{ p: showCopySection ? 1.5 : 0, border: showCopySection ? "1px solid" : "none", borderColor: "divider", borderRadius: 1 }}>
      <Autocomplete
        size="small"
        options={sourceOptions}
        value={sourceItem}
        loading={loadingSourceItems}
        onOpen={onEnsureLoaded}
        onChange={(_, value) => onPickSource(value)}
        getOptionLabel={(o) => `${o.name} (${o.code})`}
        isOptionEqualToValue={(a, b) => a.id === b.id}
        renderInput={(params) => (
          <TextField
            {...params}
            size="small"
            label={t("items.addDialog.copyFromLabel")}
            placeholder={t("items.addDialog.copyFromPlaceholder")}
          />
        )}
      />
      {showCopySection && (
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ mt: 1 }}>
          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={copySpecifications}
                onChange={(e) => onCopySpecificationsChange(e.target.checked)}
              />
            }
            label={t("items.addDialog.copySpecifications")}
          />
          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={copyAutoAssignedTests}
                onChange={(e) => onCopyAutoAssignedTestsChange(e.target.checked)}
              />
            }
            label={t("items.addDialog.copyAutoAssignedTests")}
          />
        </Stack>
      )}
      {showCopySection && (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
          {t("items.addDialog.copyNote")}
        </Typography>
      )}
    </Box>
  );
}
