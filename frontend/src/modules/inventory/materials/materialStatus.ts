import type { MaterialItem, MaterialKpiFilter, MaterialUseStatus } from "./types/materialTypes";

// The server decides a lot's use status (MaterialItem.useStatus). These only group and name its
// answers; no date or quantity rule is applied in the browser.

const CANNOT_USE: readonly MaterialUseStatus[] = ["Rejected", "CertificateMissing", "Expired", "UsedUp"];

export function matchesKpi(item: MaterialItem, kpi: MaterialKpiFilter): boolean {
  switch (kpi) {
    case "ready": return item.useStatus === "ReadyToUse";
    case "waiting": return item.useStatus === "WaitingForRelease";
    case "low": return item.useStatus === "Low";
    case "expiring_soon": return item.expiresSoon === true;
    case "cannot_use": return item.useStatus != null && CANNOT_USE.includes(item.useStatus);
    default: return true;
  }
}

// Addresses and saved views made before the server sent a use status.
export const LEGACY_KPI: Record<string, MaterialKpiFilter> = {
  in_stock: "ready",
  low_stock: "low",
  out_of_stock: "cannot_use"
};

export const LEGACY_STATUS: Record<string, MaterialUseStatus> = {
  InStock: "ReadyToUse",
  LowStock: "Low",
  Depleted: "UsedUp"
};

/** A lot still needs its release decision even after it expired or was used up: it can be rejected on record. */
export const awaitsDecision = (item: MaterialItem): boolean => item.approvalStatus === "PendingReview";

/** By the server's day count, never a browser date. Expired lots (negative) and lots without expiry are out. */
export const expiresWithin = (item: MaterialItem, days: number): boolean =>
  item.daysToExpiry != null && item.daysToExpiry >= 0 && item.daysToExpiry <= days;

export type CertificateState = "current" | "missing" | "notRequired";

/** Null when the server did not say: nothing is guessed. */
export function certificateState(item: MaterialItem): CertificateState | null {
  if (item.coaRequired === false) return "notRequired";
  if (item.coaRequired !== true || item.hasCurrentCoa == null) return null;
  return item.hasCurrentCoa ? "current" : "missing";
}
