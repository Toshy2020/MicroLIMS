import type { useTranslation } from "../../i18n";
import type { Fact } from "../stability/recordContext";

type Translate = ReturnType<typeof useTranslation>["t"];

export function formatLocation(locationCode: string | null, position: string | null): string {
  if (!locationCode) return "—";
  return position ? `${locationCode} (${position})` : locationCode;
}

/** Which retained sample a window is about, as the server sent it. */
export function retainedFacts(
  t: Translate,
  record: {
    number: string;
    itemName: string | null;
    batchNumber: string | null;
    remainingQuantity: number;
    unit: string;
    locationCode: string | null;
    position: string | null;
  }
): Fact[] {
  return [
    { label: t("register.number"), value: record.number },
    { label: t("register.item"), value: record.itemName ?? "—" },
    { label: t("register.batch"), value: record.batchNumber ?? "—" },
    { label: t("record.remaining"), value: `${record.remainingQuantity} ${record.unit}` },
    { label: t("fields.location"), value: formatLocation(record.locationCode, record.position) }
  ];
}
