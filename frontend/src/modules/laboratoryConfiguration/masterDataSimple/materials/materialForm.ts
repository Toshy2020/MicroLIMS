import type { MaterialUnit } from "../../../inventory/materials/types/materialTypes";
import type {
  MaterialMasterCategory,
  MaterialMasterEntry,
  SaveMaterialMasterEntryRequest
} from "../services/MaterialMasterService";

export interface MaterialForm {
  code: string;
  name: string;
  category: MaterialMasterCategory;
  materialCategoryId: number | "";
  grade: string;
  source: string;
  baseUnit: MaterialUnit;
  sectionId: string | number;
  workingConcentration: string;
  solvent: string;
  transitionRangeFrom: string | number;
  transitionRangeTo: string | number;
  colourChange: string;
  indicatorUse: string;
}

export const emptyForm = (category: MaterialMasterCategory, sectionId: number | ""): MaterialForm => ({
  code: "",
  name: "",
  category,
  materialCategoryId: "",
  grade: "",
  source: "",
  baseUnit: "Gram",
  sectionId,
  workingConcentration: "",
  solvent: "",
  transitionRangeFrom: "",
  transitionRangeTo: "",
  colourChange: "",
  indicatorUse: ""
});

export const formFromEntry = (entry: MaterialMasterEntry): MaterialForm => ({
  code: entry.code,
  name: entry.name,
  category: entry.category,
  materialCategoryId: entry.materialCategoryId ?? "",
  grade: entry.grade ?? "",
  source: entry.source ?? "",
  baseUnit: entry.baseUnit,
  sectionId: entry.sectionId ?? "",
  workingConcentration: entry.workingConcentration ?? "",
  solvent: entry.solvent ?? "",
  transitionRangeFrom: entry.transitionRangeFrom ?? "",
  transitionRangeTo: entry.transitionRangeTo ?? "",
  colourChange: entry.colourChange ?? "",
  indicatorUse: entry.indicatorUse ?? ""
});

// Active or inactive is not part of this request: it is changed by its own row action.
export function payloadFromForm(form: MaterialForm): SaveMaterialMasterEntryRequest {
  const indicator = form.category === "Indicator";
  const indicatorText = (value: string) => (indicator && value.trim() ? value.trim() : null);
  const indicatorNumber = (value: string | number) => (indicator && value !== "" ? Number(value) : null);
  return {
    code: form.code.trim().toUpperCase(),
    name: form.name.trim(),
    category: form.category,
    materialCategoryId: form.category === "Other" ? Number(form.materialCategoryId) : null,
    grade: form.grade.trim() || null,
    source: form.source.trim() || null,
    baseUnit: form.baseUnit,
    sectionId: form.sectionId ? Number(form.sectionId) : null,
    workingConcentration: indicatorText(form.workingConcentration),
    solvent: indicatorText(form.solvent),
    transitionRangeFrom: indicatorNumber(form.transitionRangeFrom),
    transitionRangeTo: indicatorNumber(form.transitionRangeTo),
    colourChange: indicatorText(form.colourChange),
    indicatorUse: indicatorText(form.indicatorUse)
  };
}
