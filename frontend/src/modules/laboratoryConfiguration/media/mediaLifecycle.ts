import type { MediaLot } from "../mediaEvaluation/types/mediaEvaluationTypes";

export type MediaStatusFilter =
  | "Pending Evaluation"
  | "Awaiting Approval"
  | "Released"
  | "Expired"
  | "Rejected"
  | "Out of Stock";

export const MEDIA_STATUS_FILTERS: readonly MediaStatusFilter[] = [
  "Pending Evaluation",
  "Awaiting Approval",
  "Released",
  "Expired",
  "Rejected",
  "Out of Stock"
];

/**
 * Expiry comes solely from server-supplied fields (`isExpired` or `status === "Expired"`).
 * Never compares `expiryDate` against the browser clock.
 */
export function isLotExpired(lot: Pick<MediaLot, "isExpired" | "status">): boolean {
  return lot.isExpired === true || lot.status === "Expired";
}

/**
 * Single lifecycle status used for badges and tab counts so every lot counts exactly once.
 * Order matches the regulated state precedence: Out of Stock > Rejected > Expired > Released > Awaiting Approval > Pending Evaluation.
 * A lot that is Released and also expired counts once under Expired (and can still display Released alongside Expired on the record page).
 */
export function lifecycleOf(
  lot: Pick<MediaLot, "id" | "status" | "approvalStatus" | "isReleasedForUse" | "isExpired">,
  awaitingApprovalIds: Set<number>
): MediaStatusFilter {
  if (lot.status === "OutOfStock") return "Out of Stock";
  if (lot.approvalStatus === "Rejected" || lot.status === "QuarantineFailed") return "Rejected";
  if (isLotExpired(lot)) return "Expired";
  if (lot.isReleasedForUse) return "Released";
  if (awaitingApprovalIds.has(lot.id)) return "Awaiting Approval";
  return "Pending Evaluation";
}

export interface MediaStatusCounts {
  all: number;
  "Pending Evaluation": number | null;
  "Awaiting Approval": number | null;
  Released: number;
  Expired: number;
  Rejected: number;
  "Out of Stock": number;
}

/**
 * When the awaiting-approval queue failed to load, pending vs waiting counts are unknown (null -> "—"),
 * never falsely displayed as 0.
 */
export function computeMediaCounts(
  lots: MediaLot[],
  awaitingApprovalIds: Set<number>,
  awaitingKnown: boolean
): MediaStatusCounts {
  let pending = 0;
  let awaiting = 0;
  let released = 0;
  let expired = 0;
  let rejected = 0;
  let outOfStock = 0;

  for (const lot of lots) {
    const state = lifecycleOf(lot, awaitingApprovalIds);
    if (state === "Out of Stock") outOfStock++;
    else if (state === "Rejected") rejected++;
    else if (state === "Expired") expired++;
    else if (state === "Released") released++;
    else if (state === "Awaiting Approval") awaiting++;
    else pending++;
  }

  return {
    all: lots.length,
    "Pending Evaluation": awaitingKnown ? pending : null,
    "Awaiting Approval": awaitingKnown ? awaiting : null,
    Released: released,
    Expired: expired,
    Rejected: rejected,
    "Out of Stock": outOfStock
  };
}
