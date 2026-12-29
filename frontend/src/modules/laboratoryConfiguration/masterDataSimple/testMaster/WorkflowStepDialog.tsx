import { useState, type RefObject } from "react";
import { Alert, Box, Button, CircularProgress, Typography, useTheme } from "@mui/material";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { useTranslation } from "react-i18next";
import { ConfirmationDialog } from "../../../../components/ConfirmationDialog";
import { FloatingDialog } from "../../../../components/FloatingDialog";
import type { MediaIncubationConditionOption, MediaProductOption } from "../../../../services/masterDataOptions";
import type { StepFormState, StepMediaRow } from "./testMasterConstants";
import { WorkflowStepFormFields } from "./WorkflowStepFormFields";
import type { OrganismOption } from "./workflowStepTypes";

interface WorkflowStepDialogProps {
  open: boolean;
  editingStepId: number | null;
  saving: boolean;
  isDirty: boolean;
  conflict: boolean;
  reloading: boolean;
  deletedByOther: boolean;
  reloadedNote: boolean;
  fieldConflicts: Record<string, string>;
  lookupsError: boolean;
  onRetryLookups: () => void;
  onReloadLatest: () => void;
  shouldFocusName: boolean;
  error: string | null;
  form: StepFormState;
  organisms: OrganismOption[];
  mediaProducts: MediaProductOption[];
  conditions: MediaIncubationConditionOption[];
  pendingPhenotypicTest: string;
  stepNameInputRef: RefObject<HTMLInputElement | null>;
  onFormChange: (next: StepFormState) => void;
  onStepTypeChange: (stepType: string) => void;
  onPendingPhenotypicTestChange: (value: string) => void;
  onAddPhenotypicTest: () => void;
  onRemovePhenotypicTest: (type: string) => void;
  onAddMediaRow: () => void;
  onUpdateMediaRow: (index: number, patch: Partial<StepMediaRow>) => void;
  onRemoveMediaRow: (index: number) => void;
  onSave: () => void;
  onClose: () => void;
}

export function WorkflowStepDialog({
  open,
  editingStepId,
  saving,
  isDirty,
  conflict,
  reloading,
  deletedByOther,
  reloadedNote,
  fieldConflicts,
  lookupsError,
  onRetryLookups,
  onReloadLatest,
  shouldFocusName,
  error,
  form,
  organisms,
  mediaProducts,
  conditions,
  pendingPhenotypicTest,
  stepNameInputRef,
  onFormChange,
  onStepTypeChange,
  onPendingPhenotypicTestChange,
  onAddPhenotypicTest,
  onRemovePhenotypicTest,
  onAddMediaRow,
  onUpdateMediaRow,
  onRemoveMediaRow,
  onSave,
  onClose
}: WorkflowStepDialogProps) {
  const { t } = useTranslation("masterData");
  const theme = useTheme();
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const busy = saving || reloading;
  const hasFieldConflicts = Object.keys(fieldConflicts).length > 0;

  const requestClose = () => {
    if (busy) return;
    if (isDirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };

  return (
    <>
      <FloatingDialog
        open={open}
        busy={busy}
        title={
          editingStepId
            ? t("testMaster.workflowSteps.form.editStep")
            : t("testMaster.workflowSteps.form.addStep")
        }
        onClose={requestClose}
        onEntered={() => {
          if (shouldFocusName) stepNameInputRef.current?.focus();
        }}
        maxWidth="md"
        actions={
          <>
            <Button onClick={requestClose} variant="outlined" disabled={busy}>
              {t("testMaster.workflowSteps.form.cancel")}
            </Button>
            <Button
              variant="contained"
              onClick={onSave}
              disabled={busy || conflict || deletedByOther}
              startIcon={saving ? <CircularProgress size={16} color="inherit" /> : undefined}
            >
              {editingStepId
                ? t("testMaster.workflowSteps.form.saveChanges")
                : t("testMaster.workflowSteps.form.addStep")}
            </Button>
          </>
        }
      >
        <Box sx={{ pt: 0.5, display: "flex", flexDirection: "column", gap: 1.5 }}>
          {conflict && (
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
              <Typography variant="body2" sx={{ fontWeight: 700 }}>{t("testMasterSteps.conflictTitle")}</Typography>
              <Typography variant="body2" sx={{ mt: 0.5 }}>{t("testMasterSteps.conflictDesc")}</Typography>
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
            <Alert severity="error" role="alert">
              {t("testMasterSteps.stepDeleted")}
            </Alert>
          )}
          {reloadedNote && !deletedByOther && (
            <Alert severity={hasFieldConflicts ? "warning" : "info"} role="status">
              {hasFieldConflicts ? t("testMasterSteps.reloadedConflictNote") : t("testMasterSteps.reloadedNote")}
            </Alert>
          )}
          {error && <Alert severity="error" role="alert">{error}</Alert>}
          <WorkflowStepFormFields
            form={form}
            isDraftMode={false}
            editingStepId={editingStepId}
            organisms={organisms}
            mediaProducts={mediaProducts}
            conditions={conditions}
            lookupsError={lookupsError}
            onRetryLookups={onRetryLookups}
            fieldConflicts={fieldConflicts}
            pendingPhenotypicTest={pendingPhenotypicTest}
            stepNameInputRef={stepNameInputRef}
            showActionButtons={false}
            onFormChange={onFormChange}
            onStepTypeChange={onStepTypeChange}
            onPendingPhenotypicTestChange={onPendingPhenotypicTestChange}
            onAddPhenotypicTest={onAddPhenotypicTest}
            onRemovePhenotypicTest={onRemovePhenotypicTest}
            onAddMediaRow={onAddMediaRow}
            onUpdateMediaRow={onUpdateMediaRow}
            onRemoveMediaRow={onRemoveMediaRow}
          />
        </Box>
      </FloatingDialog>

      <ConfirmationDialog
        open={confirmDiscard}
        title={t("scope.discardTitle", { ns: "common" })}
        message={t("scope.discardMessage", { ns: "common" })}
        confirmText={t("scope.discardConfirm", { ns: "common" })}
        destructive
        onCancel={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setConfirmDiscard(false);
          onClose();
        }}
      />
    </>
  );
}
