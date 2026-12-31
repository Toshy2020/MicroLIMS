import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { Button, ThemeProvider } from "@mui/material";
import StarOutlineIcon from "@mui/icons-material/StarOutlineOutlined";
import { i18n } from "../i18n";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { getTheme } from "../theme";
import {
  STATUS_SHAPE,
  STATUS_TONE,
  TONE_DEFAULT_SHAPE,
  isKnownStatus,
  statusLabel,
  statusShape,
  type StatusShape,
  type StatusTone
} from "../theme/statusTokens";
import { composite, contrastRatio, parseColor } from "../theme/contrast/colors";
import { AuthProvider } from "../contexts/AuthContext";
import { StatusBadge, ToneBadge, MetaBadge, CauseBadge, CategoryBadge } from "./StatusBadge";
import { HplcStatusBadge } from "../modules/hplcWorkspace/components/HplcStatusBadge";
import { IcpStatusBadge } from "../modules/icpWorkspace/components/IcpStatusBadge";
import { EmMarkerStateBadge } from "../modules/emAnalytics/EmMarkerStateBadge";
import { StatusPill } from "../modules/monitoringPlan/components/StatusPill";
import { OccurrenceStatusChip } from "../modules/monitoringPlan/components/OccurrenceStatusChip";
import { PreparationStatusBadge } from "../modules/solutionPreparation/components/PreparationStatusBadge";
import { PilotStatusBadge } from "../modules/receiving/pilot/PilotStatusBadge";
import { SampleRegisterTable } from "../modules/receiving/components/SampleRegisterTable";
import { TechnicalReviewDialog } from "../modules/documentControl/components/TechnicalReviewDialog";
import { documentReviewService } from "../modules/documentControl/services/documentReviewService";
import { NotApplicableTestsSection } from "../modules/laboratoryConfiguration/items/components/NotApplicableTestsSection";
import { NotApplicableTestService } from "../modules/laboratoryConfiguration/items/services/NotApplicableTestService";
import { TestResultsSection } from "../modules/testingWorkspace/sampleSummary/TestResultsSection";
import type { SampleRecord } from "../modules/receiving/types/receivingTypes";
import type { DocumentReviewTaskDto } from "../modules/documentControl/types/documentControlTypes";
import type { EmMarkerState } from "../services/emAnalyticsService";
import type { OccurrenceStatus } from "../modules/monitoringPlan/types";
import type { SolutionPreparationStatus } from "../modules/solutionPreparation/types";
import type { TestOrderSummaryDetail } from "../modules/testingWorkspace/types/sampleSummaryTypes";

// Only service/HTTP boundaries are mocked (CLAUDE.md Rule 4.5).
vi.mock("../modules/documentControl/services/documentReviewService", () => ({
  documentReviewService: { getReviewTaskById: vi.fn(), getReviewTasksByRevisionId: vi.fn().mockResolvedValue([]) }
}));
vi.mock("../modules/documentControl/services/documentRevisionService", () => ({
  documentRevisionService: { getChangeItems: vi.fn().mockResolvedValue([]), getImpactAssessment: vi.fn().mockResolvedValue(null) }
}));
vi.mock("../modules/laboratoryConfiguration/items/services/NotApplicableTestService", () => ({
  NotApplicableTestService: {
    listForItem: vi.fn(),
    create: vi.fn(),
    headApprove: vi.fn(),
    finalApprove: vi.fn(),
    withdraw: vi.fn()
  }
}));
vi.mock("../components/lab/table/services/tableViewService", () => ({
  tableViewService: {
    list: vi.fn().mockResolvedValue([]),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    setDefault: vi.fn()
  }
}));
vi.mock("../services/actionAvailabilityService", () => ({
  actionAvailabilityService: { get: vi.fn().mockResolvedValue([]) }
}));
vi.mock("../modules/laboratoryConfiguration/items/services/ItemDocumentService", () => ({
  ItemDocumentService: { getDocumentCountForItem: vi.fn().mockResolvedValue(0) }
}));
vi.mock("../modules/laboratoryConfiguration/items/services/ItemStmService", () => ({
  ItemStmService: { getForItem: vi.fn().mockResolvedValue({ status: "NotLinked" }) }
}));

afterEach(async () => {
  cleanup();
  await i18n.changeLanguage("en");
});

beforeEach(() => {
  try {
    localStorage.clear();
  } catch {
    /* ignore */
  }
  vi.clearAllMocks();
});

const renderLight = (ui: React.ReactNode) =>
  render(
    <PinnedLightTheme>
      <MemoryRouter>{ui}</MemoryRouter>
    </PinnedLightTheme>
  );

// Literal table of every key of STATUS_TONE and its expected tone + semantic icon shape.
// Changing any tone or shape intentionally requires updating this literal list.
const EXPECTED_STATUS_ENTRIES: Record<string, [StatusTone, StatusShape]> = {
  "ReadyToUse": ["notDetected", "done"],
  "Low": ["inconclusive", "warning"],
  "WaitingForRelease": ["action", "waiting"],
  "CertificateMissing": ["action", "attention"],
  "UsedUp": ["pending", "ended"],
  "Received": ["pending", "waiting"],
  "Waiting": ["pending", "waiting"],
  "Running": ["info", "info"],
  "InProgress": ["info", "info"],
  "ReadyToRead": ["purple", "waiting"],
  "Ready to Read": ["purple", "waiting"],
  "EnterResult": ["pale", "waiting"],
  "Enter Result": ["pale", "waiting"],
  "Ready: Plating": ["info", "info"],
  "Ready: Broth": ["info", "info"],
  "Ready: Setup": ["info", "info"],
  "Ready: Confirmatory": ["info", "info"],
  "Ready: Subculture": ["info", "info"],
  "Ready: Transfer": ["pending", "waiting"],
  "Incubating": ["action", "waiting"],
  "ResultEntered": ["info", "info"],
  "ResultRecorded": ["pending", "waiting"],
  "Ready": ["info", "info"],
  "Reviewed": ["action", "info"],
  "PendingReview": ["action", "waiting"],
  "Pending Review": ["action", "waiting"],
  "Completed": ["notDetected", "done"],
  "Approved": ["notDetected", "done"],
  "Rejected": ["detected", "failed"],
  "RetestRequested": ["action", "attention"],
  "Voided": ["detected", "ended"],
  "OnHold": ["inconclusive", "waiting"],
  "On Hold": ["inconclusive", "waiting"],
  "Active": ["notDetected", "done"],
  "Inactive": ["pending", "ended"],
  "Frozen": ["pending", "ended"],
  "Idle": ["pending", "ended"],
  "InStock": ["notDetected", "done"],
  "LowStock": ["inconclusive", "warning"],
  "Depleted": ["action", "attention"],
  "Expired": ["detected", "failed"],
  "Pending Evaluation": ["pending", "waiting"],
  "Awaiting Approval": ["action", "waiting"],
  "Released": ["notDetected", "done"],
  "Out of Stock": ["pending", "ended"],
  "OutOfStock": ["pending", "ended"],
  "Overdue": ["detected", "waiting"],
  "Due Soon": ["inconclusive", "waiting"],
  "CalibrationDueSoon": ["inconclusive", "waiting"],
  "InService": ["notDetected", "done"],
  "OutOfService": ["action", "attention"],
  "Retired": ["pending", "ended"],
  "CalibrationOverdue": ["detected", "alarm"],
  "WithinLimits": ["notDetected", "done"],
  "AlertLimitExceeded": ["inconclusive", "warning"],
  "ActionLimitExceeded": ["action", "attention"],
  "OutOfSpecification": ["detected", "alarm"],
  "WithinLimit": ["notDetected", "done"],
  "AlertLevel": ["inconclusive", "warning"],
  "ActionLevel": ["action", "attention"],
  "NotApplicable": ["pending", "ended"],
  "LimitsNotConfigured": ["inconclusive", "warning"],
  "Limits Not Configured": ["inconclusive", "warning"],
  "Detected": ["detected", "alarm"],
  "Absent": ["notDetected", "done"],
  "NotDetected": ["notDetected", "done"],
  "PendingConfirmation": ["inconclusive", "waiting"],
  "NextStageRequired": ["action", "attention"],
  "Inconclusive": ["inconclusive", "warning"],
  "DueSoon": ["action", "waiting"],
  "DueToday": ["action", "waiting"],
  "DueTomorrow": ["notDetected", "waiting"],
  "Passed": ["notDetected", "done"],
  "Failed": ["detected", "failed"],
  "Pending": ["pending", "waiting"],
  "Returned": ["action", "attention"],
  "VoidedIsolate": ["pending", "ended"],
  "AwaitingConfirmation": ["action", "waiting"],
  "Accepted": ["notDetected", "done"],
  "HeldUnmapped": ["inconclusive", "warning"],
  "InTesting": ["info", "info"],
  "In Testing": ["info", "info"],
  "UnderReview": ["action", "waiting"],
  "Under Review": ["action", "waiting"],
  "UnderApproval": ["action", "waiting"],
  "Under Approval": ["action", "waiting"],
  "Blocked": ["inconclusive", "warning"],
  "Draft": ["pending", "waiting"],
  "Authored": ["info", "info"],
  "Scheduled": ["pending", "waiting"],
  "Unplaced": ["pending", "ended"],
  "StabilityActive": ["info", "info"],
  "Pulled": ["notDetected", "done"],
  "LinkedTimeZero": ["notDetected", "done"],
  "Missed": ["action", "attention"],
  "OosUnderInvestigation": ["action", "attention"],
  "RetestPending": ["pending", "waiting"],
  "Discontinued": ["detected", "ended"],
  "InReview": ["info", "info"],
  "AwaitingApproval": ["action", "waiting"],
  "FutureEffective": ["purple", "waiting"],
  "Future Effective": ["purple", "waiting"],
  "Effective": ["notDetected", "done"],
  "Superseded": ["inconclusive", "ended"],
  "Obsolete": ["detected", "ended"],
  "Cancelled": ["detected", "ended"],
  "Void": ["detected", "ended"],
  "No Revision": ["pending", "ended"],
  "Assigned": ["info", "info"],
  "Reading": ["info", "info"],
  "Acknowledged": ["notDetected", "done"],
  "CompletedPassed": ["notDetected", "done"],
  "SupersededIncomplete": ["inconclusive", "warning"],
  "Qualified": ["notDetected", "done"],
  "TrainedOnSupersededOnly": ["inconclusive", "warning"],
  "NotAssigned": ["pending", "ended"],
  "RemainsValid": ["notDetected", "done"],
  "RevisionRequired": ["action", "attention"],
  "ObsolescenceRecommended": ["detected", "alarm"],
  "ReturnedForCorrection": ["action", "attention"],
  "Open": ["action", "attention"],
  "AuthorResponded": ["info", "info"],
  "ReviewerVerified": ["purple", "info"],
  "Resolved": ["notDetected", "done"],
  "Pass": ["notDetected", "done"],
  "Fail": ["detected", "failed"],
  "BelowSpec": ["action", "attention"],
  "Below Spec": ["action", "attention"],
  "Suitable": ["notDetected", "done"],
  "NotSuitable": ["detected", "failed"],
  "Not Suitable": ["detected", "failed"],
  "Conforms": ["notDetected", "done"],
  "DoesNotConform": ["detected", "failed"],
  "Does Not Conform": ["detected", "failed"],
  "Prepared": ["info", "info"],
  "InUse": ["action", "info"],
  "In Use": ["action", "info"],
  "Discarded": ["pending", "ended"],
  "Valid": ["notDetected", "done"],
  "Invalid": ["detected", "failed"],
  "Abandoned": ["pending", "ended"],
  "Available": ["notDetected", "done"],
  "Unavailable": ["detected", "failed"],
  "Removed": ["pending", "ended"],
  "RequiresReview": ["action", "attention"],
  "Unresolved": ["pending", "waiting"],
  "Withdrawn": ["inconclusive", "ended"],
  "Outdated": ["inconclusive", "ended"],
  "ExpiringSoon": ["action", "waiting"],
  "NotQualified": ["pending", "ended"],
  "Signed": ["notDetected", "done"],
  "NoFindings": ["notDetected", "done"],
  "FindingsRecorded": ["action", "attention"],
  "Closed": ["pending", "ended"],
  "PhaseOne": ["info", "info"],
  "AwaitingRetest": ["action", "waiting"],
  "PhaseTwo": ["purple", "waiting"],
  "Concluded": ["notDetected", "done"],
  "Confirmed": ["detected", "alarm"],
  "Invalidated": ["notDetected", "ended"],
  "ExcursionClosed": ["notDetected", "done"],
  "Oos": ["detected", "alarm"],
  "Excursion": ["action", "attention"],
  "Addressed": ["notDetected", "done"],
  "LaboratoryErrorConfirmed": ["action", "attention"],
  "NoLaboratoryErrorFound": ["info", "info"],
  "Raised": ["info", "info"],
  "Investigation": ["purple", "waiting"],
  "LabConcluded": ["action", "info"],
  "Plan": ["info", "info"],
  "PlanApproved": ["purple", "info"],
  "CompletionVerified": ["action", "info"],
  "Proposed": ["info", "info"],
  "Assessed": ["action", "info"],
  "ApprovedForImplementation": ["notDetected", "done"],
  "LabReported": ["action", "info"],
  "Processed": ["notDetected", "done"],
  "Refused": ["detected", "failed"],
  "Sending": ["info", "info"],
  "Delivered": ["notDetected", "done"],
  "Held": ["inconclusive", "waiting"],
  "InStorage": ["notDetected", "done"],
  "Out": ["action", "info"],
  "DisposalRequested": ["inconclusive", "warning"],
  "Disposed": ["pending", "ended"],
  "Requested": ["info", "info"],
  "NoData": ["pending", "ended"],
  "Within": ["notDetected", "done"],
  "NeedsReview": ["purple", "waiting"],
  "Alert": ["inconclusive", "warning"],
  "Action": ["action", "attention"],
  "AdverseTrend": ["detected", "alarm"],
  "QuarantineFailed": ["pending", "failed"],
  "Destroyed": ["pending", "ended"],
  "Conform": ["notDetected", "done"],
  "NonConform": ["detected", "failed"],
  "Assayed": ["pending", "info"],
  "Declined": ["pending", "ended"],
  "Fails": ["pending", "failed"],
  "KafPending": ["pending", "waiting"],
  "Succeeded": ["notDetected", "done"],
  "Skipped": ["pending", "ended"],
  "Online": ["notDetected", "done"],
  "Late": ["inconclusive", "warning"],
  "Offline": ["detected", "failed"],
  "Never seen": ["inconclusive", "waiting"],
  "Revoked": ["detected", "ended"],
  "Paused": ["action", "waiting"],
  "Ok": ["notDetected", "done"],
  "UnknownUser": ["detected", "failed"],
  "Duplicate": ["action", "attention"],
  "AlreadyLinked": ["inconclusive", "warning"],
  "Info": ["info", "info"],
  "Warning": ["inconclusive", "warning"],
  "Error": ["action", "failed"],
  "Critical": ["detected", "alarm"]
};

const EXPECTED_ICON_TESTID_BY_SHAPE: Record<StatusShape, string> = {
  done: "CheckCircleOutlinedIcon",
  failed: "CancelOutlinedIcon",
  alarm: "ReportOutlinedIcon",
  warning: "WarningAmberIcon",
  attention: "ErrorOutlineOutlinedIcon",
  info: "InfoOutlinedIcon",
  waiting: "ScheduleIcon",
  ended: "BlockOutlinedIcon"
};

// Literal visible English words where they differ from the raw STATUS_TONE key.
const EXPECTED_STATUS_WORDS: Record<string, string> = {
  "ReadyToUse": "Ready to use",
  "Low": "Low stock",
  "WaitingForRelease": "Waiting for release",
  "CertificateMissing": "Certificate missing",
  "UsedUp": "Used up",
  "InProgress": "In Progress",
  "ReadyToRead": "Ready to Read",
  "EnterResult": "Enter Result",
  "ResultEntered": "Result Entered",
  "Reviewed": "Reviewed, Pending Approval",
  "PendingReview": "Pending Review",
  "RetestRequested": "Retest Requested",
  "OnHold": "On Hold",
  "WithinLimits": "Within Limits",
  "AlertLimitExceeded": "Alert Limit Exceeded",
  "ActionLimitExceeded": "Action Limit Exceeded",
  "OutOfSpecification": "Out of Specification",
  "WithinLimit": "Within Limit",
  "AlertLevel": "Alert Level",
  "ActionLevel": "Action Level",
  "NotApplicable": "Not Applicable",
  "LimitsNotConfigured": "Limits Not Configured",
  "DueSoon": "Due Soon",
  "DueToday": "Due Today",
  "DueTomorrow": "Due Tomorrow",
  "InTesting": "In Testing",
  "UnderReview": "Under Review",
  "UnderApproval": "Under Approval",
  "InReview": "In Review",
  "AwaitingApproval": "Awaiting Approval",
  "FutureEffective": "Scheduled",
  "Future Effective": "Scheduled",
  "SupersededIncomplete": "Superseded, Incomplete",
  "RemainsValid": "Remains Valid",
  "RevisionRequired": "Revision Required",
  "ObsolescenceRecommended": "Obsolescence Recommended",
  "ReturnedForCorrection": "Returned for Correction",
  "AuthorResponded": "Author Responded",
  "ReviewerVerified": "Reviewer Verified",
  "BelowSpec": "Below Spec",
  "NotSuitable": "Not Suitable",
  "DoesNotConform": "Does Not Conform",
  "InUse": "In Use",
  "ExpiringSoon": "Expiring Soon",
  "NotQualified": "Not Qualified",
  "NoFindings": "No Findings",
  "FindingsRecorded": "Findings Recorded",
  "PhaseOne": "Phase I",
  "AwaitingRetest": "Awaiting Retest",
  "PhaseTwo": "Phase II",
  "Confirmed": "OOS Confirmed",
  "Invalidated": "OOS Invalidated",
  "ExcursionClosed": "Excursion Closed",
  "Oos": "OOS",
  "LaboratoryErrorConfirmed": "Laboratory Error Confirmed",
  "NoLaboratoryErrorFound": "No Laboratory Error Found",
  "LabConcluded": "Lab Concluded",
  "PlanApproved": "Plan Approved",
  "CompletionVerified": "Completion Verified",
  "ApprovedForImplementation": "Approved for Implementation",
  "LabReported": "Lab Reported",
  "InStorage": "In Storage",
  "DisposalRequested": "Disposal Requested",
  "NoData": "No data",
  "Within": "Within limits",
  "NeedsReview": "Needs review",
  "AdverseTrend": "Adverse trend",
  "Ok": "OK",
  "UnknownUser": "Unknown user",
  "AlreadyLinked": "Already linked"
};

const toRgb = (hex: string): string => {
  const c = parseColor(hex);
  return `rgb(${c.r}, ${c.g}, ${c.b})`;
};

const makeSample = (sampleId: number, status: string): SampleRecord => ({
  sampleId,
  referenceNumber: `REF-${sampleId}`,
  category: "FinishedProduct",
  displayName: `Sample ${sampleId}`,
  departmentId: null,
  machineId: null,
  waterDepartmentId: null,
  productionStage: null,
  causeOfTesting: "Routine",
  batchNumber: "B1",
  controlNumber: "C1",
  status,
  preparationStatus: "Prepared",
  receivedAt: "2026-10-01T10:00:00Z",
  sampledBy: "IPQA",
  assignedTests: []
});

describe("StatusBadge over all STATUS_TONE keys and STATUS_SHAPE exceptions", () => {
  it("matches the literal expected tone and shape list with no extra or missing keys", () => {
    expect(Object.keys(STATUS_TONE).sort()).toEqual(Object.keys(EXPECTED_STATUS_ENTRIES).sort());
    for (const [status, [expectedTone, expectedShape]] of Object.entries(EXPECTED_STATUS_ENTRIES)) {
      expect(isKnownStatus(status), `isKnownStatus(${status})`).toBe(true);
      expect(STATUS_TONE[status], `STATUS_TONE[${status}]`).toBe(expectedTone);
      expect(statusShape(status), `statusShape(${status})`).toBe(expectedShape);
    }
    // Every STATUS_SHAPE override must be a known STATUS_TONE key.
    for (const key of Object.keys(STATUS_SHAPE)) {
      expect(isKnownStatus(key), `STATUS_SHAPE key ${key} in STATUS_TONE`).toBe(true);
    }
  });

  it("renders every key of STATUS_TONE with its exact tone, semantic icon shape, 14px non-shrinking icon, and nowrap", () => {
    const entries = Object.entries(EXPECTED_STATUS_ENTRIES);
    const { container } = renderLight(
      <div>
        {entries.map(([status]) => (
          <div key={status} data-status-row={status}>
            <StatusBadge status={status} />
          </div>
        ))}
      </div>
    );

    for (const [status, [expectedTone, expectedShape]] of entries) {
      const row = container.querySelector(`[data-status-row="${CSS.escape(status)}"]`) as HTMLElement;
      const pill = row.querySelector("[data-status-tone]") as HTMLElement;
      expect(pill, `pill for ${status}`).toBeTruthy();
      expect(pill.getAttribute("data-status-tone"), `tone for ${status}`).toBe(expectedTone);
      expect(pill.textContent, `visible word for ${status}`).toBe(EXPECTED_STATUS_WORDS[status] ?? status);
      expect(getComputedStyle(pill).whiteSpace, `whiteSpace for ${status}`).toBe("nowrap");

      const svg = pill.querySelector("svg");
      expect(svg, `icon svg for ${status}`).toBeTruthy();
      expect(svg?.getAttribute("aria-hidden"), `aria-hidden for ${status}`).toBe("true");
      expect(svg?.getAttribute("data-status-shape"), `shape for ${status}`).toBe(expectedShape);
      expect(svg?.getAttribute("data-testid"), `icon for ${status}`).toBe(EXPECTED_ICON_TESTID_BY_SHAPE[expectedShape]);
      expect(getComputedStyle(svg as SVGElement).fontSize, `icon fontSize for ${status}`).toBe("14px");
      expect(getComputedStyle(svg as SVGElement).flexShrink, `icon flexShrink for ${status}`).toBe("0");
    }
  });

  it("renders Detected as alarm (not cross), NotDetected as tick, DueTomorrow without tick, NonConform as red cross", () => {
    const { container } = renderLight(
      <div>
        <div data-case="Detected"><StatusBadge status="Detected" /></div>
        <div data-case="NotDetected"><StatusBadge status="NotDetected" /></div>
        <div data-case="DueTomorrow"><StatusBadge status="DueTomorrow" /></div>
        <div data-case="NonConform"><StatusBadge status="NonConform" /></div>
        <div data-case="Conform"><StatusBadge status="Conform" /></div>
        <div data-case="Destroyed"><StatusBadge status="Destroyed" /></div>
        <div data-case="Reviewed"><StatusBadge status="Reviewed" /></div>
        <div data-case="Idle"><StatusBadge status="Idle" /></div>
      </div>
    );

    const detected = container.querySelector('[data-case="Detected"] [data-status-tone]') as HTMLElement;
    expect(detected.getAttribute("data-status-tone")).toBe("detected");
    expect(detected.querySelector("svg")?.getAttribute("data-status-shape")).toBe("alarm");
    expect(detected.querySelector('[data-testid="CancelOutlinedIcon"]')).toBeNull();

    const notDetected = container.querySelector('[data-case="NotDetected"] [data-status-tone]') as HTMLElement;
    expect(notDetected.querySelector("svg")?.getAttribute("data-status-shape")).toBe("done");

    const dueTomorrow = container.querySelector('[data-case="DueTomorrow"] [data-status-tone]') as HTMLElement;
    expect(dueTomorrow.getAttribute("data-status-tone")).toBe("notDetected");
    expect(dueTomorrow.querySelector("svg")?.getAttribute("data-status-shape")).toBe("waiting");
    expect(dueTomorrow.querySelector('[data-testid="CheckCircleOutlinedIcon"]')).toBeNull();

    const nonConform = container.querySelector('[data-case="NonConform"] [data-status-tone]') as HTMLElement;
    expect(nonConform.getAttribute("data-status-tone")).toBe("detected");
    expect(nonConform.querySelector("svg")?.getAttribute("data-status-shape")).toBe("failed");

    const conform = container.querySelector('[data-case="Conform"] [data-status-tone]') as HTMLElement;
    expect(conform.getAttribute("data-status-tone")).toBe("notDetected");
    expect(conform.querySelector("svg")?.getAttribute("data-status-shape")).toBe("done");

    const destroyed = container.querySelector('[data-case="Destroyed"] [data-status-tone]') as HTMLElement;
    expect(destroyed.querySelector("svg")?.getAttribute("data-status-shape")).toBe("ended");

    const reviewed = container.querySelector('[data-case="Reviewed"] [data-status-tone]') as HTMLElement;
    expect(reviewed.querySelector("svg")?.getAttribute("data-status-shape")).toBe("info");

    const idle = container.querySelector('[data-case="Idle"] [data-status-tone]') as HTMLElement;
    expect(idle.getAttribute("data-status-tone")).toBe("pending");
    expect(idle.querySelector("svg")?.getAttribute("data-status-shape")).toBe("ended");
    expect(idle.querySelector('[data-testid="HelpOutlineOutlinedIcon"]')).toBeNull();
  });

  it("gives distinct default icons to tones in the same colour family", () => {
    expect(TONE_DEFAULT_SHAPE.inconclusive).not.toBe(TONE_DEFAULT_SHAPE.action);
    expect(TONE_DEFAULT_SHAPE.inconclusive).not.toBe(TONE_DEFAULT_SHAPE.pale);
    expect(TONE_DEFAULT_SHAPE.notDetected).not.toBe(TONE_DEFAULT_SHAPE.detected);
  });
});

describe("StatusBadge unknown, Closed, label override, server display text, and non-status badges", () => {
  it("renders unknown statuses with exact server text, neutral outline, question-mark icon, and wrapping", () => {
    const unknown = "ServerBrandNewVeryLongStatusValue";
    expect(isKnownStatus(unknown)).toBe(false);
    expect(isKnownStatus("toString")).toBe(false);
    expect(isKnownStatus("constructor")).toBe(false);

    renderLight(<StatusBadge status={unknown} />);
    const pill = screen.getByText(unknown).closest("[data-status-tone]") as HTMLElement;
    expect(pill.getAttribute("data-status-tone")).toBe("neutral-outline");
    expect(getComputedStyle(pill).whiteSpace).toBe("normal");
    expect(getComputedStyle(pill).overflowWrap).toBe("anywhere");
    expect(within(pill).getByTestId("HelpOutlineOutlinedIcon").getAttribute("aria-hidden")).toBe("true");
  });

  it("keeps explicitly mapped pending statuses grey with a clock icon", () => {
    renderLight(<StatusBadge status="Pending" />);
    const pill = screen.getByText(statusLabel("Pending")).closest("[data-status-tone]") as HTMLElement;
    expect(pill.getAttribute("data-status-tone")).toBe("pending");
    expect(within(pill).getByTestId("ScheduleIcon")).toBeTruthy();
  });

  it("always renders Closed as neutral pending with ended shape, never a tick", () => {
    renderLight(
      <>
        <StatusBadge status="Closed" />
        <PilotStatusBadge status="Closed" kind="section" />
      </>
    );
    const closedPills = screen.getAllByText(statusLabel("Closed")).map((el) => el.closest("[data-status-tone]") as HTMLElement);
    expect(closedPills).toHaveLength(2);
    for (const pill of closedPills) {
      expect(pill.getAttribute("data-status-tone")).toBe("pending");
      expect(pill.querySelector('[data-testid="CheckCircleOutlinedIcon"]')).toBeNull();
      expect(pill.querySelector('[data-testid="BlockOutlinedIcon"]')).toBeTruthy();
    }
  });

  it("respects label override while keeping the status tone and shape", () => {
    renderLight(<StatusBadge status="DueSoon" label="Needs attention soon" />);
    const pill = screen.getByText("Needs attention soon").closest("[data-status-tone]") as HTMLElement;
    expect(pill.getAttribute("data-status-tone")).toBe("action");
    expect(pill.querySelector("svg")?.getAttribute("data-status-shape")).toBe("waiting");
  });

  it("supports ToneBadge default icon, custom shape, custom icon node, and explicit null", () => {
    const { container } = renderLight(
      <div>
        <div data-case="default"><ToneBadge tone="info" label="Default" /></div>
        <div data-case="shape"><ToneBadge tone="detected" shape="alarm" label="Alarm" /></div>
        <div data-case="custom"><ToneBadge tone="info" label="Custom" icon={<StarOutlineIcon />} /></div>
        <div data-case="none"><ToneBadge tone="info" label="None" icon={null} /></div>
      </div>
    );
    expect(container.querySelector('[data-case="default"] svg')?.getAttribute("data-testid")).toBe("InfoOutlinedIcon");
    expect(container.querySelector('[data-case="shape"] svg')?.getAttribute("data-testid")).toBe("ReportOutlinedIcon");
    expect(container.querySelector('[data-case="custom"] svg')?.getAttribute("data-testid")).toBe("StarOutlineOutlinedIcon");
    expect(container.querySelector('[data-case="none"] svg')).toBeNull();
  });

  it("renders background, border and text colours for every tone and transparent outline for unknown", () => {
    const light = getTheme("light");
    const samples: Array<[StatusTone, string]> = [
      ["notDetected", "Approved"],
      ["detected", "Rejected"],
      ["inconclusive", "Inconclusive"],
      ["pending", "Pending"],
      ["action", "Action"],
      ["info", "InProgress"],
      ["purple", "PhaseTwo"],
      ["pale", "EnterResult"]
    ];
    const { container } = renderLight(
      <div>
        {samples.map(([tone, st]) => (
          <div key={tone} data-tone-case={tone}><StatusBadge status={st} /></div>
        ))}
        <div data-tone-case="unknown"><StatusBadge status="BrandNewServerValue" /></div>
      </div>
    );

    for (const [tone] of samples) {
      const pill = container.querySelector(`[data-tone-case="${tone}"] [data-status-tone]`) as HTMLElement;
      const styles = getComputedStyle(pill);
      const expected = light.custom.status[tone];
      expect(styles.backgroundColor, `${tone} bg`).toBe(toRgb(expected.bg));
      expect(styles.borderTopColor, `${tone} border`).toBe(toRgb(expected.border));
      expect(styles.color, `${tone} text`).toBe(toRgb(expected.text));
    }

    const unknownPill = container.querySelector('[data-tone-case="unknown"] [data-status-tone]') as HTMLElement;
    const unknownStyles = getComputedStyle(unknownPill);
    expect(unknownStyles.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(unknownStyles.borderTopColor).toBe(toRgb(light.palette.divider));
  });

  it("renders server workflowStateDisplay in real TestResultsSection: known keeps tone/icon/i18n, prose is grey wrapping without icon", async () => {
    const makeOrder = (id: number, status: string, workflowStateDisplay: string): TestOrderSummaryDetail => ({
      testOrderId: id,
      testCode: `T${id}`,
      testDisplayName: `Test ${id}`,
      specificationText: null,
      status,
      currentStep: "Done",
      workflowStateDisplay,
      isSuperseded: false,
      cancelledAtStep: null,
      cancelledAtStage: null,
      incubations: [],
      results: [],
      countTestReadings: [],
      pathogenObservations: [],
      biochemicalResults: [],
      workflowHistory: [],
      locations: []
    });

    const { unmount } = renderLight(
      <TestResultsSection
        overallStatus="Approved"
        sampleStatus="Approved"
        testOrders={[
          makeOrder(1, "Rejected", "Rejected"),
          makeOrder(2, "Cancelled", "Cancelled"),
          makeOrder(3, "Pending", "Pending"),
          makeOrder(4, "Approved", "Completed & Approved")
        ]}
      />
    );

    const rejected = screen.getByText("Rejected").closest("[data-status-tone]") as HTMLElement;
    expect(rejected.getAttribute("data-status-tone")).toBe("detected");
    expect(rejected.querySelector("svg")?.getAttribute("data-status-shape")).toBe("failed");

    const cancelled = screen.getByText("Cancelled").closest("[data-status-tone]") as HTMLElement;
    expect(cancelled.getAttribute("data-status-tone")).toBe("detected");
    expect(cancelled.querySelector("svg")?.getAttribute("data-status-shape")).toBe("ended");

    const pending = screen.getByText("Pending").closest("[data-status-tone]") as HTMLElement;
    expect(pending.getAttribute("data-status-tone")).toBe("pending");
    expect(pending.querySelector("svg")?.getAttribute("data-status-shape")).toBe("waiting");

    const prose = screen.getByText("Completed & Approved").closest("[data-status-tone]") as HTMLElement;
    expect(prose.getAttribute("data-status-tone")).toBe("pending");
    expect(prose.querySelector('[data-testid="HelpOutlineOutlinedIcon"]')).toBeNull();
    expect(prose.querySelectorAll("svg")).toHaveLength(0);
    expect(getComputedStyle(prose).whiteSpace).toBe("normal");

    unmount();
    await i18n.changeLanguage("ar");
    await i18n.loadNamespaces(["common"]);
    renderLight(
      <TestResultsSection
        overallStatus="Rejected"
        sampleStatus="Rejected"
        testOrders={[makeOrder(5, "Rejected", "Rejected")]}
      />
    );
    const arRejected = screen.getAllByText("مرفوض").map((el) => el.closest("[data-status-tone]") as HTMLElement);
    expect(arRejected.length).toBeGreaterThanOrEqual(2);
    for (const pill of arRejected) {
      expect(pill.getAttribute("data-status-tone")).toBe("detected");
      expect(pill.querySelector("svg")?.getAttribute("data-status-shape")).toBe("failed");
    }
  });

  it("renders CauseBadge, CategoryBadge and unlocked MetaBadge without status icons", () => {
    const { container } = renderLight(
      <div>
        <div data-case="cause"><CauseBadge label="Routine" /></div>
        <div data-case="category"><CategoryBadge category="RawMaterial" /></div>
        <div data-case="meta"><MetaBadge label="System" /></div>
        <div data-case="meta-locked"><MetaBadge label="Enforced" locked /></div>
      </div>
    );
    expect(container.querySelector('[data-case="cause"] svg')).toBeNull();
    expect(container.querySelector('[data-case="category"] svg')).toBeNull();
    expect(container.querySelector('[data-case="meta"] svg')).toBeNull();
    expect(container.querySelector('[data-case="meta-locked"] svg')?.getAttribute("data-testid")).toBe("LockOutlinedIcon");
  });
});

describe("Accessible name and print mode", () => {
  it("hides icons from the accessible name of buttons containing a StatusBadge", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    renderLight(
      <Button onClick={onClick}>
        <StatusBadge status="Approved" />
      </Button>
    );
    const btn = screen.getByRole("button", { name: "Approved" });
    await user.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
    const svg = btn.querySelector("svg");
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
    expect(svg?.closest('[aria-hidden="true"]')).toBeTruthy();
  });

  it("renders print/PDF badges without any icon when icon={null} is passed inside PinnedLightTheme", () => {
    const { container } = renderLight(
      <div data-print="true">
        <StatusBadge status="Approved" icon={null} />
        <StatusBadge status="Closed" icon={null} />
        <StatusBadge status="BrandNewPrintStatus" icon={null} />
        <ToneBadge tone="detected" label="Fail" icon={null} />
      </div>
    );
    const printBlock = container.querySelector('[data-print="true"]') as HTMLElement;
    expect(printBlock.querySelectorAll("svg")).toHaveLength(0);
    expect(within(printBlock).getByText("Approved")).toBeTruthy();
    expect(within(printBlock).getByText("Closed")).toBeTruthy();
    expect(within(printBlock).getByText("BrandNewPrintStatus")).toBeTruthy();
    expect(within(printBlock).getByText("Fail")).toBeTruthy();
  });
});

describe("Adapters keep exact words, local tones, and domain-accurate shapes", () => {
  it("HplcStatusBadge keeps all 16 literal mappings including open=info", () => {
    const expected: Array<[string, StatusTone, string]> = [
      ["open", "info", "Open"],
      ["completed", "notDetected", "Completed"],
      ["abandoned", "pending", "Abandoned"],
      ["pending", "pending", "Pending"],
      ["passed", "notDetected", "Passed"],
      ["failed", "detected", "Failed"],
      ["available", "notDetected", "Available"],
      ["running", "info", "Running"],
      ["unavailable", "detected", "Unavailable"],
      ["assigned", "info", "Assigned"],
      ["removed", "pending", "Removed"],
      ["withinlimits", "notDetected", "Within Limits"],
      ["outofspecification", "detected", "OOS"],
      ["actionlimitexceeded", "action", "Action Limit Exceeded"],
      ["alertlimitexceeded", "inconclusive", "Alert Limit Exceeded"],
      ["requiresreview", "action", "Requires Review"]
    ];
    const { container } = renderLight(
      <div>
        {expected.map(([st]) => (
          <div key={st} data-row={st}><HplcStatusBadge status={st} /></div>
        ))}
      </div>
    );
    for (const [st, tone, word] of expected) {
      const pill = container.querySelector(`[data-row="${st}"] [data-status-tone]`) as HTMLElement;
      expect(pill.getAttribute("data-status-tone"), `HPLC ${st}`).toBe(tone);
      expect(pill.textContent, `HPLC ${st} word`).toBe(word);
    }
  });

  it("IcpStatusBadge keeps all 17 literal mappings including open=info and confirmed=notDetected", () => {
    const expected: Array<[string, StatusTone, string]> = [
      ["open", "info", "Open"],
      ["completed", "notDetected", "Completed"],
      ["abandoned", "pending", "Abandoned"],
      ["pending", "pending", "Pending"],
      ["confirmed", "notDetected", "Confirmed"],
      ["passed", "notDetected", "Passed"],
      ["failed", "detected", "Failed"],
      ["available", "notDetected", "Available"],
      ["running", "info", "Running"],
      ["unavailable", "detected", "Unavailable"],
      ["assigned", "info", "Assigned"],
      ["removed", "pending", "Removed"],
      ["withinlimits", "notDetected", "Within Limits"],
      ["outofspecification", "detected", "OOS"],
      ["actionlimitexceeded", "action", "Action Limit Exceeded"],
      ["alertlimitexceeded", "inconclusive", "Alert Limit Exceeded"],
      ["requiresreview", "action", "Requires Review"]
    ];
    const { container } = renderLight(
      <div>
        {expected.map(([st]) => (
          <div key={st} data-row={st}><IcpStatusBadge status={st} /></div>
        ))}
      </div>
    );
    for (const [st, tone, word] of expected) {
      const pill = container.querySelector(`[data-row="${st}"] [data-status-tone]`) as HTMLElement;
      expect(pill.getAttribute("data-status-tone"), `ICP ${st}`).toBe(tone);
      expect(pill.textContent, `ICP ${st} word`).toBe(word);
    }
  });

  it("EmMarkerStateBadge keeps its own icons, test ids, words, and tones", () => {
    const expected: Array<[EmMarkerState, StatusTone, string, string]> = [
      ["NoData", "pending", "em-state-icon-noData", "No data"],
      ["Within", "notDetected", "em-state-icon-within", "Within limits"],
      ["Overdue", "info", "em-state-icon-overdue", "Overdue"],
      ["NeedsReview", "purple", "em-state-icon-needsReview", "Needs review"],
      ["Alert", "inconclusive", "em-state-icon-alert", "Alert"],
      ["Action", "action", "em-state-icon-action", "Action"],
      ["AdverseTrend", "detected", "em-state-icon-adverseTrend", "Adverse trend"]
    ];
    const { container } = renderLight(
      <div>
        {expected.map(([state]) => (
          <div key={state} data-row={state}><EmMarkerStateBadge state={state} /></div>
        ))}
      </div>
    );
    for (const [state, tone, testId, word] of expected) {
      const row = container.querySelector(`[data-row="${state}"]`) as HTMLElement;
      const pill = row.querySelector("[data-status-tone]") as HTMLElement;
      expect(pill.getAttribute("data-status-tone"), `EM ${state}`).toBe(tone);
      expect(pill.textContent, `EM ${state} word`).toBe(word);
      expect(within(row).getByTestId(testId).getAttribute("aria-hidden")).toBe("true");
    }
  });

  it("monitoring StatusPill and OccurrenceStatusChip keep symbols, words, lineHeight, and local tones", () => {
    const expected: Array<[OccurrenceStatus, StatusTone, string, string]> = [
      ["Upcoming", "pending", "○", "Upcoming"],
      ["Open", "info", "◐", "Open"],
      ["DueToday", "inconclusive", "●", "Due today"],
      ["PartlyPerformed", "info", "◑", "Partly performed"],
      ["InTesting", "info", "◐", "In testing"],
      ["AwaitingReview", "info", "◐", "Awaiting review"],
      ["AwaitingApproval", "info", "◐", "Awaiting approval"],
      ["Performed", "notDetected", "✓", "Performed"],
      ["PerformedExcursion", "inconclusive", "!", "Performed – excursion"],
      ["Overdue", "detected", "▲", "Overdue"],
      ["Missed", "detected", "▲", "Missed"],
      ["Skipped", "pending", "–", "Skipped"],
      ["Retired", "pending", "–", "Retired"]
    ];
    const { container } = renderLight(
      <div>
        {expected.map(([st]) => (
          <div key={st} data-row={st}><OccurrenceStatusChip status={st} /></div>
        ))}
        <div data-row="no-symbol"><StatusPill tone="info" size="small">Now</StatusPill></div>
      </div>
    );
    for (const [st, tone, symbol, word] of expected) {
      const pill = container.querySelector(`[data-row="${st}"] [data-status-tone]`) as HTMLElement;
      expect(pill.getAttribute("data-status-tone"), `Monitoring ${st}`).toBe(tone);
      const hidden = pill.querySelector('[aria-hidden="true"]') as HTMLElement;
      expect(hidden.textContent, `Monitoring ${st} symbol`).toBe(symbol);
      expect(getComputedStyle(hidden).lineHeight, `Monitoring ${st} lineHeight`).not.toBe("0px");
      expect(pill.textContent, `Monitoring ${st} word`).toBe(`${symbol}${word}`);
    }
    const noSym = container.querySelector('[data-row="no-symbol"] [data-status-tone]') as HTMLElement;
    expect(noSym.querySelector('[aria-hidden="true"]')).toBeNull();
    expect(noSym.textContent).toBe("Now");
  });

  it("PreparationStatusBadge keeps local tones, words, icon identities, and wraps unknown", () => {
    const expected: Array<[SolutionPreparationStatus, StatusTone, string, string]> = [
      ["InProgress", "info", "In Progress", "HourglassEmptyOutlinedIcon"],
      ["Prepared", "notDetected", "Prepared", "CheckCircleOutlinedIcon"],
      ["Expired", "detected", "Expired", "EventBusyOutlinedIcon"],
      ["Discarded", "action", "Discarded", "DeleteOutlineOutlinedIcon"],
      ["Cancelled", "pending", "Cancelled", "CancelOutlinedIcon"]
    ];
    const { container } = renderLight(
      <div>
        {expected.map(([st]) => (
          <div key={st} data-row={st}><PreparationStatusBadge status={st} /></div>
        ))}
        <div data-row="unknown"><PreparationStatusBadge status="MysteryPrepState" /></div>
      </div>
    );
    for (const [st, tone, word, iconTestId] of expected) {
      const pill = container.querySelector(`[data-row="${st}"] [data-status-tone]`) as HTMLElement;
      expect(pill.getAttribute("data-status-tone"), `Prep ${st}`).toBe(tone);
      expect(pill.textContent, `Prep ${st} word`).toBe(word);
      const svg = pill.querySelector("svg");
      expect(svg?.getAttribute("data-testid"), `Prep ${st} icon`).toBe(iconTestId);
      expect(svg?.closest('[aria-hidden="true"]')).toBeTruthy();
    }
    const unk = container.querySelector('[data-row="unknown"] [data-status-tone]') as HTMLElement;
    expect(unk.getAttribute("data-status-tone")).toBe("neutral-outline");
    expect(getComputedStyle(unk).whiteSpace).toBe("normal");
    expect(unk.textContent).toBe("MysteryPrepState");
    expect(unk.querySelector("svg")?.getAttribute("data-testid")).toBe("HelpOutlineOutlinedIcon");
  });

  it("PilotStatusBadge keeps data-pilot-status-* attributes, known tones/shapes/words, Closed neutral ended, and unknown title + question mark", () => {
    const { container } = renderLight(
      <div>
        <div data-row="Approved"><PilotStatusBadge status="Approved" kind="sample" /></div>
        <div data-row="Voided"><PilotStatusBadge status="Voided" kind="sample" /></div>
        <div data-row="Closed"><PilotStatusBadge status="Closed" kind="section" /></div>
        <div data-row="Unknown"><PilotStatusBadge status="WeirdServerStatus" kind="sample" /></div>
      </div>
    );
    const approved = container.querySelector('[data-row="Approved"] [data-pilot-status-kind]') as HTMLElement;
    expect(approved.getAttribute("data-pilot-status-kind")).toBe("known");
    expect(approved.getAttribute("data-pilot-status-tone")).toBe("notDetected");
    expect(approved.textContent).toBe("Approved");
    expect(approved.querySelector("svg")?.getAttribute("data-status-shape")).toBe("done");

    const voided = container.querySelector('[data-row="Voided"] [data-pilot-status-kind]') as HTMLElement;
    expect(voided.getAttribute("data-pilot-status-tone")).toBe("detected");
    expect(voided.textContent).toBe("Voided");
    expect(voided.querySelector("svg")?.getAttribute("data-status-shape")).toBe("ended");

    const closed = container.querySelector('[data-row="Closed"] [data-pilot-status-kind]') as HTMLElement;
    expect(closed.getAttribute("data-pilot-status-kind")).toBe("known");
    expect(closed.getAttribute("data-pilot-status-tone")).toBe("pending");
    expect(closed.textContent).toBe("Closed");
    expect(closed.querySelector("svg")?.getAttribute("data-status-shape")).toBe("ended");

    const unknown = container.querySelector('[data-row="Unknown"] [data-pilot-status-kind]') as HTMLElement;
    expect(unknown.getAttribute("data-pilot-status-kind")).toBe("unknown");
    expect(unknown.getAttribute("data-status-tone")).toBe("neutral-outline");
    expect(getComputedStyle(unknown).whiteSpace).toBe("normal");
    expect(unknown.textContent).toBe("WeirdServerStatus");
    expect(unknown.getAttribute("title")).toBeTruthy();
    expect(unknown.querySelector("svg")?.getAttribute("data-testid")).toBe("HelpOutlineOutlinedIcon");
  });

  it("SampleRegisterTable OverallSampleStatusBadge keeps local tones, words, shapes, and unknown wrapping outline", () => {
    const expected: Array<[string, StatusTone, StatusShape, string]> = [
      ["Received", "pending", "waiting", "Received"],
      ["InTesting", "info", "info", "Under Testing"],
      ["UnderReview", "action", "waiting", "Pending Review"],
      ["UnderApproval", "action", "waiting", "Pending Approval"],
      ["PendingReview", "action", "waiting", "Pending Review"],
      ["Approved", "notDetected", "done", "Approved"],
      ["Rejected", "detected", "failed", "Rejected"],
      ["RetestRequested", "pending", "ended", "Cancelled / Voided"],
      ["Cancelled", "pending", "ended", "Cancelled / Voided"],
      ["Voided", "pending", "ended", "Cancelled / Voided"]
    ];
    localStorage.setItem("microlims.table.samples.receiving", JSON.stringify({ columns: ["item", "sampleStatus"] }));
    renderLight(
      <AuthProvider>
        <SampleRegisterTable
          samples={[
            ...expected.map(([st], i) => makeSample(i + 1, st)),
            makeSample(99, "UnknownRegisterState")
          ]}
          tableKey="samples.receiving"
          onTestClick={vi.fn()}
          onViewSummary={vi.fn()}
          onViewReport={vi.fn()}
          onViewAuditHistory={vi.fn()}
          onPrepareSample={vi.fn()}
        />
      </AuthProvider>
    );
    for (const [st, tone, shape, word] of expected) {
      const row = screen.getByText(`Sample ${expected.findIndex(([s]) => s === st) + 1}`).closest("tr") as HTMLElement;
      const pill = row.querySelector("[data-status-tone]") as HTMLElement;
      expect(pill.getAttribute("data-status-tone"), `SampleRegister ${st} tone`).toBe(tone);
      expect(pill.textContent, `SampleRegister ${st} word`).toBe(word);
      expect(pill.querySelector("svg")?.getAttribute("data-status-shape"), `SampleRegister ${st} shape`).toBe(shape);
    }
    const unknownRow = screen.getByText("Sample 99").closest("tr") as HTMLElement;
    const unknownPill = unknownRow.querySelector("[data-status-tone]") as HTMLElement;
    expect(unknownPill.getAttribute("data-status-tone")).toBe("neutral-outline");
    expect(unknownPill.textContent).toBe("UnknownRegisterState");
    expect(getComputedStyle(unknownPill).whiteSpace).toBe("normal");
    expect(unknownPill.querySelector("svg")?.getAttribute("data-testid")).toBe("HelpOutlineOutlinedIcon");
  });

  it("TechnicalReviewDialog keeps finding tones, words, shapes, and unknown branch", async () => {
    const task: DocumentReviewTaskDto = {
      id: 1,
      documentMasterId: 5,
      microLimsDocumentId: "DOC-001",
      documentRevisionId: 10,
      companyDocumentCode: "SOP-001",
      documentTitle: "Test SOP",
      revisionNumber: "01",
      revisionStatus: "InReview",
      assignedReviewerUserId: 2,
      assignedReviewerUsername: "reviewer",
      assignedReviewerFullName: "Reviewer",
      assignedByUserId: 1,
      assignedByUsername: "author",
      status: "InProgress",
      dueDate: null,
      submissionNotes: null,
      reviewNotes: null,
      assignedAt: "2026-10-01T10:00:00Z",
      totalFindingsCount: 5,
      openMandatoryFindingsCount: 1,
      findings: [
        { id: 1, documentReviewTaskId: 1, pageNumber: 1, sectionNumber: "1", commentText: "Finding Open", isMandatory: false, status: "Open", createdByUserId: 2, createdByUsername: "reviewer", createdByFullName: "Reviewer", createdAt: "2026-10-01T10:00:00Z", authorResponse: null, authorResponseAt: null, authorResponseUsername: null, reviewerVerificationNotes: null, reviewerVerifiedAt: null, reviewerVerifiedUsername: null },
        { id: 2, documentReviewTaskId: 1, pageNumber: 1, sectionNumber: "2", commentText: "Finding Responded", isMandatory: false, status: "AuthorResponded", createdByUserId: 2, createdByUsername: "reviewer", createdByFullName: "Reviewer", createdAt: "2026-10-01T10:00:00Z", authorResponse: "Fixed", authorResponseAt: "2026-10-02T10:00:00Z", authorResponseUsername: "author", reviewerVerificationNotes: null, reviewerVerifiedAt: null, reviewerVerifiedUsername: null },
        { id: 3, documentReviewTaskId: 1, pageNumber: 1, sectionNumber: "3", commentText: "Finding Verified", isMandatory: false, status: "ReviewerVerified", createdByUserId: 2, createdByUsername: "reviewer", createdByFullName: "Reviewer", createdAt: "2026-10-01T10:00:00Z", authorResponse: "Fixed", authorResponseAt: "2026-10-02T10:00:00Z", authorResponseUsername: "author", reviewerVerificationNotes: "Ok", reviewerVerifiedAt: "2026-10-03T10:00:00Z", reviewerVerifiedUsername: "reviewer" },
        { id: 4, documentReviewTaskId: 1, pageNumber: 1, sectionNumber: "4", commentText: "Finding Resolved", isMandatory: false, status: "Resolved", createdByUserId: 2, createdByUsername: "reviewer", createdByFullName: "Reviewer", createdAt: "2026-10-01T10:00:00Z", authorResponse: "Fixed", authorResponseAt: "2026-10-02T10:00:00Z", authorResponseUsername: "author", reviewerVerificationNotes: "Ok", reviewerVerifiedAt: "2026-10-03T10:00:00Z", reviewerVerifiedUsername: "reviewer", resolvedAt: "2026-10-04T10:00:00Z", resolvedByUsername: "reviewer" },
        { id: 5, documentReviewTaskId: 1, pageNumber: 1, sectionNumber: "5", commentText: "Finding Unknown", isMandatory: false, status: "FutureFindingState" as DocumentReviewTaskDto["findings"][number]["status"], createdByUserId: 2, createdByUsername: "reviewer", createdByFullName: "Reviewer", createdAt: "2026-10-01T10:00:00Z", authorResponse: null, authorResponseAt: null, authorResponseUsername: null, reviewerVerificationNotes: null, reviewerVerifiedAt: null, reviewerVerifiedUsername: null }
      ]
    };

    vi.mocked(documentReviewService.getReviewTaskById).mockResolvedValue(task);
    renderLight(
      <AuthProvider>
        <TechnicalReviewDialog
          taskId={1}
          code="SOP-001"
          documentTitle="Test SOP"
          revision={null}
          effective={null}
          currentUserId={99}
          onClose={vi.fn()}
          onTaskUpdated={vi.fn()}
        />
      </AuthProvider>
    );
    await screen.findByText("Finding Open");

    const expected: Array<[string, StatusTone, StatusShape, string]> = [
      ["Open", "detected", "attention", "Open"],
      ["AuthorResponded", "inconclusive", "info", "Author Responded"],
      ["ReviewerVerified", "info", "info", "Verified"],
      ["Resolved", "notDetected", "done", "Resolved"]
    ];
    for (const [status, tone, shape, word] of expected) {
      const findingText = status === "Open" ? "Finding Open" : status === "AuthorResponded" ? "Finding Responded" : status === "ReviewerVerified" ? "Finding Verified" : "Finding Resolved";
      const card = screen.getByText(findingText).closest("li") as HTMLElement;
      const pill = card.querySelector("[data-status-tone]") as HTMLElement;
      expect(pill.getAttribute("data-status-tone"), `ReviewFinding ${status} tone`).toBe(tone);
      expect(pill.textContent, `ReviewFinding ${status} word`).toBe(word);
      expect(pill.querySelector("svg")?.getAttribute("data-status-shape"), `ReviewFinding ${status} shape`).toBe(shape);
    }
    const unknownCard = screen.getByText("Finding Unknown").closest("li") as HTMLElement;
    const unknownPill = unknownCard.querySelector("[data-status-tone]") as HTMLElement;
    expect(unknownPill.getAttribute("data-status-tone")).toBe("neutral-outline");
    expect(unknownPill.textContent).toBe("FutureFindingState");
    expect(unknownPill.querySelector("svg")?.getAttribute("data-testid")).toBe("HelpOutlineOutlinedIcon");
  });

  it("NotApplicableTestsSection getStatusChip keeps local tones, words, and domain shapes", async () => {
    vi.mocked(NotApplicableTestService.listForItem).mockResolvedValue([
      { id: 1, itemId: 1, grade: null, testCode: "T1", testDisplayName: "Test Draft", justification: "J", criticality: "Low", immediateAction: "A", longTermAction: "B", reference: null, status: "Draft", headSignatureId: null, finalSignatureId: null, createdByUserId: 1, createdAt: "2026-10-01T10:00:00Z", headSignedBy: null, headSignedAt: null, finalSignedBy: null, finalSignedAt: null },
      { id: 2, itemId: 1, grade: null, testCode: "T2", testDisplayName: "Test Head", justification: "J", criticality: "Low", immediateAction: "A", longTermAction: "B", reference: null, status: "HeadApproved", headSignatureId: 1, finalSignatureId: null, createdByUserId: 1, createdAt: "2026-10-01T10:00:00Z", headSignedBy: "H", headSignedAt: "2026-10-01T11:00:00Z", finalSignedBy: null, finalSignedAt: null },
      { id: 3, itemId: 1, grade: null, testCode: "T3", testDisplayName: "Test Approved", justification: "J", criticality: "Low", immediateAction: "A", longTermAction: "B", reference: null, status: "Approved", headSignatureId: 1, finalSignatureId: 2, createdByUserId: 1, createdAt: "2026-10-01T10:00:00Z", headSignedBy: "H", headSignedAt: "2026-10-01T11:00:00Z", finalSignedBy: "Q", finalSignedAt: "2026-10-01T12:00:00Z" },
      { id: 4, itemId: 1, grade: null, testCode: "T4", testDisplayName: "Test Withdrawn", justification: "J", criticality: "Low", immediateAction: "A", longTermAction: "B", reference: null, status: "Withdrawn", headSignatureId: null, finalSignatureId: null, createdByUserId: 1, createdAt: "2026-10-01T10:00:00Z", headSignedBy: null, headSignedAt: null, finalSignedBy: null, finalSignedAt: null }
    ]);

    renderLight(
      <AuthProvider>
        <NotApplicableTestsSection itemId={1} assignedTests={[]} grades={[]} />
      </AuthProvider>
    );

    await screen.findByText("Test Draft");
    const expected: Array<[string, StatusTone, StatusShape, string]> = [
      ["Test Draft", "info", "waiting", "Draft"],
      ["Test Head", "inconclusive", "waiting", "Head Approved"],
      ["Test Approved", "notDetected", "done", "Approved"],
      ["Test Withdrawn", "pending", "ended", "Withdrawn"]
    ];
    for (const [name, tone, shape, word] of expected) {
      const row = screen.getByText(name).closest("tr") as HTMLElement;
      const pill = row.querySelector("[data-status-tone]") as HTMLElement;
      expect(pill.getAttribute("data-status-tone"), `NotApplicable ${name} tone`).toBe(tone);
      expect(pill.textContent, `NotApplicable ${name} word`).toBe(word);
      expect(pill.querySelector("svg")?.getAttribute("data-status-shape"), `NotApplicable ${name} shape`).toBe(shape);
    }
  });
});

describe("Light and dark contrast of StatusBadge icon and text", () => {
  it.each(["light", "dark"] as const)("meets WCAG 2.2 AA contrast for every tone and unknown outline in %s mode", (mode) => {
    const theme = getTheme(mode);
    const paper = parseColor(theme.palette.background.paper);

    for (const [tone, tokens] of Object.entries(theme.custom.status)) {
      const bg = composite(parseColor(tokens.bg), paper);
      const fg = composite(parseColor(tokens.text), bg);
      const ratio = contrastRatio(fg, bg);
      expect(ratio, `${mode} ${tone} text/icon ratio`).toBeGreaterThanOrEqual(4.5);
    }

    const outlineFg = composite(parseColor(theme.palette.text.secondary), paper);
    const outlineRatio = contrastRatio(outlineFg, paper);
    expect(outlineRatio, `${mode} neutral-outline text/icon ratio`).toBeGreaterThanOrEqual(4.5);

    const { container } = render(
      <ThemeProvider theme={theme}>
        <MemoryRouter>
          <StatusBadge status="Approved" />
        </MemoryRouter>
      </ThemeProvider>
    );
    const pill = container.querySelector("[data-status-tone='notDetected']") as HTMLElement;
    const svg = pill.querySelector("svg") as SVGElement;
    expect(getComputedStyle(pill).color).toBe(
      `rgb(${parseColor(theme.custom.status.notDetected.text).r}, ${parseColor(theme.custom.status.notDetected.text).g}, ${parseColor(theme.custom.status.notDetected.text).b})`
    );
    expect(getComputedStyle(svg).color).toBe(getComputedStyle(pill).color);
  });
});
