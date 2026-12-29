import type { TFunction } from "i18next";
import { FIELD_DISPLAY_NAMES } from "../types/auditTypes";
import { lookupEnumLabel } from "./auditEnumLabels";
import { formatDateTimeWithTimeZone, formatLabCalendarDate } from "../../../utils/formatDate";

export interface FieldChange {
  key: string;
  label: string;
  oldVal: unknown;
  newVal: unknown;
  oldDisplay: string;
  newDisplay: string;
  // Two fields of the entry read the same: the stored name tells them apart.
  showKey?: boolean;
  // Both sides hold the redaction marker: the trail cannot say whether the value changed.
  hidden?: boolean;
}

const SHORT_FORMS: Record<string, string> = {
  id: "ID",
  ids: "IDs",
  utc: "UTC",
  pm: "PM",
  ph: "pH",
  ip: "IP",
  oos: "OOS",
  hplc: "HPLC",
  erp: "ERP",
  sop: "SOP"
};

const hasOwn = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);
const hasAgreedName = (key: string): boolean => hasOwn(FIELD_DISPLAY_NAMES, key);

function humanizeKey(key: string): string {
  if (hasAgreedName(key)) return FIELD_DISPLAY_NAMES[key];
  // "SetPointTemperature" -> "Set point temperature"; "reviewed_by_user_id" -> "Reviewed by user ID"; "UVLimit" -> "UV limit"
  const words = key
    .replace(/_+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return key;
  return words
    .map((word, i) => {
      const lower = word.toLowerCase();
      if (hasOwn(SHORT_FORMS, lower)) return SHORT_FORMS[lower];
      if (i === 0) return /^[A-Z]{2,}$/.test(word) ? word : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
      return /^[A-Z][a-z]/.test(word) ? word.toLowerCase() : word;
    })
    .join(" ");
}

// Timestamp columns that hold a calendar day (stored at midnight UTC). Only these lose the clock time,
// and only when it is exactly midnight: a real time of day is never hidden.
const CALENDAR_DAY_FIELDS = new Set([
  "Cryovial.ExpiryDate",
  "DocumentApprovalTask.DueDate",
  "DocumentApprovalTask.TargetEffectiveDate",
  "DocumentReviewTask.DueDate",
  "DocumentRevision.EffectiveDate",
  "DocumentRevision.NextReviewDate",
  "Equipment.CalibrationDueDate",
  "EquipmentInventory.CalibrationDueDate",
  "ExpectedSample.ExpDate",
  "ExpectedSample.MfgDate",
  "HplcMethod.EffectiveDate",
  "ItemDocument.EffectiveDate",
  "Material.ExpiryDate",
  "Material.ReceivingDate",
  "Media.ExpiryDate",
  "PeriodicReviewTask.ScheduledDueDate",
  "Sample.ExpDate",
  "Sample.MfgDate",
  "WorkloadWeight.EffectiveDate"
]);
const MIDNIGHT_UTC = /^\d{4}-\d{2}-\d{2}T00:00:00(\.0+)?(Z|\+00:00)$/;
const PLAIN_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_KEY = /(Date|On|Since|Due|Start|End|From)$/;
const TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-](\d{2}):(\d{2}))?$/;

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day);
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function isValidTime(hour: number, minute: number, second: number): boolean {
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59 && second >= 0 && second <= 59;
}

function isValidOffset(hour: number, minute: number): boolean {
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}

function formatDateText(val: string, entityName?: string, fieldKey?: string, t?: TFunction): string | null {
  const plain = PLAIN_DATE.exec(val);
  if (plain) {
    if (!fieldKey || !DATE_KEY.test(fieldKey)) return null;
    if (!isValidCalendarDate(Number(plain[1]), Number(plain[2]), Number(plain[3]))) return null;
    return formatLabCalendarDate(val, { english: true });
  }
  const stamp = TIMESTAMP.exec(val);
  if (!stamp) return null;
  const [, y, mo, d, h, mi, s, zone, oh, om] = stamp;
  if (!isValidCalendarDate(Number(y), Number(mo), Number(d))) return null;
  if (!isValidTime(Number(h), Number(mi), Number(s))) return null;
  if (oh !== undefined && om !== undefined && !isValidOffset(Number(oh), Number(om))) return null;
  if (Number.isNaN(new Date(val).getTime())) return null;
  // Without a stored zone the instant is unknown: a converted time would be invented.
  if (!zone) return `${val} (${t ? t("diff.noTimeZone") : "no time zone recorded"})`;
  if (MIDNIGHT_UTC.test(val) && CALENDAR_DAY_FIELDS.has(`${entityName}.${fieldKey}`)) return formatLabCalendarDate(val, { english: true });
  return formatDateTimeWithTimeZone(val, { seconds: true, english: true, timeZone: "UTC" });
}

function quoteEscaped(value: string): string {
  return JSON.stringify(value).replace(/[\u00A0\u00AD\u1680\u2000-\u200F\u2028-\u202F\u205F-\u2064\u2066-\u2069\u3000\uFEFF]/g, (ch) =>
    `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`
  );
}

// Equal once spacing is collapsed and characters that draw nothing (soft hyphen, zero-width, direction marks) are left out.
function visuallySame(a: string, b: string): boolean {
  const seen = (text: string) =>
    text.replace(/\u00AD|[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g, "").replace(/\s+/g, " ").trim().normalize("NFC");
  return seen(a) === seen(b);
}

function formatAuditValue(val: unknown, entityName?: string, fieldKey?: string, t?: TFunction): string {
  if (val === null || val === undefined) return "—";
  if (typeof val === "boolean") return val ? "Yes" : "No";
  if (typeof val === "number") {
    // Whole numbers on a field known to store an enum are a stored
    // ordinal (e.g. Sample.Status = 4), not a quantity - resolve it to
    // its label rather than showing raw digits to a GMP auditor.
    if (entityName && fieldKey && Number.isInteger(val)) {
      const label = lookupEnumLabel(entityName, fieldKey, val, t);
      if (label) return label;
    }
    return val.toString();
  }
  if (typeof val === "string") {
    if (val === "") return "—";
    if (!val.trim()) return quoteEscaped(val);
    return formatDateText(val, entityName, fieldKey, t) ?? val;
  }
  if (Array.isArray(val)) {
    if (val.length === 0) return "[]";
    return `[${val.map((v) => formatAuditValue(v, undefined, undefined, t)).join(", ")}]`;
  }
  if (typeof val === "object") {
    try {
      return JSON.stringify(val);
    } catch {
      return "{...}";
    }
  }
  return String(val);
}

export interface AuditDiff {
  // "created" / "deleted": only the side that action writes was recorded.
  kind: "created" | "deleted" | "changed";
  changes: FieldChange[];
  // Why there is nothing to list: the sides are equal, only skipped keys differ, or nothing was recorded.
  empty: "equal" | "bookkeeping" | "noValues" | null;
  skippedKeys: string[];
}

const SKIPPED_KEYS = ["LastModifiedAt", "LastModifiedByUserId"];
// Written by the server in place of a credential value (AuditRedactedAttribute.RedactedValue).
const REDACTED = "[REDACTED]";

// Says exactly what was stored, where the formatted text would not.
function storedText(value: unknown, t?: TFunction): string {
  if (value === undefined) return t ? t("diff.notRecorded") : "not recorded";
  if (value === null) return t ? t("diff.noValue") : "no value";
  if (value === "") return t ? t("diff.emptyText") : "empty text";
  if (typeof value === "string") return quoteEscaped(value);
  return JSON.stringify(value);
}

function formatRawNonObject(value: string | null, t?: TFunction): string {
  if (value === null) return "—";
  if (value === "") return storedText(value, t);
  if (!value.trim()) return quoteEscaped(value);
  return value;
}

function formatPair(
  oldVal: unknown,
  newVal: unknown,
  hasPrev: boolean,
  hasNext: boolean,
  entityName?: string,
  fieldKey?: string,
  t?: TFunction,
  rawNonObject = false
): { oldDisplay: string; newDisplay: string } {
  let oldDisplay = rawNonObject
    ? formatRawNonObject(oldVal as string | null, t)
    : formatAuditValue(oldVal, entityName, fieldKey, t);
  let newDisplay = rawNonObject
    ? formatRawNonObject(newVal as string | null, t)
    : formatAuditValue(newVal, entityName, fieldKey, t);

  if (hasPrev && hasNext) {
    const sameFormatted = oldDisplay === newDisplay;
    const sameTrimmedWs =
      typeof oldVal === "string" && typeof newVal === "string" && oldVal !== newVal && visuallySame(oldVal, newVal);
    if (sameFormatted || sameTrimmedWs) {
      oldDisplay = storedText(oldVal, t);
      newDisplay = storedText(newVal, t);
    }
  }
  // An empty field is named as such; only a side that was not recorded at all stays a dash.
  if (hasPrev && !recorded(oldVal)) oldDisplay = storedText(oldVal, t);
  if (hasNext && !recorded(newVal)) newDisplay = storedText(newVal, t);
  return { oldDisplay, newDisplay };
}

function parseObject(raw: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(raw);
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export const recorded = (value: unknown) => value !== null && value !== undefined && value !== "";

// Display only: states what the two stored values say, whatever the action is called.
export function computeAuditDiff(
  action: string,
  previous: string | null,
  next: string | null,
  entityName?: string,
  t?: TFunction
): AuditDiff {
  const hasPrev = previous !== null;
  const hasNext = next !== null;
  const kind: AuditDiff["kind"] =
    action === "Create" && !hasPrev ? "created" : action === "Delete" && !hasNext ? "deleted" : "changed";
  const result = (changes: FieldChange[], empty: AuditDiff["empty"], skippedKeys: string[] = []): AuditDiff => ({
    kind,
    changes: changes.map((c) => {
      const duplicate = changes.some((o) => o !== c && o.label === c.label);
      const sameWord = c.label.toLowerCase() === c.key.toLowerCase();
      const showKey = c.key !== "" && ((!hasAgreedName(c.key) && !sameWord) || duplicate);
      return showKey ? { ...c, showKey: true } : c;
    }),
    empty: changes.length ? null : empty,
    skippedKeys
  });

  if (!hasPrev && !hasNext) return result([], "noValues");

  const prevObj = hasPrev ? parseObject(previous) : {};
  const newObj = hasNext ? parseObject(next) : {};

  // Plain text, arrays and broken JSON are shown as they were stored, never dropped.
  if (!prevObj || !newObj) {
    if (previous === next) return result([], "equal");
    const { oldDisplay, newDisplay } = formatPair(previous, next, hasPrev, hasNext, entityName, "", t, true);
    return result([{
      key: "",
      label: t ? t("diff.value") : "Value",
      oldVal: previous,
      newVal: next,
      oldDisplay,
      newDisplay
    }], null);
  }

  const change = (key: string): FieldChange => {
    const oldVal = prevObj[key];
    const newVal = newObj[key];
    const { oldDisplay, newDisplay } = formatPair(oldVal, newVal, hasPrev, hasNext, entityName, key, t);
    return { key, label: humanizeKey(key), oldVal, newVal, oldDisplay, newDisplay };
  };
  const allKeys = Array.from(new Set([...Object.keys(prevObj), ...Object.keys(newObj)]));

  if (!hasPrev || !hasNext) {
    const side = hasPrev ? prevObj : newObj;
    const filledFirst = [...allKeys].sort((a, b) => Number(recorded(side[b])) - Number(recorded(side[a])));
    return result(filledFirst.map(change), "noValues");
  }

  const different = allKeys.filter((key) => JSON.stringify(prevObj[key]) !== JSON.stringify(newObj[key]));
  const skipped = different.filter((key) => SKIPPED_KEYS.includes(key));
  const hidden = allKeys
    .filter((key) => prevObj[key] === REDACTED && newObj[key] === REDACTED)
    .map((key): FieldChange => ({ ...change(key), hidden: true }));
  return result(
    [...different.filter((key) => !SKIPPED_KEYS.includes(key)).map(change), ...hidden],
    skipped.length ? "bookkeeping" : "equal",
    skipped
  );
}
