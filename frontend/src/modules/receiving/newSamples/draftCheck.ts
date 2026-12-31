import { isItemType, type SampleRow, type SharedKey, type SharedValues } from "./model";
import type { SampleCategoryKey } from "../types/receivingTypes";
import type { MasterData } from "./useMasterData";

interface Option {
  id?: number;
  name?: string;
  isActive?: boolean;
}

const offered = (list: Option[], id: number) => list.some((o) => o.id === id && o.isActive !== false);

// A draft can be older than the lists: whatever is no longer offered is emptied and named.
export function dropGone(category: SampleCategoryKey, rows: SampleRow[], shared: SharedValues, master: MasterData) {
  const goneShared: SharedKey[] = [];
  const causeGone = (id: number | "" | undefined) => typeof id === "number" && !offered(master.causes, id);
  const customerGone = (id: number | null | undefined) =>
    isItemType(category) && typeof id === "number" && !offered(master.customers, id);
  const nextShared = { ...shared };
  if (causeGone(shared.causeOfTestingId)) {
    nextShared.causeOfTestingId = "";
    goneShared.push("causeOfTestingId");
  }
  if (customerGone(shared.customerId)) {
    nextShared.customerId = null;
    goneShared.push("customerId");
  }

  const nextRows = rows.map((row) => {
    const next: SampleRow = { ...row, own: { ...row.own } };
    const cleared: string[] = [];
    const clear = (field: string, patch: Partial<SampleRow>) => {
      cleared.push(field);
      Object.assign(next, patch);
    };
    if (isItemType(category) && typeof row.itemId === "number" && !offered(master.items, row.itemId))
      clear("itemId", { itemId: "", targetSectionIds: undefined, retentionSectionId: undefined, grade: "" });
    if (category === "product" && row.productionStage &&
      !master.productionStages.some((s) => s.name === row.productionStage))
      clear("productionStage", { productionStage: "" });
    if (category === "water" && row.departmentId && !offered(master.waterDepartments, row.departmentId))
      clear("departmentId", { departmentId: "", choice: undefined });
    if (category === "em" && row.departmentId && !offered(master.departments, row.departmentId))
      clear("departmentId", { departmentId: "", choice: undefined });
    if (category === "ac" && row.machineId && !offered(master.machines, row.machineId))
      clear("machineId", { machineId: "", choice: undefined });
    if (category === "ac" && row.previousProductItemId && !offered(master.items, row.previousProductItemId))
      clear("previousProductItemId", { previousProductItemId: null, previousProductName: "", choice: undefined });
    if (causeGone(next.own.causeOfTestingId)) {
      next.own.causeOfTestingId = "";
      cleared.push("causeOfTestingId");
    }
    if (customerGone(next.own.customerId)) {
      next.own.customerId = null;
      cleared.push("customerId");
    }
    return { ...next, cleared };
  });
  return { rows: nextRows, shared: nextShared, goneShared };
}

// The notices that still stand: those whose field has not been filled again.
export function goneFields(row: SampleRow, shared: SharedValues, goneShared: SharedKey[]): string[] {
  const values = row as unknown as Record<string, unknown>;
  const own = (row.cleared ?? []).filter((field) =>
    field === "causeOfTestingId" || field === "customerId" ? !row.own[field] : !values[field]);
  return [...own, ...goneShared.filter((key) => row.own[key] === undefined && !shared[key])];
}
