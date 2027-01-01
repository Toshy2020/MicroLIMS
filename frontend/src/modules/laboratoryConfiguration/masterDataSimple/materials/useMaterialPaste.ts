import { useEffect, useMemo, useState } from "react";
import type { ClipboardEvent as ReactClipboardEvent } from "react";
import { toast } from "sonner";
import { parseClipboardTable } from "../../../../components/entry/parseClipboardTable";
import type { PasteAcceptedRow } from "../../../../components/entry/PastePreviewDialog";
import type { PendingBatchColumn } from "../../../../components/entry/PendingBatchList";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";
import { useTranslation } from "../../../../i18n";
import type { LaboratorySection } from "../../../../services/laboratorySectionService";
import { extractBatchSaveErrors } from "../../../../utils/fieldErrors";
import {
  buildMaterialMasterPastePlan,
  toPendingMaterialMasterEntries,
  toSaveMaterialMasterEntryPayload,
  type PendingMaterialMasterEntry
} from "../materialMasterPaste";
import type { MaterialCategory } from "../services/MaterialCategoryService";
import { MaterialMasterService, type MaterialMasterCategory, type MaterialMasterEntry } from "../services/MaterialMasterService";
import { getPendingColumnByKey } from "./pendingColumns";

interface Options {
  entries: MaterialMasterEntry[];
  categoryOptions: { value: MaterialMasterCategory; label: string }[];
  categories?: MaterialMasterCategory[];
  materialCategories: MaterialCategory[];
  mySections: LaboratorySection[];
  // Another window is open, so a paste on the page is not meant for the list.
  windowOpen: boolean;
  onSaved: () => Promise<void>;
}

// Rows pasted from a spreadsheet: previewed, kept as pending rows, saved together.
export function useMaterialPaste({ entries, categoryOptions, categories, materialCategories, mySections, windowOpen, onSaved }: Options) {
  const { t } = useTranslation("masterData");
  const [pasteBarOpen, setPasteBarOpen] = useState(false);
  const [pastePreviewCells, setPastePreviewCells] = useState<string[][] | null>(null);
  const [pendingEntries, setPendingEntries] = useState<PendingMaterialMasterEntry[]>([]);
  const [savingBatch, setSavingBatch] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  // Pasted rows are typed work: dropping them is asked first.
  const previewGuard = useDiscardGuard(true, () => setPastePreviewCells(null));
  const pendingGuard = useDiscardGuard(true, () => {
    setPendingEntries([]);
    setBatchError(null);
  });
  const removePendingRow = (index: number) => {
    setPendingEntries((prev) => prev.filter((_, i) => i !== index));
    setBatchError(null);
  };

  const pastePlan = useMemo(
    () =>
      buildMaterialMasterPastePlan({
        entries,
        categoryOptions,
        categories,
        materialCategories,
        mySections,
        t
      }),
    [entries, categoryOptions, categories, materialCategories, mySections, t]
  );

  const pendingColumnByKey = useMemo(() => getPendingColumnByKey(t), [t]);
  const pendingColumns = useMemo(
    () =>
      pastePlan.columns
        .map((c) => pendingColumnByKey[c.key])
        .filter((c): c is PendingBatchColumn<PendingMaterialMasterEntry> => Boolean(c)),
    [pastePlan.columns, pendingColumnByKey]
  );

  const anyModalOpen = windowOpen || pastePreviewCells !== null;

  useEffect(() => {
    if (anyModalOpen || !pasteBarOpen) return;
    const handleDocumentPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      const text = e.clipboardData?.getData("text/plain") ?? "";
      const table = parseClipboardTable(text);
      if (table.length === 0) return;
      e.preventDefault();
      setPastePreviewCells(table);
    };
    document.addEventListener("paste", handleDocumentPaste);
    return () => document.removeEventListener("paste", handleDocumentPaste);
  }, [anyModalOpen, pasteBarOpen]);

  const handlePasteInput = (e: ReactClipboardEvent<HTMLElement>) => {
    if (!pasteBarOpen) return;
    const table = parseClipboardTable(e.clipboardData.getData("text/plain"));
    if (table.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    setPastePreviewCells(table);
  };

  const handleAcceptPaste = (rows: PasteAcceptedRow[]) => {
    setPendingEntries(
      toPendingMaterialMasterEntries(rows, { categoryOptions, materialCategories, mySections, t })
    );
    setBatchError(null);
    setPastePreviewCells(null);
    setPasteBarOpen(false);
  };

  const saveEntriesBatch = async () => {
    if (pendingEntries.length === 0) return;
    setSavingBatch(true);
    setBatchError(null);
    try {
      const payload = pendingEntries.map(toSaveMaterialMasterEntryPayload);
      await MaterialMasterService.createBatch(payload);
      const count = pendingEntries.length;
      setPendingEntries([]);
      toast.success(t("materialMaster.batchAddedToast", { count }));
      await onSaved();
    } catch (e: unknown) {
      const { summary, rowErrors } = extractBatchSaveErrors(
        e,
        t("materialMaster.batchSaveError")
      );
      if (rowErrors) {
        setPendingEntries((prev) => prev.map((row, idx) => ({ ...row, errors: rowErrors[idx] })));
      }
      setBatchError(summary);
    } finally {
      setSavingBatch(false);
    }
  };

  return {
    pasteBarOpen, setPasteBarOpen, pastePreviewCells, pendingEntries, savingBatch, batchError, pastePlan, pendingColumns,
    previewGuard, pendingGuard, handlePasteInput, handleAcceptPaste, removePendingRow, saveEntriesBatch
  };
}
