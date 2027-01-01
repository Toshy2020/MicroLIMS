import type { SampleCategoryKey } from "../types/receivingTypes";
import type { ItemDetails, LabMode, SampleRow } from "./model";
import { isChemistryCleaning, retentionLabChoices } from "./checks";

// One cell of the sample grid: one field, or a few that share the width of a column.
export interface Cell {
  controls: string[];
  start: number;
  span: number;
}

export interface SampleLayout {
  // Grid columns, the same for every sample of the page and for the column head.
  columns: string[];
  lines: Cell[][];
  // Where a compact row shows the sample's own shared values.
  own: { line: number; start: number };
}

const FLEX = "minmax(0, 1fr)";
const DATE_GROUP = "minmax(80px, 1fr) 124px 124px";

export function cellTemplate(cell: Cell): string | undefined {
  return cell.controls.length > 1 ? DATE_GROUP : undefined;
}

export const gridColumn = (cell: { start: number; span: number }) => `${cell.start} / span ${cell.span}`;

export function sampleLayout(
  category: SampleCategoryKey,
  labMode: LabMode,
  rows: SampleRow[],
  details: Record<number, ItemDetails>,
  compact: boolean
): SampleLayout {
  if (category === "product" || category === "rm" || category === "pm") {
    const choose = labMode.kind === "choose";
    const grade = rows.some((r) => r.gradeOptions?.length);
    const retentionLab = choose && rows.some((r) =>
      Boolean(r.retentionQuantity?.trim()) && retentionLabChoices(r, details[r.itemId as number]?.labs).length > 0);
    const columns: string[] = [];
    const first: Cell[] = [];
    const add = (control: string, width: string) => {
      columns.push(width);
      first.push({ controls: [control], start: columns.length, span: 1 });
    };
    add("itemId", FLEX);
    if (grade) add("grade", "96px");
    if (choose) add("targetSectionIds", "232px");
    if (category === "product") add("productionStage", "112px");
    add("batchNumber", choose ? "128px" : "160px");
    add("controlNumber", choose ? "128px" : "160px");

    // A product row with laboratory boxes leaves the item column too narrow for quantity and two dates
    // (stage takes its share), so they run under the laboratories as well.
    const underLabs = choose && category === "product" ? 1 : 0;
    const second: Cell[] = [{ controls: ["sampleQuantity", "mfgDate", "expDate"], start: 1, span: (grade ? 2 : 1) + underLabs }];
    let next = second[0].span + 1;
    const retentionSpan = underLabs || retentionLab || (!choose && category === "product") ? 2 : 1;
    second.push({ controls: ["retentionQuantity"], start: next, span: retentionSpan });
    next += retentionSpan;
    if (category === "rm") {
      const start = Math.min(next, columns.length);
      second.push({ controls: ["coaFile"], start, span: 1 });
      next = start + 1;
    }
    const lines = [first, second];
    const own = next <= columns.length ? { line: 1, start: next } : { line: 2, start: 1 };
    return { columns, lines, own };
  }

  const single = category === "water"
    ? ["departmentId", "sampleQuantity", "controlNumber", "storageCondition", "storageTimeHours"]
    : category === "em"
      ? ["departmentId", "controlNumber"]
      : ["previousProduct", "machineId", "previousProductBatchNumber", "controlNumber"];
  const columns = single.map((_, i) => (i === 0 ? "minmax(0, 1.4fr)" : FLEX));
  const lines: Cell[][] = [single.map((control, i) => ({ controls: [control], start: i + 1, span: 1 }))];
  if (category === "ac" && isChemistryCleaning(labMode)) {
    lines.push([{ controls: ["techniques"], start: 1, span: 2 }]);
    return { columns, lines, own: { line: 1, start: 3 } };
  }
  if (!compact) return { columns, lines, own: { line: 0, start: columns.length + 1 } };
  return { columns: [...columns, "180px"], lines, own: { line: 0, start: columns.length + 1 } };
}
