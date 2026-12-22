# 07 — Prioritized implementation roadmap

**Status:** superseded for execution by [`10-execution-plan.md`](10-execution-plan.md) (approved 2026-12-16), which refines this roadmap after advisor review: more Phase 0 tests, one module or primitive per PR, a pilot gate before navigation changes, and named builders and advisors. This file is kept as the original proposal.

Ordering principle: **lowest GMP risk and highest reuse first; the bench and review screens last, behind the strongest tests.** Every phase is shipped as small gated batches — one PR per batch, merged when CI is green (the post-R2 working rule). Sizes are relative: S ≈ one batch, M ≈ 2-3 batches, L ≈ 4+ batches.

Constraints that hold in every phase: no API contract changes, no database changes, no removed or simplified GMP control (`04-gmp-workflow-protection-matrix.md`), no mock data, no major dependency upgrade, every existing URL keeps working.

---

## Phase 0 — Approval and safety net (before any UI change)

| # | Item | Size | Why first |
|---|---|---|---|
| 0.1 | Your decisions on the open questions (IA Q1-Q5, design-system fonts, screenshot tooling, GMP gaps G1-G10) | — | Everything else depends on them |
| 0.2 | **Characterization tests** for the GMP matrix rows that have weak or no frontend tests, starting with rows 2-4, 13-14, 21-24, 34, 47 (sample correction/void, result entry, review/approval, media release, document approval) | M | They are the net that catches a lost control during restructuring |
| 0.3 | Repeatable screenshot harness (route × role × theme × width) on a disposable fake-data database, run before and after every batch | S | Visual regression evidence; reuses the walkthrough approach. Needs a decision: keep it outside the repo (as today) or add `playwright-core` as a dev dependency |
| 0.4 | Token contrast check script (Node, no new dependency) over `theme/` light and dark values | S | Locks WCAG AA before tokens change |

## Phase 1 — Foundation (invisible or near-invisible changes)

| # | Item | Size | Fixes |
|---|---|---|---|
| 1.1 | Token layer: add `surface.*`, `border.*`, focus token; fix dark `tableHeaderBg` (`#424242`); move print hex to `theme/printTokens.ts`; define h1-h3 and remove the unloaded Inter font from the stack | S | design-system §2 |
| 1.2 | AppShell accessibility: focus to `<h1>`/`<main>` after route change; `<nav aria-label>` on the mobile drawer; scroll-padding for sticky header | S | N21, N22, WCAG 2.4.11 |
| 1.3 | "Access not available" page instead of the silent redirect in `PermissionRoute` | S | N1 |
| 1.4 | Assess credential assistance separately for local, directory and second signers. Changes require separate approval | S | G3 |
| 1.5 | Menu restructure in `menuConfig.ts` to the new IA — **URLs unchanged**, same permission per item, add the missing entries (Specifications, Organisms, Media evaluation, ERP mappings, admin tabs), rename the three "Audit Trail" entries, align menu/route permissions (N2-N4) | M | N2-N15 |
| 1.6 | Visible section and area. Pilot switching on compatible lists after the scope checks in 09 | M | N11, N13 |
| 1.7 | Separate approved fix for the optimistic incubation start in `AssignedTestCard.tsx` (show state after server answer) | S | G4, CLAUDE.md §6.5 |

## Phase 2 — Shared primitives

| # | Item | Size |
|---|---|---|
| 2.1 | `AppDialog` base under `FormDialog`, `ConfirmationDialog`, `FloatingDialog`; visual alignment of the three signature dialogs **without contract change** | M |
| 2.2 | `StatusBadge` with tone + icon (never colour alone); dev warning for unmapped statuses; local badges become adapters | M |
| 2.3 | One `KpiStrip` (move `SummaryTiles` into `components/lab/`), migrate the 7 local KPI card families | M |
| 2.4 | `DetailTable` thin wrapper for read-only/entry tables; `FilterBar` as the only filter pattern | M |
| 2.5 | `RecordHeader` (ID, status, metadata, gated actions, audit-history button) | S |
| 2.6 | Dev-only state gallery route showing every primitive in its 9 states, both themes, both densities | S |
| 2.7 | Split `RegisterTable.tsx` (797 lines) internally — no prop change | M |

## Phase 3 — Module migration (one module per batch, low risk → high risk)

| Order | Module(s) | GMP weight | Size | Notes |
|---|---|---|---|---|
| 1 | admin, publicApi, customers, errorMonitoring | Low-Med (users/roles/settings rows 51-55) | M | Replace the private `AdminControls.tsx` kit; one admin tab shell for all admin pages |
| 2 | notifications, messages, discussions, help, profile, auth pages | Low | S | |
| 3 | reports, kpi | Low | M | Charts get accessible summary + data table |
| 4 | stability, retention, identification, auditReview, erp, myWork | Med | S | Already on the shared kit — light touch, they set the pattern |
| 5 | inventory | Med (rows 40-43) | M | Remove 3-level dialog nesting |
| 6 | laboratoryConfiguration | Med (rows 34-39; change control) | L | Largest module; keep `useChangeControlGate` wiring |
| 7 | documentControl | High (rows 47-50) | L | Most divergent; own signature dialog |
| 8 | quality, oosTracking, competency, monitoringPlan, emAnalytics | High (rows 30-33, 60) | M | OOS already has the strongest controls — preserve `If-Match` paths |
| 9 | hplcWorkspace, icpWorkspace (+ GC routes), workingStandards, solutionPreparation | High (rows 26-29, 44-46) | L | Share one instrument-run layout |
| 10 | receiving | High (rows 1-9) | M | |
| 11 | receivingTesting, testingWorkspace, testPreparation | **Highest** (rows 10-25) | L | Last. Split `TestWorkflowDialog` / `SampleSummaryDialog` presentationally only; bench density checked on a touch device |

## Phase 4 — Queues and record pages

| # | Item | Size |
|---|---|---|
| 4.1 | Review queue and approval queue views (filtered existing data — confirm endpoints first) | M |
| 4.2 | Dashboard and first-login tour chosen by permission, not base-role string (N5) | S |
| 4.3 | Sample record page `/samples/:id` on existing endpoints; dialog kept as quick view | L |

## Phase 5 — Validation and documentation

| # | Item | Size |
|---|---|---|
| 5.1 | Full accessibility pass (keyboard, screen reader spot-check, contrast, target size) in both themes and Arabic RTL | M |
| 5.2 | Refresh the 123-shot user-manual screenshot plan (`documents/Screenshots/SCREENSHOT_PLAN.md`) and the user manual | M |
| 5.3 | Computer-system-validation impact: UI change records, updated FS screen descriptions, UAT script for the role walkthroughs (your SOPs decide the form) | M |

---

## Separate GMP-fix track (needs your decision, not part of the visual work)

Current status of G1-G10 (2026-12-16): see `04` §4 and `10` §1 and §6. The table below is the original proposal.

| Gap | What | Why separate |
|---|---|---|
| G1 | Time zone on CoA/sample summary PDF signature times | Backend output of a regulated record |
| G2 | Signature dialog must show the server's meaning text | Changes what the signer reads at signing |
| G5 | Missing signature / optional reason on some regulated actions | GMP policy decision per action; check `documents/` URS/FS first |
| G6 | Mandatory `If-Match` on review, approval, release, SST, void | Backend behaviour change |
| G8 | Investigate media rejection eligibility and refusal feedback | Verify the server policy before adding a UI gate |
| G9 | Confirm service-level scope checks behind three controllers | Backend review |
| G10 | Verify administrator grants and effective laboratory access | Resolve separation of duties before changing navigation for these actions |

Recommended: G1 and G2 before Phase 3 reaches documents/testing screens; G3 and G4 are separate decisions scheduled for Phase 1. G7 covers presentation only in Phase 2.

## Risks

| Risk | Mitigation |
|---|---|
| A control silently dropped when a big dialog is rebuilt | Phase 0.2 characterization tests; protection checklist (`04` §5); skill `microlims-gmp-ui-guardrails` |
| Test churn: 534 `fireEvent` calls and 106 project mocks break when markup changes | Migrate a file's tests to `user-event`/real tree when touching it; ratchet only goes down |
| Translation regressions (765 literal baseline) | `npm run i18n:check` per batch; Arabic screenshots per module |
| Bookmarks and help links breaking | URLs stable; redirects for any change |
| Big-bang drift | One module per PR; before/after screenshots attached |
