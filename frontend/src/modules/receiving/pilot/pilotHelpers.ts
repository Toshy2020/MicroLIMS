import type { TFunction } from "i18next";
import type { LaboratorySection } from "../../../services/laboratorySectionService";
import { statusLabel } from "../../../theme/statusTokens";
import { formatDateTimeWithTimeZone } from "../../../utils/formatDate";
import type { SampleRecord } from "../types/receivingTypes";
import type {
  SampleSectionSummaryDetail,
  SampleSummary,
  SignatureTrailItem
} from "../../testingWorkspace/types/sampleSummaryTypes";

export const RECEIVING_PILOT_CATEGORIES = [
  "FinishedProduct",
  "RawMaterial",
  "PackagingMaterial"
] as const;

export type ReceivingPilotCategory = (typeof RECEIVING_PILOT_CATEGORIES)[number];

// Exact mirror of backend MicroLIMS.Domain.Enums.SampleStatus (9 values).
export const KNOWN_SAMPLE_STATUSES: ReadonlySet<string> = new Set([
  "Received",
  "InTesting",
  "UnderReview",
  "UnderApproval",
  "Approved",
  "Rejected",
  "RetestRequested",
  "Cancelled",
  "Voided"
]);

// Exact mirror of backend MicroLIMS.Domain.Enums.SectionSignoffStatus (8 values)
// plus "Closed" which SampleSummarySectionsBuilder emits for SectionSignoffStatus.Cancelled.
export const KNOWN_SECTION_STATUSES: ReadonlySet<string> = new Set([
  "InTesting",
  "UnderReview",
  "UnderApproval",
  "Approved",
  "Rejected",
  "RetestRequested",
  "Cancelled",
  "Voided",
  "Closed"
]);

// Exact mirror of backend MicroLIMS.Domain.Enums.OverallSampleStatus (6 values), sent as summary.overallStatus.
export const KNOWN_OVERALL_STATUSES: ReadonlySet<string> = new Set([
  "InProgress",
  "Approved",
  "Rejected",
  "RetestRequested",
  "Voided",
  "Cancelled"
]);

export type PilotStatusKind = "sample" | "section" | "overall";

export function isKnownPilotStatus(status: string, kind: PilotStatusKind = "sample"): boolean {
  if (kind === "section") return KNOWN_SECTION_STATUSES.has(status);
  if (kind === "overall") return KNOWN_OVERALL_STATUSES.has(status);
  return KNOWN_SAMPLE_STATUSES.has(status);
}

// Exact mirror of backend MicroLIMS.Domain.Enums.SignatureMeaning names.
export const REVIEW_SIGNATURE_MEANING = "Reviewed";
export const CLOSURE_SIGNATURE_MEANING = "TestingClosed";

export const DECISION_SIGNATURE_MEANING: Readonly<Record<string, string>> = {
  Approve: "Approved",
  Reject: "Rejected",
  RetestRetainedSample: "RetestRequested",
  NewSampleRequest: "NewSampleRequested"
};

export const WHOLE_SAMPLE_SIGNATURE_MEANINGS: ReadonlySet<string> = new Set([
  "PreparationConfirmed",
  "SampleCorrected",
  "SampleVoided"
]);

// Exact mirror of ReviewWorkflowEventType values whose actor/comment/decision
// belong to a laboratory section lifecycle step and must be hidden when
// summary.allSectionsVisible !== true (old-server fallback).
export const SECTION_SCOPED_EVENT_TYPES: ReadonlySet<string> = new Set([
  "SubmittedForReview",
  "ReviewCompleted",
  "SubmittedForApproval",
  "ApprovalDecisionMade",
  "SectionTestingClosed",
  "LaboratoryAdded"
]);

export const RETEST_APPROVAL_DECISIONS: ReadonlySet<string> = new Set([
  "RetestRetainedSample",
  "NewSampleRequest"
]);

export interface LabEntry {
  id: number;
  name: string;
  known: boolean;
}

export function buildSectionMap(sections: readonly LaboratorySection[]): Map<number, LaboratorySection> {
  const map = new Map<number, LaboratorySection>();
  for (const s of sections) {
    map.set(s.sectionId, s);
  }
  return map;
}

export function resolveLabEntries(
  sample: Pick<SampleRecord, "assignedTests" | "labSectionId">,
  sectionMap: ReadonlyMap<number, LaboratorySection>
): LabEntry[] {
  const ids = new Set<number>();
  for (const test of sample.assignedTests ?? []) {
    if (typeof test.sectionId === "number") {
      ids.add(test.sectionId);
    }
  }
  if (typeof sample.labSectionId === "number") {
    ids.add(sample.labSectionId);
  }
  return Array.from(ids).map((id) => {
    const found = sectionMap.get(id);
    if (found) {
      return { id, name: found.sectionName, known: true };
    }
    return { id, name: `Lab #${id}`, known: false };
  });
}

export function resolveSummaryLabEntries(
  summary: Pick<SampleSummary, "sections" | "testOrders">,
  sectionMap: ReadonlyMap<number, LaboratorySection>
): LabEntry[] {
  const entries = new Map<number, LabEntry>();
  for (const sec of summary.sections ?? []) {
    const mapped = sectionMap.get(sec.sectionId);
    const name = sec.sectionName?.trim() || mapped?.sectionName || `Lab #${sec.sectionId}`;
    entries.set(sec.sectionId, { id: sec.sectionId, name, known: Boolean(sec.sectionName?.trim() || mapped) });
  }
  for (const order of summary.testOrders ?? []) {
    if (typeof order.sectionId !== "number" || entries.has(order.sectionId)) continue;
    const mapped = sectionMap.get(order.sectionId);
    const name = order.sectionName?.trim() || mapped?.sectionName || `Lab #${order.sectionId}`;
    entries.set(order.sectionId, { id: order.sectionId, name, known: Boolean(order.sectionName?.trim() || mapped) });
  }
  return Array.from(entries.values());
}

export function formatUtcDateTime(iso: string | null | undefined, seconds = false): string {
  if (!iso) return "—";
  try {
    return formatDateTimeWithTimeZone(iso, { timeZone: "UTC", seconds });
  } catch {
    return iso;
  }
}

const CLOSED_STATUSES = new Set(["Rejected", "Voided", "Cancelled", "RetestRequested"]);

// Read-only workflow-step description based strictly on statuses the server returned.
// Unknown sample statuses return null so the UI never infers an action for them.
export function pilotNextActionText(sample: SampleRecord, t: TFunction<"receiving">): string | null {
  if (!isKnownPilotStatus(sample.status, "sample")) return null;
  if (CLOSED_STATUSES.has(sample.status)) return null;
  if (sample.awaitingTestSelection && (sample.assignedTests?.length ?? 0) === 0) {
    return t("register.nextAction.awaitingTestSelection");
  }
  if (sample.preparationStatus === "NeedsPreparation") {
    return t("register.nextAction.prepare");
  }
  if (sample.status === "UnderReview") {
    return t("register.nextAction.review");
  }
  if (sample.status === "UnderApproval") {
    return t("register.nextAction.approve");
  }
  if (sample.status === "Approved") {
    return t("register.nextAction.viewReport");
  }
  const tests = sample.assignedTests ?? [];
  const effective = (status: string, workflowStatus?: string | null) => workflowStatus ?? status;
  const ready = tests.find((test) => ["ReadyToRead", "EnterResult"].includes(effective(test.status, test.workflowStatus)));
  if (ready) {
    return tests.length > 1
      ? t("register.nextAction.recordCode", { code: ready.testCode })
      : t("register.nextAction.recordResult");
  }
  const notStarted = tests.find((test) => ["Pending", "Waiting", "NotStarted"].includes(effective(test.status, test.workflowStatus)));
  if (notStarted) {
    return tests.length > 1
      ? t("register.nextAction.startCode", { code: notStarted.testCode })
      : t("register.nextAction.startTest");
  }
  if (tests.some((test) => ["InProgress", "Running", "Incubating"].includes(effective(test.status, test.workflowStatus)))) {
    return t("register.nextAction.inProgress");
  }
  return null;
}

// Counts ONLY assignedTests by their server status (workflowStatus ?? status).
// Never inspects sample.status, never infers preparation, and never slices away
// any status — Rejected and every other status present are always included.
export function pilotTestsProgressCounts(sample: Pick<SampleRecord, "assignedTests">): Array<{ status: string; count: number }> {
  const counts = new Map<string, number>();
  for (const test of sample.assignedTests ?? []) {
    const st = test.workflowStatus ?? test.status;
    counts.set(st, (counts.get(st) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([status, count]) => ({ status, count }));
}

export function pilotTestsProgressText(
  sample: Pick<SampleRecord, "assignedTests">,
  tReceiving: TFunction<"receiving">,
  tCommon: TFunction<"common">
): string {
  const counts = pilotTestsProgressCounts(sample);
  if (counts.length === 0) {
    return tReceiving("pilot.row.noTestsAssigned");
  }
  const separator = tCommon("listSeparator", { defaultValue: ", " });
  return counts
    .map(({ status, count }) =>
      tReceiving("pilot.row.testCount", {
        count,
        status: statusLabel(status, tCommon)
      })
    )
    .join(separator);
}

export function isValidPositiveSampleId(raw: string | null): number | null {
  if (!raw || !/^[1-9]\d*$/.test(raw.trim())) return null;
  const num = Number(raw.trim());
  if (!Number.isSafeInteger(num) || num <= 0) return null;
  return num;
}

export function isPropagatedRetestOutcome(section: SampleSectionSummaryDetail): boolean {
  return (
    (section.status === "Approved" || section.status === "Rejected") &&
    section.approvalDecision != null &&
    RETEST_APPROVAL_DECISIONS.has(section.approvalDecision)
  );
}

export type MissingSignatureStep = "review" | "approval" | "closure";

const ALL_DECISION_MEANINGS: ReadonlySet<string> = new Set(Object.values(DECISION_SIGNATURE_MEANING));

// Identifies section lifecycle steps that the server says happened without a
// matching EXACT SignatureMeaning row in section.signatures. Never infers a
// signer or time, and never uses substring matching.
export function missingSignatureSteps(section: SampleSectionSummaryDetail): MissingSignatureStep[] {
  const missing: MissingSignatureStep[] = [];
  const sigs = section.signatures ?? [];

  if (section.status !== "Voided" && (section.reviewedAt || section.reviewedByName)) {
    if (!sigs.some((s) => s.meaning === REVIEW_SIGNATURE_MEANING)) {
      missing.push("review");
    }
  }

  if (section.approvedAt || section.approvedByName || section.approvalDecision) {
    const expected = section.approvalDecision ? DECISION_SIGNATURE_MEANING[section.approvalDecision] : undefined;
    const found = expected
      ? sigs.some((s) => s.meaning === expected)
      : sigs.some((s) => ALL_DECISION_MEANINGS.has(s.meaning));
    if (!found) {
      missing.push("approval");
    }
  }

  if (section.closedAt || section.closedByName || section.status === "Closed") {
    if (!sigs.some((s) => s.meaning === CLOSURE_SIGNATURE_MEANING)) {
      missing.push("closure");
    }
  }

  return missing;
}

function signatureIdentityKey(sig: SignatureTrailItem): string {
  return `${sig.username}\0${sig.meaning}\0${sig.signedAt}\0${sig.meaningText}`;
}

// Whole-sample signatures from summary.signatures.
// Uses the server's filtering flag (`hiddenSignatureCount` present as a number)
// so a restricted viewer still sees safe whole-sample signatures returned by
// the server; falls back to hiding them when the flag is missing and
// allSectionsVisible !== true (older server safety net).
export function collectWholeSampleSignatures(summary: SampleSummary): SignatureTrailItem[] {
  const serverFiltered = typeof summary.hiddenSignatureCount === "number";
  if (!serverFiltered && summary.allSectionsVisible !== true) {
    return [];
  }
  const sectionSigKeys = new Set<string>();
  for (const sec of summary.sections ?? []) {
    for (const sig of sec.signatures ?? []) {
      sectionSigKeys.add(signatureIdentityKey(sig));
    }
  }
  return (summary.signatures ?? []).filter(
    (sig) =>
      WHOLE_SAMPLE_SIGNATURE_MEANINGS.has(sig.meaning) ||
      !sectionSigKeys.has(signatureIdentityKey(sig))
  );
}
