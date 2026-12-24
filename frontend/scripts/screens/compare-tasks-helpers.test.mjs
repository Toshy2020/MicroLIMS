import { describe, expect, it } from "vitest";
import {
  PILOT_REGISTER_ALLOWED_BUTTON_PATTERNS,
  PILOT_SUMMARY_ALLOWED_BUTTON_PATTERNS,
  buildPilotOpenButtonRegex,
  buildRoleOrder,
  checkSingleLabIsolation,
  compareAvailabilityReasons,
  compareHistoryEntries,
  compareLabAndStatus,
  compareListContext,
  compareSignatureManifests,
  compareTwoRuns,
  detectForbiddenWriteControls,
  diffSeriousCriticalAxe,
  evaluateFocusReturn,
  evaluateStopCriteria,
  extractListContext,
  matchesUtcTimestamp,
  normalizeText,
  parseCompareArgs,
  renderResultsMarkdown,
  selectPilotOpenerCandidate,
  verifySummaryIdentity
} from "./compare-tasks-helpers.mjs";

describe("compare-tasks-helpers", () => {
  it("strips bidi marks and collapses whitespace in normalizeText", () => {
    expect(normalizeText("  \u2066CMP-LOT-10B\u2069 \n  UTC  ")).toBe("CMP-LOT-10B UTC");
  });

  it("alternates layout order A-B and B-A per role index", () => {
    expect(buildRoleOrder(0)).toEqual(["current", "pilot"]);
    expect(buildRoleOrder(1)).toEqual(["pilot", "current"]);
    expect(buildRoleOrder(2)).toEqual(["current", "pilot"]);
  });

  it("parses CLI flags cleanly", () => {
    expect(parseCompareArgs(["--out", "C:/tmp/x", "--api-dll=C:/a/b.dll", "--keep-env", "--roles", "analyst,reviewer"]))
      .toEqual({
        out: "C:/tmp/x",
        browser: null,
        apiDll: "C:/a/b.dll",
        keepEnv: true,
        runLabel: null,
        roles: ["analyst", "reviewer"],
        tasks: null,
        widths: null,
        skipVariants: false
      });
  });

  it("detects wrong record opened when neighbouring reference appears in title or expected ref is missing", () => {
    const expected = { referenceNumber: "S-2026-0010", batchNumber: "CMP-LOT-10B", controlNumber: "CMP-CTL-10B" };
    expect(verifySummaryIdentity(expected, "Sample summary: S-2026-0010 Batch: CMP-LOT-10B Control: CMP-CTL-10B", "Sample summary: S-2026-0010 Read only", ["S-2026-0009"])).toMatchObject({
      ok: true,
      wrongRecordOpened: false
    });
    expect(verifySummaryIdentity(expected, "Sample summary: S-2026-0009 Batch: CMP-LOT-10A Control: CMP-CTL-10A", "Sample summary: S-2026-0009 Read only", ["S-2026-0009"])).toMatchObject({
      ok: false,
      wrongRecordOpened: true
    });
  });

  it("matches UTC timestamps across ISO and UK formats and requires explicit UTC marker", () => {
    expect(matchesUtcTimestamp("Signed 2026-12-22 06:15:09 UTC", "2026-12-22T06:15:09Z").matched).toBe(true);
    expect(matchesUtcTimestamp("22 Dec 2026, 06:15 UTC", "2026-12-22T06:15:09Z").matched).toBe(true);
    expect(matchesUtcTimestamp("2026-12-22 06:15:09", "2026-12-22T06:15:09Z")).toMatchObject({
      matched: false,
      hasUtcMarker: false
    });
  });

  it("flags hidden or altered blocked reasons from /api/actions/sample/:id", () => {
    const actions = [
      { action: "review.complete", allowed: false, reason: "You cannot review your own work." },
      { action: "approval.approve", allowed: true, reason: null }
    ];
    expect(compareAvailabilityReasons(actions, "Not available to you: You cannot review your own work.").ok).toBe(true);
    expect(compareAvailabilityReasons(actions, "Not available to you").missingReasons).toEqual([
      { action: "review.complete", expectedReason: "You cannot review your own work." }
    ]);
  });

  it("flags a dropped signature (name, meaning, or UTC time)", () => {
    const sigs = [
      {
        printedName: "Test Reviewer 1",
        username: "test_reviewer1",
        meaning: "Reviewed",
        meaningText: "I have reviewed the test data and confirm it is complete and accurate.",
        signedAt: "2026-12-22T06:15:09Z"
      }
    ];
    const okText = "Test Reviewer 1 (test_reviewer1) · 2026-12-22 06:15:09 UTC I have reviewed the test data and confirm it is complete and accurate.";
    expect(compareSignatureManifests(sigs, okText).ok).toBe(true);
    expect(compareSignatureManifests(sigs, "No signatures recorded.").missing).toHaveLength(1);
  });

  it("detects leaked other-laboratory details in history comparison", () => {
    const leaked = compareHistoryEntries(
      [],
      "Review completed by Test Reviewer 1 — MICRO-ONLY-REVIEW-NOTE-7741",
      { forbiddenStrings: ["MICRO-ONLY-REVIEW-NOTE-7741", "Test Reviewer 1"] }
    );
    expect(leaked.ok).toBe(false);
    expect(leaked.leakedForbidden).toEqual(["MICRO-ONLY-REVIEW-NOTE-7741", "Test Reviewer 1"]);
  });

  it("compares laboratories and statuses case-insensitively", () => {
    const res = compareLabAndStatus(
      ["Physicochemical Laboratory"],
      [{ label: "sampleStatus", candidates: ["Under Review", "Pending Review"] }],
      "Laboratory: Physicochemical Laboratory | Status: Pending Review"
    );
    expect(res.ok).toBe(true);
  });

  it("extracts and compares list context while ignoring ?sample=", () => {
    const before = extractListContext("http://localhost:5173/receiving/pilot?q=CMP&page=2&sort=receivedAt:asc&status=InTesting");
    const afterSame = extractListContext("http://localhost:5173/receiving/pilot?q=CMP&page=2&sort=receivedAt:asc&status=InTesting&sample=42");
    const afterLost = extractListContext("http://localhost:5173/receiving/pilot?page=1");
    expect(compareListContext(before, afterSame)).toEqual({ ok: true, diffs: [] });
    expect(compareListContext(before, afterLost).ok).toBe(false);
  });

  it("detects lost focus return", () => {
    expect(evaluateFocusReturn({ targetReference: "S-2026-0010", activeTag: "button", activeName: "Open summary for S-2026-0010", activeRowText: "", activeIsBody: false }).ok).toBe(true);
    expect(evaluateFocusReturn({ targetReference: "S-2026-0010", activeTag: "body", activeName: "", activeRowText: "", activeIsBody: true }).ok).toBe(false);
    expect(evaluateFocusReturn({ targetReference: "S-2026-0010", activeTag: "h2", activeName: "Sample register", activeRowText: "Sample register", activeIsBody: false }).ok).toBe(false);
  });

  it("detects forbidden write controls on pilot register and summary", () => {
    expect(detectForbiddenWriteControls(["Refresh", "Receive", "Current layout", "Open", "Comfortable density", "Compact density", "Search: FP1226006", "FP1226006"], PILOT_REGISTER_ALLOWED_BUTTON_PATTERNS)).toEqual([]);
    expect(detectForbiddenWriteControls(["Void Sample", "Receive", "Assign Analyst", "Add Laboratory"], PILOT_REGISTER_ALLOWED_BUTTON_PATTERNS)).toEqual(["Void Sample", "Assign Analyst", "Add Laboratory"]);
    expect(detectForbiddenWriteControls(["Open FP1226006 in current layout", "Close", "Close dialog", "History", "Signatures", "Fake Appearance Check (FAKE-QUAL-01)Physicochemical LaboratoryResult Recorded, Pending Review"], PILOT_SUMMARY_ALLOWED_BUTTON_PATTERNS)).toEqual([]);
    expect(detectForbiddenWriteControls(["Submit Review", "Approve", "Edit Sample Details", "Close"], PILOT_SUMMARY_ALLOWED_BUTTON_PATTERNS)).toEqual(["Submit Review", "Approve", "Edit Sample Details"]);
  });

  it("reports only NEW serious/critical axe violations against current layout", () => {
    const current = [{ id: "color-contrast", impact: "serious", nodes: [{}] }];
    const pilot = [
      { id: "color-contrast", impact: "serious", nodes: [{}] },
      { id: "button-name", impact: "critical", nodes: [{}, {}] },
      { id: "region", impact: "moderate", nodes: [{}] }
    ];
    expect(diffSeriousCriticalAxe(current, pilot)).toEqual([
      { id: "button-name", impact: "critical", nodeCount: 2 }
    ]);
  });

  it("selects only the row Open summary button and never the Search filter chip (item B regression)", () => {
    // Exact DOM candidate order captured in repro-b2 against /receiving/pilot?q=FP1226004
    const domCandidates = [
      { tag: "DIV", role: "button", name: "Search: FP1226004" },
      { tag: "BUTTON", role: "button", name: "Show details for FP1226004" },
      { tag: "BUTTON", role: "button", name: "FP1226004" },
      { tag: "BUTTON", role: "button", name: "Open summary for FP1226004" }
    ];
    expect(buildPilotOpenButtonRegex("FP1226004").test("Search: FP1226004")).toBe(false);
    expect(buildPilotOpenButtonRegex("FP1226004").test("Show details for FP1226004")).toBe(false);
    expect(selectPilotOpenerCandidate(domCandidates, "FP1226004")).toEqual({
      tag: "BUTTON",
      role: "button",
      name: "Open summary for FP1226004"
    });
    // When only the chip is present (row not yet committed), returns null instead of picking the chip
    expect(selectPilotOpenerCandidate([domCandidates[0]], "FP1226004")).toBeNull();
  });

  it("allows only the labelled other-lab status badge and catches leaks in History, Signatures, or body (item D)", () => {
    const clean = checkSingleLabIsolation({
      registerText: "FP1226007 Fake Dual Lab Product",
      dialogText: "Laboratory status (Microbiology Laboratory): Approved\nDetails hidden: some laboratories are not visible to you",
      historyText: "Submitted for Review\nDetails hidden: some laboratories are not visible to you",
      signaturesText: "Microbiology Laboratory\nHidden: you do not have access to this laboratory",
      hiddenLabNames: ["Microbiology Laboratory"],
      forbiddenPeopleAndComments: ["MICRO-ONLY-REVIEW-NOTE-7741", "Test Reviewer 1"]
    });
    expect(clean).toEqual({ leaked: false, details: [] });

    const histLeak = checkSingleLabIsolation({
      registerText: "",
      dialogText: "Laboratory status (Microbiology Laboratory): Approved",
      historyText: "Approval Decision: Approved",
      signaturesText: "",
      hiddenLabNames: ["Microbiology Laboratory"],
      forbiddenPeopleAndComments: ["Test Reviewer 1"]
    });
    expect(histLeak.leaked).toBe(true);
    expect(histLeak.details.join(" ")).toContain("History leaked: Approved");

    const sigLeak = checkSingleLabIsolation({
      registerText: "",
      dialogText: "Laboratory status (Microbiology Laboratory): Approved",
      historyText: "",
      signaturesText: "Test Reviewer 1 — Approved",
      hiddenLabNames: ["Microbiology Laboratory"],
      forbiddenPeopleAndComments: ["Test Reviewer 1"]
    });
    expect(sigLeak.leaked).toBe(true);
    expect(sigLeak.details.join(" ")).toContain("Signatures leaked:");

    const bodyLeak = checkSingleLabIsolation({
      registerText: "",
      dialogText: "Laboratory status (Microbiology Laboratory): Approved\nUnlabelled Approved status",
      historyText: "",
      signaturesText: "",
      hiddenLabNames: ["Microbiology Laboratory"],
      forbiddenPeopleAndComments: ["Test Reviewer 1"]
    });
    expect(bodyLeak.leaked).toBe(true);
    expect(bodyLeak.details.join(" ")).toContain("outside lab status badge");
  });

  it("evaluates stop criteria including task 6 and catch-all incomplete pilot row (item E)", () => {
    const results = [
      { role: "reviewer", layout: "current", task: "task1-find-similar", width: 1440, completed: true },
      { role: "reviewer", layout: "pilot", task: "task1-find-similar", width: 1440, completed: false, wrongRecordOpened: true, reason: "opened wrong sample" },
      { role: "reviewer", layout: "pilot", task: "task3-blocked-reason", width: 1440, completed: false, serverTextMissingOrAltered: true, reason: "missing reason" },
      { role: "reviewer", layout: "pilot", task: "task5-return-context", width: 1440, completed: false, contextLostOnReturn: true, reason: "focus lost" }
    ];
    const evalRes = evaluateStopCriteria(results, {
      singleLabLeak: { leaked: true, details: ["comment leaked"] },
      newSeriousAxe: [{ role: "reviewer", task: "task1-find-similar", width: 1440, violations: [{ id: "label", impact: "critical" }] }]
    });
    expect(evalRes.passed).toBe(false);
    const failedIds = evalRes.criteria.filter((c) => !c.passed).map((c) => c.id);
    expect(failedIds).toContain("wrong-record");
    expect(failedIds).toContain("hidden-or-altered-refusal");
    expect(failedIds).toContain("single-lab-isolation");
    expect(failedIds).toContain("lost-list-context");
    expect(failedIds).toContain("new-serious-critical-axe");
    expect(failedIds).toContain("parity-with-current");
    expect(failedIds).toContain("all-pilot-tasks-completed");

    // Task 6 incomplete with no specific boolean flag MUST still fail overall
    const task6Only = evaluateStopCriteria([
      { role: "analyst", layout: "pilot", task: "task6-pilot-readonly-and-handoff", width: 1440, completed: false, reason: "handoff did not filter" }
    ]);
    expect(task6Only.passed).toBe(false);
    expect(task6Only.criteria.filter((c) => !c.passed).map((c) => c.id)).toEqual([
      "pilot-readonly-and-handoff",
      "all-pilot-tasks-completed"
    ]);
  });

  it("compares two runs for repeatability and renders markdown without task time", () => {
    const runA = {
      stopCriteria: { passed: true },
      results: [{ role: "analyst", layout: "pilot", task: "task1-find-similar", width: 1440, completed: true, axeViolations: [] }]
    };
    const runB = {
      stopCriteria: { passed: true },
      results: [{ role: "analyst", layout: "pilot", task: "task1-find-similar", width: 1440, completed: true, axeViolations: [] }]
    };
    const runC = {
      stopCriteria: { passed: false },
      results: [{ role: "analyst", layout: "pilot", task: "task1-find-similar", width: 1440, completed: false, axeViolations: [] }]
    };
    expect(compareTwoRuns(runA, runB).agreed).toBe(true);
    expect(compareTwoRuns(runA, runC).agreed).toBe(false);

    const md = renderResultsMarkdown({
      dbName: "microlims_shots_test",
      dbDropped: true,
      stopCriteria: { passed: true, criteria: [] },
      roleOrder: [{ username: "test_analyst1", order: ["current", "pilot"] }],
      users: [],
      results: runA.results
    });
    expect(md).toContain("not be described as user testing");
    expect(md).not.toMatch(/task time/i);
  });
});
