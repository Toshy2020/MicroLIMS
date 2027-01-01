import { useState, type ClipboardEvent, type FocusEvent, type KeyboardEvent } from "react";
import { parseClipboardTable } from "../../../components/entry/parseClipboardTable";
import { fieldsOf, planPaste } from "./pasteColumns";
import { isChemistryCleaning } from "./checks";
import { focusField } from "./SampleField";
import { effective, type SampleRow } from "./model";
import type { PasteRequest } from "./PasteDialog";
import type { NewSamples } from "./useNewSamples";

const where = (target: EventTarget) => {
  const box = (target as HTMLElement).closest<HTMLElement>("[data-row][data-field]");
  return box ? { rowId: box.dataset.row ?? "", control: box.dataset.field ?? "" } : null;
};

// Keyboard and clipboard over the samples: Enter goes down, Ctrl+D copies from the sample above,
// Ctrl+Enter saves, and a pasted table is previewed before anything changes.
export function useEntryKeys(state: NewSamples, save: () => void) {
  const [activeRow, setActiveRow] = useState<string | null>(null);
  const [paste, setPaste] = useState<PasteRequest | null>(null);
  const fields = fieldsOf(state.category, state.labMode.kind === "choose", isChemistryCleaning(state.labMode));

  const copyDown = (above: SampleRow, row: SampleRow, control: string) => {
    if (control === "causeOfTestingId" || control === "sampledBy" || control === "customerId" || control === "sampledAt") {
      state.setOwn(row.id, control, effective(above, state.shared)[control]);
      return;
    }
    const copy: Record<string, Partial<SampleRow>> = {
      itemId: {
        itemId: above.itemId,
        targetSectionIds: above.targetSectionIds && [...above.targetSectionIds],
        retentionSectionId: undefined,
        gradeOptions: above.gradeOptions && [...above.gradeOptions],
        grade: above.grade
      },
      targetSectionIds: { targetSectionIds: [...(above.targetSectionIds ?? [])] },
      grade: { grade: above.grade },
      productionStage: { productionStage: above.productionStage },
      departmentId: { departmentId: above.departmentId },
      machineId: { machineId: above.machineId },
      previousProduct: { previousProductItemId: above.previousProductItemId, previousProductName: above.previousProductName },
      techniques: { techniques: [...(above.techniques ?? [])] },
      previousProductBatchNumber: { previousProductBatchNumber: above.previousProductBatchNumber },
      sampleQuantity: { sampleQuantity: above.sampleQuantity },
      batchNumber: { batchNumber: above.batchNumber },
      controlNumber: { controlNumber: above.controlNumber },
      mfgDate: { mfgDate: above.mfgDate },
      expDate: { expDate: above.expDate },
      retentionQuantity: { retentionQuantity: above.retentionQuantity, retentionQuantityUnit: above.retentionQuantityUnit }
    };
    if (copy[control]) state.update(row.id, copy[control]);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const command = e.ctrlKey || e.metaKey;
    if (command && e.key === "Enter") {
      e.preventDefault();
      save();
      return;
    }
    const at = where(e.target);
    if (!at) return;
    const index = state.rows.findIndex((r) => r.id === at.rowId);
    if (command && e.key.toLowerCase() === "d") {
      e.preventDefault();
      if (index > 0) copyDown(state.rows[index - 1], state.rows[index], at.control);
      return;
    }
    if (e.key !== "Enter" || command || e.shiftKey || e.altKey || index < 0) return;
    const target = e.target as HTMLElement;
    const textOrDate =
      target.getAttribute("role") === "spinbutton" ||
      (target instanceof HTMLInputElement && (target.type === "text" || target.type === "datetime-local"));
    // An open list takes Enter for itself; a list that only offers choices is not a text field.
    if (!textOrDate || target.getAttribute("aria-expanded") === "true" || at.control === "itemId") return;
    const next = state.rows[index + 1];
    if (next) {
      e.preventDefault();
      focusField(next.id, at.control);
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLElement>) => {
    const at = where(e.target);
    if (!at || !state.rows.some((r) => r.id === at.rowId)) return;
    const cells = parseClipboardTable(e.clipboardData.getData("text/plain"));
    // A single value is an ordinary paste into the focused field.
    if (cells.length === 0) return;
    e.preventDefault();
    const width = cells.reduce((max, r) => Math.max(max, r.length), 0);
    setPaste({ cells, ...at, ...planPaste(fields, at.control, width) });
  };

  const onFocus = (e: FocusEvent<HTMLElement>) => {
    const sample = (e.target as HTMLElement).closest<HTMLElement>("[data-sample]");
    if (sample?.dataset.sample) setActiveRow(sample.dataset.sample);
  };

  return { activeRow, paste, closePaste: () => setPaste(null), fields, handlers: { onKeyDown, onPaste, onFocus } };
}
