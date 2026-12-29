import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "../../../../i18n";
import { mergeReloadedFields } from "../../conflictMerge";
import { documentControlService } from "../../../documentControl/services/documentControlService";
import type { DocumentMasterSummaryDto } from "../../../documentControl/types/documentControlTypes";
import { CopyItemOptions, Item, ItemService } from "../services/ItemService";

export const CATEGORY_VALUES = ["FinishedProduct", "RawMaterial", "PackagingMaterial"] as const;

export interface AddItemFormState {
  name: string;
  code: string;
  sopNumber: string;
  category: string;
  testCodes: string[];
  minSampleQuantity: number | null;
  minRetestSampleQuantity: number | null;
  minSampleQuantityUnit: string;
}

export const EMPTY_ITEM_FORM: AddItemFormState = {
  name: "",
  code: "",
  sopNumber: "",
  category: "FinishedProduct",
  testCodes: [],
  minSampleQuantity: null,
  minRetestSampleQuantity: null,
  minSampleQuantityUnit: ""
};

function formFromItem(item: Item): AddItemFormState {
  return {
    name: item.name,
    code: item.code,
    sopNumber: item.sopNumber || "",
    category: item.category,
    testCodes: item.assignedTests?.map((tItem) => tItem.testCode) || [],
    minSampleQuantity: item.minSampleQuantity ?? null,
    minRetestSampleQuantity: item.minRetestSampleQuantity ?? null,
    minSampleQuantityUnit: item.minSampleQuantityUnit ?? ""
  };
}

function formsEqual(a: AddItemFormState, b: AddItemFormState): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export interface AddItemSavePayload {
  name: string;
  code: string;
  category: string;
  sopNumber: string;
  testCodes: string[];
  minSampleQuantity?: number | null;
  minRetestSampleQuantity?: number | null;
  minSampleQuantityUnit?: string | null;
  copyFrom?: CopyItemOptions | null;
  version?: number;
}

interface UseAddItemFormArgs {
  open: boolean;
  itemToEdit: Item | null;
  existingItems?: Item[];
  startFromExisting: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onItemReloaded?: (item: Item) => void;
  onClose: () => void;
  onSave: (itemData: AddItemSavePayload) => Promise<void | "reasonRequired">;
}

export function useAddItemForm({
  open,
  itemToEdit,
  existingItems,
  startFromExisting,
  onDirtyChange,
  onItemReloaded,
  onClose,
  onSave
}: UseAddItemFormArgs) {
  const { t } = useTranslation("labConfig");
  const categories = CATEGORY_VALUES.map((value) => ({ value, label: t(`items.categories.${value}`) }));

  const [form, setForm] = useState<AddItemFormState>(EMPTY_ITEM_FORM);
  const [baseline, setBaseline] = useState<AddItemFormState>(EMPTY_ITEM_FORM);
  const [currentItem, setCurrentItem] = useState<Item | null>(null);
  const formRef = useRef(form);
  formRef.current = form;

  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [reloadedNote, setReloadedNote] = useState<string | null>(null);
  const [fieldConflicts, setFieldConflicts] = useState<Partial<Record<keyof AddItemFormState, string>>>({});

  const [sourceItem, setSourceItem] = useState<Item | null>(null);
  const [copySpecifications, setCopySpecifications] = useState(true);
  const [copyAutoAssignedTests, setCopyAutoAssignedTests] = useState(true);
  const [fetchedItems, setFetchedItems] = useState<Item[] | null>(null);
  const [loadingSourceItems, setLoadingSourceItems] = useState(false);

  const [options, setOptions] = useState<DocumentMasterSummaryDto[]>([]);
  const [searchingDocs, setSearchingDocs] = useState(false);
  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const wasOpenRef = useRef(false);
  const lastEditIdRef = useRef<number | null>(null);
  const lastStartFromExistingRef = useRef(startFromExisting);

  // Initialize only on open or switching to a different item id; never reset on a parent refresh.
  useEffect(() => {
    const editId = itemToEdit?.id ?? null;
    const justOpened = open && !wasOpenRef.current;
    const switchedItem = open && editId !== lastEditIdRef.current;
    const switchedMode = open && editId === null && startFromExisting !== lastStartFromExistingRef.current;
    wasOpenRef.current = open;
    lastEditIdRef.current = editId;
    lastStartFromExistingRef.current = startFromExisting;

    if (!justOpened && !switchedItem && !switchedMode) return;

    const next = itemToEdit ? formFromItem(itemToEdit) : EMPTY_ITEM_FORM;
    setForm(next);
    setBaseline(next);
    setCurrentItem(itemToEdit);
    setSourceItem(null);
    setCopySpecifications(true);
    setCopyAutoAssignedTests(true);
    setOptions([]);
    setSearchingDocs(false);
    setError(null);
    setReloadedNote(null);
    setFieldConflicts({});
  }, [open, itemToEdit, startFromExisting]);

  useEffect(() => {
    if (!open || itemToEdit || existingItems !== undefined || !startFromExisting) return;
    let cancelled = false;
    setLoadingSourceItems(true);
    ItemService.getAll()
      .then((all) => { if (!cancelled) setFetchedItems(all); })
      .catch(() => { if (!cancelled) setFetchedItems([]); })
      .finally(() => { if (!cancelled) setLoadingSourceItems(false); });
    return () => { cancelled = true; };
  }, [open, itemToEdit, existingItems, startFromExisting]);

  useEffect(() => () => {
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
  }, []);

  const setField = <K extends keyof AddItemFormState>(key: K, value: AddItemFormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setFieldConflicts((prev) => (key in prev ? { ...prev, [key]: undefined } : prev));
  };

  const ensureSourceItemsLoaded = () => {
    if (existingItems !== undefined || fetchedItems !== null || loadingSourceItems) return;
    setLoadingSourceItems(true);
    ItemService.getAll()
      .then((all) => setFetchedItems(all))
      .catch(() => setFetchedItems([]))
      .finally(() => setLoadingSourceItems(false));
  };

  const handlePickSource = (picked: Item | null) => {
    setSourceItem(picked);
    if (!picked) return;
    setForm((prev) => ({
      ...prev,
      category: categories.some((c) => c.value === picked.category) ? picked.category : prev.category,
      minSampleQuantity: picked.minSampleQuantity ?? null,
      minRetestSampleQuantity: picked.minRetestSampleQuantity ?? null,
      minSampleQuantityUnit: picked.minSampleQuantityUnit ?? ""
    }));
  };

  const handleSopInputChange = (_event: React.SyntheticEvent, newInputValue: string, reason: string) => {
    if (reason === "input") {
      setField("sopNumber", newInputValue);
      if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
      const trimmed = newInputValue.trim();
      if (trimmed.length < 2) { setOptions([]); setSearchingDocs(false); return; }
      setSearchingDocs(true);
      searchTimeoutRef.current = setTimeout(async () => {
        try {
          const res = await documentControlService.getLibrary({ searchTerm: trimmed, pageSize: 20 });
          setOptions(res?.items || []);
        } catch { setOptions([]); }
        finally { setSearchingDocs(false); }
      }, 300);
    } else if (reason === "clear") {
      setField("sopNumber", "");
      setOptions([]);
      setSearchingDocs(false);
      if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    }
  };

  const handleSopChange = (_event: React.SyntheticEvent, newValue: string | DocumentMasterSummaryDto | null) => {
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    setSearchingDocs(false);
    setField("sopNumber", !newValue ? "" : typeof newValue === "string" ? newValue : newValue.companyDocumentCode);
  };

  const editFormIsDirty = !formsEqual(form, baseline) || (!currentItem && sourceItem !== null);
  const reportedDirty = open && editFormIsDirty;

  useEffect(() => {
    onDirtyChange?.(reportedDirty);
  }, [reportedDirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const reloadItem = async () => {
    if (!currentItem) return;
    setReloading(true);
    try {
      const fresh = (await ItemService.getAll()).find((i) => i.id === currentItem.id);
      if (!fresh) {
        toast.error(t("items.addDialog.errors.reloadFailed"));
        return;
      }
      const freshForm = formFromItem(fresh);
      const { merged, conflicts } = mergeReloadedFields(formRef.current, baseline, freshForm, [
        "name",
        "code",
        "sopNumber",
        "category",
        "testCodes",
        "minSampleQuantity",
        "minRetestSampleQuantity",
        "minSampleQuantityUnit"
      ]);
      const nextConflicts: Partial<Record<keyof AddItemFormState, string>> = {};
      for (const c of conflicts) {
        const savedStr = Array.isArray(c.savedValue)
          ? c.savedValue.join(", ") || "—"
          : c.savedValue == null || c.savedValue === ""
            ? "—"
            : String(c.savedValue);
        nextConflicts[c.field] = t("items.addDialog.savedByOther", { value: savedStr });
      }
      setForm(merged);
      setBaseline(freshForm);
      setCurrentItem(fresh);
      setFieldConflicts(nextConflicts);
      setReloadedNote(
        conflicts.length > 0 ? t("items.addDialog.reloadedConflictNote") : t("items.addDialog.reloadedNote")
      );
      setError(null);
      onItemReloaded?.(fresh);
    } catch {
      toast.error(t("items.addDialog.errors.reloadFailed"));
    } finally {
      setReloading(false);
    }
  };

  const handleSubmit = async () => {
    setError(null);
    if (!currentItem && startFromExisting && !sourceItem) {
      setError(t("items.addDialog.errors.selectSourceItem"));
      return;
    }
    const copiesTestsFromSource = Boolean(!currentItem && sourceItem && copyAutoAssignedTests);
    if (!form.name.trim() || !form.code.trim() || (form.testCodes.length === 0 && !copiesTestsFromSource)) {
      setError(t("items.addDialog.errors.requiredFields"));
      return;
    }
    setSaving(true);
    try {
      const payload: AddItemSavePayload = {
        name: form.name.trim(),
        code: form.code.trim(),
        category: form.category,
        sopNumber: form.sopNumber.trim(),
        testCodes: form.testCodes,
        version: currentItem?.version
      };
      if (form.category === "RawMaterial") {
        if (form.minSampleQuantity !== null) payload.minSampleQuantity = form.minSampleQuantity;
        if (form.minRetestSampleQuantity !== null) payload.minRetestSampleQuantity = form.minRetestSampleQuantity;
        if (form.minSampleQuantityUnit.trim()) payload.minSampleQuantityUnit = form.minSampleQuantityUnit.trim();
      }
      if (!currentItem && sourceItem) {
        payload.copyFrom = {
          sourceItemId: sourceItem.id,
          specifications: copySpecifications,
          autoAssignedTests: copyAutoAssignedTests
        };
      }
      const outcome = await onSave(payload);
      if (outcome === "reasonRequired") return;
      onClose();
    } catch (err: unknown) {
      const msg =
        err && typeof err === "object" && "response" in err
          ? (err as { response?: { data?: { message?: string } } }).response?.data?.message
          : err instanceof Error
            ? err.message
            : t("items.addDialog.errors.saveFailed");
      setError(msg || t("items.addDialog.errors.saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  return {
    t,
    categories,
    form,
    setField,
    currentItem,
    error,
    saving,
    reloading,
    reloadedNote,
    fieldConflicts,
    editFormIsDirty,
    sourceItem,
    sourceOptions: existingItems ?? fetchedItems ?? [],
    loadingSourceItems,
    copySpecifications,
    setCopySpecifications,
    copyAutoAssignedTests,
    setCopyAutoAssignedTests,
    options,
    searchingDocs,
    ensureSourceItemsLoaded,
    handlePickSource,
    handleSopInputChange,
    handleSopChange,
    reloadItem,
    handleSubmit
  };
}
