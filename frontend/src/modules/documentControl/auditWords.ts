import type { TFunction } from "i18next";
import { statusLabel } from "../../theme/statusTokens";
import { formatUtcDateTime } from "../../utils/formatDate";
import type { DocumentAuditItemDto } from "./types/documentControlTypes";

type AuditChange = DocumentAuditItemDto["changes"][number];

// Fields whose value is a status name.
const STATUS_FIELDS = new Set(["Status", "RevisionStatus", "RecordStatus", "TaskStatus"]);
// A recorded moment arrives as 2026-12-29T22:11:21.7766570Z.
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;
// Database row ids mean nothing to a reader; the MicroLIMS ID is the document's own number.
const isInternalId = (field: string) => /Ids?$/.test(field) && field !== "MicroLimsDocumentId";

/** The action in plain words; a code without words shows the code. */
export function actionText(log: Pick<DocumentAuditItemDto, "action" | "actionCode">, t: TFunction): string {
  const code = log.actionCode || log.action;
  const escalation = /^TrainingEscalationRaised_/.test(code) ? "TrainingEscalationRaised" : code;
  return t(`auditWords.actions.${escalation}`, { defaultValue: code });
}

export const fieldText = (field: string, t: TFunction): string => t(`auditWords.fields.${field}`, { defaultValue: field });

/** The kind of record; an entry without one shows a dash. */
export const recordTypeText = (type: string | null | undefined, t: TFunction): string =>
  type ? t(`auditWords.records.${type}`, { defaultValue: type }) : "—";

export const categoryText = (category: string, t: TFunction): string =>
  t(`audit.filters.categories.${category}`, { defaultValue: category });

export const shownChanges = (changes: AuditChange[] | undefined): AuditChange[] =>
  (changes ?? []).filter((change) => !isInternalId(change.fieldName));

export const valueText = (field: string, value: string | null | undefined, t: TFunction): string =>
  value == null || value === "" ? "—" : STATUS_FIELDS.has(field) ? statusLabel(value, t) : ISO_TIME.test(value) ? formatUtcDateTime(value) : value;
