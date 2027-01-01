import type {
  AfterCleaningPreparationRequest, EMPreparationRequest, PreparationChoice, PreparationChoiceQuery, SampleCategoryKey,
  WaterPreparationRequest
} from "../types/receivingTypes";
import type { MonitoringChecklist } from "../../monitoringPlan/types";
import { isChemistryCleaning } from "./checks";
import { isItemType, type LabMode, type SampleRow } from "./model";

// Water, environmental monitoring and after cleaning: the points, rooms or machine parts of a sample.
export type LocationKind = "water" | "em" | "ac";

export const locationKind = (category: SampleCategoryKey): LocationKind | null =>
  isItemType(category) ? null : (category as LocationKind);

export interface PlanTick {
  id: number;
  label: string;
}

// What was chosen for one sample while receiving it.
export interface LocationChoice {
  // Points, rooms or parts.
  ids: number[];
  // What receipt sends: point ids, or the test configuration ids of the rooms or parts.
  choiceIds: number[];
  names: string[];
  tests: string[];
  // How many could be chosen when the choice was made.
  offered: number;
  occurrences: PlanTick[];
}

export type ClearedBecause = "department" | "machine" | "techniques" | "previousProduct";

export const choosable = (choice: PreparationChoice) => choice.choiceIds.length > 0;

export function toLocationChoice(offered: PreparationChoice[], ids: number[], occurrences: PlanTick[]): LocationChoice {
  const picked = offered.filter((o) => ids.includes(o.id) && choosable(o));
  return {
    ids: picked.map((o) => o.id),
    choiceIds: picked.flatMap((o) => o.choiceIds),
    names: picked.map((o) => o.title),
    tests: [...new Set(picked.flatMap((o) => o.tests.filter((test) => !test.blocked).map((test) => test.testCode)))],
    offered: offered.filter(choosable).length,
    occurrences
  };
}

const groupOf = (kind: LocationKind, row: SampleRow) => (kind === "ac" ? row.machineId : row.departmentId) || 0;

// Null while a field the choices depend on is still empty.
export function choiceQuery(kind: LocationKind, row: SampleRow, labMode: LabMode): PreparationChoiceQuery | null {
  const groupId = groupOf(kind, row);
  if (!groupId) return null;
  const labSectionId = labMode.kind === "fixed" ? labMode.sectionId : undefined;
  if (kind !== "ac")
    return { category: kind === "em" ? "EnvironmentalMonitoring" : "Water", groupId, labSectionId };
  const chemistry = isChemistryCleaning(labMode);
  if (chemistry && (!row.previousProductItemId || !row.techniques?.length)) return null;
  return {
    category: "AfterCleaning",
    groupId,
    labSectionId,
    ...(chemistry
      ? { previousProductItemId: row.previousProductItemId ?? undefined, techniques: row.techniques?.join(",") }
      : {})
  };
}

const sameList = (a: string[] | undefined, b: string[] | undefined) =>
  [...(a ?? [])].sort().join() === [...(b ?? [])].sort().join();

// Why a change of the sample's own fields makes its chosen locations void, if it does.
export function clearedBecause(
  kind: LocationKind, labMode: LabMode, before: SampleRow, patch: Partial<SampleRow>
): ClearedBecause | null {
  const changed = <K extends keyof SampleRow>(key: K) => key in patch && patch[key] !== before[key];
  if (kind !== "ac") return changed("departmentId") ? "department" : null;
  if (changed("machineId")) return "machine";
  if (!isChemistryCleaning(labMode)) return null;
  if ("techniques" in patch && !sameList(patch.techniques, before.techniques)) return "techniques";
  // Only an HPLC residue limit depends on the previous product.
  return changed("previousProductItemId") && before.techniques?.includes("HPLC") ? "previousProduct" : null;
}

// Another sample the same choice can be given to.
export function sameGroup(kind: LocationKind, labMode: LabMode, source: SampleRow, other: SampleRow): boolean {
  if (other.id === source.id || other.choice || other.chooseLater) return false;
  if (!groupOf(kind, source) || groupOf(kind, other) !== groupOf(kind, source)) return false;
  return kind !== "ac" || !isChemistryCleaning(labMode) ||
    (other.previousProductItemId === source.previousProductItemId && sameList(other.techniques, source.techniques));
}

// A plan entry is fulfilled when one of its tests is among what was chosen.
export function unfulfilled(plan: MonitoringChecklist | null, ticked: number[], choiceIds: number[]): number[] {
  const entries = plan?.sections.flatMap((s) => s.occurrences) ?? [];
  return ticked.filter((id) => {
    const entry = entries.find((o) => o.occurrenceId === id);
    return entry !== undefined && !entry.remainingItems.some((item) =>
      item.choiceIds?.length ? item.choiceIds.some((c) => choiceIds.includes(c)) : choiceIds.length > 0);
  });
}

// A choice kept in a draft, against what can be chosen now. The names returned are no longer offered.
export function recheckChoice(choice: LocationChoice, offered: PreparationChoice[], plan: MonitoringChecklist | null) {
  const open = plan?.sections.flatMap((s) => s.occurrences.map((o) => o.occurrenceId));
  const occurrences = open ? choice.occurrences.filter((o) => open.includes(o.id)) : choice.occurrences;
  const next = toLocationChoice(offered, choice.ids, occurrences);
  const removed = [
    ...choice.names.filter((_, i) => !next.ids.includes(choice.ids[i])),
    ...choice.occurrences.filter((o) => !occurrences.includes(o)).map((o) => o.label)
  ];
  return { choice: next.ids.length ? next : undefined, removed };
}

const ticks = (choice: LocationChoice) => choice.occurrences.map((o) => o.id);

export const waterPreparation = (row: SampleRow): WaterPreparationRequest => ({
  waterSamplingPointIds: row.choice?.choiceIds ?? [],
  storageCondition: row.storageCondition || null,
  storageTimeHours: row.storageCondition === "Refrigerator" && row.storageTimeHours?.trim() ? Number(row.storageTimeHours) : null,
  monitoringOccurrenceIds: row.choice ? ticks(row.choice) : []
});

export const emPreparation = (row: SampleRow): EMPreparationRequest => ({
  roomTestConfigurationIds: row.choice?.choiceIds ?? [],
  monitoringOccurrenceIds: row.choice ? ticks(row.choice) : []
});

export const afterCleaningPreparation = (row: SampleRow): AfterCleaningPreparationRequest => ({
  machinePartConfigurationIds: row.choice?.choiceIds ?? [],
  monitoringOccurrenceIds: row.choice ? ticks(row.choice) : []
});
