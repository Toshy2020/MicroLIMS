import type { ActionAvailability, ActionAvailabilityEntry } from "../hooks/useActionAvailability";
import type { CriteriaRow } from "../components/lab/CriteriaCard";
import type { StatusTone } from "../theme/statusTokens";

export interface ExampleRegisterRow {
  id: string;
  code: string;
  label: string;
  category: string;
  status: string;
  count: number;
  updatedAt: string;
  note: string;
  tone?: StatusTone;
}

export interface ExampleDetailRow {
  id: string;
  parameter: string;
  reading: string;
  reference: string;
  status: string;
  tone?: StatusTone;
}

export interface ExampleTrendRow {
  id: string;
  period: string;
  records: number;
  within: number;
  flagged: number;
}

const EXAMPLE_STATUSES = [
  "Received",
  "Running",
  "Incubating",
  "PendingReview",
  "Completed",
  "Approved",
  "Rejected",
  "OnHold",
] as const;

const EXAMPLE_CATEGORIES = [
  "Category A (example)",
  "Category B (example)",
  "Category C (example)",
] as const;

function pad(n: number): string {
  return String(n).padStart(4, "0");
}

export function buildExampleRegisterRows(count: number): ExampleRegisterRow[] {
  return Array.from({ length: count }, (_, idx) => {
    const num = idx + 1;
    const status = EXAMPLE_STATUSES[idx % EXAMPLE_STATUSES.length];
    return {
      id: `row-${num}`,
      code: `SAMPLE-${pad(num)} (example)`,
      label: `Example item ${num}`,
      category: EXAMPLE_CATEGORIES[idx % EXAMPLE_CATEGORIES.length],
      status,
      count: (num * 7) % 120,
      updatedAt: `2026-12-${String((idx % 28) + 1).padStart(2, "0")} 09:00 UTC`,
      note: `Invented note for example row ${num}.`,
      tone: status === "Rejected" ? "detected" : status === "Incubating" ? "action" : undefined,
    };
  });
}

export const EXAMPLE_REGISTER_28 = buildExampleRegisterRows(28);
export const EXAMPLE_REGISTER_120 = buildExampleRegisterRows(120);
export const EXAMPLE_REGISTER_6 = buildExampleRegisterRows(6);

export const EXAMPLE_OVERFLOW_ROW: ExampleRegisterRow = {
  id: "row-overflow",
  code: "SAMPLE-0001-EXTENDED-IDENTIFIER-EXAMPLE-0000000001 (example)",
  label:
    "Example extremely long record label intended to check wrapping, truncation, and tooltip overflow handling across narrow and wide layouts",
  category: "Example category name that intentionally spans multiple words for layout stress testing",
  status: "PendingReview",
  count: 12345678,
  updatedAt: "2026-12-23 12:00 UTC",
  note: "ContinuousUnbrokenTokenForOverflowChecking_0123456789_ABCDEFGHIJKLMNOPQRSTUVWXYZ_EXAMPLE",
  tone: "inconclusive",
};

export const EXAMPLE_DETAIL_ROWS: ExampleDetailRow[] = [
  {
    id: "d-1",
    parameter: "Example parameter 1",
    reading: "12.4",
    reference: "Example range A",
    status: "WithinLimits",
    tone: "notDetected",
  },
  {
    id: "d-2",
    parameter: "Example parameter 2",
    reading: "18.9",
    reference: "Example range B",
    status: "AlertLimitExceeded",
    tone: "inconclusive",
  },
  {
    id: "d-3",
    parameter: "Example parameter 3",
    reading: "25.0",
    reference: "Example range C",
    status: "ActionLimitExceeded",
    tone: "action",
  },
  {
    id: "d-4",
    parameter: "Example parameter 4",
    reading: "Pending",
    reference: "Example range D",
    status: "Pending",
  },
];

export const EXAMPLE_TREND_ROWS: ExampleTrendRow[] = [
  { id: "t-1", period: "2026-W48 (example)", records: 14, within: 12, flagged: 2 },
  { id: "t-2", period: "2026-W49 (example)", records: 18, within: 16, flagged: 2 },
  { id: "t-3", period: "2026-W50 (example)", records: 21, within: 20, flagged: 1 },
  { id: "t-4", period: "2026-W51 (example)", records: 16, within: 14, flagged: 2 },
];

export const EXAMPLE_CRITERIA_ROWS: CriteriaRow[] = [
  {
    parameter: "Example parameter A",
    criterion: "Example criterion A (not a real limit)",
    unit: "unit A",
    source: "DOC-EX-001 (example)",
  },
  {
    parameter: "Example parameter B",
    criterion: "Example criterion B (not a real limit)",
    unit: "unit B",
    source: "DOC-EX-002 (example)",
  },
  {
    parameter: "Example parameter C",
    criterion: "Example criterion C (not a real limit)",
  },
];

export const EXAMPLE_OUTAGE_SOURCES = [
  "Example source A",
  "Example source B",
  "Example source C",
];

export const EXAMPLE_OVERFLOW_META = [
  { key: "id", label: "Example reference", value: "LOT-EX-000000000000000000000000999 (example)" },
  {
    key: "owner",
    label: "Example group",
    value: "Example laboratory unit with a deliberately long descriptive title for wrapping checks",
  },
  { key: "updated", label: "Example timestamp", value: "2026-12-23 12:00 UTC" },
];

export const EXAMPLE_STANDARD_META = [
  { key: "lot", label: "Example lot", value: "LOT-EX-001 (example)" },
  { key: "group", label: "Example group", value: "Group A (example)" },
  { key: "updated", label: "Updated", value: "2026-12-23 12:00 UTC" },
];

export const EXAMPLE_RECORD_CHANGED_AT = "2026-12-23T10:30:00Z";

export const ALL_STATUS_TONES: StatusTone[] = [
  "notDetected",
  "detected",
  "inconclusive",
  "pending",
  "action",
  "info",
  "purple",
  "pale",
];

export const EXAMPLE_CATEGORIES_BADGE = [
  "RawMaterial",
  "FinishedProduct",
  "PackagingMaterial",
  "EnvironmentalMonitoring",
  "Water",
  "AfterCleaning",
  "GPT",
  "ReferenceStrain",
] as const;

export function makeStaticAvailability(
  entries: Record<string, ActionAvailabilityEntry>,
  options?: { loading?: boolean; failed?: boolean }
): ActionAvailability {
  return {
    get: (action: string) => entries[action] ?? null,
    loading: options?.loading ?? false,
    failed: options?.failed ?? false,
    refresh: () => {},
  };
}
