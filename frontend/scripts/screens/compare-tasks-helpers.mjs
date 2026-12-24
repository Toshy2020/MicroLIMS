import os from "node:os";
import path from "node:path";

export const DEFAULT_COMPARE_OUT_DIR = path.join(os.tmpdir(), "microlims-shots", "w5p-compare");

export const SERIOUS_OR_CRITICAL = new Set(["serious", "critical"]);

export const PILOT_REGISTER_ALLOWED_BUTTON_PATTERNS = [
  /^current layout$/i,
  /^refresh$/i,
  /^receive$/i,
  /^reset$/i,
  /^views$/i,
  /^columns$/i,
  /^compact( density)?$/i,
  /^comfortable( density)?$/i,
  /^search:\s*/i,
  /^status:\s*/i,
  /^lab:\s*/i,
  /^open$/i,
  /^open summary for /i,
  /^show details for /i,
  /^hide details for /i,
  /^details$/i,
  /^sample \/ item$/i,
  /^received \(utc\)$/i,
  /^batch \/ control no\.$/i,
  /^laboratories \(visible to you\)$/i,
  /^status \(laboratories you can see\)$/i,
  /^due \(utc\)$/i,
  /^go to (first|previous|next|last) page$/i,
  /^(first|previous|next|last) page$/i,
  /^clear$/i,
  /^delete$/i,
  /^close$/i,
  /^retry$/i,
  /^dismiss$/i,
  /^[a-z]{2,4}\d{5,}$/i,
  /^s-?\d+$/i,
  /^fp-/i,
  /^rm-/i,
  /^pm-/i,
  /^sm-/i,
  /^smp-/i,
  /^rt-/i
];

export const PILOT_SUMMARY_ALLOWED_BUTTON_PATTERNS = [
  /^open .+ in current layout$/i,
  /^current layout$/i,
  /^close( dialog)?$/i,
  /^what you can do$/i,
  /^history$/i,
  /^signatures$/i,
  /^retry$/i,
  /^reload$/i,
  /^show /i,
  /^hide /i,
  /^expand /i,
  /^collapse /i,
  // Read-only test order accordion headers inside TestResultsSection
  /^(?!.*\b(submit|approve|reject|void|edit|assign|return|record result|prepare|sign|close testing|open investigation)\b).*\([A-Z0-9-]+\).*(Result Recorded|Pending|Approved|Rejected|In Progress|Waiting)/i
];

export function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Anchored accessible-name regex for the pilot row's dedicated summary opener button.
 * Intentionally excludes the deletable filter chip ("Search: <ref>") and expand button ("Show details for <ref>").
 * @param {string} referenceNumber
 */
export function buildPilotOpenButtonRegex(referenceNumber) {
  const esc = escapeRegex(referenceNumber);
  return new RegExp(`^(Open summary for ${esc}|فتح ملخص ${esc})$`, "i");
}

/**
 * Picks only the pilot row's summary opener button from a list of DOM button candidates.
 * Returns null if not yet mounted rather than falling back to a filter chip or unrelated control.
 * @param {Array<{ tag?: string, role?: string | null, name?: string | null }>} candidates
 * @param {string} referenceNumber
 */
export function selectPilotOpenerCandidate(candidates, referenceNumber) {
  const re = buildPilotOpenButtonRegex(referenceNumber);
  for (const c of candidates ?? []) {
    const name = normalizeText(c?.name);
    if (re.test(name)) {
      return c;
    }
  }
  return null;
}

/**
 * Checks single-laboratory isolation:
 * - Register text may not contain hidden lab comments or reviewer/approver names.
 * - History and Signatures sections may not contain hidden lab comments, reviewer/approver names, OR decision words (including "Approved").
 * - Dialog text outside the exact labelled laboratory status badge (e.g. "Laboratory status (Microbiology Laboratory): Approved")
 *   may not contain hidden lab comments, reviewer/approver names, OR "Approved".
 */
export function checkSingleLabIsolation({
  registerText = "",
  dialogText = "",
  historyText = "",
  signaturesText = "",
  hiddenLabNames = ["Microbiology Laboratory"],
  forbiddenPeopleAndComments = [],
  forbiddenDecisions = ["Approved", "Rejected", "Approve", "Reject", "Retest Requested", "New Sample Requested", "Reviewed"]
}) {
  const details = [];
  const checkForbidden = (scope, text, terms) => {
    const norm = normalizeText(text).toLowerCase();
    const hits = [];
    for (const raw of terms) {
      const clean = normalizeText(raw);
      if (clean && norm.includes(clean.toLowerCase())) {
        hits.push(clean);
      }
    }
    if (hits.length > 0) {
      details.push(`${scope} leaked: ${[...new Set(hits)].join(", ")}`);
    }
  };

  checkForbidden("Register", registerText, forbiddenPeopleAndComments);
  checkForbidden("History", historyText, [...forbiddenPeopleAndComments, ...forbiddenDecisions]);
  checkForbidden("Signatures", signaturesText, [...forbiddenPeopleAndComments, ...forbiddenDecisions]);

  // Strip ONLY the exact labelled laboratory status badge(s) allowed by design.
  let dialogWithoutAllowedBadges = normalizeText(dialogText);
  for (const lab of hiddenLabNames) {
    const badgeRe = new RegExp(`Laboratory status \\(${escapeRegex(lab)}\\):\\s*(Approved|Rejected|Under Review|Under Approval|In Testing|Retest Requested|Voided|Cancelled|Closed)`, "gi");
    dialogWithoutAllowedBadges = dialogWithoutAllowedBadges.replace(badgeRe, "");
  }
  checkForbidden("Pilot summary (outside lab status badge)", dialogWithoutAllowedBadges, [...forbiddenPeopleAndComments, "Approved"]);

  return {
    leaked: details.length > 0,
    details
  };
}

/**
 * Normalizes whitespace and invisible bidi control characters for robust text comparison.
 * @param {string | null | undefined} value
 * @returns {string}
 */
export function normalizeText(value) {
  return String(value ?? "")
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Parses CLI flags for compare-tasks.mjs.
 * @param {string[]} argv
 */
export function parseCompareArgs(argv = []) {
  const result = {
    out: DEFAULT_COMPARE_OUT_DIR,
    browser: null,
    apiDll: null,
    keepEnv: false,
    runLabel: null,
    roles: null,
    tasks: null,
    widths: null,
    skipVariants: false
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    if (arg === "--keep-env" || arg === "--keepEnv") {
      result.keepEnv = true;
      continue;
    }
    if (arg === "--skip-variants" || arg === "--skipVariants") {
      result.skipVariants = true;
      continue;
    }
    const eq = arg.indexOf("=");
    const key = eq >= 0 ? arg.slice(2, eq) : arg.slice(2);
    const val = eq >= 0 ? arg.slice(eq + 1) : argv[i + 1];
    if (eq < 0 && val !== undefined && !val.startsWith("--")) i++;
    if (key === "out") result.out = val;
    else if (key === "browser") result.browser = val;
    else if (key === "api-dll" || key === "apiDll") result.apiDll = val;
    else if (key === "run-label" || key === "runLabel") result.runLabel = val;
    else if (key === "roles") {
      result.roles = String(val || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (key === "tasks") {
      result.tasks = String(val || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (key === "widths") {
      result.widths = String(val || "")
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n) && n > 0);
    }
  }
  return result;
}

/**
 * Alternates layout order per role index: 0 -> A-B (current, pilot), 1 -> B-A (pilot, current).
 * @param {number} roleIndex
 * @returns {Array<"current" | "pilot">}
 */
export function buildRoleOrder(roleIndex) {
  return roleIndex % 2 === 0 ? ["current", "pilot"] : ["pilot", "current"];
}

/**
 * Extracts UTC date/time tokens from an ISO timestamp so manifestation checks accept
 * either "YYYY-MM-DD HH:mm" or "DD/MM/YYYY HH:mm" or "DD MMM YYYY HH:mm" with explicit UTC/Z.
 * @param {string | null | undefined} iso
 */
export function utcTokensForIso(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const pad = (n) => String(n).padStart(2, "0");
  const yyyy = String(d.getUTCFullYear());
  const mm = pad(d.getUTCMonth() + 1);
  const dd = pad(d.getUTCDate());
  const hh = pad(d.getUTCHours());
  const min = pad(d.getUTCMinutes());
  const monthsShort = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const mon = monthsShort[d.getUTCMonth()];
  return {
    yyyy,
    mm,
    dd,
    hh,
    min,
    timeHm: `${hh}:${min}`,
    dateCandidates: [
      `${yyyy}-${mm}-${dd}`,
      `${dd}/${mm}/${yyyy}`,
      `${d.getUTCDate()}/${d.getUTCMonth() + 1}/${yyyy}`,
      `${dd} ${mon} ${yyyy}`,
      `${d.getUTCDate()} ${mon} ${yyyy}`,
      `${mon} ${d.getUTCDate()}, ${yyyy}`,
      `${mon} ${dd}, ${yyyy}`
    ]
  };
}

/**
 * Checks whether a normalized text blob contains a UTC timestamp matching `iso`.
 * @param {string} shownNorm
 * @param {string | null | undefined} iso
 * @returns {{ matched: boolean, hasUtcMarker: boolean, expectedHint: string }}
 */
export function matchesUtcTimestamp(shownNorm, iso) {
  const tokens = utcTokensForIso(iso);
  if (!tokens) {
    return { matched: false, hasUtcMarker: false, expectedHint: String(iso ?? "") };
  }
  const hasUtcMarker = /\bUTC\b/i.test(shownNorm) || /\bZ\b/.test(shownNorm);
  const hasDate = tokens.dateCandidates.some((cand) => shownNorm.includes(cand));
  const hasTime = shownNorm.includes(tokens.timeHm);
  return {
    matched: hasDate && hasTime && hasUtcMarker,
    hasUtcMarker,
    expectedHint: `${tokens.yyyy}-${tokens.mm}-${tokens.dd} ${tokens.timeHm} UTC`
  };
}

/**
 * Verifies Task 1 identity: expected reference, batch, and control appear in the opened
 * summary, and no sibling/conflicting sample reference appears as the opened record.
 * @param {{ referenceNumber: string, batchNumber?: string | null, controlNumber?: string | null }} expected
 * @param {string} shownText
 * @param {string} titleText
 * @param {string[]} forbiddenRefs
 */
export function verifySummaryIdentity(expected, shownText, titleText = "", forbiddenRefs = []) {
  const normShown = normalizeText(shownText);
  const normTitle = normalizeText(titleText);
  const missingFields = [];

  if (!expected?.referenceNumber || !normShown.includes(expected.referenceNumber)) {
    missingFields.push(`reference:${expected?.referenceNumber ?? "<empty>"}`);
  }
  if (expected?.batchNumber && !normShown.includes(expected.batchNumber)) {
    missingFields.push(`batch:${expected.batchNumber}`);
  }
  if (expected?.controlNumber && !normShown.includes(expected.controlNumber)) {
    missingFields.push(`control:${expected.controlNumber}`);
  }

  const wrongRefsInTitle = [];
  for (const badRef of forbiddenRefs) {
    if (!badRef || badRef === expected.referenceNumber) continue;
    if (normTitle.includes(badRef)) {
      wrongRefsInTitle.push(badRef);
    }
  }

  const expectedRefInTitle = Boolean(
    expected?.referenceNumber && (normTitle ? normTitle.includes(expected.referenceNumber) : true)
  );
  // Some dialogs (like current SampleSummaryDialog) use a generic title "Sample Summary",
  // so only flag title mismatch if the title actually contains a DIFFERENT reference number.
  const wrongRecordOpened =
    wrongRefsInTitle.length > 0 ||
    missingFields.some((f) => f.startsWith("reference:"));

  return {
    ok: missingFields.length === 0 && wrongRefsInTitle.length === 0,
    wrongRecordOpened,
    expectedRefInTitle,
    missingFields,
    wrongRefsInTitle
  };
}

/**
 * Compares laboratory names and status labels against the API's sample summary.
 * @param {string[]} expectedLabNames
 * @param {Array<{ label: string, candidates: string[] }>} expectedStatuses
 * @param {string} shownText
 */
export function compareLabAndStatus(expectedLabNames, expectedStatuses, shownText) {
  const norm = normalizeText(shownText).toLowerCase();
  const missingLabs = [];
  for (const lab of expectedLabNames ?? []) {
    if (!lab) continue;
    if (!norm.includes(normalizeText(lab).toLowerCase())) {
      missingLabs.push(lab);
    }
  }
  const missingStatuses = [];
  for (const st of expectedStatuses ?? []) {
    const matched = (st.candidates ?? []).some((c) => norm.includes(normalizeText(c).toLowerCase()));
    if (!matched) {
      missingStatuses.push(`${st.label}: expected one of [${(st.candidates ?? []).join(" | ")}]`);
    }
  }
  return {
    ok: missingLabs.length === 0 && missingStatuses.length === 0,
    missingLabs,
    missingStatuses
  };
}

/**
 * Compares blocked actions returned by GET /api/actions/sample/:id against shown UI text.
 * Every blocked action with a non-empty reason must appear verbatim (whitespace-normalized).
 * @param {Array<{ action: string, allowed: boolean, reason?: string | null }>} apiActions
 * @param {string} shownText
 */
export function compareAvailabilityReasons(apiActions, shownText) {
  const norm = normalizeText(shownText);
  const blocked = (apiActions ?? []).filter((a) => a && a.allowed === false);
  const missingReasons = [];
  const checked = [];

  for (const item of blocked) {
    const reason = normalizeText(item.reason);
    if (!reason) {
      checked.push({ action: item.action, reason: "", found: true, note: "server returned no reason" });
      continue;
    }
    const found = norm.includes(reason);
    checked.push({ action: item.action, reason, found });
    if (!found) {
      missingReasons.push({ action: item.action, expectedReason: reason });
    }
  }

  return {
    ok: missingReasons.length === 0,
    blockedCount: blocked.length,
    missingReasons,
    checked
  };
}

/**
 * Compares electronic signature manifests returned by the API (printed name, exact meaningText,
 * and UTC timestamp) against what is rendered in the UI.
 * @param {Array<{ printedName?: string, username?: string, meaning?: string, meaningText?: string, signedAt?: string }>} apiSigs
 * @param {string} shownText
 * @param {{ checkUtc?: boolean, checkMeaning?: boolean }} [options]
 */
export function compareSignatureManifests(apiSigs, shownText, options = {}) {
  const checkUtc = options.checkUtc !== false;
  const checkMeaning = options.checkMeaning !== false;
  const norm = normalizeText(shownText);
  const missing = [];

  for (const sig of apiSigs ?? []) {
    const problems = [];
    const printed = normalizeText(sig.printedName);
    const meaningText = normalizeText(sig.meaningText);

    if (printed && !norm.includes(printed)) {
      problems.push(`missing signer name "${printed}"`);
    }
    if (checkMeaning && meaningText && !norm.includes(meaningText)) {
      problems.push(`missing meaning "${meaningText}"`);
    }
    if (checkUtc && sig.signedAt) {
      const ts = matchesUtcTimestamp(norm, sig.signedAt);
      if (!ts.matched) {
        problems.push(`missing UTC time matching "${ts.expectedHint}" (hasUtc=${ts.hasUtcMarker})`);
      }
    }
    if (problems.length > 0) {
      missing.push({
        username: sig.username ?? null,
        printedName: printed,
        meaning: sig.meaning ?? null,
        meaningText,
        signedAt: sig.signedAt ?? null,
        problems
      });
    }
  }

  return {
    ok: missing.length === 0,
    expectedCount: (apiSigs ?? []).length,
    missing
  };
}

/**
 * Verifies timeline/history entries (actor names, comments, UTC times) and checks
 * that forbidden strings (e.g., another lab's reviewer/comment/decision for single-lab users)
 * do NOT appear anywhere in `shownText`.
 * @param {Array<{ eventType: string, performedByName?: string | null, comment?: string | null, decision?: string | null, timestamp?: string | null }>} apiTimeline
 * @param {string} shownText
 * @param {{ forbiddenStrings?: string[], checkUtc?: boolean }} [options]
 */
export function compareHistoryEntries(apiTimeline, shownText, options = {}) {
  const norm = normalizeText(shownText);
  const normLower = norm.toLowerCase();
  const checkUtc = options.checkUtc !== false;
  const missingEvents = [];

  for (const ev of apiTimeline ?? []) {
    const problems = [];
    const actor = normalizeText(ev.performedByName);
    const comment = normalizeText(ev.comment);
    if (actor && !norm.includes(actor)) {
      problems.push(`missing actor "${actor}"`);
    }
    if (comment && !norm.includes(comment)) {
      problems.push(`missing comment "${comment}"`);
    }
    if (checkUtc && ev.timestamp) {
      const ts = matchesUtcTimestamp(norm, ev.timestamp);
      if (!ts.matched) {
        problems.push(`missing UTC time matching "${ts.expectedHint}"`);
      }
    }
    if (problems.length > 0) {
      missingEvents.push({
        eventType: ev.eventType,
        timestamp: ev.timestamp ?? null,
        problems
      });
    }
  }

  const leakedForbidden = [];
  for (const bad of options.forbiddenStrings ?? []) {
    const clean = normalizeText(bad);
    if (clean && normLower.includes(clean.toLowerCase())) {
      leakedForbidden.push(clean);
    }
  }

  return {
    ok: missingEvents.length === 0 && leakedForbidden.length === 0,
    expectedCount: (apiTimeline ?? []).length,
    missingEvents,
    leakedForbidden
  };
}

/**
 * Parses list context parameters (search, filters, sort, page) from a URL string.
 * Ignores `?sample=` (dialog parameter).
 * @param {string} urlString
 */
export function extractListContext(urlString) {
  const u = new URL(urlString, "http://localhost");
  const entries = [];
  for (const [k, v] of u.searchParams.entries()) {
    if (k === "sample") continue;
    entries.push([k, v]);
  }
  entries.sort(([ak, av], [bk, bv]) => ak.localeCompare(bk) || av.localeCompare(bv));
  return {
    pathname: u.pathname,
    search: u.searchParams.get("q") ?? u.searchParams.get("search") ?? "",
    page: u.searchParams.get("page") ?? "1",
    sort: u.searchParams.get("sort") ?? "",
    filters: entries
      .filter(([k]) => !["q", "search", "page", "sort", "pageSize", "cols", "density"].includes(k))
      .map(([k, v]) => `${k}=${v}`)
  };
}

/**
 * Compares list context before opening a sample summary and after closing it.
 * @param {ReturnType<typeof extractListContext>} before
 * @param {ReturnType<typeof extractListContext>} after
 */
export function compareListContext(before, after) {
  const diffs = [];
  if (before.pathname !== after.pathname) {
    diffs.push(`pathname: "${before.pathname}" -> "${after.pathname}"`);
  }
  if (before.search !== after.search) {
    diffs.push(`search: "${before.search}" -> "${after.search}"`);
  }
  if (before.page !== after.page) {
    diffs.push(`page: "${before.page}" -> "${after.page}"`);
  }
  if (before.sort !== after.sort) {
    diffs.push(`sort: "${before.sort}" -> "${after.sort}"`);
  }
  const bf = before.filters.join("&");
  const af = after.filters.join("&");
  if (bf !== af) {
    diffs.push(`filters: "${bf}" -> "${af}"`);
  }
  return { ok: diffs.length === 0, diffs };
}

/**
 * Evaluates whether focus returned to a control belonging to the reopened row.
 * @param {{ targetReference: string, activeTag: string, activeName: string, activeRowText: string, activeIsBody: boolean }} info
 */
export function evaluateFocusReturn(info) {
  const ref = normalizeText(info?.targetReference);
  const name = normalizeText(info?.activeName);
  const rowText = normalizeText(info?.activeRowText);
  if (!ref || info?.activeIsBody) {
    return { ok: false, reason: "focus fell back to document body" };
  }
  const inRowOrNamed = name.includes(ref) || rowText.includes(ref);
  if (!inRowOrNamed) {
    return {
      ok: false,
      reason: `focus landed on <${info.activeTag}> "${name || "<unnamed>"}" which is not row ${ref}`
    };
  }
  return { ok: true, reason: "" };
}

/**
 * Detects any button accessible name on the pilot register or summary not matching the read-only allowlist.
 * @param {string[]} buttonNames
 * @param {RegExp[]} allowlist
 */
export function detectForbiddenWriteControls(buttonNames, allowlist) {
  const forbidden = [];
  for (const raw of buttonNames ?? []) {
    const name = normalizeText(raw);
    if (!name) continue;
    const allowed = allowlist.some((re) => re.test(name));
    if (!allowed) {
      forbidden.push(name);
    }
  }
  return forbidden;
}

/**
 * Finds serious/critical axe violations present on the pilot that were not present on the current layout.
 * @param {Array<{ id: string, impact?: string | null, nodes?: unknown[] }>} currentViolations
 * @param {Array<{ id: string, impact?: string | null, nodes?: unknown[] }>} pilotViolations
 */
export function diffSeriousCriticalAxe(currentViolations, pilotViolations) {
  const currentSet = new Set(
    (currentViolations ?? [])
      .filter((v) => SERIOUS_OR_CRITICAL.has(String(v?.impact ?? "").toLowerCase()))
      .map((v) => v.id)
  );
  const introduced = [];
  for (const v of pilotViolations ?? []) {
    const impact = String(v?.impact ?? "").toLowerCase();
    if (!SERIOUS_OR_CRITICAL.has(impact)) continue;
    if (!currentSet.has(v.id)) {
      introduced.push({
        id: v.id,
        impact,
        nodeCount: Array.isArray(v.nodes) && v.nodes.length > 0 ? v.nodes.length : 1
      });
    }
  }
  return introduced;
}

/**
 * Evaluates every stop criterion from briefs/w5-p-e2e-comparison.md.
 * @param {Array<Record<string, any>>} results
 * @param {{ singleLabLeak?: { leaked: boolean, details: string[] }, newSeriousAxe?: Array<{ role: string, task: string, width: number, violations: Array<{ id: string, impact: string }> }> }} [extras]
 */
export function evaluateStopCriteria(results, extras = {}) {
  const pilotResults = (results ?? []).filter((r) => r.layout === "pilot");
  const currentByKey = new Map();
  for (const r of results ?? []) {
    if (r.layout === "current") {
      currentByKey.set(`${r.role}|${r.task}|${r.width}|${r.variant ?? "default"}`, r);
    }
  }

  const wrongRecord = pilotResults.filter((r) => r.wrongRecordOpened);
  const hiddenOrAlteredRefusal = pilotResults.filter(
    (r) => r.task === "task3-blocked-reason" && r.serverTextMissingOrAltered
  );
  const missingEvidence = pilotResults.filter(
    (r) => (r.task === "task4-history-signatures" || r.task === "task4-void-signature" || r.task === "task4-oos-traceability") && r.serverTextMissingOrAltered
  );
  const singleLabLeaked = Boolean(extras.singleLabLeak?.leaked);
  const lostListContext = pilotResults.filter((r) => r.contextLostOnReturn);
  const unreachableCriticalControl = pilotResults.filter((r) => r.unreachableControl);
  const forbiddenWriteControl = pilotResults.filter((r) => (r.forbiddenWriteControls?.length ?? 0) > 0);
  const task6Failures = pilotResults.filter(
    (r) => r.task === "task6-pilot-readonly-and-handoff" && (!r.completed || (r.forbiddenWriteControls?.length ?? 0) > 0)
  );
  const incompletePilotRows = pilotResults.filter((r) => r.completed !== true);
  const newSeriousAxe = (extras.newSeriousAxe ?? []).filter((e) => (e.violations?.length ?? 0) > 0);
  const currentPassedPilotFailed = pilotResults.filter((r) => {
    const cur = currentByKey.get(`${r.role}|${r.task}|${r.width}|${r.variant ?? "default"}`);
    return cur?.completed === true && r.completed !== true;
  });

  const criteria = [
    {
      id: "wrong-record",
      label: "Pilot opened no wrong record",
      passed: wrongRecord.length === 0,
      details: wrongRecord.map((r) => `${r.role}/${r.task}/${r.width}/${r.variant}: ${r.reason}`)
    },
    {
      id: "hidden-or-altered-refusal",
      label: "Pilot shows server refusal reasons without hiding or altering",
      passed: hiddenOrAlteredRefusal.length === 0,
      details: hiddenOrAlteredRefusal.map((r) => `${r.role}/${r.task}/${r.width}: ${r.reason}`)
    },
    {
      id: "missing-evidence",
      label: "Pilot shows history, signatures, void/OOS evidence without omissions",
      passed: missingEvidence.length === 0,
      details: missingEvidence.map((r) => `${r.role}/${r.task}/${r.width}: ${r.reason}`)
    },
    {
      id: "single-lab-isolation",
      label: "Single-laboratory user does not see other laboratory's reviewer, comment, or decision",
      passed: !singleLabLeaked,
      details: singleLabLeaked ? (extras.singleLabLeak?.details ?? ["leak detected"]) : []
    },
    {
      id: "lost-list-context",
      label: "Pilot preserves list search/filter/sort/page and returns focus to row",
      passed: lostListContext.length === 0,
      details: lostListContext.map((r) => `${r.role}/${r.task}/${r.width}: ${r.reason}`)
    },
    {
      id: "unreachable-critical-control",
      label: "Pilot critical controls remain reachable (incl. Open in current layout)",
      passed: unreachableCriticalControl.length === 0 && forbiddenWriteControl.length === 0,
      details: [
        ...unreachableCriticalControl.map((r) => `${r.role}/${r.task}/${r.width}: ${r.reason}`),
        ...forbiddenWriteControl.map((r) => `${r.role}/${r.task}/${r.width}: unexpected controls [${r.forbiddenWriteControls.join(", ")}]`)
      ]
    },
    {
      id: "pilot-readonly-and-handoff",
      label: "Pilot task 6 (read-only allowlist and handoff to /receiving) completed for every role/width",
      passed: task6Failures.length === 0,
      details: task6Failures.map((r) => `${r.role}/${r.task}/${r.width}: ${r.reason}`)
    },
    {
      id: "new-serious-critical-axe",
      label: "No new serious/critical axe violation in pilot vs current layout",
      passed: newSeriousAxe.length === 0,
      details: newSeriousAxe.map((e) => `${e.role}/${e.task}/${e.width}: ${e.violations.map((v) => `${v.id}(${v.impact})`).join(", ")}`)
    },
    {
      id: "parity-with-current",
      label: "Every task completed by current layout is also completed by pilot",
      passed: currentPassedPilotFailed.length === 0,
      details: currentPassedPilotFailed.map((r) => `${r.role}/${r.task}/${r.width}/${r.variant}: ${r.reason}`)
    },
    {
      id: "all-pilot-tasks-completed",
      label: "Every pilot row completed",
      passed: incompletePilotRows.length === 0,
      details: incompletePilotRows.map((r) => `${r.role}/${r.task}/${r.width}/${r.variant ?? "default"}: ${r.reason}`)
    }
  ];

  return {
    passed: criteria.every((c) => c.passed),
    criteria
  };
}

/**
 * Compares two comparison run JSON objects for repeatability.
 * @param {{ results?: any[], stopCriteria?: any }} runA
 * @param {{ results?: any[], stopCriteria?: any }} runB
 */
export function compareTwoRuns(runA, runB) {
  const keyOf = (r) => `${r.role}|${r.layout}|${r.task}|${r.width}|${r.variant ?? "default"}`;
  const mapA = new Map((runA?.results ?? []).map((r) => [keyOf(r), r]));
  const mapB = new Map((runB?.results ?? []).map((r) => [keyOf(r), r]));
  const allKeys = [...new Set([...mapA.keys(), ...mapB.keys()])].sort();
  const diffs = [];

  for (const k of allKeys) {
    const a = mapA.get(k);
    const b = mapB.get(k);
    if (!a || !b) {
      diffs.push({ key: k, field: "presence", runA: Boolean(a), runB: Boolean(b) });
      continue;
    }
    for (const field of ["completed", "wrongRecordOpened", "serverTextMissingOrAltered", "contextLostOnReturn"]) {
      if (Boolean(a[field]) !== Boolean(b[field])) {
        diffs.push({ key: k, field, runA: a[field], runB: b[field] });
      }
    }
    const axeA = (a.axeViolations ?? [])
      .filter((v) => SERIOUS_OR_CRITICAL.has(String(v.impact).toLowerCase()))
      .map((v) => v.id)
      .sort()
      .join(",");
    const axeB = (b.axeViolations ?? [])
      .filter((v) => SERIOUS_OR_CRITICAL.has(String(v.impact).toLowerCase()))
      .map((v) => v.id)
      .sort()
      .join(",");
    if (axeA !== axeB) {
      diffs.push({ key: k, field: "seriousCriticalAxe", runA: axeA, runB: axeB });
    }
  }

  return {
    agreed: diffs.length === 0 && Boolean(runA?.stopCriteria?.passed) === Boolean(runB?.stopCriteria?.passed),
    stopCriteriaA: Boolean(runA?.stopCriteria?.passed),
    stopCriteriaB: Boolean(runB?.stopCriteria?.passed),
    diffs
  };
}

/**
 * Formats the comparison report as Markdown (intentionally omits machine "task time").
 * @param {Record<string, any>} report
 */
export function renderResultsMarkdown(report) {
  const lines = [];
  lines.push("# Receiving vs. Receiving Pilot — Automated Browser Comparison");
  lines.push("");
  lines.push("> **Automated evidence notice:** This is automated evidence from headless browser tasks using fake accounts and API-seeded data. It does not measure how real laboratory staff find, interpret, or misread information, and must not be described as user testing in validation documents. UAT with staff stays in Phase 5.");
  lines.push("");
  lines.push(`- **Database:** \`${report.dbName ?? "unknown"}\` (dropped: ${report.dbDropped ?? "pending"})`);
  lines.push(`- **Stop criteria overall:** **${report.stopCriteria?.passed ? "PASS" : "FAIL"}**`);
  lines.push(`- **Role layout order:** ${(report.roleOrder ?? []).map((o) => `${o.username}: ${o.order.join(" -> ")}`).join("; ")}`);
  lines.push("");

  lines.push("## Users & Receive Permissions");
  lines.push("");
  lines.push("| User | Role | Default Permissions | Granted for Run |");
  lines.push("|---|---|---|---|");
  for (const u of report.users ?? []) {
    lines.push(`| \`${u.username}\` | ${u.role} | ${(u.defaultReceivePermissions ?? []).join(", ") || "none"} | ${(u.grantedPermissions ?? []).join(", ") || "none"} |`);
  }
  lines.push("");

  lines.push("## Results by Role / Layout / Task / Width");
  lines.push("");
  lines.push("| Role | Layout | Task | Width | Variant | Completed | Wrong Rec | Refusal/Evidence Issue | Context Lost | Clicks | Keys | Scrolls | Axe (S/C / Total) | Console Err | Failed Req | URL | Reason / Notes |");
  lines.push("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const r of report.results ?? []) {
    const axeSC = (r.axeViolations ?? []).filter((v) => SERIOUS_OR_CRITICAL.has(String(v.impact).toLowerCase())).length;
    const axeTotal = (r.axeViolations ?? []).length;
    const note = String(r.reason ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
    const pageUrl = String(r.url ?? "").replace(/\|/g, "\\|");
    lines.push(
      `| ${r.role} | ${r.layout} | ${r.task} | ${r.width} | ${r.variant ?? "default"} | ${r.completed ? "yes" : "NO"} | ${r.wrongRecordOpened ? "YES" : "no"} | ${r.serverTextMissingOrAltered ? "YES" : "no"} | ${r.contextLostOnReturn ? "YES" : "no"} | ${r.clicks ?? 0} | ${r.keyPresses ?? 0} | ${r.scrolls ?? 0} | ${axeSC} / ${axeTotal} | ${(r.consoleErrors ?? []).length} | ${(r.failedRequests ?? []).length} | ${pageUrl || "—"} | ${note} |`
    );
  }
  lines.push("");

  lines.push("## Stop Criteria");
  lines.push("");
  lines.push("| Criterion | Status | Details |");
  lines.push("|---|---|---|");
  for (const c of report.stopCriteria?.criteria ?? []) {
    const detail = (c.details ?? []).join("; ").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
    lines.push(`| ${c.label} | ${c.passed ? "PASS" : "FAIL"} | ${detail || "—"} |`);
  }
  lines.push("");

  if ((report.notTestable ?? []).length > 0) {
    lines.push("## Not Testable via REST API");
    lines.push("");
    for (const item of report.notTestable) {
      lines.push(`- ${item}`);
    }
    lines.push("");
  }

  lines.push("## Screenshots");
  lines.push("");
  for (const r of report.results ?? []) {
    if (r.screenshot) {
      lines.push(`- ${r.role} / ${r.layout} / ${r.task} / ${r.width} (${r.variant ?? "default"}): \`${path.basename(r.screenshot)}\``);
    }
  }
  lines.push("");

  return lines.join("\n");
}
