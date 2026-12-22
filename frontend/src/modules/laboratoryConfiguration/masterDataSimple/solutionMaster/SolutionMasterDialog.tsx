import { useState, useEffect, useMemo, useRef } from "react";
import {
  Box,
  Alert,
  Typography
} from "@mui/material";
import { FormDialog } from "../../../../components/lab";
import { DraftGuard } from "../../../../components/DraftGuard";
import { toast } from "sonner";
import { useTranslation } from "../../../../i18n";
import { RecordChangedBanner } from "../../../../components/RecordChangedBanner";
import { noteOwnSave } from "../../../../hooks/useRecordChanged";
import {
  SolutionMaster,
  SolutionType,
  ShelfLifeUnit,
  TitrantStrengthUnit,
  StandardizationMode,
  SaveSolutionMasterRequest,
  SolutionMasterService,
  isGeneralSolutionType
} from "../services/SolutionMasterService";
import { MaterialMasterEntry } from "../services/MaterialMasterService";
import { LaboratorySection } from "../../../../services/laboratorySectionService";
import {
  SolutionFormState,
  SolutionFieldKey,
  ComponentRowState,
  createInitialSolutionFormState,
  solutionEntityToFormState,
  validateSolutionForm,
  formToSaveRequest,
  getAvailableMaterialEntries,
  getAvailableReferenceTitrants,
  getAvailableSourceSolutions,
  createEmptyComponentRow
} from "./solutionForm";
import { SolutionGeneralSection } from "./SolutionGeneralSection";
import { SolutionPhSection } from "./SolutionPhSection";
import { SolutionComponentsSection } from "./SolutionComponentsSection";
import { SolutionTitrantSection } from "./SolutionTitrantSection";
import { ReasonDialog } from "./ReasonDialog";

export interface SolutionMasterDialogProps {
  open: boolean;
  editingEntry: SolutionMaster | null;
  solutions: SolutionMaster[];
  materialMasters: MaterialMasterEntry[];
  sections: LaboratorySection[];
  mySections: LaboratorySection[];
  onClose: () => void;
  onSuccess: () => void;
  resolveSectionDisplay: (secId: number, secNameProp?: string) => string;
  onDirtyChange?: (dirty: boolean) => void;
  guardSearch?: boolean;
}

export function SolutionMasterDialog({
  open,
  editingEntry,
  solutions,
  materialMasters,
  sections,
  mySections,
  onClose,
  onSuccess,
  resolveSectionDisplay,
  onDirtyChange,
  guardSearch = true
}: SolutionMasterDialogProps) {
  const { t } = useTranslation("masterData");
  const [form, setForm] = useState<SolutionFormState>(() =>
    editingEntry
      ? solutionEntityToFormState(editingEntry)
      : createInitialSolutionFormState(mySections.length === 1 ? mySections[0].sectionId : "")
  );

  const [dialogError, setDialogError] = useState<string | null>(null);
  // Client-side validation errors, shown on the field instead of the top alert.
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<SolutionFieldKey, string>>>({});
  const [saving, setSaving] = useState(false);
  const [saveReasonDialogOpen, setSaveReasonDialogOpen] = useState(false);
  const [saveReason, setSaveReason] = useState("");
  const [pendingSavePayload, setPendingSavePayload] = useState<SaveSolutionMasterRequest | null>(null);

  // The record as last loaded for this dialog. A user-requested reload from the
  // "changed by someone else" banner replaces it, so the next save carries the new version.
  const [reloadedEntry, setReloadedEntry] = useState<SolutionMaster | null>(null);
  useEffect(() => setReloadedEntry(null), [editingEntry]);
  const initialSnapshotRef = useRef<string>(
    JSON.stringify(
      editingEntry
        ? solutionEntityToFormState(editingEntry)
        : createInitialSolutionFormState(mySections.length === 1 ? mySections[0].sectionId : "")
    )
  );
  const formIsDirty = open && JSON.stringify(form) !== initialSnapshotRef.current;

  useEffect(() => {
    onDirtyChange?.(formIsDirty);
  }, [formIsDirty, onDirtyChange]);

  const reloadLatest = async () => {
    if (!editingEntry) return;
    try {
      const fresh = await SolutionMasterService.getById(editingEntry.id);
      setReloadedEntry(fresh);
      const nextForm = solutionEntityToFormState(fresh);
      setForm(nextForm);
      initialSnapshotRef.current = JSON.stringify(nextForm);
      setFieldErrors({});
      setDialogError(null);
    } catch {
      setDialogError(t("solutionMaster.dialog.reloadError"));
    }
  };

  const wasOpenRef = useRef(false);
  const lastEditIdRef = useRef<number | null>(null);

  useEffect(() => {
    const editId = editingEntry?.id ?? null;
    const justOpened = open && !wasOpenRef.current;
    const switchedRecord = open && editId !== lastEditIdRef.current;
    wasOpenRef.current = open;
    lastEditIdRef.current = editId;

    if (!justOpened && !switchedRecord) return;

    if (editingEntry) {
      const nextForm = solutionEntityToFormState(editingEntry);
      setForm(nextForm);
      initialSnapshotRef.current = JSON.stringify(nextForm);
    } else {
      const defaultSecId = mySections.length === 1 ? mySections[0].sectionId : "";
      const nextForm = createInitialSolutionFormState(defaultSecId);
      setForm(nextForm);
      initialSnapshotRef.current = JSON.stringify(nextForm);
    }
    setDialogError(null);
    setFieldErrors({});
    setSaving(false);
    setSaveReasonDialogOpen(false);
    setSaveReason("");
    setPendingSavePayload(null);
  }, [open, editingEntry, mySections]);

  const currentSectionId = useMemo(() => {
    if (editingEntry) return editingEntry.sectionId;
    if (form.sectionId) return Number(form.sectionId);
    if (mySections.length === 1) return mySections[0].sectionId;
    return null;
  }, [editingEntry, form.sectionId, mySections]);

  const availableMaterialEntries = useMemo(() => {
    return getAvailableMaterialEntries(currentSectionId, materialMasters, editingEntry);
  }, [currentSectionId, materialMasters, editingEntry]);

  const availablePhAdjustingEntries = useMemo(() => {
    return availableMaterialEntries.filter((m) => m.category === "Reagent");
  }, [availableMaterialEntries]);

  const availableTitrantStandardEntries = useMemo(() => {
    return availableMaterialEntries.filter(
      (m) => m.category === "PrimaryStandard"
    );
  }, [availableMaterialEntries]);

  const availableReferenceTitrants = useMemo(() => {
    return getAvailableReferenceTitrants(currentSectionId, solutions, editingEntry);
  }, [currentSectionId, solutions, editingEntry]);

  const availableSourceSolutions = useMemo(() => {
    return getAvailableSourceSolutions(currentSectionId, solutions, editingEntry);
  }, [currentSectionId, solutions, editingEntry]);

  const updateFormField = <K extends keyof SolutionFormState>(field: K, value: SolutionFormState[K]) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const clearFieldError = (key: SolutionFieldKey) => {
    setFieldErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));
  };

  const handleAddComponentRow = () => {
    setForm((prev) => ({
      ...prev,
      components: [...prev.components, createEmptyComponentRow()]
    }));
  };

  const handleRemoveComponentRow = (index: number) => {
    setForm((prev) => ({
      ...prev,
      components: prev.components.filter((_, i) => i !== index)
    }));
  };

  const handleMoveComponentRow = (index: number, direction: "up" | "down") => {
    setForm((prev) => {
      const copy = [...prev.components];
      const targetIndex = direction === "up" ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= copy.length) return prev;
      const temp = copy[index];
      copy[index] = copy[targetIndex];
      copy[targetIndex] = temp;
      return { ...prev, components: copy };
    });
  };

  const handleComponentChange = (index: number, field: keyof ComponentRowState, value: string | number) => {
    setForm((prev) => {
      const copy = [...prev.components];
      copy[index] = { ...copy[index], [field]: value };
      return { ...prev, components: copy };
    });
  };

  const handleInitiateSave = () => {
    setDialogError(null);
    setFieldErrors({});
    const validationError = validateSolutionForm(
      form,
      {
        isEditing: Boolean(editingEntry),
        hasMultipleSections: mySections.length > 1,
        editingEntryId: editingEntry?.id
      },
      t
    );
    if (validationError) {
      if (validationError.field) setFieldErrors({ [validationError.field]: validationError.message });
      else setDialogError(validationError.message);
      return;
    }

    const payload = formToSaveRequest(form, currentSectionId);
    if (editingEntry) {
      setPendingSavePayload(payload);
      setSaveReason("");
      setSaveReasonDialogOpen(true);
    } else {
      executeCreate(payload);
    }
  };

  const executeCreate = async (payload: SaveSolutionMasterRequest) => {
    setSaving(true);
    setDialogError(null);
    try {
      await SolutionMasterService.create(payload);
      toast.success(t("solutionMaster.dialog.createdToast", { name: payload.name }));
      onDirtyChange?.(false);
      onClose();
      onSuccess();
    } catch (err: unknown) {
      const errorObj = err as { response?: { data?: { message?: string } }; message?: string };
      setDialogError(errorObj.response?.data?.message ?? errorObj.message ?? t("solutionMaster.dialog.createError"));
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmSaveWithReason = async () => {
    if (!editingEntry || !pendingSavePayload) return;
    const trimmedReason = saveReason.trim();
    if (!trimmedReason) return;

    setSaving(true);
    try {
      const finalPayload: SaveSolutionMasterRequest = { ...pendingSavePayload, reason: trimmedReason };
      await SolutionMasterService.update(editingEntry.id, finalPayload, (reloadedEntry ?? editingEntry).version);
      noteOwnSave("solutionMaster", editingEntry.id);
      toast.success(t("solutionMaster.dialog.updatedToast", { name: editingEntry.name }));
      setSaveReasonDialogOpen(false);
      setPendingSavePayload(null);
      onDirtyChange?.(false);
      onClose();
      onSuccess();
    } catch (err: unknown) {
      const errorObj = err as { response?: { data?: { message?: string } }; message?: string };
      setDialogError(errorObj.response?.data?.message ?? errorObj.message ?? t("solutionMaster.dialog.updateError"));
      setSaveReasonDialogOpen(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <DraftGuard dirty={formIsDirty} guardSearch={guardSearch} />
      <FormDialog
        open={open}
        title={editingEntry ? t("solutionMaster.dialog.editTitle", { name: editingEntry.name }) : t("solutionMaster.dialog.addTitle")}
        onClose={onClose}
        onSubmit={handleInitiateSave}
        submitLabel={saving ? t("solutionMaster.dialog.saving") : editingEntry ? t("common.saveChanges") : t("solutionMaster.dialog.createButton")}
        submitting={saving}
        error={dialogError}
        maxWidth="md"
      >
          {editingEntry && (
            <RecordChangedBanner
              type="solutionMaster"
              id={editingEntry.id}
              dirty={formIsDirty}
              onReload={() => void reloadLatest()}
            />
          )}
          <SolutionGeneralSection
            name={form.name}
            type={form.type}
            shelfLifeValue={form.shelfLifeValue}
            shelfLifeUnit={form.shelfLifeUnit}
            storageCondition={form.storageCondition}
            finalVolumeMl={form.finalVolumeMl}
            instructions={form.instructions}
            sectionId={form.sectionId}
            sterilizationRequired={form.sterilizationRequired}
            releaseRequired={form.releaseRequired}
            onSterilizationRequiredChange={(val) => updateFormField("sterilizationRequired", val)}
            onReleaseRequiredChange={(val) => updateFormField("releaseRequired", val)}
            isEditing={Boolean(editingEntry)}
            sections={sections}
            mySections={mySections}
            errors={fieldErrors}
            onNameChange={(val) => { clearFieldError("name"); updateFormField("name", val); }}
            onTypeChange={(val: SolutionType) => updateFormField("type", val)}
            onShelfLifeValueChange={(val) => { clearFieldError("shelfLife"); updateFormField("shelfLifeValue", val); }}
            onShelfLifeUnitChange={(val: ShelfLifeUnit) => updateFormField("shelfLifeUnit", val)}
            onStorageConditionChange={(val) => { clearFieldError("storage"); updateFormField("storageCondition", val); }}
            onFinalVolumeMlChange={(val) => { clearFieldError("finalVolume"); updateFormField("finalVolumeMl", val); }}
            onInstructionsChange={(val) => { clearFieldError("instructions"); updateFormField("instructions", val); }}
            onSectionIdChange={(val) => { clearFieldError("section"); updateFormField("sectionId", val); }}
          />

          <SolutionPhSection
            phTarget={form.phTarget}
            phTolerance={form.phTolerance}
            phAdjustingEntryId={form.phAdjustingEntryId}
            availablePhAdjustingEntries={availablePhAdjustingEntries}
            errors={fieldErrors}
            onPhTargetChange={(val) => { clearFieldError("phTarget"); updateFormField("phTarget", val); }}
            onPhToleranceChange={(val) => { clearFieldError("phTolerance"); updateFormField("phTolerance", val); }}
            onPhAdjustingEntryIdChange={(val) => { clearFieldError("phAdjuster"); updateFormField("phAdjustingEntryId", val); }}
          />

          <SolutionComponentsSection
            components={form.components}
            availableMaterialEntries={availableMaterialEntries}
            availableSourceSolutions={availableSourceSolutions}
            allowPreparedSolution={isGeneralSolutionType(form.type)}
            onAddComponent={handleAddComponentRow}
            onRemoveComponent={handleRemoveComponentRow}
            onMoveComponent={handleMoveComponentRow}
            onComponentChange={handleComponentChange}
          />

          {form.type === "Titrant" && (
            <SolutionTitrantSection
              nominalStrength={form.nominalStrength}
              strengthUnit={form.strengthUnit}
              standardizationMode={form.standardizationMode}
              standardEntryId={form.standardEntryId}
              equivalenceMgPerMl={form.equivalenceMgPerMl}
              referenceSolutionId={form.referenceSolutionId}
              blankRequired={form.blankRequired}
              replicateCount={form.replicateCount}
              factorMin={form.factorMin}
              factorMax={form.factorMax}
              maxRsdPercent={form.maxRsdPercent}
              validityDays={form.validityDays}
              availableTitrantStandardEntries={availableTitrantStandardEntries}
              availableReferenceTitrants={availableReferenceTitrants}
              onNominalStrengthChange={(val) => updateFormField("nominalStrength", val)}
              onStrengthUnitChange={(val: TitrantStrengthUnit) => updateFormField("strengthUnit", val)}
              onStandardizationModeChange={(val: StandardizationMode) => updateFormField("standardizationMode", val)}
              onStandardEntryIdChange={(val) => updateFormField("standardEntryId", val)}
              onEquivalenceMgPerMlChange={(val) => updateFormField("equivalenceMgPerMl", val)}
              onReferenceSolutionIdChange={(val) => updateFormField("referenceSolutionId", val)}
              onBlankRequiredChange={(val) => updateFormField("blankRequired", val)}
              onReplicateCountChange={(val) => updateFormField("replicateCount", val)}
              onFactorMinChange={(val) => updateFormField("factorMin", val)}
              onFactorMaxChange={(val) => updateFormField("factorMax", val)}
              onMaxRsdPercentChange={(val) => updateFormField("maxRsdPercent", val)}
              onValidityDaysChange={(val) => updateFormField("validityDays", val)}
            />
          )}
      </FormDialog>

      {/* Audit Reason Dialog for Editing Solution */}
      <ReasonDialog
        open={saveReasonDialogOpen}
        title={t("solutionMaster.dialog.reasonTitle")}
        onClose={() => {
          if (!saving) setSaveReasonDialogOpen(false);
        }}
        onConfirm={handleConfirmSaveWithReason}
        confirmText={t("solutionMaster.dialog.reasonConfirm")}
        confirmColor="primary"
        loading={saving}
        loadingText={t("solutionMaster.dialog.saving")}
        reason={saveReason}
        onReasonChange={setSaveReason}
        label={t("solutionMaster.dialog.reasonLabel")}
        placeholder={t("solutionMaster.dialog.reasonPlaceholder")}
        disabled={!saveReason.trim() || saving}
      >
        <Alert severity="info" sx={{ fontSize: 13 }}>
          {t("solutionMaster.dialog.reasonGmpNote")}
        </Alert>

        {editingEntry && (
          <Box
            sx={{
              p: 1.5,
              bgcolor: "background.default",
              borderRadius: 1,
              border: "1px solid",
              borderColor: "divider"
            }}
          >
            <Typography variant="body2">
              {t("solutionMaster.dialog.reasonSolutionLabel")} <strong>{editingEntry.name}</strong>
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {t("solutionMaster.dialog.reasonMeta", {
                type: t(`solutionMasterPage.types.${editingEntry.type}`, { defaultValue: editingEntry.type }),
                section: resolveSectionDisplay(editingEntry.sectionId, editingEntry.sectionName)
              })}
            </Typography>
          </Box>
        )}
      </ReasonDialog>
    </>
  );
}
