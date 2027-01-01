import type { TFunction } from "i18next";
import type { PasteColumn } from "../../../components/entry/PastePreviewDialog";
import type { SampleCategoryKey } from "../types/receivingTypes";
import { isItemType } from "./model";

// Fields a paste can fill: the text and date fields of a sample.
// Every other column is a choice (item, laboratories, grade, department, ...)
// and is left for the user to pick by hand.
export type PasteableKey =
  | "previousProductBatchNumber"
  | "sampleQuantity"
  | "sampledBy"
  | "batchNumber"
  | "sampledAt"
  | "controlNumber"
  | "mfgDate"
  | "expDate";

const PASTEABLE_KEYS: ReadonlySet<string> = new Set<PasteableKey>([
  "previousProductBatchNumber",
  "sampleQuantity",
  "sampledBy",
  "batchNumber",
  "sampledAt",
  "controlNumber",
  "mfgDate",
  "expDate"
]);

function toIsoDate(text: string): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  let y: number;
  let m: number;
  let d: number;
  if (iso) {
    [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  } else if (dmy) {
    [d, m, y] = [Number(dmy[1]), Number(dmy[2]), Number(dmy[3])];
  } else {
    return null;
  }
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function toLocalDateTime(text: string): string | null {
  const parts = /^(\S+)[ T](\d{1,2}):(\d{2})$/.exec(text);
  if (!parts) return null;
  const date = toIsoDate(parts[1]);
  const hour = Number(parts[2]);
  const minute = Number(parts[3]);
  if (!date || hour > 23 || minute > 59) return null;
  return `${date}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function getPasteableColumns(t: TFunction<"receiving">): Record<PasteableKey, PasteColumn> {
  const text = (key: PasteableKey, label: string): PasteColumn => ({ key, label, check: () => null });
  const dateHelp = t("paste.dateHelp");
  const dateTimeHelp = t("paste.dateTimeHelp");

  return {
    previousProductBatchNumber: text("previousProductBatchNumber", t("paste.columns.previousProductBatchNumber")),
    sampleQuantity: text("sampleQuantity", t("paste.columns.sampleQuantity")),
    sampledBy: text("sampledBy", t("paste.columns.sampledBy")),
    batchNumber: text("batchNumber", t("paste.columns.batchNumber")),
    sampledAt: {
      key: "sampledAt",
      label: t("paste.columns.sampledAt"),
      check: (v) => (v === "" || toLocalDateTime(v) !== null ? null : dateTimeHelp),
      normalize: (v) => toLocalDateTime(v) ?? v
    },
    controlNumber: text("controlNumber", t("paste.columns.controlNumber")),
    mfgDate: {
      key: "mfgDate",
      label: t("paste.columns.mfgDate"),
      check: (v) => (v === "" || toIsoDate(v) !== null ? null : dateHelp),
      normalize: (v) => toIsoDate(v) ?? v
    },
    expDate: {
      key: "expDate",
      label: t("paste.columns.expDate"),
      check: (v) => (v === "" || toIsoDate(v) !== null ? null : dateHelp),
      normalize: (v) => toIsoDate(v) ?? v
    }
  };
}

export function isPasteableKey(key: string): key is PasteableKey {
  return PASTEABLE_KEYS.has(key);
}

// Shared values are not on the screen unless a sample holds its own, so a paste does not run into them.
const SHARED_FIELDS = ["causeOfTestingId", "sampledBy", "sampledAt", "customerId"];

// The fields of each sample type in the order of the screen: the first line, then the second.
function screenOrder(category: SampleCategoryKey): string[] {
  switch (category) {
    case "water": return ["departmentId", "sampleQuantity", "controlNumber"];
    case "em": return ["departmentId", "controlNumber"];
    case "ac": return ["previousProduct", "machineId", "previousProductBatchNumber", "controlNumber", "techniques"];
    default:
      return ["itemId", "grade", "targetSectionIds", "productionStage", "batchNumber", "controlNumber",
        "sampleQuantity", "mfgDate", "expDate", "retentionQuantity", "coaFile"];
  }
}

// The fields this sample type has: those on the screen first, then the shared values.
export function fieldsOf(category: SampleCategoryKey, chooseLabs: boolean, chemistryCleaning: boolean): string[] {
  const has = (field: string) =>
    field === "targetSectionIds" ? chooseLabs
      : field === "productionStage" ? category === "product"
        : field === "coaFile" ? category === "rm"
          : field === "techniques" ? chemistryCleaning
            : true;
  const shared = ["causeOfTestingId", "sampledBy", isItemType(category) ? "customerId" : "sampledAt"];
  return [...screenOrder(category).filter(has), ...shared];
}

// Which field each clipboard column goes into ("" = not pasted), and the choice fields skipped on the way.
export function planPaste(fields: string[], start: string, width: number) {
  const screen = fields.filter((field) => !SHARED_FIELDS.includes(field));
  const wanted = start === "retentionQuantityUnit" ? "retentionQuantity" : start;
  // A paste begun in a sample's own value starts there and goes on with the first field.
  const after = SHARED_FIELDS.includes(wanted) ? [wanted, ...screen] : screen.slice(Math.max(0, screen.indexOf(wanted)));
  const targets: string[] = after.filter(isPasteableKey).slice(0, width);
  const last = targets.length ? after.indexOf(targets[targets.length - 1]) : -1;
  const skipped = after.slice(0, Math.max(0, last)).filter((field) => !isPasteableKey(field));
  while (targets.length < width) targets.push("");
  return { targets, skipped };
}

// Which samples the pasted rows go into (positions; past the end means a new sample). Only samples
// that are on the screen are written over.
export function pasteTargets(
  rowIds: string[], visibleIds: string[], startRowId: string | null, count: number, asNew: boolean
): number[] {
  const shown = rowIds.map((_, i) => i).filter((i) => visibleIds.includes(rowIds[i]));
  const from = Math.max(0, shown.findIndex((i) => rowIds[i] === startRowId));
  const pool = asNew ? [] : shown.slice(from);
  return Array.from({ length: count }, (_, k) => pool[k] ?? rowIds.length + (k - pool.length));
}
