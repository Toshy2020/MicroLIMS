import type { TFunction } from "i18next";
import { FIELD_DISPLAY_NAMES } from "../types/auditTypes";
import { lookupEnumLabel } from "./auditEnumLabels";
import { formatDateTimeWithTimeZone } from "../../../utils/formatDate";

export interface FieldChange {
  key: string;
  label: string;
  oldVal: unknown;
  newVal: unknown;
  oldDisplay: string;
  newDisplay: string;
  // Both sides hold the redaction marker: the trail cannot say whether the value changed.
  hidden?: boolean;
}

function humanizeKey(key: string): string {
  if (FIELD_DISPLAY_NAMES[key]) return FIELD_DISPLAY_NAMES[key];
  // Insert spaces before capital letters: "SetPointTemperature" -> "Set Point Temperature"
  return key
    .replace(/([A-Z]+)/g, " $1")
    .replace(/([A-Z][a-z])/g, " $1")
    .trim();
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
    if (!val.trim()) return "—";
    // Check if it's an ISO date string
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(val)) {
      try {
        return formatDateTimeWithTimeZone(val, { seconds: true, english: true });
      } catch {
        return val;
      }
    }
    return val;
  }
  if (Array.isArray(val)) {
    if (val.length === 0) return "[]";
    return `[${val.map((v) => formatAuditValue(v)).join(", ")}]`;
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
  return JSON.stringify(value);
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

const recorded = (value: unknown) => value !== null && value !== undefined && value !== "";

// Display only: states what the two stored values say, whatever the action is called.
export function computeAuditDiff(
  action: string,
  previous: string | null,
  next: string | null,
  entityName?: string,
  t?: TFunction
): AuditDiff {
  const kind: AuditDiff["kind"] =
    action === "Create" && !previous ? "created" : action === "Delete" && !next ? "deleted" : "changed";
  const result = (changes: FieldChange[], empty: AuditDiff["empty"], skippedKeys: string[] = []): AuditDiff =>
    ({ kind, changes, empty: changes.length ? null : empty, skippedKeys });

  if (!previous && !next) return result([], "noValues");

  const prevObj = previous ? parseObject(previous) : {};
  const newObj = next ? parseObject(next) : {};

  // Plain text, arrays and broken JSON are shown as they were stored, never dropped.
  if (!prevObj || !newObj) {
    if (previous === next) return result([], "equal");
    return result([{
      key: "",
      label: t ? t("diff.value") : "Value",
      oldVal: previous,
      newVal: next,
      oldDisplay: previous || "—",
      newDisplay: next || "—"
    }], null);
  }

  const change = (key: string): FieldChange => {
    const oldVal = prevObj[key];
    const newVal = newObj[key];
    let oldDisplay = formatAuditValue(oldVal, entityName, key, t);
    let newDisplay = formatAuditValue(newVal, entityName, key, t);
    if (previous && next && oldDisplay === newDisplay) {
      oldDisplay = storedText(oldVal, t);
      newDisplay = storedText(newVal, t);
    } else if (!previous || !next) {
      // An empty field that was stored is named as such; the side that was not recorded stays a dash.
      if (previous && !recorded(oldVal)) oldDisplay = storedText(oldVal, t);
      if (next && !recorded(newVal)) newDisplay = storedText(newVal, t);
    }
    return { key, label: humanizeKey(key), oldVal, newVal, oldDisplay, newDisplay };
  };
  const allKeys = Array.from(new Set([...Object.keys(prevObj), ...Object.keys(newObj)]));

  if (!previous || !next) {
    const side = previous ? prevObj : newObj;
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
