import { useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";
import { useTranslation } from "../../../../i18n";
import { isReasonRequiredError } from "../../../../services/apiClient";
import type { LaboratorySection } from "../../../../services/laboratorySectionService";
import { getErrorMessage } from "../../../../utils/errorMessage";
import type { EquipmentItem } from "../../../inventory/equipment/types/equipmentTypes";
import { mergeReloadedFields } from "../../conflictMerge";
import {
  EquipmentConfigurationService,
  type CdsSoftware,
  type ConfiguredEquipmentSummary,
  type CreateEquipmentRequest,
  type EquipmentResponse,
  type EquipmentType,
  type UpdateEquipmentRequest
} from "../services/EquipmentConfigurationService";
import {
  CDS_SOFTWARE_OPTIONS,
  formatEquipmentType,
  inferChemistryTypeFromText,
  normalizeEquipmentTypeValue
} from "./equipmentConstants";

export interface ChemistryFormState {
  inventoryId: number | "";
  sectionId: number | "";
  name: string;
  type: string;
  cdsSoftware: string;
}

const EMPTY_FORM: ChemistryFormState = {
  inventoryId: "",
  sectionId: "",
  name: "",
  type: "Hplc",
  cdsSoftware: ""
};

function toFormState(record: ConfiguredEquipmentSummary | EquipmentResponse): ChemistryFormState {
  return {
    inventoryId: record.equipmentInventoryId ?? "",
    sectionId: record.sectionId ?? "",
    name: record.name,
    type: normalizeEquipmentTypeValue(record.type),
    cdsSoftware: record.cdsSoftware ? String(record.cdsSoftware) : ""
  };
}

export interface UseChemistryInstrumentFormArgs {
  open: boolean;
  editing: ConfiguredEquipmentSummary | null;
  prefillInventory: EquipmentItem | null;
  inventory: EquipmentItem[];
  configuredCodes: Set<string>;
  mySections: LaboratorySection[];
  defaultSectionId: number | "";
  dataSystemRequiredTypes: readonly string[] | null;
  onDirtyChange?: (dirty: boolean) => void;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function useChemistryInstrumentForm({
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
}: UseChemistryInstrumentFormArgs) {
  const { t } = useTranslation("masterData");
  const reloadAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => reloadAbortRef.current?.abort(), []);

  const [reloaded, setReloaded] = useState<{
    source: ConfiguredEquipmentSummary;
    value: EquipmentResponse;
  } | null>(null);
  const reloadedRecord = reloaded && editing && reloaded.source === editing ? reloaded.value : null;
  const activeVersion = reloadedRecord ? reloadedRecord.version : editing?.version;
  const activeCode = reloadedRecord ? reloadedRecord.code : editing?.code ?? "";
  const activeLocation = reloadedRecord ? reloadedRecord.location : editing?.location ?? null;
  const activeVendor = reloadedRecord
    ? reloadedRecord.vendor
    : editing?.vendor ?? editing?.manufacturerName ?? null;
  const activeCalibrationDueDate = reloadedRecord
    ? reloadedRecord.calibrationDueDate
    : editing?.calibrationDueDate ?? null;
  const activeConnectionSettings = reloadedRecord
    ? reloadedRecord.connectionSettings
    : editing?.connectionSettings ?? null;
  const activeInventoryId = reloadedRecord
    ? (reloadedRecord.equipmentInventoryId ?? null)
    : (editing?.equipmentInventoryId ?? null);
  const activeSetPoint = reloadedRecord
    ? (reloadedRecord.setPointTemperature ?? null)
    : (editing?.setPointTemperature ?? null);
  const activeSectionId = reloadedRecord
    ? (reloadedRecord.sectionId ?? null)
    : (editing?.sectionId ?? null);
  const activeCdsFromRecord = reloadedRecord
    ? reloadedRecord.cdsSoftware
    : editing?.cdsSoftware ?? null;
  const editingType = editing ? normalizeEquipmentTypeValue(reloadedRecord ? reloadedRecord.type : editing.type) : null;

  const [form, setForm] = useState<ChemistryFormState>(EMPTY_FORM);
  const formRef = useRef(form);
  formRef.current = form;
  const [autoName, setAutoName] = useState(true);
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<"inventory" | "section" | "name" | "cds", string>>
  >({});
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [reloadedNote, setReloadedNote] = useState(false);
  const [fieldConflicts, setFieldConflicts] = useState<
    Partial<Record<keyof ChemistryFormState, string>>
  >({});
  const [saving, setSaving] = useState(false);
  const [pendingReasonEdit, setPendingReasonEdit] = useState<{
    id: number;
    payload: UpdateEquipmentRequest;
    version?: number;
  } | null>(null);
  const [reasonSaving, setReasonSaving] = useState(false);
  const [reasonError, setReasonError] = useState<string | null>(null);

  const initialSnapshotRef = useRef<string>(JSON.stringify(EMPTY_FORM));
  const wasOpenRef = useRef(false);
  const lastKeyRef = useRef<string>("");

  const rulesLoaded = dataSystemRequiredTypes !== null;

  // Never hide the data system field for a record/type that already needs or holds one when rules failed.
  const requiresDataSystem = (typeValue: string): boolean => {
    if (dataSystemRequiredTypes !== null) return dataSystemRequiredTypes.includes(typeValue);
    if (editing && typeValue === editingType) {
      return Boolean(editing.requiresDataSystem || activeCdsFromRecord);
    }
    return false;
  };

  const typeChangedWithoutRules = !rulesLoaded && Boolean(editing && form.type !== editingType);
  const saveBlockedByRules = !rulesLoaded && (!editing || typeChangedWithoutRules);

  useEffect(() => {
    const key = editing
      ? `edit-${editing.id}`
      : prefillInventory
        ? `prefill-${prefillInventory.id}`
        : "add";
    const justOpened = open && !wasOpenRef.current;
    const switched = open && key !== lastKeyRef.current;
    wasOpenRef.current = open;
    lastKeyRef.current = key;
    if (!justOpened && !switched) return;

    const fallbackSection =
      defaultSectionId !== ""
        ? defaultSectionId
        : mySections.length === 1
          ? mySections[0].sectionId
          : "";
    let next: ChemistryFormState;
    if (editing) {
      next = toFormState(editing);
      setAutoName(false);
    } else if (prefillInventory) {
      const inferred = inferChemistryTypeFromText(prefillInventory.instrumentType) ?? "Hplc";
      next = {
        inventoryId: prefillInventory.id,
        sectionId: prefillInventory.sectionId ?? fallbackSection,
        type: inferred,
        cdsSoftware: "",
        name: [prefillInventory.manufacturerName, formatEquipmentType(inferred, t)]
          .filter(Boolean)
          .join(" ")
      };
      setAutoName(true);
    } else {
      next = { ...EMPTY_FORM, sectionId: fallbackSection };
      setAutoName(true);
    }

    setForm(next);
    initialSnapshotRef.current = JSON.stringify(next);
    setReloaded(null);
    setConnectionChangedByOther(false);
    setFieldErrors({});
    setDialogError(null);
    setConflict(false);
    setReloadedNote(false);
    setFieldConflicts({});
    setPendingReasonEdit(null);
    setReasonError(null);
  }, [open, editing, prefillInventory, mySections, defaultSectionId, t]);

  const isDirty = open && JSON.stringify(form) !== initialSnapshotRef.current;
  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => {
      if (isDirty) onDirtyChange?.(false);
    };
  }, [isDirty, onDirtyChange]);
  const guard = useDiscardGuard(isDirty && !reloading && !saving, onClose);

  const inventoryByCode = useMemo(() => {
    const map = new Map<string, EquipmentItem>();
    for (const item of inventory) map.set(item.code.toLowerCase(), item);
    return map;
  }, [inventory]);

  const availableInventory = useMemo(
    () => inventory.filter((item) => !configuredCodes.has(item.code.toLowerCase())),
    [inventory, configuredCodes]
  );

  const selectedInventory =
    form.inventoryId === ""
      ? null
      : inventory.find((item) => item.id === form.inventoryId) ?? null;
  const shownInventory = editing
    ? (activeInventoryId != null
        ? inventory.find((item) => item.id === activeInventoryId)
        : undefined) ?? inventoryByCode.get(activeCode.toLowerCase()) ?? null
    : selectedInventory;

  const formatConflictValue = (field: keyof ChemistryFormState, value: unknown): string => {
    if (field === "type") return formatEquipmentType(String(value ?? ""), t);
    if (field === "sectionId") {
      if (value === "" || value == null) return t("equipmentSettings.emptyValue");
      return mySections.find((s) => s.sectionId === Number(value))?.sectionName ?? String(value);
    }
    if (field === "cdsSoftware") {
      const opt = CDS_SOFTWARE_OPTIONS.find((c) => c.value === String(value ?? ""));
      return opt?.label ?? (String(value ?? "").trim() || t("equipmentSettings.emptyValue"));
    }
    const text = String(value ?? "").trim();
    return text || t("equipmentSettings.emptyValue");
  };

  const [connectionChangedByOther, setConnectionChangedByOther] = useState(false);

  const handleReload = async () => {
    if (!editing || reloading) return;
    const controller = new AbortController();
    reloadAbortRef.current = controller;
    setReloading(true);
    try {
      const fresh = await EquipmentConfigurationService.getEquipmentById(editing.id, controller.signal);
      if (controller.signal.aborted) return;
      const prevConn = activeConnectionSettings ?? null;
      const nextConn = fresh.connectionSettings ?? null;
      setConnectionChangedByOther(prevConn !== nextConn);
      setReloaded({ source: editing, value: fresh });
      const before = JSON.parse(initialSnapshotRef.current) as ChemistryFormState;
      const next = toFormState(fresh);
      const { merged, conflicts } = mergeReloadedFields(formRef.current, before, next, [
        "name",
        "type",
        "cdsSoftware",
        "sectionId"
      ]);
      const nextFieldConflicts: Partial<Record<keyof ChemistryFormState, string>> = {};
      for (const c of conflicts) {
        nextFieldConflicts[c.field] = t("equipmentSettings.savedByOther", {
          value: formatConflictValue(c.field, c.savedValue)
        });
      }
      setForm(merged);
      setFieldConflicts(nextFieldConflicts);
      initialSnapshotRef.current = JSON.stringify(next);
      setDialogError(null);
      setConflict(false);
      setReloadedNote(true);
      await onSaved();
    } catch (err: unknown) {
      if (!controller.signal.aborted) {
        setDialogError(getErrorMessage(err, t("equipmentSettings.reloadFailed")));
      }
    } finally {
      if (!controller.signal.aborted) setReloading(false);
    }
  };

  const pickInventory = (id: number) => {
    const inv = inventory.find((item) => item.id === id);
    setForm((prev) => {
      const inferred = inferChemistryTypeFromText(inv?.instrumentType) ?? prev.type;
      return {
        ...prev,
        inventoryId: id,
        sectionId: inv?.sectionId ?? prev.sectionId,
        type: inferred,
        cdsSoftware: rulesLoaded && !requiresDataSystem(inferred) ? "" : prev.cdsSoftware,
        name: inv
          ? [inv.manufacturerName, formatEquipmentType(inferred, t)].filter(Boolean).join(" ")
          : prev.name
      };
    });
    setAutoName(true);
    setFieldErrors((prev) => ({ ...prev, inventory: undefined }));
  };

  const handleSave = async () => {
    if (saveBlockedByRules) return;
    const errors: typeof fieldErrors = {};
    if (!editing && !selectedInventory) errors.inventory = t("equipmentSettings.chemistryDialog.inventoryRequired");
    if (!editing && mySections.length > 1 && !form.sectionId) errors.section = t("equipmentSettings.chemistryDialog.sectionRequired");
    if (!form.name.trim()) errors.name = t("equipmentSettings.chemistryDialog.nameRequired");
    if (requiresDataSystem(form.type) && !form.cdsSoftware) {
      errors.cds = t("equipmentSettings.chemistryDialog.cdsRequired", {
        instrumentType: formatEquipmentType(form.type, t)
      });
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    // Preserve the existing CDS software when rules are unavailable and type is unchanged.
    const nextCdsSoftware: CdsSoftware | null = !rulesLoaded
      ? ((form.cdsSoftware || activeCdsFromRecord || null) as CdsSoftware | null)
      : requiresDataSystem(form.type)
        ? ((form.cdsSoftware || null) as CdsSoftware | null)
        : null;

    // Every field not on the form comes from the reloaded record when a reload happened.
    const basePayload = {
      name: form.name.trim(),
      code: editing ? activeCode : selectedInventory?.code ?? "",
      type: form.type as EquipmentType,
      location: editing ? activeLocation : (shownInventory?.location ?? null),
      setPointTemperature: editing ? activeSetPoint : null,
      calibrationDueDate: editing ? activeCalibrationDueDate : (shownInventory?.calibrationDueDate ?? null),
      vendor: editing ? activeVendor : (shownInventory?.manufacturerName ?? null),
      cdsSoftware: nextCdsSoftware,
      connectionSettings: editing ? activeConnectionSettings : null,
      equipmentInventoryId: editing
        ? activeInventoryId
        : (selectedInventory?.id ?? null),
      sectionId: form.sectionId !== "" ? Number(form.sectionId) : activeSectionId
    };

    setSaving(true);
    setDialogError(null);
    setConflict(false);
    setReloadedNote(false);
    setFieldConflicts({});
    try {
      if (editing) {
        const updatePayload: UpdateEquipmentRequest = basePayload;
        try {
          await EquipmentConfigurationService.updateEquipment(editing.id, updatePayload, activeVersion);
          toast.success(t("equipmentSettings.chemistryDialog.updatedToast"));
        } catch (err: unknown) {
          if (isReasonRequiredError(err)) {
            setReasonError(null);
            setPendingReasonEdit({ id: editing.id, payload: updatePayload, version: activeVersion });
            return;
          }
          throw err;
        }
      } else {
        const createPayload: CreateEquipmentRequest = basePayload;
        await EquipmentConfigurationService.createEquipment(createPayload);
        toast.success(t("equipmentSettings.chemistryDialog.createdToast"));
      }
      onClose();
      await onSaved();
    } catch (err: unknown) {
      if (Boolean(editing) && axios.isAxiosError(err) && err.response?.status === 409) {
        setConflict(true);
      } else {
        setDialogError(getErrorMessage(err, t("equipmentSettings.chemistryDialog.saveError")));
      }
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmReasonEdit = async (reason: string) => {
    if (!pendingReasonEdit) return;
    setReasonSaving(true);
    setReasonError(null);
    try {
      await EquipmentConfigurationService.updateEquipment(
        pendingReasonEdit.id,
        pendingReasonEdit.payload,
        pendingReasonEdit.version,
        reason
      );
      toast.success(t("equipmentSettings.chemistryDialog.updatedToast"));
      setPendingReasonEdit(null);
      onClose();
      await onSaved();
    } catch (err: unknown) {
      if (axios.isAxiosError(err) && err.response?.status === 409) {
        setPendingReasonEdit(null);
        setConflict(true);
      } else {
        setReasonError(getErrorMessage(err, t("equipmentSettings.chemistryDialog.saveError")));
      }
    } finally {
      setReasonSaving(false);
    }
  };

  return {
    activeCode,
    form,
    setForm,
    autoName,
    setAutoName,
    fieldErrors,
    setFieldErrors,
    dialogError,
    conflict,
    reloading,
    reloadedNote,
    connectionChangedByOther,
    fieldConflicts,
    saving,
    pendingReasonEdit,
    setPendingReasonEdit,
    reasonSaving,
    reasonError,
    setReasonError,
    isDirty,
    guard,
    availableInventory,
    shownInventory,
    rulesLoaded,
    saveBlockedByRules,
    requiresDataSystem,
    handleReload,
    pickInventory,
    handleSave,
    handleConfirmReasonEdit
  };
}
