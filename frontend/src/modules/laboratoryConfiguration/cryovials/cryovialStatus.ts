import type { CryovialItem } from "./types/cryovialTypes";

// The one badge a batch shows; the status tabs are named and counted by it.
export type CryovialStatus = "PendingReview" | "Approved" | "Depleted" | "Rejected" | "Destroyed";

export const CRYOVIAL_STATUSES: readonly CryovialStatus[] = ["PendingReview", "Approved", "Depleted", "Rejected", "Destroyed"];

export function cryovialStatus(c: CryovialItem): CryovialStatus {
  // The server marks a rejected batch destroyed too; the rejection is what happened to it.
  if (c.approvalStatus === "Rejected") return "Rejected";
  if (c.isDestroyed) return "Destroyed";
  if (c.approvalStatus === "PendingReview") return "PendingReview";
  return c.vialsRemaining <= 0 ? "Depleted" : "Approved";
}

export const EXPIRING_SOON_DAYS = 30;

const utcDay = (value: Date) => Math.floor(value.getTime() / 86_400_000);

// Expired is the server's word. "Expiring soon" counts whole UTC days from the
// server's date to the expiry date, and is unknown (false) without a server
// time: the browser's clock is never used. The filter, the badge and the count
// all call this one function. Only a batch that can still be used (waiting or
// approved, with vials left) is ever "expiring soon".
export function isExpiringSoon(c: CryovialItem, serverNow: Date | null, days = EXPIRING_SOON_DAYS): boolean {
  if (!serverNow || c.isExpired || c.vialsRemaining <= 0) return false;
  const status = cryovialStatus(c);
  if (status !== "PendingReview" && status !== "Approved") return false;
  return utcDay(new Date(c.expiryDate)) - utcDay(serverNow) <= days;
}

export const organismName = (c: CryovialItem) => c.organism?.scientificName ?? c.organismNameSnapshot;

export type CryovialAction = "approve" | "reject" | "thaw" | "destroy" | "move";

// Whether the record still permits the action; the server repeats every rule.
export function stillAllows(action: CryovialAction, c: CryovialItem): boolean {
  if (c.isDestroyed) return false;
  if (action === "approve" || action === "reject") return c.approvalStatus === "PendingReview";
  if (action === "destroy") return c.approvalStatus !== "PendingReview";
  if (c.approvalStatus !== "Approved") return false;
  return action === "move" || (!c.isExpired && c.vialsRemaining > 0);
}
