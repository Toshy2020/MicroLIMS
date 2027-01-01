import type { TFunction } from "i18next";
import type { ReceiptLabOption, SampleCategoryKey } from "../types/receivingTypes";
import { effective, isItemType, type LabMode, type SampleRow, type SharedValues } from "./model";

export type Problems = Record<string, string>;

export interface CheckContext {
  category: SampleCategoryKey;
  labMode: LabMode;
  shared: SharedValues;
  // The shared "Sampled at" is only partly typed.
  sharedSampledAtIncomplete?: boolean;
  t: TFunction<"receiving">;
}

// Chemistry after-cleaning names a finished product and its techniques; microbiology may type any name.
export const isChemistryCleaning = (labMode: LabMode) => labMode.kind === "fixed" && labMode.code !== "MICRO";

// What a sample still lacks. These mirror the server's rules so the gap is visible while typing;
// the server decides.
export function missingFields(row: SampleRow, { category, labMode, shared, t }: CheckContext): Problems {
  const values = effective(row, shared);
  const missing: Problems = {};
  const need = (field: string, empty: boolean, message: string) => {
    if (empty) missing[field] = message;
  };
  if (isItemType(category)) {
    need("itemId", !row.itemId, t("newSample.validation.itemRequired"));
    need("targetSectionIds", Boolean(row.itemId) && labMode.kind === "choose" && !row.targetSectionIds?.length,
      t("newSample.validation.labRequired"));
    need("grade", Boolean(row.itemId && row.gradeOptions?.length && !row.grade), t("newSample.validation.gradeRequired"));
    need("productionStage", category === "product" && !row.productionStage?.trim(), t("newSample.validation.stageRequired"));
    need("batchNumber", !row.batchNumber?.trim(), t("newSamples.validation.batchRequired"));
    need("controlNumber", !row.controlNumber?.trim(), t("newSamples.validation.controlRequired"));
    const quantity = Boolean(row.retentionQuantity?.trim());
    const unit = Boolean(row.retentionQuantityUnit?.trim());
    need("retentionQuantity", unit && !quantity, t("newSample.validation.retentionQuantityInvalid"));
    need("retentionQuantityUnit", quantity && !unit, t("newSample.validation.retentionUnitRequired"));
  } else if (category === "ac") {
    if (isChemistryCleaning(labMode)) {
      need("previousProductItemId", !row.previousProductItemId, t("newSample.validation.previousProductRequired"));
      need("techniques", !row.techniques?.length, t("newSample.validation.techniqueRequired"));
    } else {
      need("previousProductName", !row.previousProductName?.trim() && !row.previousProductItemId,
        t("newSample.validation.previousProductRequired"));
    }
    need("previousProductBatchNumber", !row.previousProductBatchNumber?.trim(), t("newSample.validation.previousBatchRequired"));
    need("machineId", !row.machineId, t("newSample.validation.machineRequired"));
  } else {
    need("departmentId", !row.departmentId, t("newSample.validation.departmentRequired"));
  }
  if (!isItemType(category) && !row.chooseLater) {
    need("preparation", !row.choice, t("newSamples.locations.required"));
    if (category === "water") {
      need("storageCondition", !row.storageCondition, t("newSamples.locations.storageRequired"));
      need("storageTimeHours", row.storageCondition === "Refrigerator" && !row.storageTimeHours?.trim(),
        t("newSamples.locations.hoursRequired"));
    }
  }
  need("causeOfTestingId", !values.causeOfTestingId, t("newSample.validation.causeRequired"));
  need("sampledBy", !values.sampledBy.trim(), t("newSample.validation.sampledByRequired"));
  return missing;
}

// Values that are wrong as they stand, shown at once.
export function wrongFields(row: SampleRow, { category, t }: CheckContext): Problems {
  const wrong: Problems = {};
  const hours = row.storageTimeHours?.trim();
  if (category === "water" && !row.chooseLater && row.storageCondition === "Refrigerator" && hours && !/^\d{1,6}$/.test(hours))
    wrong.storageTimeHours = t("newSamples.locations.hoursWrong");
  if (!isItemType(category)) return wrong;
  if (row.mfgDate && row.expDate && row.expDate <= row.mfgDate) wrong.expDate = t("newSample.validation.expAfterMfg");
  return wrong;
}

// Everything that stops Save.
export function saveProblems(row: SampleRow, context: CheckContext): Problems {
  const problems = { ...missingFields(row, context), ...wrongFields(row, context) };
  const { t, category, sharedSampledAtIncomplete } = context;
  if (!isItemType(category)) {
    if (row.sampledAtIncomplete || (row.own.sampledAt === undefined && sharedSampledAtIncomplete))
      problems.sampledAt = t("newSample.validation.dateIncomplete");
    return problems;
  }
  if (row.mfgDateIncomplete) problems.mfgDate = t("newSample.validation.dateIncomplete");
  if (row.expDateIncomplete) problems.expDate = t("newSample.validation.dateIncomplete");
  const quantity = row.retentionQuantity?.trim();
  if (quantity) {
    const parsed = Number(quantity);
    if (Number.isNaN(parsed) || parsed <= 0 || parsed >= 1_000_000)
      problems.retentionQuantity = t("newSample.validation.retentionQuantityInvalid");
  }
  return problems;
}

// The retention laboratory is asked only when two or more laboratories receive the sample and
// none of them is physicochemical.
export function retentionLabChoices(row: SampleRow, labs: ReceiptLabOption[] | undefined): ReceiptLabOption[] {
  const targets = (labs ?? []).filter((lab) => row.targetSectionIds?.includes(lab.sectionId));
  if (targets.length < 2 || targets.some((lab) => lab.sectionCode.toUpperCase() === "FP")) return [];
  return targets.filter((lab) => lab.canWrite);
}
