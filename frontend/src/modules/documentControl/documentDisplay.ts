import type { TFunction } from "i18next";
import { formatLabCalendarDate } from "../../utils/formatDate";
import type { DocumentMasterSummaryDto } from "./types/documentControlTypes";

export interface LibraryStatus {
  // Raw status for StatusBadge: the revision in use, else the one the server names.
  status: string;
  // What is coming next to the revision in use, in words; null when nothing is.
  tag: string | null;
}

/**
 * The status column of the library and the dashboard. Every state comes from the server
 * (`derivedStatus`, `inUse`, `inPreparation`, `currentRevisionStatus`); nothing is derived from dates.
 */
export function libraryStatus(doc: DocumentMasterSummaryDto, t: TFunction): LibraryStatus {
  if (doc.recordStatus === "Void") return { status: "Void", tag: null };
  if (doc.derivedStatus === "Obsolete") return { status: "Obsolete", tag: null };
  const { inUse, inPreparation } = doc;
  if (!inUse) {
    return { status: inPreparation?.status ?? doc.currentRevisionStatus ?? t("statusDisplay.noRevision"), tag: null };
  }
  if (!inPreparation) return { status: inUse.status, tag: null };
  const values = {
    number: inPreparation.revisionNumber,
    date: inPreparation.date ? formatLabCalendarDate(inPreparation.date) : ""
  };
  switch (inPreparation.status) {
    case "InReview":
      return { status: inUse.status, tag: t("statusDisplay.revInReview", values) };
    case "AwaitingApproval":
      return { status: inUse.status, tag: t("statusDisplay.revAwaitingApproval", values) };
    case "FutureEffective":
      return { status: inUse.status, tag: t("statusDisplay.revFrom", values) };
    default:
      return { status: inUse.status, tag: t("statusDisplay.revDraft", values) };
  }
}
