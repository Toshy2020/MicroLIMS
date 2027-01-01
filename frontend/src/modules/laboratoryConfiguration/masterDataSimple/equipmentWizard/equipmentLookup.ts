import type { LaboratorySection } from "../../../../services/laboratorySectionService";
import type { EquipmentItem } from "../../../inventory/equipment/types/equipmentTypes";

// Reference data the wizard steps read: the sections the user may add equipment
// to and the asset register entries that can be linked.
export interface EquipmentWizardLookup {
  mySections: LaboratorySection[];
  inventory: EquipmentItem[];
  // Register rows linked to another configured item: the same code does not make them this one.
  linkedElsewhere?: number[];
  // Set when the item being edited was linked to the register: its due date stays the register's to change.
  linkedBefore?: { calibrationDueDate: string };
}

export const assetLabel = (item: EquipmentItem): string => `${item.code} — ${item.instrumentType}`;

// The register instrument behind a configured item: the linked one, else the one with the same code
// in the same laboratory (a register row without a laboratory fits any), as the server decides it.
// Its calibration due date comes from the calibration recorded on the instrument's page.
export function registerInstrumentFor(
  model: { equipmentInventoryId: number | null; code: string; sectionId: number | "" },
  inventory: EquipmentItem[],
  linkedElsewhere: number[] = []
): EquipmentItem | undefined {
  const code = model.code.trim().toLowerCase();
  if (model.equipmentInventoryId != null) return inventory.find((item) => item.id === model.equipmentInventoryId);
  if (!code) return undefined;
  return inventory.find((item) =>
    !linkedElsewhere.includes(item.id) &&
    item.code.trim().toLowerCase() === code && (item.sectionId == null || item.sectionId === model.sectionId));
}

// The due date shown and sent: the register's own for an instrument of the register, the item's current
// one when this save removes the link (the server refuses a new date in that save), else the typed one.
export function equipmentDueDate(
  model: { equipmentInventoryId: number | null; code: string; sectionId: number | ""; calibrationDueDate: string },
  lookup: EquipmentWizardLookup
): { value: string; fromRegister: boolean } {
  const register = registerInstrumentFor(model, lookup.inventory, lookup.linkedElsewhere);
  if (lookup.linkedBefore && model.equipmentInventoryId == null) {
    return { value: lookup.linkedBefore.calibrationDueDate, fromRegister: true };
  }
  if (register) return { value: register.calibrationDueDate?.slice(0, 10) ?? "", fromRegister: true };
  return { value: model.calibrationDueDate, fromRegister: model.equipmentInventoryId != null };
}
