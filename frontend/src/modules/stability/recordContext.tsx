import type { Fact } from "../../components/RecordFacts";
import type { useTranslation } from "../../i18n";
import type { Inventory, ProtocolDetail, Pull, StorageCondition } from "../../services/stabilityService";
import { formatLabCalendarDate } from "../../utils/formatDate";
import { studyConditionLabel } from "./StabilityFields";

export { RecordFacts } from "../../components/RecordFacts";
export type { Fact };
type Translate = ReturnType<typeof useTranslation>["t"];

/** Which units a window is about: batch, storage condition with pack and, for a pull, its time point, target date and window. */
export function placementFacts(t: Translate, detail: ProtocolDetail, conditions: StorageCondition[], entry: Inventory, pull?: Pull): Fact[] {
  const condition = detail.conditions.find(c => c.id === entry.studyConditionId);
  const months = detail.timePoints.find(p => p.id === pull?.timePointId)?.months;
  return [
    { label: t("batch"), value: detail.batches.find(b => b.id === entry.batchId)?.batchNumber ?? String(entry.batchId) },
    { label: t("condition"), value: condition
      ? studyConditionLabel(condition, conditions.find(c => c.id === condition.storageConditionId)?.name) : String(entry.studyConditionId) },
    ...(pull ? [
      { label: t("timePoint"), value: months === undefined ? t("unavailable") : t("monthValue", { months }) },
      { label: t("targetDate"), value: formatLabCalendarDate(pull.targetDate) },
      { label: t("window"), value: t("pullWindow", { from: formatLabCalendarDate(pull.windowStart), to: formatLabCalendarDate(pull.windowEnd) }) }
    ] : [])
  ];
}

/** The same facts in one line, for the signature step. */
export const factsText = (facts: Fact[]) => facts.map(fact => `${fact.label}: ${fact.value}`).join(" · ");
