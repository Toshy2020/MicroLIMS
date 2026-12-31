import type { ReceiptLabOption, ReceiveRowItem, SampleCategoryKey } from "../types/receivingTypes";
import type { ClearedBecause, LocationChoice } from "./locations";

export const MAX_RECEIVE_ROWS = 100;
export const RETAINED_QUANTITY_UNITS = ["g", "mg", "kg", "mL", "L"];
// Compact rows are chosen once, when this many samples are on the page.
export const COMPACT_FROM_ROWS = 5;

// "choose": the receiver ticks the laboratories of each sample.
// "fixed": every sample goes to the one laboratory of the workspace.
export type LabMode = { kind: "choose" } | { kind: "fixed"; sectionId: number; code?: string; name: string };

// Typed once above the samples; a sample may hold its own value instead.
export interface SharedValues {
  causeOfTestingId: number | "";
  sampledBy: string;
  customerId: number | null;
  sampledAt: string;
}
export type SharedKey = keyof SharedValues;

export const EMPTY_SHARED: SharedValues = { causeOfTestingId: "", sampledBy: "", customerId: null, sampledAt: "" };

export type RowFields = Omit<ReceiveRowItem, SharedKey | "errors" | "waterSamplingPointId">;

export interface SampleRow extends RowFields {
  own: Partial<SharedValues>;
  // Fields emptied because the value in a restored draft is no longer offered.
  cleared?: string[];
  // The sample's own "Sampled at" is only partly typed.
  sampledAtIncomplete?: boolean;
  // Water, environmental monitoring and after cleaning: chosen here, or left for "Prepare". Neither: still to do.
  choice?: LocationChoice;
  chooseLater?: boolean;
  storageCondition?: string;
  storageTimeHours?: string;
  // What ticking "Choose later" removed, offered back.
  undoChoice?: { choice?: LocationChoice; storageCondition?: string; storageTimeHours?: string };
  // Why the chosen locations were emptied, and what a restored draft no longer offers.
  choiceCleared?: ClearedBecause;
  choiceRemoved?: string[];
}

export interface ItemDetails {
  labs?: ReceiptLabOption[];
  grades?: string[];
}

export const isItemType = (category: SampleCategoryKey) => category === "product" || category === "rm" || category === "pm";

export const sharedKeys = (category: SampleCategoryKey): SharedKey[] => [
  "causeOfTestingId",
  "sampledBy",
  isItemType(category) ? "customerId" : "sampledAt"
];

export function effective(row: SampleRow, shared: SharedValues): SharedValues {
  return { ...shared, ...row.own };
}

let nextId = 0;
// Every sample keeps its id for as long as it is on the page; nothing is matched by position.
export const newRowId = () => `s${Date.now().toString(36)}-${(nextId += 1)}`;

export function createRow(values: Partial<SampleRow> = {}): SampleRow {
  return {
    itemId: "",
    previousProductItemId: null,
    previousProductName: "",
    previousProductBatchNumber: "",
    techniques: [],
    productionStage: "",
    departmentId: "",
    machineId: "",
    sampleQuantity: "",
    batchNumber: "",
    controlNumber: "",
    mfgDate: "",
    expDate: "",
    retentionQuantity: "",
    retentionQuantityUnit: "",
    ...values,
    id: values.id ?? newRowId(),
    own: values.own ?? {}
  };
}

// Item, laboratories, grade, stage, quantity, dates and the sample's own shared values.
// Batch number, control number, certificate and techniques stay empty.
export function duplicateRow(row: SampleRow): SampleRow {
  return createRow({
    itemId: row.itemId,
    targetSectionIds: row.targetSectionIds ? [...row.targetSectionIds] : undefined,
    gradeOptions: row.gradeOptions ? [...row.gradeOptions] : undefined,
    grade: row.grade,
    productionStage: row.productionStage,
    sampleQuantity: row.sampleQuantity,
    mfgDate: row.mfgDate,
    expDate: row.expDate,
    departmentId: row.departmentId,
    machineId: row.machineId,
    previousProductItemId: row.previousProductItemId,
    previousProductName: row.previousProductName,
    own: { ...row.own }
  });
}

// True when the user has put something on the sample (ticks the screen made by itself do not count).
export function hasContent(row: SampleRow): boolean {
  return Boolean(
    row.itemId || row.previousProductItemId || row.previousProductName || row.previousProductBatchNumber ||
    row.techniques?.length || row.productionStage || row.departmentId || row.machineId || row.sampleQuantity ||
    row.batchNumber || row.controlNumber || row.mfgDate || row.expDate || row.retentionQuantity ||
    row.retentionQuantityUnit || row.coaFile || Object.keys(row.own).length ||
    row.choice || row.chooseLater || row.storageCondition || row.storageTimeHours
  );
}

// Explicit allow-list of the fields stored in a device draft. Certificate files are never stored.
export function draftRow(r: SampleRow): SampleRow {
  return {
    id: r.id,
    own: { ...r.own },
    itemId: r.itemId,
    previousProductItemId: r.previousProductItemId,
    previousProductName: r.previousProductName,
    previousProductBatchNumber: r.previousProductBatchNumber,
    techniques: r.techniques ? [...r.techniques] : [],
    productionStage: r.productionStage,
    departmentId: r.departmentId,
    machineId: r.machineId,
    sampleQuantity: r.sampleQuantity,
    batchNumber: r.batchNumber,
    controlNumber: r.controlNumber,
    mfgDate: r.mfgDate,
    expDate: r.expDate,
    targetSectionIds: r.targetSectionIds ? [...r.targetSectionIds] : undefined,
    grade: r.grade,
    retentionQuantity: r.retentionQuantity,
    retentionSectionId: r.retentionSectionId,
    retentionQuantityUnit: r.retentionQuantityUnit,
    choice: r.choice,
    chooseLater: r.chooseLater,
    storageCondition: r.storageCondition,
    storageTimeHours: r.storageTimeHours
  };
}

export function restoreRow(stored: Partial<SampleRow> & Partial<SharedValues>): SampleRow {
  // A draft saved before shared values existed kept them on every sample.
  const legacy: Partial<SharedValues> = {};
  if (stored.causeOfTestingId) legacy.causeOfTestingId = stored.causeOfTestingId;
  if (stored.sampledBy) legacy.sampledBy = stored.sampledBy;
  if (stored.customerId) legacy.customerId = stored.customerId;
  if (stored.sampledAt) legacy.sampledAt = stored.sampledAt;
  // Grades offered are always asked for again.
  const { causeOfTestingId: _c, sampledBy: _s, customerId: _u, sampledAt: _a, gradeOptions: _g, ...fields } = stored;
  return createRow({ ...fields, coaFile: null, own: stored.own ?? legacy });
}

// "Microbiology Laboratory" reads as "Microbiology" where the column already says laboratory.
export const shortLabName = (name: string) => name.replace(" Laboratory", "");
