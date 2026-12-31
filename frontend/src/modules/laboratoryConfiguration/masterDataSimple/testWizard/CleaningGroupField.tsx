import { FormControl, FormControlLabel, FormHelperText, FormLabel, Radio, RadioGroup, Typography } from "@mui/material";
import { useTranslation } from "../../../../i18n";
import type { CleaningGroup } from "../../../../services/masterDataOptions";
import type { TestFormModel } from "./testFormModel";

const UV_SCAN: CleaningGroup = "UvScan";
const CLEANING_GROUPS: CleaningGroup[] = [UV_SCAN, "OtherTest"];

interface Props {
  model: Pick<TestFormModel, "workflowType" | "cleaningGroup">;
  set: (patch: Partial<TestFormModel>) => void;
  error?: string;
}

// The group of a test in after cleaning. Shown with the basics, and again beside the area tick when
// that tick is what first brings finished product into the test.
export function CleaningGroupField({ model, set, error }: Props) {
  const { t } = useTranslation("masterData");
  const groupLocked = model.workflowType === "UvSpectrophotometry";

  return (
    <FormControl component="fieldset" required={!groupLocked} error={Boolean(error)}>
      <FormLabel component="legend" sx={{ fontSize: 14, mb: 0.75 }}>
        {t("testWizard.basics.cleaningGroup.label")}
      </FormLabel>
      <RadioGroup
        name="cleaningGroup"
        value={groupLocked ? UV_SCAN : model.cleaningGroup}
        onChange={(e) => set({ cleaningGroup: e.target.value as CleaningGroup })}
        sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 2 }}
      >
        {CLEANING_GROUPS.map((group) => (
          <FormControlLabel
            key={group}
            value={group}
            disabled={groupLocked}
            control={<Radio size="small" />}
            label={
              <>
                <Typography component="span" sx={{ display: "block", fontSize: 14, fontWeight: 600 }}>
                  {t(`testWizard.basics.cleaningGroup.${group}`)}
                </Typography>
                <Typography component="span" sx={{ display: "block", fontSize: 12, color: "text.secondary" }}>
                  {t(`testWizard.basics.cleaningGroup.${group}Hint`)}
                </Typography>
              </>
            }
            sx={{ m: 0, p: 1, alignItems: "flex-start", border: "1px solid", borderColor: "divider", borderRadius: 1.5 }}
          />
        ))}
      </RadioGroup>
      <FormHelperText>
        {error ||
          t(groupLocked ? "testWizard.basics.cleaningGroup.uvLocked" : "testWizard.basics.cleaningGroup.helper")}
      </FormHelperText>
    </FormControl>
  );
}
