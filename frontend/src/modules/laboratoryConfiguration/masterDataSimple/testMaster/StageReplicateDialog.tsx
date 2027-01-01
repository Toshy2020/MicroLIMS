import {
  Alert,
  Button,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
  useTheme
} from "@mui/material";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { useTranslation } from "react-i18next";
import { FloatingDialog } from "../../../../components/FloatingDialog";
import type {
  ProductionStageRole,
  TestDefinitionStageReplicateDto
} from "../../../../services/masterDataOptions";

interface StageReplicateDialogProps {
  open: boolean;
  editingReplicate: TestDefinitionStageReplicateDto | null;
  availableRoles: ProductionStageRole[];
  role: ProductionStageRole | "";
  sampleReplicates: string;
  saving: boolean;
  reloading: boolean;
  conflict: boolean;
  deletedByOther: boolean;
  reloadedNote: boolean;
  fieldConflict: string | null;
  dialogError: string | null;
  onRoleChange: (role: ProductionStageRole) => void;
  onSampleReplicatesChange: (value: string) => void;
  onRequestClose: () => void;
  onSave: () => void;
  onReloadLatest: () => void;
}

export function StageReplicateDialog({
  open,
  editingReplicate,
  availableRoles,
  role,
  sampleReplicates,
  saving,
  reloading,
  conflict,
  deletedByOther,
  reloadedNote,
  fieldConflict,
  dialogError,
  onRoleChange,
  onSampleReplicatesChange,
  onRequestClose,
  onSave,
  onReloadLatest
}: StageReplicateDialogProps) {
  const { t } = useTranslation("masterData");
  const theme = useTheme();
  const busy = saving || reloading;

  return (
    <FloatingDialog
      open={open}
      busy={busy}
      title={
        editingReplicate
          ? t("testMaster.stageReplicates.dialog.editTitle", { role: editingReplicate.role })
          : t("testMaster.stageReplicates.dialog.addTitle")
      }
      onClose={() => { if (!busy) onRequestClose(); }}
      maxWidth="xs"
      actions={
        <>
          <Button onClick={onRequestClose} variant="outlined" disabled={busy}>
            {t("testMaster.stageReplicates.dialog.cancel")}
          </Button>
          <Button variant="contained" onClick={onSave} disabled={busy || conflict || deletedByOther}>
            {saving
              ? t("testMaster.stageReplicates.dialog.saving")
              : editingReplicate
                ? t("testMaster.stageReplicates.dialog.saveChanges")
                : t("testMaster.stageReplicates.dialog.add")}
          </Button>
        </>
      }
    >
      {conflict && (
        <Alert
          severity="warning"
          icon={<WarningAmberIcon fontSize="small" />}
          role="alert"
          sx={{
            mb: 2,
            bgcolor: theme.custom.status.inconclusive.bg,
            color: theme.custom.status.inconclusive.text,
            border: `1px solid ${theme.custom.status.inconclusive.border}`
          }}
        >
          <Typography variant="body2" sx={{ fontWeight: 700 }}>{t("testMasterSteps.stageReplicateConflictTitle")}</Typography>
          <Typography variant="body2" sx={{ mt: 0.5 }}>{t("testMasterSteps.stageReplicateConflictDesc")}</Typography>
          <Button
            size="small"
            variant="outlined"
            color="inherit"
            disabled={reloading}
            onClick={onReloadLatest}
            sx={{ mt: 1, minHeight: { xs: 44, sm: 0 }, borderColor: theme.custom.status.inconclusive.border }}
          >
            {t("testMasterSteps.reloadLatest")}
          </Button>
        </Alert>
      )}
      {deletedByOther && (
        <Alert severity="error" role="alert" sx={{ mb: 2 }}>
          {t("testMasterSteps.stageReplicateDeleted")}
        </Alert>
      )}
      {reloadedNote && !deletedByOther && (
        <Alert severity={fieldConflict ? "warning" : "info"} role="status" sx={{ mb: 2 }}>
          {fieldConflict ?? t("testMasterSteps.stageReplicateReloadedNote")}
        </Alert>
      )}
      {dialogError && <Alert severity="error" sx={{ mb: 2 }}>{dialogError}</Alert>}
      <Stack spacing={2} sx={{ pt: 1 }}>
        {editingReplicate ? (
          <TextField
            size="small"
            label={t("testMaster.stageReplicates.dialog.stageRoleLabel")}
            value={editingReplicate.role}
            disabled
            fullWidth
          />
        ) : (
          <FormControl size="small" fullWidth required>
            <InputLabel id="stage-rep-role-select-label">{t("testMaster.stageReplicates.dialog.stageRoleLabel")}</InputLabel>
            <Select<ProductionStageRole>
              labelId="stage-rep-role-select-label"
              label={t("testMaster.stageReplicates.dialog.stageRoleLabel")}
              value={role as ProductionStageRole}
              onChange={(e) => onRoleChange(e.target.value as ProductionStageRole)}
              inputProps={{ "aria-label": t("testMaster.stageReplicates.dialog.stageRoleLabel") }}
            >
              {availableRoles.map((r) => (
                <MenuItem key={r} value={r}>
                  {r}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        )}
        <TextField
          size="small"
          type="number"
          label={t("testMaster.stageReplicates.dialog.sampleReplicatesLabel")}
          placeholder={t("testMaster.stageReplicates.dialog.sampleReplicatesPlaceholder")}
          value={sampleReplicates}
          onChange={(e) => onSampleReplicatesChange(e.target.value)}
          slotProps={{ htmlInput: { min: 1, step: 1 } }}
          error={Boolean(fieldConflict)}
          helperText={fieldConflict ?? t("testMaster.stageReplicates.dialog.sampleReplicatesHelper")}
          required
          fullWidth
        />
      </Stack>
    </FloatingDialog>
  );
}
