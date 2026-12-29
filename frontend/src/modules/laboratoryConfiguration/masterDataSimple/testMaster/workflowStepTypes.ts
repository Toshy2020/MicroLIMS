import type { TFunction } from "i18next";
import type { DraftWorkflowStep } from "../testWizard/testFormModel";
import type { MediaIncubationConditionOption, MediaProductOption } from "../../../../services/masterDataOptions";
import { mergeReloadedFields } from "../../conflictMerge";
import {
  PHENOTYPIC_TEST_TYPE_LABELS,
  STEP_TYPES_SUPPORTING_PHOTO,
  type StepFormState,
  type StepMediaRow,
  type WorkflowStepMediaItem
} from "./testMasterConstants";

export interface WorkflowStepIncubationStage {
  stageNumber: number;
  tempMin?: number;
  tempMax?: number;
  incubationMinHours?: number;
  incubationMaxHours?: number;
}

export interface WorkflowStepItem {
  id: number;
  stepName: string;
  stepOrder: number;
  isFinalStep: boolean;
  stepType: string;
  targetOrganismId?: number | null;
  targetOrganism?: { name: string } | null;
  requiresIncubationTransfer?: boolean;
  version?: number;
  stepMedia?: WorkflowStepMediaItem[];
  incubationStages?: WorkflowStepIncubationStage[];
  phenotypicTestType?: string | null;
  phenotypicTestTypes?: string[];
  photoRequired?: boolean;
}

export interface OrganismOption {
  id: number;
  scientificName: string;
  commonName?: string;
}

export const STEP_TYPE_READABLE: Record<string, string> = {
  PlateCount: "Plate count",
  BrothEnrichment: "Broth enrichment",
  SelectiveBroth: "Selective broth",
  SelectivePlating: "Selective plating",
  ConfirmatoryPlating: "Confirmatory plating",
  BiochemicalTest: "Biochemical test"
};

export function stepTypeReadableLabel(stepType: string, t: TFunction): string {
  return t(`testMasterSteps.stepTypes.${stepType}`, {
    defaultValue: STEP_TYPE_READABLE[stepType] ?? stepType
  });
}

export function isStepDrivenWorkflow(workflowType: string): boolean {
  return workflowType === "CountTest" || workflowType === "Observation";
}

// Maps a saved step to the step form's state; shared by edit and duplicate.
export function stepToFormState(s: WorkflowStepItem): StepFormState {
  const stage2 = (s.incubationStages ?? []).find((x) => x.stageNumber === 2);
  return {
    stepName: s.stepName,
    isFinalStep: s.isFinalStep,
    stepType: s.stepType,
    targetOrganismId: s.targetOrganismId ?? null,
    stepMedia: (s.stepMedia ?? []).map((m) => ({
      mediaProductId: m.mediaProductId,
      mediaIncubationConditionId: typeof m.mediaIncubationConditionId === "number" ? m.mediaIncubationConditionId : "",
      isRequired: !!m.isRequired,
      displayOrder: typeof m.displayOrder === "number" ? m.displayOrder : 0
    })),
    requiresIncubationTransfer: !!s.requiresIncubationTransfer,
    stage2TempMin: stage2 ? String(stage2.tempMin) : undefined,
    stage2TempMax: stage2 ? String(stage2.tempMax) : undefined,
    stage2IncubationMinHours: stage2 ? stage2.incubationMinHours : undefined,
    stage2IncubationMaxHours: stage2 ? stage2.incubationMaxHours : undefined,
    phenotypicTestType: s.phenotypicTestType ?? null,
    phenotypicTestTypes: s.phenotypicTestTypes ?? [],
    photoRequired: !!s.photoRequired
  };
}

export function buildStepPayload(form: StepFormState) {
  const isBiochemical = form.stepType === "BiochemicalTest";
  const supportsPhoto = STEP_TYPES_SUPPORTING_PHOTO.includes(form.stepType);
  return {
    stepName: form.stepName ?? "",
    phenotypicTestType: isBiochemical ? form.phenotypicTestType ?? null : null,
    phenotypicTestTypes: isBiochemical ? form.phenotypicTestTypes : [],
    incubationMinHours: 0,
    incubationMaxHours: 0,
    temperatureMin: 0,
    temperatureMax: 0,
    isFinalStep: !!form.isFinalStep,
    stepType: form.stepType,
    targetOrganismId: form.targetOrganismId,
    stepMedia: form.stepMedia.map((m, i) => ({
      mediaProductId: Number(m.mediaProductId),
      mediaIncubationConditionId: m.mediaIncubationConditionId === "" ? null : Number(m.mediaIncubationConditionId),
      isRequired: form.stepType === "ConfirmatoryPlating" ? false : !!m.isRequired,
      displayOrder: i
    })),
    requiresIncubationTransfer: form.stepType === "PlateCount" && !!form.requiresIncubationTransfer,
    photoRequired: supportsPhoto && !!form.photoRequired,
    incubationStages:
      form.stepType === "PlateCount" && form.requiresIncubationTransfer
        ? [
            {
              stageNumber: 2,
              tempMin: Number(form.stage2TempMin),
              tempMax: Number(form.stage2TempMax),
              incubationMinHours: Number(form.stage2IncubationMinHours),
              incubationMaxHours: Number(form.stage2IncubationMaxHours)
            }
          ]
        : []
  };
}

function normalizeMedia(rows: StepMediaRow[]): string {
  return JSON.stringify(
    rows.map((m, idx) => ({
      mediaProductId: m.mediaProductId === "" ? null : Number(m.mediaProductId),
      mediaIncubationConditionId: m.mediaIncubationConditionId === "" ? null : Number(m.mediaIncubationConditionId),
      isRequired: !!m.isRequired,
      displayOrder: typeof m.displayOrder === "number" ? m.displayOrder : idx
    }))
  );
}

function normalizeStr(v: string | number | undefined): string {
  return v == null ? "" : String(v);
}

interface ComparableStepForm {
  stepName: string;
  stepType: string;
  isFinalStep: boolean;
  targetOrganismId: number | null;
  requiresIncubationTransfer: boolean;
  stage2TempMin: string;
  stage2TempMax: string;
  stage2IncubationMinHours: string;
  stage2IncubationMaxHours: string;
  phenotypicTestType: string | null;
  phenotypicTestTypes: string[];
  photoRequired: boolean;
  stepMediaKey: string;
}

function toComparable(f: StepFormState): ComparableStepForm {
  return {
    stepName: f.stepName ?? "",
    stepType: f.stepType,
    isFinalStep: !!f.isFinalStep,
    targetOrganismId: f.targetOrganismId ?? null,
    requiresIncubationTransfer: !!f.requiresIncubationTransfer,
    stage2TempMin: normalizeStr(f.stage2TempMin),
    stage2TempMax: normalizeStr(f.stage2TempMax),
    stage2IncubationMinHours: normalizeStr(f.stage2IncubationMinHours),
    stage2IncubationMaxHours: normalizeStr(f.stage2IncubationMaxHours),
    phenotypicTestType: f.phenotypicTestType ?? null,
    phenotypicTestTypes: [...(f.phenotypicTestTypes ?? [])],
    photoRequired: !!f.photoRequired,
    stepMediaKey: normalizeMedia(f.stepMedia ?? [])
  };
}

export function stepFormsEqual(a: StepFormState, b: StepFormState): boolean {
  return JSON.stringify(toComparable(a)) === JSON.stringify(toComparable(b));
}

export function mergeReloadedStepForm(
  typed: StepFormState,
  before: StepFormState,
  fresh: StepFormState,
  formatMediaNames: (rows: StepMediaRow[]) => string,
  formatOrganism: (id: number | null) => string,
  t: TFunction
): { merged: StepFormState; fieldConflicts: Record<string, string> } {
  const keys: (keyof ComparableStepForm)[] = [
    "stepName",
    "stepType",
    "isFinalStep",
    "targetOrganismId",
    "requiresIncubationTransfer",
    "stage2TempMin",
    "stage2TempMax",
    "stage2IncubationMinHours",
    "stage2IncubationMaxHours",
    "phenotypicTestType",
    "phenotypicTestTypes",
    "photoRequired",
    "stepMediaKey"
  ];
  const { merged, conflicts } = mergeReloadedFields(
    toComparable(typed),
    toComparable(before),
    toComparable(fresh),
    keys
  );
  const empty = t("testMasterSteps.emptyValue");
  const yes = t("testMasterRecord.yes");
  const no = t("testMasterRecord.no");
  const fieldConflicts: Record<string, string> = {};

  for (const c of conflicts) {
    let val = empty;
    if (c.field === "stepMediaKey") val = formatMediaNames(fresh.stepMedia) || empty;
    else if (c.field === "targetOrganismId") val = formatOrganism(fresh.targetOrganismId) || empty;
    else if (c.field === "stepType") val = stepTypeReadableLabel(fresh.stepType, t);
    else if (c.field === "phenotypicTestTypes") {
      val =
        fresh.phenotypicTestTypes
          .map((pt) => t(`testMaster.constants.phenotypicTypes.${pt}`, { defaultValue: PHENOTYPIC_TEST_TYPE_LABELS[pt] ?? pt }))
          .join(", ") || empty;
    } else if (typeof c.savedValue === "boolean") val = c.savedValue ? yes : no;
    else if (c.savedValue !== null && c.savedValue !== undefined && String(c.savedValue) !== "") val = String(c.savedValue);
    fieldConflicts[c.field === "stepMediaKey" ? "stepMedia" : c.field] = t("testMasterSteps.savedByOther", { value: val });
  }

  const mediaChangedByUser = toComparable(typed).stepMediaKey !== toComparable(before).stepMediaKey;
  const mergedForm: StepFormState = {
    stepName: merged.stepName,
    stepType: merged.stepType,
    isFinalStep: merged.isFinalStep,
    targetOrganismId: merged.targetOrganismId,
    requiresIncubationTransfer: merged.requiresIncubationTransfer,
    stage2TempMin: merged.stage2TempMin || undefined,
    stage2TempMax: merged.stage2TempMax || undefined,
    stage2IncubationMinHours: merged.stage2IncubationMinHours || undefined,
    stage2IncubationMaxHours: merged.stage2IncubationMaxHours || undefined,
    phenotypicTestType: merged.phenotypicTestType,
    phenotypicTestTypes: merged.phenotypicTestTypes,
    photoRequired: merged.photoRequired,
    stepMedia: mediaChangedByUser ? typed.stepMedia : fresh.stepMedia
  };
  return { merged: mergedForm, fieldConflicts };
}

export function draftStepsToViewItems(
  sortedDraftSteps: DraftWorkflowStep[],
  organisms: OrganismOption[],
  conditions: MediaIncubationConditionOption[],
  mediaProducts: MediaProductOption[]
): WorkflowStepItem[] {
  return sortedDraftSteps.map((s, idx) => {
    const org = s.targetOrganismId != null ? organisms.find((o) => o.id === s.targetOrganismId) : null;
    const orgName = org
      ? org.commonName
        ? `${org.scientificName} (${org.commonName})`
        : org.scientificName
      : s.targetOrganismName ?? undefined;
    return {
      id: s.id ?? -(idx + 1),
      stepName: s.stepName,
      stepOrder: s.stepOrder,
      isFinalStep: s.isFinalStep,
      stepType: s.stepType,
      targetOrganismId: s.targetOrganismId,
      targetOrganism: orgName ? { name: orgName } : null,
      requiresIncubationTransfer: s.requiresIncubationTransfer,
      version: s.version,
      stepMedia: s.stepMedia.map((m) => {
        const cond = m.mediaIncubationConditionId !== "" ? conditions.find((c) => c.id === m.mediaIncubationConditionId) : undefined;
        const prod = m.mediaProductId !== "" ? mediaProducts.find((p) => p.id === m.mediaProductId) : undefined;
        return {
          mediaProductId: Number(m.mediaProductId || 0),
          mediaProductName: m.mediaProductName ?? prod?.name,
          mediaIncubationConditionId: m.mediaIncubationConditionId,
          isRequired: m.isRequired,
          displayOrder: m.displayOrder,
          incubationMinHours: cond?.incubationMinHours ?? m.incubationMinHours,
          incubationMaxHours: cond?.incubationMaxHours ?? m.incubationMaxHours,
          tempMin: cond?.temperatureMin ?? m.tempMin,
          tempMax: cond?.temperatureMax ?? m.tempMax
        };
      }),
      incubationStages:
        s.requiresIncubationTransfer && s.stepType === "PlateCount"
          ? [
              {
                stageNumber: 2,
                tempMin: Number(s.stage2TempMin),
                tempMax: Number(s.stage2TempMax),
                incubationMinHours: Number(s.stage2IncubationMinHours),
                incubationMaxHours: Number(s.stage2IncubationMaxHours)
              }
            ]
          : [],
      phenotypicTestType: s.phenotypicTestType ?? null,
      phenotypicTestTypes: s.phenotypicTestTypes ?? [],
      photoRequired: !!s.photoRequired
    };
  });
}
