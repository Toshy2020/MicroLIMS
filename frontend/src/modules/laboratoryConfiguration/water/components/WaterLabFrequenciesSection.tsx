import { Alert, Box, Button, Stack, Typography } from "@mui/material";
import { useTranslation } from "../../../../i18n";
import {
  StructuredFrequencyField,
  frequencyLabel,
  type FrequencyValue
} from "../../../../components/configHierarchy";
import { RecordChangedBanner } from "../../../../components/RecordChangedBanner";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";
import type { WaterPointLabFrequency } from "../waterConfigTypes";
import type { LabSectionGroup } from "./waterLimitHelpers";

interface WaterLabFrequenciesSectionProps {
  open: boolean;
  pointId: number | null;
  pointFrequency: FrequencyValue;
  labSections: LabSectionGroup[];
  labFrequencies: WaterPointLabFrequency[];
  editingLabId: number | null;
  editingFrequency: FrequencyValue;
  editingDirty?: boolean;
  ownershipUnknown?: boolean;
  onRetryOwnership?: () => void;
  labSavingId: number | null;
  labError: string | null;
  canConfigureLab: (group: LabSectionGroup) => boolean;
  onStartEditLab: (secId: number) => void;
  onEditingFrequencyChange: (v: FrequencyValue) => void;
  onSaveLabFrequency: (secId: number) => void;
  onResetLabFrequency: (secId: number) => void;
  onCancelEditLab: () => void;
  onReloadLabFrequency: (pointId: number, sectionId: number) => void;
}

export function WaterLabFrequenciesSection({
  open,
  pointId,
  pointFrequency,
  labSections,
  labFrequencies,
  editingLabId,
  editingFrequency,
  editingDirty = false,
  ownershipUnknown = false,
  onRetryOwnership,
  labSavingId,
  labError,
  canConfigureLab,
  onStartEditLab,
  onEditingFrequencyChange,
  onSaveLabFrequency,
  onResetLabFrequency,
  onCancelEditLab,
  onReloadLabFrequency
}: WaterLabFrequenciesSectionProps) {
  const { t } = useTranslation("labConfig");
  const cancelGuard = useDiscardGuard(editingLabId !== null && editingDirty && labSavingId === null, onCancelEditLab);

  return (
    <>
      {labError && <Alert severity="error" sx={{ mb: 1.5 }}>{labError}</Alert>}
      {ownershipUnknown && (
        <Alert
          severity="warning"
          sx={{ mb: 1.5 }}
          action={
            onRetryOwnership ? (
              <Button color="inherit" size="small" onClick={onRetryOwnership}>
                {t("water.page.retry")}
              </Button>
            ) : undefined
          }
        >
          {t("places.editableCodesUnknown")}
        </Alert>
      )}
      {!pointId ? (
        <Typography sx={{ fontSize: 13, color: "text.secondary" }}>
          {t("water.panel.saveFirstNote")}
        </Typography>
      ) : labSections.length === 0 ? (
        <Typography sx={{ fontSize: 13, color: "text.secondary" }}>
          {t("water.panel.assignFirstNote")}
        </Typography>
      ) : (
        <Stack spacing={1.5}>
          {labSections.map((sec) => {
            const override = labFrequencies.find((f) => f.sectionId === sec.id && f.frequencyType);
            const desc = override ? (override.description || frequencyLabel(override)) : t("water.panel.pointDefault");
            const editable = !ownershipUnknown && canConfigureLab(sec);
            const isEditing = editingLabId === sec.id;
            const isBusy = labSavingId === sec.id;

            return (
              <Box
                key={sec.id}
                data-testid={`lab-freq-row-${sec.code}`}
                sx={{
                  p: 1.5,
                  border: "1px solid",
                  borderColor: "divider",
                  borderRadius: 1.5,
                  bgcolor: editable || ownershipUnknown ? "background.paper" : "action.hover"
                }}
              >
                {open && override?.id != null && (
                  <RecordChangedBanner
                    type="waterPointLabFrequency"
                    id={override.id}
                    dirty={isEditing && editingDirty}
                    onReload={() => onReloadLabFrequency(pointId, sec.id)}
                  />
                )}
                <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
                  <Box>
                    <Typography sx={{ fontSize: 14, fontWeight: 600 }}>{sec.code}</Typography>
                    <Typography sx={{ fontSize: 13, color: override ? "text.primary" : "text.secondary" }}>
                      {desc}
                    </Typography>
                  </Box>
                  {editable ? (
                    !isEditing && (
                      <Stack direction="row" spacing={1}>
                        <Button size="small" onClick={() => onStartEditLab(sec.id)} disabled={isBusy}>
                          {t("water.panel.edit")}
                        </Button>
                        {override && (
                          <Button
                            size="small"
                            color="error"
                            onClick={() => onResetLabFrequency(sec.id)}
                            disabled={isBusy}
                          >
                            {t("water.panel.resetDefault")}
                          </Button>
                        )}
                      </Stack>
                    )
                  ) : !ownershipUnknown ? (
                    <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                      {t("water.panel.readOnly")}
                    </Typography>
                  ) : null}
                </Stack>

                {isEditing && (
                  <Box sx={{ mt: 1.5, pt: 1.5, borderTop: "1px solid", borderColor: "divider" }}>
                    <StructuredFrequencyField
                      idPrefix={`water-lab-frequency-${sec.id}`}
                      value={editingFrequency}
                      onChange={onEditingFrequencyChange}
                      weekdayRequired
                      inheritedHint={t("water.panel.inheritedHint", { value: frequencyLabel(pointFrequency) || t("water.panel.noFrequency") })}
                    />
                    <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
                      <Button
                        size="small"
                        variant="contained"
                        onClick={() => onSaveLabFrequency(sec.id)}
                        disabled={isBusy}
                      >
                        {t("water.panel.save")}
                      </Button>
                      <Button
                        size="small"
                        onClick={() => cancelGuard.requestClose()}
                        disabled={isBusy}
                      >
                        {t("water.panel.cancel")}
                      </Button>
                    </Stack>
                  </Box>
                )}
              </Box>
            );
          })}
        </Stack>
      )}
      {cancelGuard.confirmation}
    </>
  );
}
