import { useState } from "react";
import { Alert, Box, Button, Link, MenuItem, Select, Skeleton, Stack, Typography } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { useTranslation } from "react-i18next";
import { ConfirmationDialog } from "../../../../components/ConfirmationDialog";
import { LoadErrorAlert } from "../../../../components/LoadErrorAlert";
import type { TestDefinitionOption } from "../../../../hooks/useTestDefinitions";
import type { DraftWorkflowStep } from "../testWizard/testFormModel";
import { WORKFLOW_TYPE_LABELS } from "./testMasterConstants";
import { useWorkflowStepsState } from "./useWorkflowStepsState";
import { WorkflowStepDialog } from "./WorkflowStepDialog";
import { WorkflowStepFormFields } from "./WorkflowStepFormFields";
import { WorkflowStepsTable } from "./WorkflowStepsTable";
import { WorkflowTypeSummary } from "./WorkflowTypeSummary";
import { isStepDrivenWorkflow, type WorkflowStepIncubationStage, type WorkflowStepItem } from "./workflowStepTypes";

export type { WorkflowStepIncubationStage, WorkflowStepItem };

const NON_STEP_HEADER_TYPES = [
  "Measurement",
  "Gravimetric",
  "Qualitative",
  "HplcMethodAssay",
  "IcpMethodAssay",
  "Titration",
  "UvSpectrophotometry"
];

export function WorkflowStepsSection({
  test,
  workflowTypes,
  onWorkflowTypeChanged,
  draftSteps,
  onDraftStepsChange,
  onDraftWorkflowTypeChange,
  mode = "inline",
  canManage = true,
  onDirtyChange,
  onStepsLoaded
}: {
  test: TestDefinitionOption;
  workflowTypes: string[];
  onWorkflowTypeChanged: () => void;
  draftSteps?: DraftWorkflowStep[];
  onDraftStepsChange?: (steps: DraftWorkflowStep[]) => void;
  onDraftWorkflowTypeChange?: (workflowType: string) => void;
  mode?: "inline" | "dialog";
  canManage?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onStepsLoaded?: (steps: WorkflowStepItem[]) => void;
}) {
  const { t } = useTranslation("masterData");
  const [changingType, setChangingType] = useState(false);
  const state = useWorkflowStepsState({
    test,
    mode,
    onWorkflowTypeChanged,
    draftSteps,
    onDraftStepsChange,
    onDraftWorkflowTypeChange,
    onDirtyChange,
    onStepsLoaded
  });

  const stepDriven = isStepDrivenWorkflow(test.workflowType);
  const wfLabel = t(`testMaster.constants.workflowTypes.${test.workflowType}`, {
    defaultValue: WORKFLOW_TYPE_LABELS[test.workflowType] ?? test.workflowType
  });

  return (
    <Box
      sx={
        mode === "inline"
          ? { p: 2, bgcolor: "background.default", borderTop: "1px solid", borderTopColor: "divider" }
          : undefined
      }
    >
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={1.5}
        sx={{
          alignItems: { xs: "stretch", sm: "center" },
          justifyContent: "space-between",
          mb: 1.5
        }}
      >
        <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap" }}>
          <Typography
            sx={{ fontWeight: mode === "dialog" ? 500 : 700, fontSize: 13 }}
            color={mode === "dialog" ? "text.secondary" : "text.primary"}
          >
            {NON_STEP_HEADER_TYPES.includes(test.workflowType)
              ? t("testMaster.workflowSteps.header.workflowType")
              : mode === "dialog"
                ? t("testMasterSteps.workflowTypeLabel")
                : t("testMaster.workflowSteps.header.workflowSteps")}
          </Typography>

          {stepDriven && mode === "dialog" && !changingType && (
            <>
              <Typography variant="body2" sx={{ fontWeight: 700 }}>
                {wfLabel}
              </Typography>
              {canManage && (
                <>
                  <Typography variant="body2" color="text.secondary">·</Typography>
                  <Link
                    component="button"
                    type="button"
                    underline="always"
                    variant="body2"
                    onClick={() => setChangingType(true)}
                    sx={{ minHeight: { xs: 44, sm: undefined } }}
                  >
                    {t("testMasterSteps.changeWorkflowType")}
                  </Link>
                  <Typography variant="caption" color="text.secondary">
                    {t("testMasterSteps.changeControlHint")}
                  </Typography>
                </>
              )}
            </>
          )}

          {stepDriven && canManage && (mode === "inline" || changingType) && (
            <>
              <Select
                size="small"
                value={test.workflowType}
                onChange={(e) => {
                  void state.changeWorkflowType(e.target.value).then((ok) => {
                    if (ok && mode === "dialog") setChangingType(false);
                  });
                }}
                inputProps={{ "aria-label": t("testMaster.workflowSteps.header.workflowTypeAria") }}
                sx={{ minHeight: { xs: 44, sm: undefined } }}
              >
                {workflowTypes
                  .filter((w) => w === "CountTest" || w === "Observation")
                  .map((w) => (
                    <MenuItem key={w} value={w}>
                      {t(`testMaster.constants.workflowTypes.${w}`, { defaultValue: WORKFLOW_TYPE_LABELS[w] ?? w })}
                    </MenuItem>
                  ))}
              </Select>
              {mode === "dialog" && changingType && (
                <Button size="small" onClick={() => setChangingType(false)} sx={{ minHeight: { xs: 44, sm: undefined } }}>
                  {t("testMasterSteps.changeWorkflowTypeCancel")}
                </Button>
              )}
            </>
          )}
        </Stack>

        {mode === "dialog" && stepDriven && canManage && (
          <Button
            ref={state.addButtonRef}
            variant="outlined"
            startIcon={<AddIcon />}
            onClick={(e) => state.openAddStep(e.currentTarget)}
            sx={{ textTransform: "none", whiteSpace: "nowrap", minHeight: { xs: 44, sm: undefined }, alignSelf: { xs: "flex-start", sm: "center" } }}
          >
            {t("testMasterSteps.addStepButton")}
          </Button>
        )}
      </Stack>

      {state.error && <Alert severity="error" sx={{ mb: 1.5 }}>{state.error}</Alert>}

      {!stepDriven ? (
        <WorkflowTypeSummary test={test} />
      ) : (
        <>
          {state.stepsLoadError && (
            <LoadErrorAlert message={state.stepsLoadError} onRetry={() => void state.loadSteps()} />
          )}

          {state.stepsLoading && state.effectiveSteps.length === 0 ? (
            <Skeleton variant="rounded" height={160} sx={{ mb: 1.5 }} />
          ) : (
            <WorkflowStepsTable
              steps={state.effectiveSteps}
              canManage={canManage}
              onMove={(id, dir, idx) => void state.move(id, dir, idx)}
              onEdit={(step, idx, trigger) => state.startEditStep(step, idx, trigger)}
              onDuplicate={(step, trigger) => state.startDuplicateStep(step, trigger)}
              onDelete={(stepId, trigger) => state.requestDeleteStep(stepId, trigger)}
            />
          )}

          {mode === "inline" && canManage ? (
            <>
              <Typography sx={{ fontWeight: 700, fontSize: 12, mb: 1 }}>
                {state.editingStepId
                  ? t("testMaster.workflowSteps.form.editStep")
                  : t("testMaster.workflowSteps.form.addStep")}
              </Typography>
              <WorkflowStepFormFields
                form={state.form}
                isDraftMode={state.isDraftMode}
                editingStepId={state.editingStepId}
                organisms={state.organisms}
                mediaProducts={state.mediaProducts}
                conditions={state.conditions}
                lookupsError={state.lookupsError}
                onRetryLookups={state.retryLookups}
                fieldConflicts={state.fieldConflicts}
                pendingPhenotypicTest={state.pendingPhenotypicTest}
                stepNameInputRef={state.stepNameInputRef}
                showActionButtons
                onFormChange={state.setForm}
                onStepTypeChange={state.changeStepType}
                onPendingPhenotypicTestChange={state.setPendingPhenotypicTest}
                onAddPhenotypicTest={state.addPhenotypicTest}
                onRemovePhenotypicTest={state.removePhenotypicTest}
                onAddMediaRow={state.addMediaRow}
                onUpdateMediaRow={state.updateMediaRow}
                onRemoveMediaRow={state.removeMediaRow}
                onSave={() => void state.saveStep()}
                onCancel={state.cancelEditStep}
              />
            </>
          ) : mode === "dialog" ? (
            <WorkflowStepDialog
              open={state.dialogOpen}
              editingStepId={state.editingStepId}
              saving={state.saving}
              isDirty={state.isDirty}
              conflict={state.conflict}
              reloading={state.reloading}
              deletedByOther={state.deletedByOther}
              reloadedNote={state.reloadedNote}
              fieldConflicts={state.fieldConflicts}
              lookupsError={state.lookupsError}
              onRetryLookups={state.retryLookups}
              onReloadLatest={() => void state.reloadLatestStep()}
              shouldFocusName={state.shouldFocusName}
              error={state.dialogError}
              form={state.form}
              organisms={state.organisms}
              mediaProducts={state.mediaProducts}
              conditions={state.conditions}
              pendingPhenotypicTest={state.pendingPhenotypicTest}
              stepNameInputRef={state.stepNameInputRef}
              onFormChange={state.setForm}
              onStepTypeChange={state.changeStepType}
              onPendingPhenotypicTestChange={state.setPendingPhenotypicTest}
              onAddPhenotypicTest={state.addPhenotypicTest}
              onRemovePhenotypicTest={state.removePhenotypicTest}
              onAddMediaRow={state.addMediaRow}
              onUpdateMediaRow={state.updateMediaRow}
              onRemoveMediaRow={state.removeMediaRow}
              onSave={() => void state.saveStep()}
              onClose={state.cancelEditStep}
            />
          ) : null}
        </>
      )}

      <ConfirmationDialog
        open={state.stepToDelete !== null}
        title={t("testMaster.workflowSteps.deleteDialog.title")}
        message={t("testMaster.workflowSteps.deleteDialog.message")}
        confirmText={t("testMaster.workflowSteps.deleteDialog.confirm")}
        destructive
        onConfirm={() => void state.confirmDeleteStep()}
        onCancel={state.cancelDeleteStep}
      />
      {state.gate.prompt}
    </Box>
  );
}
