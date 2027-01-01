import type { RefObject } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  FormControlLabel,
  FormHelperText,
  IconButton,
  MenuItem,
  Select,
  Stack,
  TextField,
  Tooltip,
  Typography
} from "@mui/material";
import DeleteIcon from "@mui/icons-material/Delete";
import { useTranslation } from "react-i18next";
import { MediaProductPicker } from "../../../../components/MediaProductPicker";
import {
  incubationConditionLabel,
  type MediaIncubationConditionOption,
  type MediaProductOption
} from "../../../../services/masterDataOptions";
import {
  PHENOTYPIC_TEST_TYPES,
  PHENOTYPIC_TEST_TYPE_LABELS,
  STEP_TYPES,
  STEP_TYPES_REQUIRING_ORGANISM,
  STEP_TYPES_SINGLE_MEDIA,
  STEP_TYPES_SUPPORTING_PHOTO,
  STEP_TYPES_WITH_NO_MEDIA,
  type StepFormState,
  type StepMediaRow
} from "./testMasterConstants";
import { stepTypeReadableLabel, type OrganismOption } from "./workflowStepTypes";

interface WorkflowStepFormFieldsProps {
  form: StepFormState;
  isDraftMode: boolean;
  editingStepId: number | null;
  organisms: OrganismOption[];
  mediaProducts: MediaProductOption[];
  conditions: MediaIncubationConditionOption[];
  lookupsError?: boolean;
  onRetryLookups?: () => void;
  fieldConflicts?: Record<string, string>;
  pendingPhenotypicTest: string;
  stepNameInputRef: RefObject<HTMLInputElement | null>;
  showActionButtons?: boolean;
  onFormChange: (next: StepFormState) => void;
  onStepTypeChange: (stepType: string) => void;
  onPendingPhenotypicTestChange: (value: string) => void;
  onAddPhenotypicTest: () => void;
  onRemovePhenotypicTest: (type: string) => void;
  onAddMediaRow: () => void;
  onUpdateMediaRow: (index: number, patch: Partial<StepMediaRow>) => void;
  onRemoveMediaRow: (index: number) => void;
  onSave?: () => void;
  onCancel?: () => void;
}

export function WorkflowStepFormFields({
  form,
  isDraftMode,
  editingStepId,
  organisms,
  mediaProducts,
  conditions,
  lookupsError = false,
  onRetryLookups,
  fieldConflicts = {},
  pendingPhenotypicTest,
  stepNameInputRef,
  showActionButtons = true,
  onFormChange,
  onStepTypeChange,
  onPendingPhenotypicTestChange,
  onAddPhenotypicTest,
  onRemovePhenotypicTest,
  onAddMediaRow,
  onUpdateMediaRow,
  onRemoveMediaRow,
  onSave,
  onCancel
}: WorkflowStepFormFieldsProps) {
  const { t } = useTranslation("masterData");
  const needsOrganism = STEP_TYPES_REQUIRING_ORGANISM.includes(form.stepType);
  const hasNoMedia = STEP_TYPES_WITH_NO_MEDIA.includes(form.stepType);
  const isSingleMedia = STEP_TYPES_SINGLE_MEDIA.includes(form.stepType);
  const isConfirmatory = form.stepType === "ConfirmatoryPlating";
  const isBiochemical = form.stepType === "BiochemicalTest";
  const supportsPhoto = STEP_TYPES_SUPPORTING_PHOTO.includes(form.stepType);

  return (
    <>
      {lookupsError && (
        <Alert
          severity="error"
          sx={{ mb: 1.5 }}
          action={
            onRetryLookups ? (
              <Button color="inherit" size="small" onClick={onRetryLookups}>
                {t("testMasterSteps.retry")}
              </Button>
            ) : undefined
          }
        >
          {t("testMasterSteps.lookupsLoadError")}
        </Alert>
      )}
      <Stack useFlexGap direction="row" spacing={1.5} sx={{ flexWrap: "wrap", alignItems: "center" }}>
        <TextField
          size="small"
          label={t("testMaster.workflowSteps.form.stepName")}
          inputRef={stepNameInputRef}
          placeholder={t("testMaster.workflowSteps.form.stepNamePlaceholder")}
          value={form.stepName ?? ""}
          onChange={(e) => onFormChange({ ...form, stepName: e.target.value })}
          helperText={fieldConflicts.stepName}
          error={Boolean(fieldConflicts.stepName)}
          sx={{ minWidth: 180 }}
        />
        {isBiochemical && (
          <Stack useFlexGap direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
            <Select
              size="small"
              displayEmpty
              value={pendingPhenotypicTest}
              onChange={(e) => onPendingPhenotypicTestChange(e.target.value as string)}
              sx={{ minWidth: 180 }}
              inputProps={{ "aria-label": t("testMaster.workflowSteps.form.phenotypicAria") }}
            >
              <MenuItem value="">
                <em>{t("testMaster.workflowSteps.form.phenotypicPlaceholder")}</em>
              </MenuItem>
              {PHENOTYPIC_TEST_TYPES.filter((pt) => !form.phenotypicTestTypes.includes(pt)).map((pt) => (
                <MenuItem key={pt} value={pt}>
                  {t(`testMaster.constants.phenotypicTypes.${pt}`, { defaultValue: PHENOTYPIC_TEST_TYPE_LABELS[pt] ?? pt })}
                </MenuItem>
              ))}
            </Select>
            <Button size="small" variant="outlined" disabled={!pendingPhenotypicTest} onClick={onAddPhenotypicTest}>
              {t("testMaster.workflowSteps.form.add")}
            </Button>
            {form.phenotypicTestTypes.map((pt) => (
              <Chip
                key={pt}
                size="small"
                label={t(`testMaster.constants.phenotypicTypes.${pt}`, { defaultValue: PHENOTYPIC_TEST_TYPE_LABELS[pt] ?? pt })}
                onDelete={() => onRemovePhenotypicTest(pt)}
              />
            ))}
            {fieldConflicts.phenotypicTestTypes && (
              <FormHelperText error>{fieldConflicts.phenotypicTestTypes}</FormHelperText>
            )}
          </Stack>
        )}
        <Box>
          <Select
            size="small"
            value={form.stepType}
            onChange={(e) => onStepTypeChange(e.target.value)}
            sx={{ minWidth: 180 }}
            inputProps={{ "aria-label": t("testMaster.workflowSteps.form.stepTypeAria") }}
          >
            {STEP_TYPES.map((st) => (
              <MenuItem key={st} value={st}>
                {stepTypeReadableLabel(st, t)}
              </MenuItem>
            ))}
          </Select>
          {fieldConflicts.stepType && <FormHelperText error>{fieldConflicts.stepType}</FormHelperText>}
        </Box>
        <FormControlLabel
          control={
            <Checkbox
              checked={!!form.isFinalStep}
              onChange={(e) => onFormChange({ ...form, isFinalStep: e.target.checked })}
            />
          }
          label={t("testMaster.workflowSteps.form.finalStep")}
        />
        {fieldConflicts.isFinalStep && <FormHelperText error>{fieldConflicts.isFinalStep}</FormHelperText>}
        {form.stepType === "PlateCount" && (
          <FormControlLabel
            control={
              <Checkbox
                checked={!!form.requiresIncubationTransfer}
                onChange={(e) =>
                  onFormChange({
                    ...form,
                    requiresIncubationTransfer: e.target.checked,
                    ...(e.target.checked
                      ? {}
                      : { stage2TempMin: undefined, stage2TempMax: undefined, stage2IncubationMinHours: undefined, stage2IncubationMaxHours: undefined })
                  })
                }
              />
            }
            label={t("testMaster.workflowSteps.form.requiresTransfer")}
          />
        )}
        {supportsPhoto && (
          <FormControlLabel
            control={<Checkbox checked={!!form.photoRequired} onChange={(e) => onFormChange({ ...form, photoRequired: e.target.checked })} />}
            label={t("testMaster.workflowSteps.form.photoRequiredAtReading")}
          />
        )}
        {fieldConflicts.photoRequired && <FormHelperText error>{fieldConflicts.photoRequired}</FormHelperText>}
        {showActionButtons && editingStepId && onCancel && (
          <Button onClick={onCancel}>{t("testMaster.workflowSteps.form.cancel")}</Button>
        )}
        {showActionButtons && onSave && (
          <Button variant="contained" onClick={onSave}>
            {editingStepId ? t("testMaster.workflowSteps.form.saveChanges") : t("testMaster.workflowSteps.form.addStep")}
          </Button>
        )}
      </Stack>

      {form.stepType === "PlateCount" && form.requiresIncubationTransfer && (
        <Box sx={{ mt: 1.5, p: 1.5, bgcolor: "background.paper", border: "1px solid", borderColor: "divider", borderRadius: 1 }}>
          <Typography sx={{ fontWeight: 700, fontSize: 12, mb: 1, color: "text.primary" }}>
            {t("testMaster.workflowSteps.form.stage2Title")}
          </Typography>
          <Stack useFlexGap direction="row" spacing={1.5} sx={{ flexWrap: "wrap", alignItems: "center" }}>
            <TextField size="small" type="number" label={t("testMaster.workflowSteps.form.stage2TempMin")} value={form.stage2TempMin ?? ""} onChange={(e) => onFormChange({ ...form, stage2TempMin: e.target.value })} helperText={fieldConflicts.stage2TempMin} error={Boolean(fieldConflicts.stage2TempMin)} sx={{ width: 140 }} />
            <TextField size="small" type="number" label={t("testMaster.workflowSteps.form.stage2TempMax")} value={form.stage2TempMax ?? ""} onChange={(e) => onFormChange({ ...form, stage2TempMax: e.target.value })} helperText={fieldConflicts.stage2TempMax} error={Boolean(fieldConflicts.stage2TempMax)} sx={{ width: 140 }} />
            <TextField size="small" type="number" label={t("testMaster.workflowSteps.form.stage2MinHours")} value={form.stage2IncubationMinHours ?? ""} onChange={(e) => onFormChange({ ...form, stage2IncubationMinHours: e.target.value })} helperText={fieldConflicts.stage2IncubationMinHours} error={Boolean(fieldConflicts.stage2IncubationMinHours)} sx={{ width: 140 }} />
            <TextField size="small" type="number" label={t("testMaster.workflowSteps.form.stage2MaxHours")} value={form.stage2IncubationMaxHours ?? ""} onChange={(e) => onFormChange({ ...form, stage2IncubationMaxHours: e.target.value })} helperText={fieldConflicts.stage2IncubationMaxHours} error={Boolean(fieldConflicts.stage2IncubationMaxHours)} sx={{ width: 140 }} />
          </Stack>
        </Box>
      )}

      {needsOrganism && (
        <Stack direction="column" spacing={0.5} sx={{ alignItems: "flex-start", mt: 1.5 }}>
          <Select<number | "">
            size="small"
            displayEmpty
            value={form.targetOrganismId ?? ""}
            onChange={(e) => onFormChange({ ...form, targetOrganismId: e.target.value === "" ? null : Number(e.target.value) })}
            sx={{ minWidth: 220 }}
            inputProps={{ "aria-label": t("testMaster.workflowSteps.form.targetOrganismAria") }}
          >
            <MenuItem value="">
              <em>{t("testMaster.workflowSteps.form.targetOrganismPlaceholder")}</em>
            </MenuItem>
            {organisms.map((o) => (
              <MenuItem key={o.id} value={o.id}>
                {o.scientificName}
              </MenuItem>
            ))}
          </Select>
          {fieldConflicts.targetOrganismId && <FormHelperText error>{fieldConflicts.targetOrganismId}</FormHelperText>}
        </Stack>
      )}

      {!hasNoMedia && (
        <Box sx={{ mt: 1.5 }}>
          <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", mb: 0.5 }}>
            <Typography sx={{ fontWeight: 700, fontSize: 12 }}>{t("testMaster.workflowSteps.form.stepMedia")}</Typography>
            {isSingleMedia && (
              <Typography variant="caption" sx={{ color: "text.secondary" }}>
                {t("testMaster.workflowSteps.form.singleMediaHint")}
              </Typography>
            )}
          </Stack>
          {fieldConflicts.stepMedia && (
            <Alert severity="warning" sx={{ mb: 1 }}>{fieldConflicts.stepMedia}</Alert>
          )}
          {!isDraftMode && editingStepId && (
            <Alert severity="info" sx={{ mb: 1, maxWidth: 520 }}>
              {t("testMaster.workflowSteps.form.replaceMediaInfo")}
            </Alert>
          )}
          <Typography variant="caption" sx={{ color: "text.secondary", display: "block", mb: 1 }}>
            {t("testMaster.workflowSteps.form.mediaHelp")}
          </Typography>
          <Stack spacing={1}>
            {form.stepMedia.map((row, idx) => {
              const productConditions = row.mediaProductId !== "" ? conditions.filter((c) => c.mediaProductId === row.mediaProductId) : [];
              return (
                <Stack useFlexGap key={idx} direction="row" spacing={1.5} sx={{ alignItems: "center", flexWrap: "wrap" }}>
                  <MediaProductPicker
                    label={t("testMaster.workflowSteps.form.cultureMediaProduct")}
                    value={row.mediaProductId === "" ? null : row.mediaProductId}
                    options={mediaProducts}
                    onChange={(id) => onUpdateMediaRow(idx, { mediaProductId: id ?? "" })}
                    sx={{ minWidth: 240 }}
                  />
                  <Select<number | "">
                    size="small"
                    displayEmpty
                    value={row.mediaIncubationConditionId}
                    disabled={productConditions.length === 0}
                    onChange={(e) => onUpdateMediaRow(idx, { mediaIncubationConditionId: e.target.value === "" ? "" : Number(e.target.value) })}
                    sx={{ minWidth: 240 }}
                    inputProps={{ "aria-label": t("testMaster.workflowSteps.form.incubationConditionAria") }}
                  >
                    <MenuItem value="">
                      <em>{t("testMaster.workflowSteps.form.incubationConditionPlaceholder")}</em>
                    </MenuItem>
                    {productConditions.map((c) => (
                      <MenuItem key={c.id} value={c.id}>
                        {incubationConditionLabel(c)}
                      </MenuItem>
                    ))}
                  </Select>
                  {row.mediaProductId !== "" && productConditions.length === 0 && (
                    <Typography variant="caption" sx={{ color: "text.secondary" }}>
                      {t("testMaster.workflowSteps.form.noConditions")}
                    </Typography>
                  )}
                  {!isConfirmatory && (
                    <FormControlLabel
                      control={<Checkbox checked={row.isRequired} onChange={(e) => onUpdateMediaRow(idx, { isRequired: e.target.checked })} />}
                      label={t("testMaster.workflowSteps.form.required")}
                    />
                  )}
                  <Typography variant="caption" sx={{ color: "text.secondary" }}>
                    {t("testMaster.workflowSteps.form.order", { order: idx + 1 })}
                  </Typography>
                  <Tooltip title={t("testMaster.workflowSteps.form.removeMedium")}>
                    <IconButton size="small" color="error" onClick={() => onRemoveMediaRow(idx)} aria-label={t("testMaster.workflowSteps.form.removeMedium")}>
                      <DeleteIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </Stack>
              );
            })}
          </Stack>
          <Button size="small" sx={{ mt: 1 }} disabled={isSingleMedia && form.stepMedia.length >= 1} onClick={onAddMediaRow}>
            {t("testMaster.workflowSteps.form.addMedium")}
          </Button>
        </Box>
      )}
    </>
  );
}
