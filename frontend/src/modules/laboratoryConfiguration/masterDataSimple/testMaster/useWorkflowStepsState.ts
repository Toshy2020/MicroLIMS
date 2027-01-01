import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import axios from "axios";
import type { TestDefinitionOption } from "../../../../hooks/useTestDefinitions";
import { useMediaProducts } from "../../../../hooks/useMediaProducts";
import { ChangeControlPromptCancelled, useChangeControlGate } from "../../../../hooks/useChangeControlGate";
import { masterDataOptions, type MediaIncubationConditionOption } from "../../../../services/masterDataOptions";
import type { DraftWorkflowStep } from "../testWizard/testFormModel";
import { STEP_TYPES_SUPPORTING_PHOTO, defaultStepForm, validateStepForm, type StepFormState, type StepMediaRow } from "./testMasterConstants";
import { buildStepPayload, draftStepsToViewItems, mergeReloadedStepForm, stepFormsEqual, stepToFormState, type OrganismOption, type WorkflowStepItem } from "./workflowStepTypes";

interface UseWorkflowStepsStateParams {
  test: TestDefinitionOption;
  mode: "inline" | "dialog";
  onWorkflowTypeChanged: () => void;
  draftSteps?: DraftWorkflowStep[];
  onDraftStepsChange?: (steps: DraftWorkflowStep[]) => void;
  onDraftWorkflowTypeChange?: (workflowType: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onStepsLoaded?: (steps: WorkflowStepItem[]) => void;
}

export function useWorkflowStepsState({
  test,
  mode,
  onWorkflowTypeChanged,
  draftSteps,
  onDraftStepsChange,
  onDraftWorkflowTypeChange,
  onDirtyChange,
  onStepsLoaded
}: UseWorkflowStepsStateParams) {
  const { t } = useTranslation("masterData");
  const isDraftMode = draftSteps !== undefined && onDraftStepsChange !== undefined;
  const [steps, setSteps] = useState<WorkflowStepItem[]>([]);
  const [stepsLoading, setStepsLoading] = useState(!isDraftMode);
  const [stepsLoadError, setStepsLoadError] = useState<string | null>(null);
  const [organisms, setOrganisms] = useState<OrganismOption[]>([]);
  const { options: mediaProducts } = useMediaProducts();
  const [conditions, setConditions] = useState<MediaIncubationConditionOption[]>([]);
  const [lookupsError, setLookupsError] = useState(false);
  const [lookupsRetryKey, setLookupsRetryKey] = useState(0);

  const [form, setForm] = useState<StepFormState>(defaultStepForm);
  const formRef = useRef(form);
  formRef.current = form;
  const [initialForm, setInitialForm] = useState<StepFormState>(defaultStepForm);
  const initialFormRef = useRef(initialForm);
  initialFormRef.current = initialForm;

  const [editingStepId, setEditingStepId] = useState<number | null>(null);
  const [editingStepVersion, setEditingStepVersion] = useState<number | undefined>(undefined);
  const [editingDraftIndex, setEditingDraftIndex] = useState<number | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [deletedByOther, setDeletedByOther] = useState(false);
  const [reloadedNote, setReloadedNote] = useState(false);
  const [fieldConflicts, setFieldConflicts] = useState<Record<string, string>>({});
  const [stepToDelete, setStepToDelete] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [pendingPhenotypicTest, setPendingPhenotypicTest] = useState("");
  const [shouldFocusName, setShouldFocusName] = useState(false);
  const stepNameInputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const deleteTriggerRef = useRef<HTMLElement | null>(null);
  const addButtonRef = useRef<HTMLButtonElement | null>(null);

  const activeTestIdRef = useRef(test.id);
  activeTestIdRef.current = test.id;
  const stepsAbortRef = useRef<AbortController | null>(null);
  const lookupsAbortRef = useRef<AbortController | null>(null);
  const gate = useChangeControlGate({ sectionId: test.sectionId ?? null, recordKey: `test-${test.id}` });
  const cancelledText = (e: unknown) => (e instanceof ChangeControlPromptCancelled ? e.message : undefined);
  const onStepsLoadedRef = useRef(onStepsLoaded);
  onStepsLoadedRef.current = onStepsLoaded;

  const loadSteps = useCallback(async () => {
    if (isDraftMode) return;
    stepsAbortRef.current?.abort();
    const controller = new AbortController();
    stepsAbortRef.current = controller;
    const reqTestId = test.id;
    setStepsLoading(true);
    setStepsLoadError(null);
    try {
      const result = await masterDataOptions.getTestWorkflowSteps(reqTestId);
      if (controller.signal.aborted || activeTestIdRef.current !== reqTestId) return;
      const list = Array.isArray(result) ? result : [];
      setSteps(list);
      onStepsLoadedRef.current?.(list);
    } catch (e: unknown) {
      if (controller.signal.aborted || axios.isCancel(e) || activeTestIdRef.current !== reqTestId) return;
      const err = e as { response?: { data?: { message?: string } } };
      setStepsLoadError(err?.response?.data?.message ?? t("testMasterSteps.loadError"));
    } finally {
      if (!controller.signal.aborted && activeTestIdRef.current === reqTestId) setStepsLoading(false);
    }
  }, [isDraftMode, test.id, t]);

  useEffect(() => {
    lookupsAbortRef.current?.abort();
    const controller = new AbortController();
    lookupsAbortRef.current = controller;
    let failed = false;
    setLookupsError(false);
    Promise.all([
      masterDataOptions.getOrganisms().then((res) => {
        if (!controller.signal.aborted) setOrganisms(res ?? []);
      }).catch(() => { failed = true; }),
      masterDataOptions.getMediaIncubationConditions().then((res) => {
        if (!controller.signal.aborted) setConditions(res ?? []);
      }).catch(() => { failed = true; })
    ]).finally(() => {
      if (!controller.signal.aborted && failed) setLookupsError(true);
    });
    return () => controller.abort();
  }, [test.id, lookupsRetryKey]);

  useEffect(() => {
    if (!isDraftMode) void loadSteps();
    return () => { stepsAbortRef.current?.abort(); };
  }, [isDraftMode, loadSteps]);

  const sortedDraftSteps = useMemo(() => (draftSteps ?? []).slice().sort((a, b) => a.stepOrder - b.stepOrder), [draftSteps]);
  const effectiveSteps = useMemo<WorkflowStepItem[]>(
    () => (isDraftMode ? draftStepsToViewItems(sortedDraftSteps, organisms, conditions, mediaProducts) : steps),
    [isDraftMode, sortedDraftSteps, organisms, conditions, mediaProducts, steps]
  );

  const isDirty = mode === "dialog" ? dialogOpen && !stepFormsEqual(form, initialForm) : false;
  useEffect(() => { onDirtyChange?.(isDirty); }, [isDirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const resetConflictState = () => {
    setConflict(false);
    setReloading(false);
    setDeletedByOther(false);
    setReloadedNote(false);
    setFieldConflicts({});
  };

  const restoreTrigger = (el: HTMLElement | null) => {
    window.setTimeout(() => {
      if (el && document.contains(el)) el.focus();
      else addButtonRef.current?.focus();
    }, 0);
  };

  const changeWorkflowType = async (workflowType: string): Promise<boolean> => {
    setError(null);
    if (isDraftMode && onDraftWorkflowTypeChange) {
      onDraftWorkflowTypeChange(workflowType);
      return true;
    }
    try {
      await gate.run((cc) =>
        cc ? masterDataOptions.updateWorkflowType(test.id, workflowType, test.version, cc) : masterDataOptions.updateWorkflowType(test.id, workflowType, test.version)
      );
      onWorkflowTypeChanged();
      return true;
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } };
      setError(cancelledText(e) ?? err?.response?.data?.message ?? t("testMaster.workflowSteps.errors.updateWorkflowTypeFailed"));
      return false;
    }
  };

  const openAddStep = (trigger?: HTMLElement | null) => {
    if (trigger !== undefined) triggerRef.current = trigger;
    const blank = defaultStepForm();
    setEditingStepId(null);
    setEditingStepVersion(undefined);
    setEditingDraftIndex(null);
    setForm(blank);
    setInitialForm(blank);
    setPendingPhenotypicTest("");
    setDialogError(null);
    setError(null);
    resetConflictState();
    setShouldFocusName(true);
    if (mode === "dialog") setDialogOpen(true);
    else stepNameInputRef.current?.focus();
  };

  const startEditStep = (s: WorkflowStepItem, index: number, trigger?: HTMLElement | null) => {
    if (trigger !== undefined) triggerRef.current = trigger;
    const nextForm = stepToFormState(s);
    setEditingStepId(s.id);
    setEditingStepVersion(s.version);
    setEditingDraftIndex(index);
    setForm(nextForm);
    setInitialForm(nextForm);
    setPendingPhenotypicTest("");
    setDialogError(null);
    setError(null);
    resetConflictState();
    setShouldFocusName(false);
    if (mode === "dialog") setDialogOpen(true);
  };

  const startDuplicateStep = (s: WorkflowStepItem, trigger?: HTMLElement | null) => {
    if (trigger !== undefined) triggerRef.current = trigger;
    const nextForm: StepFormState = { ...stepToFormState(s), stepName: t("testMaster.workflowSteps.copySuffix", { name: s.stepName }), isFinalStep: false };
    setEditingStepId(null);
    setEditingStepVersion(undefined);
    setEditingDraftIndex(null);
    setForm(nextForm);
    setInitialForm(nextForm);
    setPendingPhenotypicTest("");
    setDialogError(null);
    setError(null);
    resetConflictState();
    setShouldFocusName(true);
    if (mode === "dialog") setDialogOpen(true);
    else stepNameInputRef.current?.focus();
  };

  const cancelEditStep = () => {
    const blank = defaultStepForm();
    setEditingStepId(null);
    setEditingStepVersion(undefined);
    setEditingDraftIndex(null);
    setForm(blank);
    setInitialForm(blank);
    setPendingPhenotypicTest("");
    setDialogError(null);
    resetConflictState();
    setShouldFocusName(false);
    setDialogOpen(false);
    if (mode === "dialog") {
      const target = triggerRef.current;
      triggerRef.current = null;
      restoreTrigger(target);
    }
  };

  const confirmDeleteStep = async () => {
    if (stepToDelete === null) return;
    const id = stepToDelete;
    setStepToDelete(null);
    await remove(id);
  };

  const cancelDeleteStep = () => {
    setStepToDelete(null);
    const target = deleteTriggerRef.current;
    deleteTriggerRef.current = null;
    restoreTrigger(target);
  };

  const reloadLatestStep = async () => {
    if (!editingStepId || reloading) return;
    setReloading(true);
    setDialogError(null);
    try {
      const list = (await masterDataOptions.getTestWorkflowSteps(test.id)) as WorkflowStepItem[];
      const fresh = (Array.isArray(list) ? list : []).find((s) => s.id === editingStepId);
      if (!fresh) {
        setConflict(false);
        setDeletedByOther(true);
        return;
      }
      setSteps(list);
      onStepsLoadedRef.current?.(list);
      setEditingStepVersion(fresh.version);
      const freshForm = stepToFormState(fresh);
      const { merged, fieldConflicts: nextConflicts } = mergeReloadedStepForm(
        formRef.current,
        initialFormRef.current,
        freshForm,
        (rows) => rows.map((r) => mediaProducts.find((p) => p.id === r.mediaProductId)?.name ?? `#${r.mediaProductId}`).join(", "),
        (id) => (id == null ? "" : organisms.find((o) => o.id === id)?.scientificName ?? `#${id}`),
        t
      );
      setForm(merged);
      initialFormRef.current = freshForm;
      setInitialForm(freshForm);
      setFieldConflicts(nextConflicts);
      setConflict(false);
      setReloadedNote(true);
    } catch {
      setDialogError(t("testMasterSteps.reloadFailed"));
    } finally {
      setReloading(false);
    }
  };

  const changeStepType = (stepType: string) =>
    setForm((prev) => ({
      ...prev,
      stepType,
      targetOrganismId: null,
      stepMedia: [],
      phenotypicTestType: null,
      phenotypicTestTypes: [],
      requiresIncubationTransfer: false,
      stage2TempMin: undefined,
      stage2TempMax: undefined,
      stage2IncubationMinHours: undefined,
      stage2IncubationMaxHours: undefined,
      photoRequired: STEP_TYPES_SUPPORTING_PHOTO.includes(stepType) ? !!prev.photoRequired : false
    }));

  const addPhenotypicTest = () => {
    if (!pendingPhenotypicTest || form.phenotypicTestTypes.includes(pendingPhenotypicTest)) return;
    setForm((prev) => ({ ...prev, phenotypicTestTypes: [...prev.phenotypicTestTypes, pendingPhenotypicTest] }));
    setPendingPhenotypicTest("");
  };
  const removePhenotypicTest = (type: string) => setForm((prev) => ({ ...prev, phenotypicTestTypes: prev.phenotypicTestTypes.filter((x) => x !== type) }));
  const addMediaRow = () => setForm((prev) => ({ ...prev, stepMedia: [...prev.stepMedia, { mediaProductId: "", mediaIncubationConditionId: "", isRequired: false, displayOrder: prev.stepMedia.length }] }));
  const updateMediaRow = (index: number, patch: Partial<StepMediaRow>) =>
    setForm((prev) => ({
      ...prev,
      stepMedia: prev.stepMedia.map((m, i) => {
        if (i !== index) return m;
        const next = { ...m, ...patch };
        if (patch.mediaProductId !== undefined && !conditions.some((c) => c.id === next.mediaIncubationConditionId && c.mediaProductId === next.mediaProductId)) {
          next.mediaIncubationConditionId = "";
        }
        return next;
      })
    }));
  const removeMediaRow = (index: number) => setForm((prev) => ({ ...prev, stepMedia: prev.stepMedia.filter((_, i) => i !== index) }));

  const reportFormError = (msg: string) => { if (mode === "dialog") setDialogError(msg); else setError(msg); };

  const saveStep = async () => {
    if (deletedByOther || conflict || reloading) return;
    setError(null);
    setDialogError(null);
    const isBiochemical = form.stepType === "BiochemicalTest";
    // Same rule as before batch 3a: check !form.stepName (no new trimming).
    if (!form.stepName || (isBiochemical && !form.phenotypicTestType && form.phenotypicTestTypes.length === 0)) {
      reportFormError(isBiochemical ? t("testMaster.workflowSteps.errors.stepNameAndPhenotypicRequired") : t("testMaster.workflowSteps.errors.stepNameRequired"));
      return;
    }
    const validationError = validateStepForm(form, t);
    if (validationError) { reportFormError(validationError); return; }

    const supportsPhoto = STEP_TYPES_SUPPORTING_PHOTO.includes(form.stepType);
    const payload = buildStepPayload(form);

    if (isDraftMode && onDraftStepsChange) {
      if (form.isFinalStep && sortedDraftSteps.some((s, idx) => s.isFinalStep && idx !== editingDraftIndex)) {
        reportFormError(t("testMaster.workflowSteps.errors.onlyOneFinalStep"));
        return;
      }
      const org = form.targetOrganismId != null ? organisms.find((o) => o.id === form.targetOrganismId) : null;
      const targetOrganismName = org ? (org.commonName ? `${org.scientificName} (${org.commonName})` : org.scientificName) : null;
      const existing = editingDraftIndex !== null ? sortedDraftSteps[editingDraftIndex] : undefined;
      const draftEntry: DraftWorkflowStep = {
        id: existing?.id,
        version: existing?.version,
        stepOrder: existing ? existing.stepOrder : sortedDraftSteps.length + 1,
        stepName: form.stepName,
        isFinalStep: !!form.isFinalStep,
        stepType: form.stepType,
        targetOrganismId: form.targetOrganismId,
        targetOrganismName,
        stepMedia: form.stepMedia.map((m, i) => {
          const cond = m.mediaIncubationConditionId !== "" ? conditions.find((c) => c.id === m.mediaIncubationConditionId) : undefined;
          const prod = m.mediaProductId !== "" ? mediaProducts.find((p) => p.id === m.mediaProductId) : undefined;
          return { mediaProductId: m.mediaProductId, mediaIncubationConditionId: m.mediaIncubationConditionId, isRequired: form.stepType === "ConfirmatoryPlating" ? false : !!m.isRequired, displayOrder: i, mediaProductName: prod?.name, tempMin: cond?.temperatureMin, tempMax: cond?.temperatureMax, incubationMinHours: cond?.incubationMinHours, incubationMaxHours: cond?.incubationMaxHours };
        }),
        requiresIncubationTransfer: form.stepType === "PlateCount" && !!form.requiresIncubationTransfer,
        stage2TempMin: form.stage2TempMin, stage2TempMax: form.stage2TempMax, stage2IncubationMinHours: form.stage2IncubationMinHours, stage2IncubationMaxHours: form.stage2IncubationMaxHours,
        phenotypicTestType: isBiochemical ? form.phenotypicTestType ?? null : null, phenotypicTestTypes: isBiochemical ? form.phenotypicTestTypes : [], photoRequired: supportsPhoto && !!form.photoRequired
      };
      const next = editingDraftIndex !== null ? sortedDraftSteps.map((item, idx) => (idx === editingDraftIndex ? draftEntry : item)) : [...sortedDraftSteps, draftEntry];
      cancelEditStep();
      onDraftStepsChange(next);
      return;
    }

    setSaving(true);
    setReloadedNote(false);
    setFieldConflicts({});
    try {
      if (editingStepId) {
        const versionToSend = editingStepVersion ?? steps.find((s) => s.id === editingStepId)?.version;
        await gate.run((cc) => cc ? masterDataOptions.updateTestWorkflowStep(editingStepId, payload, versionToSend, cc) : masterDataOptions.updateTestWorkflowStep(editingStepId, payload, versionToSend));
      } else {
        await gate.run((cc) => cc ? masterDataOptions.createTestWorkflowStep(test.id, payload, cc) : masterDataOptions.createTestWorkflowStep(test.id, payload));
      }
      cancelEditStep();
      await loadSteps();
    } catch (e: unknown) {
      const status = (e as { response?: { status?: number } })?.response?.status;
      if (editingStepId && status === 409) {
        setConflict(true);
      } else {
        const err = e as { response?: { data?: { message?: string } } };
        reportFormError(cancelledText(e) ?? err?.response?.data?.message ?? (editingStepId ? t("testMaster.workflowSteps.errors.updateStepFailed") : t("testMaster.workflowSteps.errors.addStepFailed")));
      }
    } finally {
      setSaving(false);
    }
  };

  const move = async (stepId: number, direction: "up" | "down", index: number) => {
    setError(null);
    if (isDraftMode && onDraftStepsChange) {
      const targetIndex = direction === "up" ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= sortedDraftSteps.length) return;
      const reordered = sortedDraftSteps.slice();
      const [moved] = reordered.splice(index, 1);
      reordered.splice(targetIndex, 0, moved);
      onDraftStepsChange(reordered.map((s, idx) => ({ ...s, stepOrder: idx + 1 })));
      return;
    }
    try {
      const stepVersion = steps.find((s) => s.id === stepId)?.version;
      await gate.run((cc) => cc ? masterDataOptions.moveTestWorkflowStep(stepId, direction, stepVersion, cc) : masterDataOptions.moveTestWorkflowStep(stepId, direction, stepVersion));
      await loadSteps();
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } };
      setError(cancelledText(e) ?? err?.response?.data?.message ?? t("testMaster.workflowSteps.errors.reorderStepFailed"));
    }
  };

  const remove = async (stepId: number) => {
    setError(null);
    if (isDraftMode && onDraftStepsChange) {
      const deleteIdx = effectiveSteps.findIndex((s) => s.id === stepId);
      if (deleteIdx >= 0) onDraftStepsChange(sortedDraftSteps.filter((_, idx) => idx !== deleteIdx).map((s, idx) => ({ ...s, stepOrder: idx + 1 })));
      restoreTrigger(deleteTriggerRef.current);
      deleteTriggerRef.current = null;
      return;
    }
    try {
      const stepVersion = steps.find((s) => s.id === stepId)?.version;
      await gate.run((cc) => cc ? masterDataOptions.deleteTestWorkflowStep(stepId, stepVersion, cc) : masterDataOptions.deleteTestWorkflowStep(stepId, stepVersion));
      await loadSteps();
      restoreTrigger(deleteTriggerRef.current);
      deleteTriggerRef.current = null;
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } };
      setError(cancelledText(e) ?? err?.response?.data?.message ?? t("testMaster.workflowSteps.errors.deleteStepFailed"));
      restoreTrigger(deleteTriggerRef.current);
      deleteTriggerRef.current = null;
    }
  };

  return {
    isDraftMode, effectiveSteps, stepsLoading, stepsLoadError, loadSteps, organisms, mediaProducts, conditions,
    lookupsError, retryLookups: () => setLookupsRetryKey((k) => k + 1),
    form, setForm, editingStepId, dialogOpen, saving, isDirty, conflict, reloading, deletedByOther, reloadedNote, fieldConflicts, reloadLatestStep,
    stepToDelete, requestDeleteStep: (stepId: number, trigger?: HTMLElement | null) => { deleteTriggerRef.current = trigger ?? null; setStepToDelete(stepId); }, cancelDeleteStep, confirmDeleteStep, error, dialogError, pendingPhenotypicTest, setPendingPhenotypicTest,
    shouldFocusName, stepNameInputRef, addButtonRef, gate, changeWorkflowType, openAddStep, startEditStep, startDuplicateStep,
    cancelEditStep, changeStepType, addPhenotypicTest, removePhenotypicTest, addMediaRow, updateMediaRow, removeMediaRow, saveStep, move, remove
  };
}
