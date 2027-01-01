import { isAxiosError } from "axios";
import type { TFunction } from "i18next";

export function isConflictError(err: unknown): boolean {
  return isAxiosError(err) && err.response?.status === 409;
}

export function formatLimitConflict(
  limitType: string | null | undefined,
  lowerLimit: number | null | undefined,
  upperLimit: number | null | undefined,
  expectedResultText: string | null | undefined,
  unit: string | null | undefined,
  alertLimit: string | null | undefined,
  actionLimit: string | null | undefined,
  specLimit: string | null | undefined,
  t: TFunction<"labConfig">
): string {
  const unitSuffix = unit ? ` ${unit}` : "";
  if (limitType === "Range") {
    const low = lowerLimit != null ? String(lowerLimit) : "—";
    const high = upperLimit != null ? String(upperLimit) : "—";
    return t("places.limitConflictRange", { low, high, unit: unitSuffix });
  }
  if (limitType === "NotMoreThan") {
    return t("places.limitConflictNmt", {
      high: upperLimit != null ? String(upperLimit) : "—",
      unit: unitSuffix
    });
  }
  if (limitType === "NotLessThan") {
    return t("places.limitConflictNlt", {
      low: lowerLimit != null ? String(lowerLimit) : "—",
      unit: unitSuffix
    });
  }
  if (limitType === "Qualitative") {
    return t("places.limitConflictQualitative", {
      text: expectedResultText || "—",
      unit: unitSuffix
    });
  }
  return `${alertLimit || "—"} / ${actionLimit || "—"} / ${specLimit || "—"}${unitSuffix}`;
}
