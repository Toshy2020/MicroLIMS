import { useTranslation } from "../../../i18n";
import { formatDateTimeWithTimeZone, formatLabCalendarDate } from "../../../utils/formatDate";
import { effective, type SampleRow, type SharedKey, type SharedValues } from "./model";
import { fieldLabel } from "./fieldNames";
import { retentionLabChoices } from "./checks";
import { locationKind } from "./locations";
import type { NewSamples } from "./useNewSamples";

// The words for what a sample will record.
export function useSharedText(state: NewSamples) {
  const { t } = useTranslation("receiving");

  const valueText = (key: SharedKey, value: SharedValues[SharedKey]) => {
    if (value === "" || value === null) return t("newSamples.none");
    if (key === "causeOfTestingId") return state.master.causes.find((c) => c.id === value)?.name ?? String(value);
    if (key === "customerId") return state.master.customers.find((c) => c.id === value)?.name ?? String(value);
    if (key === "sampledAt") return formatDateTimeWithTimeZone(new Date(String(value)));
    return String(value);
  };

  const pairs = (keys: SharedKey[], values: SharedValues) =>
    keys.map((key) => `${fieldLabel(key, t)} ${valueText(key, values[key])}`).join(" · ");

  const sharedLine = (keys: SharedKey[]) =>
    keys.length ? t("newSamples.sameForAllLine", { values: pairs(keys, state.shared) }) : t("newSamples.ownValuesLine");

  const locationParts = (row: SampleRow) => {
    const kind = locationKind(state.category);
    if (!kind) return [];
    if (row.chooseLater) return [t("newSamples.locations.savedLater")];
    const { choice } = row;
    return [
      choice ? t(`newSamples.locations.${kind}.chosen`, { count: choice.ids.length, offered: choice.offered }) : null,
      choice?.names.join(", "),
      choice?.tests.join(", "),
      choice?.occurrences.length
        ? t("newSamples.locations.plannedNames", { names: choice.occurrences.map((o) => o.label).join(", ") })
        : null,
      row.storageCondition === "Refrigerator"
        ? row.storageTimeHours?.trim()
          ? t("newSamples.locations.refrigeratorHours", { count: Number(row.storageTimeHours) })
          : t("newSamples.locations.refrigerator")
        : row.storageCondition === "RoomTemperature" ? t("newSamples.locations.roomTemperature") : null
    ];
  };

  // Everything a sample will record, in one sentence.
  const sampleSummary = (row: SampleRow) => {
    const { category, master, labMode } = state;
    const item = master.items.find((i) => i.id === row.itemId)?.name;
    const department = (category === "water" ? master.waterDepartments : master.departments).find((d) => d.id === row.departmentId)?.name;
    const machine = master.machines.find((m) => m.id === row.machineId)?.name;
    const labs = labMode.kind === "fixed"
      ? labMode.name
      : (typeof row.itemId === "number" ? state.items.details[row.itemId]?.labs ?? [] : [])
          .filter((l) => row.targetSectionIds?.includes(l.sectionId))
          .map((l) => l.sectionName)
          .join(", ");
    const retentionLab = labMode.kind === "choose" && row.retentionQuantity?.trim() && typeof row.itemId === "number"
      ? retentionLabChoices(row, state.items.details[row.itemId]?.labs).find((l) => l.sectionId === row.retentionSectionId)?.sectionName
      : undefined;
    const named = (control: string, value: string | undefined) => (value ? `${fieldLabel(control, t)} ${value}` : null);
    const parts = [
      item,
      department,
      named("previousProduct", row.previousProductName),
      machine,
      category === "em" ? null : labs,
      named("grade", row.grade),
      named("coaFile", row.coaFile?.name),
      named("techniques", row.techniques?.map((x) => (x === "Other" ? t("grid.otherTests") : x)).join(", ")),
      named("productionStage", row.productionStage),
      named("batchNumber", row.batchNumber),
      named("previousProductBatchNumber", row.previousProductBatchNumber),
      named("controlNumber", row.controlNumber),
      named("sampleQuantity", row.sampleQuantity),
      named("mfgDate", row.mfgDate ? formatLabCalendarDate(row.mfgDate) : ""),
      named("expDate", row.expDate ? formatLabCalendarDate(row.expDate) : ""),
      named("retentionQuantity", row.retentionQuantity ? `${row.retentionQuantity} ${row.retentionQuantityUnit ?? ""}` : ""),
      retentionLab ? t("newSamples.retentionLabIs", { name: retentionLab }) : null,
      ...locationParts(row),
      pairs(state.sharedKeys, effective(row, state.shared))
    ];
    return parts.filter(Boolean).join(" · ");
  };

  return { valueText, sharedLine, sampleSummary };
}
