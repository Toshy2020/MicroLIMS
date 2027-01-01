import type { MaterialUnit } from "../../../inventory/materials/types/materialTypes";
import type { MaterialCategory } from "../services/MaterialCategoryService";
import { MATERIAL_MASTER_CODE_PREFIX, type MaterialMasterCategory } from "../services/MaterialMasterService";

export const MATERIAL_UNITS: MaterialUnit[] = [
  "Gram",
  "Kilogram",
  "Milliliter",
  "Liter",
  "Disc",
  "Vial",
  "Kit",
  "Piece",
  "Bottle",
  "Pack"
];

export const CATEGORY_OPTIONS: Array<{ value: MaterialMasterCategory; label: string }> = [
  { value: "Reagent", label: "Reagent" },
  { value: "Indicator", label: "Indicator" },
  { value: "ReferenceStandard", label: "Reference Standard" },
  { value: "PrimaryStandard", label: "Primary Standard" },
  { value: "Other", label: "Other material" }
];

// Other materials take the prefix of their material category; the rest have a fixed one.
export function codePrefixFor(category: MaterialMasterCategory, materialCategory: MaterialCategory | undefined): string | null {
  if (category === "Other") return materialCategory ? `${materialCategory.codePrefix}-` : null;
  return MATERIAL_MASTER_CODE_PREFIX[category];
}

