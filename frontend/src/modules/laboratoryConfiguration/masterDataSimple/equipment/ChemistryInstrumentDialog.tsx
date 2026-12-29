import {
  Alert,
  Box,
  Button,
  FormControl,
  FormHelperText,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  TextField,
  Typography,
  useTheme
} from "@mui/material";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { FormDialog } from "../../../../components/lab";
import { ChangeReasonDialog } from "../../../../components/config/ChangeReasonDialog";
import { useTranslation } from "../../../../i18n";
import { formatLabCalendarDate } from "../../../../utils/formatDate";
import type { EquipmentItem } from "../../../inventory/equipment/types/equipmentTypes";
import type { LaboratorySection } from "../../../../services/laboratorySectionService";
import type { ConfiguredEquipmentSummary } from "../services/EquipmentConfigurationService";
import {
  CDS_SOFTWARE_OPTIONS,
  FP_INSTRUMENT_TYPES,
  formatEquipmentType
} from "./equipmentConstants";
import { useChemistryInstrumentForm } from "./useChemistryInstrumentForm";

interface ChemistryInstrumentDialogProps {
  open: boolean;
  editing: ConfiguredEquipmentSummary | null;
  prefillInventory?: EquipmentItem | null;
  inventory: EquipmentItem[];
  configuredCodes: Set<string>;
  mySections: LaboratorySection[];
  defaultSectionId?: number | "";
  dataSystemRequiredTypes: readonly string[] | null;
  rulesError?: string | null;
  onRetryRules?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onExited?: () => void;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function ChemistryInstrumentDialog({
  open,
  editing,
  prefillInventory = null,
  inventory,
  configuredCodes,
  mySections,
  defaultSectionId = "",
  dataSystemRequiredTypes,
  rulesError = null,
  onRetryRules,
  onDirtyChange,
  onExited,
  onClose,
  onSaved
}: ChemistryInstrumentDialogProps) {
  const { t } = useTranslation("masterData");
  const theme = useTheme();
  const state = useChemistryInstrumentForm({
    open,
    editing,
    prefillInventory,
    inventory,
    configuredCodes,
    mySections,
    defaultSectionId,
    dataSystemRequiredTypes,
    onDirtyChange,
    onClose,
    onSaved
  });

  const showCds = state.requiresDataSystem(state.form.type);
  const showSectionSelect = !editing && mySections.length > 1;

  return (
    <>
      <FormDialog
        open={open}
        title={
          editing
            ? t("equipmentSettings.chemistryDialog.editTitle", { code: state.activeCode })
            : t("equipmentSettings.chemistryDialog.addTitle")
        }
        onClose={() => {
          if (!state.reloading && !state.saving) state.guard.requestClose();
        }}
        onExited={onExited}
        onSubmit={state.handleSave}
        submitLabel={state.saving ? t("common.saving") : t("common.save")}
        submitDisabled={state.conflict || state.reloading || state.saveBlockedByRules}
        submitting={state.saving || state.reloading}
        error={state.dialogError}
      >
        {!state.rulesLoaded && (
          <Alert
            severity="warning"
            role="alert"
            action={
              onRetryRules ? (
                <Button color="inherit" size="small" onClick={onRetryRules} sx={{ minHeight: { xs: 44, sm: undefined } }}>
                  {t("equipmentSettings.rulesRetry")}
                </Button>
              ) : undefined
            }
          >
            {rulesError ?? t("equipmentSettings.rulesLoadError")}
          </Alert>
        )}

        {state.conflict && (
          <Alert
            severity="warning"
            icon={<WarningAmberIcon fontSize="small" />}
            role="alert"
            sx={{
              bgcolor: theme.custom.status.inconclusive.bg,
              color: theme.custom.status.inconclusive.text,
              border: `1px solid ${theme.custom.status.inconclusive.border}`
            }}
          >
            <Typography variant="body2" sx={{ fontWeight: 700 }}>
              {t("equipmentSettings.conflictTitle")}
            </Typography>
            <Typography variant="body2" sx={{ mt: 0.5 }}>
              {t("equipmentSettings.conflictDesc")}
            </Typography>
            <Button
              size="small"
              variant="outlined"
              color="inherit"
              disabled={state.reloading}
              onClick={() => void state.handleReload()}
              sx={{
                mt: 1,
                minHeight: { xs: 44, sm: undefined },
                borderColor: theme.custom.status.inconclusive.border,
                fontWeight: 600
              }}
            >
              {t("equipmentSettings.reloadLatest")}
            </Button>
          </Alert>
        )}

        {state.reloadedNote && (
          <Alert severity={Object.keys(state.fieldConflicts).length > 0 || state.connectionChangedByOther ? "warning" : "info"} role="status">
            {Object.keys(state.fieldConflicts).length > 0
              ? t("equipmentSettings.reloadedConflictNote")
              : t("equipmentSettings.reloadedNote")}
            {state.connectionChangedByOther && (
              <Typography variant="body2" sx={{ mt: 0.5, fontWeight: 600 }}>
                {t("equipmentSettings.record.chemistry.connectionChangedByOther")}
              </Typography>
            )}
          </Alert>
        )}

        {!editing && (
          <FormControl fullWidth size="small" required error={!!state.fieldErrors.inventory}>
            <InputLabel id="chem-inventory-label">
              {t("equipmentSettings.chemistryDialog.inventoryLabel")}
            </InputLabel>
            <Select<number | "">
              labelId="chem-inventory-label"
              label={t("equipmentSettings.chemistryDialog.inventoryLabel")}
              value={state.form.inventoryId}
              onChange={(e) => e.target.value !== "" && state.pickInventory(Number(e.target.value))}
            >
              {state.availableInventory.length === 0 && (
                <MenuItem value="" disabled>
                  {t("equipmentSettings.chemistryDialog.noUnconfiguredAssets")}
                </MenuItem>
              )}
              {state.availableInventory.map((item) => (
                <MenuItem key={item.id} value={item.id}>
                  {item.code}: {item.instrumentType}
                  {item.manufacturerName ? ` (${item.manufacturerName})` : ""}
                </MenuItem>
              ))}
            </Select>
            {state.fieldErrors.inventory && <FormHelperText>{state.fieldErrors.inventory}</FormHelperText>}
          </FormControl>
        )}

        {state.shownInventory && (
          <Paper variant="outlined" sx={{ p: 1.5 }}>
            <Typography sx={{ fontSize: 12, color: "text.secondary", mb: 0.5 }}>
              {t("equipmentSettings.chemistryDialog.fromRegisterTitle")}
            </Typography>
            <Typography sx={{ fontSize: 13 }}>
              {t("equipmentSettings.chemistryDialog.serialLine", {
                manufacturer: state.shownInventory.manufacturerName ?? t("common.dash"),
                serial: state.shownInventory.serialNumber ?? t("common.dash"),
                location: state.shownInventory.location ?? t("common.dash")
              })}
            </Typography>
            <Typography sx={{ fontSize: 13 }}>
              {t("equipmentSettings.chemistryDialog.firmwareLine", {
                firmware: state.shownInventory.firmwareVersion ?? t("common.dash"),
                date: state.shownInventory.calibrationDueDate
                  ? formatLabCalendarDate(state.shownInventory.calibrationDueDate)
                  : t("common.dash")
              })}
            </Typography>
          </Paper>
        )}

        {showSectionSelect && (
          <FormControl fullWidth size="small" required error={!!state.fieldErrors.section}>
            <InputLabel id="chem-section-label">
              {t("equipmentSettings.chemistryDialog.sectionLabel")}
            </InputLabel>
            <Select<number | "">
              labelId="chem-section-label"
              label={t("equipmentSettings.chemistryDialog.sectionLabel")}
              value={state.form.sectionId}
              onChange={(e) => {
                state.setFieldErrors((prev) => ({ ...prev, section: undefined }));
                state.setForm((prev) => ({
                  ...prev,
                  sectionId: e.target.value === "" ? "" : Number(e.target.value)
                }));
              }}
            >
              {mySections.map((sec) => (
                <MenuItem key={sec.sectionId} value={sec.sectionId}>
                  {sec.sectionName}
                </MenuItem>
              ))}
            </Select>
            {(state.fieldErrors.section || state.fieldConflicts.sectionId) && (
              <FormHelperText>{state.fieldErrors.section ?? state.fieldConflicts.sectionId}</FormHelperText>
            )}
          </FormControl>
        )}

        <FormControl fullWidth size="small" required>
          <InputLabel id="chem-type-label">
            {t("equipmentSettings.chemistryDialog.typeLabel")}
          </InputLabel>
          <Select
            labelId="chem-type-label"
            label={t("equipmentSettings.chemistryDialog.typeLabel")}
            value={state.form.type}
            disabled={!state.rulesLoaded}
            onChange={(e) => {
              const newType = e.target.value;
              state.setFieldErrors((prev) => ({ ...prev, cds: undefined }));
              state.setForm((prev) => ({
                ...prev,
                type: newType,
                cdsSoftware: state.rulesLoaded && !state.requiresDataSystem(newType) ? "" : prev.cdsSoftware,
                name:
                  state.autoName && state.shownInventory
                    ? [state.shownInventory.manufacturerName, formatEquipmentType(newType, t)]
                        .filter(Boolean)
                        .join(" ")
                    : prev.name
              }));
            }}
          >
            {FP_INSTRUMENT_TYPES.map((ft) => (
              <MenuItem key={ft.value} value={ft.value}>
                {formatEquipmentType(ft.value, t)}
              </MenuItem>
            ))}
          </Select>
          {state.fieldConflicts.type && <FormHelperText>{state.fieldConflicts.type}</FormHelperText>}
        </FormControl>

        {showCds && (
          <FormControl fullWidth size="small" required error={!!state.fieldErrors.cds}>
            <InputLabel id="chem-cds-label">
              {t("equipmentSettings.chemistryDialog.cdsLabel")}
            </InputLabel>
            <Select
              labelId="chem-cds-label"
              label={t("equipmentSettings.chemistryDialog.cdsLabel")}
              value={state.form.cdsSoftware}
              onChange={(e) => {
                state.setFieldErrors((prev) => ({ ...prev, cds: undefined }));
                state.setForm((prev) => ({ ...prev, cdsSoftware: e.target.value }));
              }}
            >
              {CDS_SOFTWARE_OPTIONS.map((c) => (
                <MenuItem key={c.value} value={c.value}>
                  {c.label}
                </MenuItem>
              ))}
            </Select>
            {(state.fieldErrors.cds || state.fieldConflicts.cdsSoftware) && (
              <FormHelperText>{state.fieldErrors.cds ?? state.fieldConflicts.cdsSoftware}</FormHelperText>
            )}
          </FormControl>
        )}

        <Box>
          <TextField
            size="small"
            fullWidth
            label={t("equipmentSettings.chemistryDialog.nameLabel")}
            required
            value={state.form.name}
            error={!!state.fieldErrors.name}
            onChange={(e) => {
              state.setAutoName(false);
              state.setFieldErrors((prev) => ({ ...prev, name: undefined }));
              state.setForm((prev) => ({ ...prev, name: e.target.value }));
            }}
            helperText={
              state.fieldErrors.name ??
              state.fieldConflicts.name ??
              t("equipmentSettings.chemistryDialog.nameHelper")
            }
            slotProps={{ htmlInput: { maxLength: 100 } }}
          />
        </Box>
      </FormDialog>

      <ChangeReasonDialog
        open={state.pendingReasonEdit !== null}
        title={t("equipmentSettings.chemistryDialog.reasonDialogTitle")}
        message={t("equipmentSettings.chemistryDialog.reasonDialogMessage")}
        confirmText={t("equipmentSettings.chemistryDialog.reasonDialogConfirm")}
        loading={state.reasonSaving}
        error={state.reasonError}
        onConfirm={state.handleConfirmReasonEdit}
        onCancel={() => {
          if (!state.reasonSaving) {
            state.setPendingReasonEdit(null);
            state.setReasonError(null);
          }
        }}
      />
      {state.guard.confirmation}
    </>
  );
}
