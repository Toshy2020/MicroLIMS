# W5 — UI modernization execution plan (v2, approved 2026-12-16)

**Date:** 2026-12-16 · **Base:** origin/main `3114884f` · **Source:** the audit in this folder (01-09, code baseline `030ffa7a`).
**Status:** approved by the user on 2026-12-16; decisions in §2.
**v2:** revised after advisor review by Codex Astra (GMP, 10 findings) and agy Neon (UI/tests, 10 findings), all accepted; each change is tagged [A#] or [N#].

Binding: `CLAUDE.md` → skill `microlims-ui-modernization` → `microlims-gmp-ui-guardrails` / `microlims-frontend-architecture`. Hard limits in every batch: no API contract change, no database change, no removed or simplified GMP control, no mock data, no new dependency without approval, every existing URL keeps working, **one module or one primitive per PR** [N9].

## 1. What changed since the audit (re-baseline) [A10]

| Audit item | State on main 3114884f (precise wording, also in `04` §4) |
|---|---|
| G1 PDF signature time | Fixed (#203): the mapper prints an explicit numeric UTC offset (`ReportDocumentMapper.cs:41,71`) |
| G2 meaning text | Fixed (#204/#207): review/decision read the server meaning (`SampleSummaryDialog.tsx:1028,1040`); CONF-251 corrected 56 of the 75 inventoried signature usages, the other 19 already matched |
| G3 autocomplete | Fixed (#203): `current-password` for the ordinary signer, `off` for independent/second-signer credentials (`SignatureDialog.tsx:153,177`) — tests must keep this distinction |
| G10 admin lab grants | Kept by decision (CONF-040); effective access still to verify before admin navigation changes [A3] |
| G4 optimistic incubation | **Open** (`AssignedTestCard.tsx:84-89,148,161,193,412-445`) |
| G5-G9 | **Open**, owners in §6 [A7] |
| Menu ≠ route guards | New finding [A2]: Stability dashboard menu checks only `STABILITY_APPROVE`, route needs VIEW + APPROVE; Document audit menu has a predicate, route `/document-control/audit` has no `PermissionRoute` |
| Counts | Re-measured 2026-12-16 (`08` §1): lint 0 errors / 204 warnings; debt 365/88/93/18; i18n 765; CI Vitest 625 files / 3,592 tests, 0 failures |

## 2. Decisions (user, 2026-12-16)

Answered: plan v2 approved; **D1** audit + plan onto main as a docs-only PR (W5-0); **D2** pilot gates navigation and Phase 3; **D3-Q3** Document Control configuration → **Administration** (QA/IT own it), other IA answers as recommended; **D4** add `playwright-core` + `axe-core` as dev dependencies. D5 (system font), D6 (G4 in Phase 1) and D7 (visual-only signature work until site QA confirms URS-SIG/FS-SIG) taken as recommended, no objection.

Original options as presented (recommended first):

- **D1 Audit on main.** Bring `docs/ui-modernization/` (01-09, prototypes, curated screenshots, the 3 project skills) onto main as a docs-only PR, with the 2026-12-12 edits, §1 above, and this plan as `10-execution-plan.md`. / Keep local.
- **D2 Pilot gate** [N1][A9] (`09` §1, §4). Build the Receiving register + read-only sample summary as a pilot behind a route flag (old layout kept for rollback), run the `09` §4 user comparison, and only then start navigation consolidation (W5-1.5/1.6) and Phase 3. / Waive the pilot gate and run UAT after the Receiving module.
  - **Amended (user, 2026-12-22):** the staff comparison of `09` §4 is replaced, as the gate for W5-1.6/1.5, by an automated browser comparison with role-based test users on both layouts (W5-P-E2E), with the same stop criteria. It is automated evidence, not user testing: it does not show how staff find or misread a record. UAT with staff stays in Phase 5.
- **D3 IA answers** (`05` §5): Q1 keep all URLs (yes) · Q2 review/approval queues as a Phase 4 pilot after count reconciliation · **Q3 who owns Document Control configuration (document types): Section Heads → Laboratory configuration; QA/IT → Administration** · Q4 show scope globally, switch on lists only · Q5 sample record page in Phase 4 · N20 `?tab=` URL convention for tabs (yes) · N5 permission-based home/tour in Phase 4 (not Phase 1).
- **D4 Tooling** [N7]: add `playwright-core` + `axe-core` as **dev** dependencies so the screenshot harness and automated WCAG 2.2 AA checks run in the repo and per batch. / Keep the harness outside the repo, manual a11y checks.
- **D5 Font:** drop the unloaded Inter font for the system stack. / Load Inter.
- **D6 G4:** fix in Phase 1 with the design in W5-1.7. / Later.
- **D7 Signature specs** [N10]: URS-SIG/FS-SIG are Draft. Proceed with visual-only signature work (W5-2.1) against the current code and characterization tests, and ask site QA to confirm effective versions before any signature behaviour change. / Wait for QA first.

## 3. Team and roles

| Role | Who | Does |
|---|---|---|
| Builder A | **Codex Sol** | Implements its lanes from a brief. No git, no PostgreSQL, **no Arabic** (en keys only) [N5]. One Codex job at a time. |
| Builder B | **agy Hydrogen** | Implements its lanes; may run in parallel with Codex only on a **disjoint file set** in its own worktree. |
| Advisor (GMP) | **Codex Astra** | Read-only. Reviews the brief **before** and the diff **after** every batch that touches a GMP matrix row **or a shared primitive with regulated consumers** [A5][A8]. Never runs at the same time as Sol. |
| Advisor (UI/tests) | **agy Neon** | Read-only. Reviews every diff: WCAG 2.2 AA, 9 states, RTL, bench, token discipline, anti-fake tests, lost behaviour. |
| Lead | Claude | Briefs; file sets; **sole editor** of barrels (`components/lab/index.ts`), debt/i18n baselines, `locales/*/common.json`, all `ar` strings, `02-screen-inventory.md` [N6]; every gate, screenshot set and PostgreSQL check; commits; PRs. |
| Owner | User | Approves plan and decisions, merges PRs, runs the pilot, takes G5/G6 decisions with site QA. |

## 4. Batches

S ≈ 1 PR, M ≈ 2-3 PRs, L ≈ 4+ PRs (L batches are cut into sub-PRs in their brief). "Adv": A = Astra, N = Neon.

### Phase 0 — safety net (nothing visual changes)

| # | Batch | Builder | Adv | Size |
|---|---|---|---|---|
| W5-0 | Audit + plan onto main; re-baseline; §1 into `04` §4 (`07` kept as the original proposal); align `08` §4 to `--maxWorkers=2` [N4] | Lead | N | S |
| W5-0.1 | **Effective-access table** [A2]: every route × its effective guard (nested `PermissionRoute`s, `StabilityRoute`-style wrappers, role predicates) vs its menu predicate; tests for menu visibility **and direct URL access** per permission combination, custom role, lab/area membership, aliases; forced-password, signing-password and MFA redirects pinned | Hydrogen | A + N | M |
| W5-0.2 | **Request/outcome baseline** [A6]: for every shared-dialog/regulated consumer, capture URL, payload and headers at the `apiClient` boundary (L3) plus visible outcome: correction `If-Match`, conditional retention version on review, OOS/quality versions, reasons, `X-Change-Control` retry, ERP QA second-signature retry (void/add-lab/change-customer), 409 + reload, own-save echo suppression, disconnected live updates | Sol | A + N | M |
| W5-0.3a | Characterization rows 2-4 (correct/void/add lab) | Sol | A + N | S |
| W5-0.3b | Rows 13-15 (count, qualitative, physchem entry: values as typed, no preselected answer, Sign disabled until complete) | Hydrogen | A + N | M |
| W5-0.3c | Rows 21-24 (return, review, approval, close testing: server SoD refusal text, meaning, decision with signature) | Sol | A + N | M |
| W5-0.3d | Rows 34, 46 (media release/reject, working-standard sign-off reject/return) | Hydrogen | A + N | S |
| W5-0.3e | Rows 47, 49 (document approve/reject/return at 9 and 10 characters, void) | Sol | A + N | S |
| W5-0.3f | Rows 25, 51-53, 57-59 (CoA/print surfaces, users/roles, audit search/export, signing-password and MFA redirects) [A8] | Hydrogen | A + N | M |
| W5-0.3g | Row 60 split by module and action, then characterized [A8] | Sol | A + N | M |
| W5-0.4 | **Signature inventory** [A4]: the three implementations, each pinned: exact English meaning + source, missing-meaning block, signer, independent second signer, directory signing password (`current-password`; `off` only for an independent or second signer), cancel, wrong-password recovery, action reason rules; pre-sign meaning vs reopened signed version vs PDF (name, zoned time) | Sol | A + N | M |
| W5-0.5 | Screenshot harness: route × role × theme × width (1440, 768, 320 reflow, 200% zoom) × `ar` RTL × bench density [N7]; disposable fake-data database on the local test cluster; axe checks (D4) | Hydrogen | N | S |
| W5-0.6 | Contrast script on **rendered/composited** colours incl. `brandColors` and MUI alpha states; wired into CI [N7] | Sol | N | S |

Every 0.x test: written against current code, passes before any UI change, fresh render per scenario, assertions at the `apiClient` boundary **and** on what the user sees, **Rule 4.7 mutation evidence in the report** [N3]. Hydrogen and Sol lanes in the same row group touch different test files and may run in parallel (Sol and Astra never at the same time).

### Phase 1 — foundation (after D2 for 1.5/1.6)

| # | Batch | Builder | Adv | Size |
|---|---|---|---|---|
| W5-1.1 | Token layer (`surface.*`, `border.*`, focus; dark table header; print tokens file — print/CoA must render identically; h1-h3; font per D5); contrast script must pass | Sol | A (print, row 25) + N | S |
| W5-1.2 | AppShell a11y: focus to `<h1>`/`<main>` after route change, labelled mobile nav, scroll-padding in `MainLayout.tsx` only (not `palette.ts`) [N6]; skip link check | Hydrogen | N | S |
| W5-1.3 | "Access not available" page **at the requested URL**, without mounting the protected page or fetching its data; redirects for password/MFA unchanged [A2] | Hydrogen | A + N | S |
| W5-1.4 | Credential verification (tests only, `07` 1.4): local, directory signing and independent second-signer fields, per §1 G3 [N10] | Sol | A + N | S |
| W5-P | **Pilot** (D2, `09` §1 and §4): Receiving register + read-only sample summary on the existing shared components, behind a route flag with the old layout kept for rollback; then the user comparison with analysts, reviewers and section heads, with the `09` §4 stop criteria | Sol | A + N | M |
| W5-1.6 | Visible section/area + `09` §2 scope release gates: invalid explicit scope, revoked/no assignment, custom roles, two tabs; open forms bound to server record identity, dirty guard, stale reads cancelled, selections cleared, refetch before actions [A3][N2] | Hydrogen | A + N | M |
| W5-1.5 | Menu restructure to `05` (after 1.3 and 1.6) [N2][N6]: URLs unchanged, menu predicate = effective route guard from 0.1 (fix the two mismatches only where 0.1 shows the menu is wrong, never by loosening a route); missing entries; audit entries renamed and each still reachable with its controls; en labels (Lead adds ar); role guides, SOPs/SOP templates, OQ scripts and FS updated for every renamed screen or path in the same PR (§5 item 10) | Sol | A + N | M |
| W5-1.7 | G4 (D6) [A1]: failing test first for both start paths (`useTestStepQuickAction.ts:257` and the card); pending = progress + no duplicate submit; success = server state and server end time only; refusal = last confirmed state and selections kept, server reason visible; timeout/ambiguous = refetch before retry; no end time never implies completion | Sol | A + N | S |

Order: 1.1 → (1.2 ∥ 1.4) → 1.3 → W5-P → pilot result (go / change / stop) → 1.6 → 1.5; 1.7 any time after 0.3 (incubation row 12 test is part of it).

### Phase 2 — shared primitives (create, then adopt, separate PRs) [N9]

| # | Batch | Builder | Adv | Size |
|---|---|---|---|---|
| W5-2.1a | `AppDialog` base (new component only) | Sol | A + N | S |
| W5-2.1b | Form/Confirmation/Floating dialogs and the **three signature dialogs** on it, visual only (G7) [A7]; 0.2 and 0.4 must still pass unchanged | Sol | A + N | M |
| W5-2.2a/b | `StatusBadge` create / adopt: unchanged server text, unknown values show original text neutral, tone + icon | Hydrogen | A + N | M |
| W5-2.3a/b | `KpiStrip` create / migrate 7 KPI families: overlapping queues and inspected-vs-checked records unchanged [A5] | Sol | A + N | M |
| W5-2.4a | `DetailTable` | Hydrogen | A + N | S |
| W5-2.4b | `FilterBar` | Hydrogen | N | S |
| W5-2.5 **DONE** 2026-12-23 | `RecordHeader`: gate kind/ID/key exact, focusable refusal, server fallback when availability fails, History and Signatures reachable [A5] | Sol | A + N | S |
| W5-2.7 | **DONE 2026-12-23** Split `RegisterTable.tsx` internally, no prop change (826 to about 225 lines, 13 modules; 5,223 screen tests pass) | Sol | A + N | M |
| W5-2.6 | **DONE 2026-12-23** (run the dev server and open `/gallery.html`; built by Helium, finished and reviewed by the lead because the agy credits ran out) Dev-only state gallery (9 states × themes × densities × RTL) — after 2.5 and 2.7 [N6] | Hydrogen | N | S |

Parallel pairs only on disjoint files: 2.2 ∥ 2.1, 2.4 ∥ 2.3 (Lead edits the barrel). Primitives meet 24 px targets (48 px bench) [N8].

### Phase 3 — modules, low → high risk, one module per PR [N9]

Before each module: before-screenshots; its GMP rows' tests from Phase 0 green; Astra brief review if it has GMP rows. Restored audit items in brackets [N10].

| Order | Module | Builder | Adv |
|---|---|---|---|
| 1a | **DONE 2026-12-24** (built by Sonnet, reviewed by the lead; `AdminControls.tsx` moves with 1c/1d) admin (one admin tab shell; replace `AdminControls.tsx`); G10 effective access verified first with separate system/lab admin accounts [A3] | Sol | A + N |
| 1b | **DONE 2026-12-24** (built by Sonnet, reviewed by the lead) users/roles (rows 51-53; RolesPage must not request users without `Users.Manage`, never show unavailable counts as 0) | Sol | A + N |
| 1c | **publicApi DONE 2026-12-24** (built by Sonnet, reviewed by the lead) · 1d **customers DONE 2026-12-24** · 1e **errorMonitoring DONE 2026-12-24** | Hydrogen | N (A for customers ERP retry) |
| 2a-f | notifications (header unread badge N9) · messages · discussions · help · profile (rows 58-59: A) · auth pages (A) | Hydrogen | N, A where marked |
| 3a-b | reports, kpi (charts: accessible summary + data table; signed report outputs row 25: A) | Hydrogen | A + N |
| 4a-f | stability · retention · identification · auditReview · erp · myWork | Sol | A + N |
| 5 | inventory (remove 3-level dialog nesting) | Hydrogen | A + N |
| 6 | laboratoryConfiguration (L; sub-PRs per area in the brief; keep `useChangeControlGate`) | Sol | A + N |
| 7 | documentControl (L; sub-PRs) | Hydrogen | A + N |
| 8a-e | quality · oosTracking · competency · monitoringPlan · emAnalytics | Sol | A + N |
| 9a-d | hplcWorkspace · icpWorkspace (+GC) · workingStandards · solutionPreparation (one shared instrument-run layout; bench check) | Hydrogen | A + N |
| 10 | receiving (pilot result applied; bench check) | Sol | A + N |
| 11a-c | receivingTesting · testingWorkspace · testPreparation (last; presentational splits; typed inputs, no preselected answer, grouped signatures, server-confirmed transitions; bench on a touch device) | Sol + Hydrogen, disjoint files | A + N |

Shared adoption of `PageHeader` (17 custom headers) and `EntityPicker` happens inside each module's PR [N10].

### Phase 4 — queues and record pages

| # | Batch | Builder | Adv | Size |
|---|---|---|---|---|
| W5-4.1 | Review and approval queues as pilot: distinct IDs, filters, counts, pagination reconciled separately; performer/reviewer/override-granter refusals; open-OOS blocking; direct record access [A3] | Sol | A + N | M |
| W5-4.2 | Home and first-login tour by permission (N5) | Hydrogen | A + N | S |
| W5-4.3 | Sample record page `/samples/:id` (L; sub-PRs); dialog kept as quick view | Sol | A + N | L |

### Phase 5 — validation and documentation

| # | Batch | Builder | Adv | Size |
|---|---|---|---|---|
| W5-5.1 | Final a11y pass both themes + RTL (per-batch checks already ran) | Hydrogen | N | M |
| W5-5.2 | 123-shot user-manual screenshot plan and manual | Hydrogen (Lead captures) | N | M |
| W5-5.3 | CSV impact: UI change records, FS screen descriptions, UAT scripts | Lead (+Sol for FS) | A | M |

## 5. Per-batch gate (every batch, not only shared ones) [N3][N4][N8]

1. Brief (allowed files, GMP rows, tests first); Astra reviews it where §3 says so.
2. Builder report includes Rule 4.7 mutation evidence for each new test.
3. Lead: stop builder processes; review diff; add `ar` strings and barrel/baseline edits.
4. `npm run lint` · `npx tsc -b` · `npm run debt:check` · `npm run i18n:check` · **full** `npx vitest run --maxWorkers=2` · `npm run build` · services diff 0 lines · L3 boundary assertions unchanged.
5. Screenshots before/after (1440, 768, 320, 200% zoom, light/dark, Arabic, bench where relevant) + axe + 9-state check with justified exclusions + focus return to the initiating row + bidi-isolated IDs.
6. Protection checklist `04` §5 for every row touched, with the `09` §3 evidence fields (row, action, controlled requirement and revision, role/scope, record version, positive/negative result, test ID, evidence, reviewer disposition).
7. Astra (GMP) and Neon diff reviews → fixes → re-gate.
8. Commit, push (ask), draft PR; CI both runs green, PostgreSQL run with 0 skipped; user merges.
9. Phase end: L6 role walkthrough on the disposable DB (`08` §2) [N3].
10. **Validated documents follow the screens (user, 2026-12-18; from W5-1.5 on).** A batch that renames a screen, page title, tab, menu label or menu path updates, in the same batch and PR, every validated document that names it: role guides (`documents/UserManual/roles/*.md`), SOPs and SOP templates (`documents/SOP/*.md`, `documents/SOP/templates/*.md`), OQ scripts (`documents/Validation/OQ/OQ-*.md`) and the Functional Specification (`documents/FunctionalSpecification/FS-*.md`). The batch also updates the user manual chapters that quote the old name (`documents/UserManual/reference/*.md`, `USER_MANUAL.md`). The brief lists the old → new names. The builder greps `documents/` for each old name and path, and the report lists every file changed or checked unchanged. The lead does not commit a rename while any validated document still shows the old name.
    - **Amended (user, 2026-12-22): Arabic and the user guide move to the end.** After W5-1.5 and G45, batches no longer add Arabic texts or update the user manual, role guides and manual screenshots. One closing batch does all of it before the single push; until then new texts show in English to Arabic users. FS, OQ and SOP changes stay in the batch that causes them. Each batch adds its deferred items (new English keys, old -> new names, manual chapters, screenshots) to the list below.
    - **Deferred to the closing batch:** W5-1.5: retake the manual screenshots that show the old menu (list in `documents/Screenshots/SCREENSHOT_PLAN.md`).

## 6. GMP-fix track (outside the visual PRs) [A7]

| Gap | Owner | Next step |
|---|---|---|
| G4 | Sol + Astra | W5-1.7 |
| G5 missing signature/optional reason | User + site QA | Disposition per action against the effective URS/FS; Lead lists the actions |
| G6 mandatory `If-Match` | User | Decision per endpoint (review, approval, release, SST, void, add lab); each is a backend PR |
| G7 three signature dialogs | Sol | Visual alignment in W5-2.1b |
| G8 media reject eligibility | Astra (read-only) → Sol | Verify server eligibility and refusal first; gate only if the server rule exists |
| G9 controller scope | Astra (read-only) | Service-level scope evidence for add-lab, test selection, bulk assign; disposition of the hard-coded reason in `UserController.cs:115` |
| G11 own-save notice (W5-0.2a) | User + Sol | The actor's own pending save briefly shows "changed by someone else" until the save is acknowledged (`useRecordChanged.ts`); pinned in `SampleSummaryDialog.requestBaseline.test.tsx` |
| G12 409 without server message (W5-0.2a) | User + Sol | A correction refused with 409 and no server text shows only "Signature failed."; the reload guidance is lost (`SignatureDialog.tsx` ~81); password cleared, edits kept |
| G13 rationale rules (W5-0.2a) | User + site QA | Reject and retained-sample retest succeed without a comment; return to analyst is unsigned with an optional reason. Confirm against the effective URS/FS (with G5) |
| G14 client-owned meanings (W5-0.2a) | User + site QA | Correction, void and the void/customer QA signatures show meanings written in the frontend; reconcile with the recorded signature wording (with G2/CONF-251) |
| G6 evidence (W5-0.2a) | — | Pinned today: no version precondition on void, add laboratory, approval decisions, and technical review without a loaded retention version |
| G15 redirect loop (W5-0.1) | User + Sol | With both `mustChangePassword` and `signingPasswordRequired` set, `MainLayout.tsx` ~344-349 bounces between `/change-password` and `/set-signing-password` |
| G16 route guards (W5-0.1) | User | Menu-gated pages without a route guard (`/document-control/audit`, HPLC/GC/ICP workspaces, Working standards) and the Stability dashboard menu looser than its route; see `11-effective-access.md`. Fix in W5-1.3/1.5 per its rules |
| G17 no refetch on reconnect (W5-0.2b) | User + Sol | OOS investigation detail and the sample summary do not refetch after the live connection returns; My Work does |
| G18 void entries (W5-0.3a) | User + Astra | The selected-sample panel opens Void with no availability check; the workspace register opens Void without `Samples.Correct` while availability is unknown; arrow keys skip a refused Void (its reason is not reachable by keyboard) |
| G19 result panels (W5-0.3b) | User + Sol | Signed result panels close the signature dialog on a server refusal (error shown on the panel); non-bench count Calculate stays enabled while saving; disintegration shows six local "Pass" hints before the server's OOS verdict |
| G20 media release refusal (W5-0.3d) | User + Sol | On a refused release the signature dialog stays open with no error; the refusal shows on the page behind the modal (`MediaPage.tsx` `confirmDecision`). Reject ignores the availability answer |
| G21 working-standard sign-off (W5-0.3d) | User + site QA | Signed actions show meanings written in the frontend (with G14); no `If-Match` on any sign-off despite the record version (with G6); drawer gates are client-only; signer shown as the raw role name |
| G22 stale-delete and OOS visibility (W5-0.2b, 0.3c) | User | Specification delete sends no `If-Match`; with approval allowed, an open OOS on another section is not shown above Sample Identity |
| G23 document signer attribution (W5-0.3e) | User + site QA | The document signature dialog shows the task's assigned approver while the server signs as the acting user (a Document Controller acting on another's task); the dialog keeps the password after a refusal; void and cancel draft are unsigned |
| G24 CoA signature manifestation (W5-0.3f) | User + site QA | The CoA omits signer usernames, keeps only the last signature per meaning, prints no reviewer in the combined view, prints an Approver block with the Approve statement on propagated outcomes, and uses client-written Closed/Rejected statements (`SampleCoaPage.tsx`); CLAUDE.md 3.3.5 |
| G25 user and role administration (W5-0.3f) | User + Sol | Administrator password-recovery reason is not trimmed on the client (server rejects blanks); a double click on Generate Recovery Code sends two requests and replaces the first code; the role detail page omits the QA-forbidden permission check that role creation applies |
| G26 identification signing (W5-0.3g-2) | User + site QA | On a post-decision correction QA sees the identification statement while the server stores `ErpCorrectionApproved` (`IsolateDetail.tsx`, `PostDecisionCorrectionGate.cs`); a blank signed-in username is sent as `""` on confirm; final acceptance, isolate void, kit/VITEK/simple-test entries and threshold/mapping changes are unsigned |
| G27 competency (W5-0.3g-2) | User + Sol | The override dialog shows a frontend-written meaning ("Competency override"); the qualification date default and maximum come from the browser time zone while the server uses the laboratory clock (`QualifyDialog.tsx`, `LabClock.cs`); withdrawal sends a quoted `If-Match`, the plan services an unquoted one; the matrix DTO has no withdrawal time |
| G28 monitoring and equipment plans (W5-0.3g-2) | User + site QA | The person who generated a monitoring-plan draft may approve it (the equipment plan refuses this); plan approvals send no `If-Match`; the panels ask for 5 characters while the services accept any non-blank reason; skipped-event history shows no signature meaning; monitoring settings, calendar and calendar-event writes are unsigned and event cancel sends no `If-Match` |
| G29 signature primitives (W5-0.4) | User + site QA | Extends G14: OOS, quality, competency override, ERP change-customer/void QA and held-message release, and working-standard sign-offs show frontend-written meanings (the ERP ones word it differently from the recorded `ErpCorrectionApproved` / `ErpHeldMessageReleased`); the ERP QA approval dialog uses `new-password` for the independent credential (contrary to G3); the shared dialog accepts a whitespace-only second password and forwards Escape/backdrop dismissal while signing; the working-standard drawer shows the signer's current name and the viewer's local time instead of the recorded signer and UTC (CLAUDE.md 3.3.5); qualification review/approve can be signed with no reason |
| G30 retention and stability (W5-0.3g-1) | User + Sol | Disposal approve, protocol/amendment approve and return, and report approve are hidden from the requester/author on the client only (the server enforces separation of duties); stability reasons, comments and conclusions are sent untrimmed (the server trims); storage-condition activation and report creation show server refusals in toasts that disappear before 60 s (CLAUDE.md 6.4) |
| G31 cryovial label dialog pinned light (W5-1.1 Astra) | Sol | `CryovialReportPage` → `PrintLabelButton` → `PrintLabelsDialog` (`FormDialog`) inherits the report's `PinnedLightTheme`, contrary to CLAUDE.md §9.1 (interactive dialogs follow the ambient theme) |
| G32 monitoring-plan self-approval, server (Grp5 check) | User → backend PR | **Server gap confirmed**: `MonitoringPlanService.ApproveAsync` (~142) never compares the approver with `GeneratedByUserId` (equipment plan refuses at `EquipmentPlanService.cs:131`); `MonitoringPlanServiceTests.cs:58-59` approves with the generator. Fix: refuse same user + PostgreSQL GMP-triad tests |
| G33 working-standard self-return, server (Grp5 check) | User → backend PR | **Server gap confirmed**: `WorkingStandardService.SignOff.cs` `ReturnAsync` (~40) lets the preparer (holding `Samples.Review`) return their own assayed qualification and clear its preparation evidence. Fix: refuse `PreparedByUserId == userId` + PostgreSQL tests. G25, G18 (sample-level), G21 sign-offs, G30 verified CLOSED on the server (Astra, read-only) |
| G34 report signature time zone (W5-1.1 Astra) | Hydrogen, with V1 (separate GMP PR off main `fix/v1-audit-time-utc`) | Sample report and media/cryovial report signatures (`SampleReportPage.tsx` ~48, `reportPrimitives.tsx` ~46) call `formatDateTimeWithTimeZone` without a zone, so the signing time shows in the browser's zone (labelled) rather than UTC; CLAUDE.md 3.3.5. Fix with the Group 1 signer-manifestation batch; test from a non-UTC browser zone |
| V1 audit trail time label (user, 2026-12-18) | Hydrogen → separate GMP PR off main | `AuditResultsTable.tsx` ~96-102 prints the browser-local time with its zone, then a hard-coded "UTC" line under it. Fix: UTC in table and drawer, label from the formatter. The Phase 0 audit-search baseline (`auditSearch.printAdmin.characterisation.test.tsx`; matrix row 57, not 53) never asserted the timestamp text, so nothing wrong was pinned; it was a coverage gap |
| G35 media lot signature time without zone (V1 GMP review, 2026-12-18) | Inventory/media module batch (Phase 3) | `SelectedMediaLotWorkspace.tsx` ~58-66, ~759 format a signature time with local `getHours()` and no time zone. CLAUDE.md §3.3.5/§5.6 require UTC with an explicit zone. Fix: shared `formatUtcDateTime` (added by the V1 PR); test in a non-UTC zone. |
| G36 KPI profile signature shown as date only (V1 GMP review) | KPI module batch (Phase 3) | `ProfileHistoryDrawer.tsx` ~111 shows `signedAt.slice(0,10)`: no time, no zone (§3.3.5). Fix: `formatUtcDateTime`; test in a non-UTC zone. |
| G37 regulated time formatting consistency (V1 GMP review) | Each module's Phase 3 batch | Local time with zone (not mislabelled): `auditReview/formatAuditDate.ts` ~4-16 (own en-GB formatter, ignores Arabic) used at `AuditTrailReviewDetailPage.tsx` ~495, `AuditTrailReviewsPage.tsx` ~192/~242; `AuditHistoryDialog.tsx` ~146; `BiologicalWasteDestructionPage.tsx` ~135; `AccessReviewPage.tsx` ~34; `HplcMethodHistoryDialog.tsx` ~137; `ErpMessagesPage.tsx` ~102; `ManualCorrectionTasks.tsx` ~69. True UTC formatted by hand: `ApprovalWorkspaceDialog.tsx` ~252/~507 (`toUTCString()` prints GMT under a UTC label), `IdentificationManifestations.tsx` ~16/~30, `RetentionFields.tsx` ~13, `StabilityFields.tsx` ~74, `stability/ReportPage.tsx` ~116, `WebhooksPage.tsx` ~133. Move signature/audit times to `formatUtcDateTime` when each module is touched. |
| G38 raw hex badge on an interactive screen (W5-1.1 GMP review) | Testing workspace / outsourcing batch | `ExternalLabSubtitle` default `badgeBackground="#6b7280"` (`TestResultCards.tsx` ~56) is used on the interactive `OutsourcedPanel.tsx` ~211. Value unchanged by W5-1.1; move it to a status token (§9.1). |
| G39 two printouts follow the app theme (W5-1.1 GMP review; pre-existing) | Print/reports batch, user decision | `PrintableTable` and `EquipmentHistoryPrint` render differently in light and dark (`text.secondary`), unlike the CoA/reports which are pinned light. Decide whether these print views should be pinned light for paper output. |
| G40 directory independent/second signer label (W5-1.4, GMP QUESTION pinned) | Phase 2 signature dialog batch, user decision | `SignatureDialog` decides the "Signing password" label and help from `isDirectoryUser`, the logged-in actor's flag. An independent or second signer (`signerUsername`, `requireSecondSigner`, ERP `QaApprovalDialog`) who is a directory user sees only "Password", although the server verifies their MicroLIMS signing password (`ElectronicSignatureService.cs` ~70). Decide whether the signer-side label should follow the signer's account type. |
| G41 HPLC run deep link masks a refusal (W5-1.3 GMP review; pinned) | HPLC/ICP module batch (Phase 3) | `HplcInstrumentWorkspace.tsx` ~215 shows "Run not found or closed." when `GET /hplc-workspace/runs/{id}` returns 403, so a scope refusal looks like a missing record (pinned in `accessNotAvailable.test.tsx` ~821 as GMP RISK). Show the access-not-available state for 403 and keep "not found" for 404. |
| G42 sample report signature list not section-scoped (Group 1 GMP review; pre-existing) | Sample report batch | Top-level `summary.signatures` returns every section's signatures to a section-scoped viewer. Group 1's CoA uses it only for single-lab samples, so the certificate is safe. Decide whether the sample report should show only the sections the viewer may see, or label the out-of-scope ones. |
| G43 per-decision signature link for a future re-decide path (Group 1 GMP review) | Any batch that adds a reopen or re-decide path | `SampleSectionSignoff` keeps only the current decision signature ids. Today a section's decision cannot be replaced on the same sample (retests and new-sample requests create new samples), so all signatures bind. A future reopen or re-decide path for the same section must add a per-decision signature link (new column) before shipping. Comment at `SampleSummarySectionsBuilder.cs`; note in FS-RPT-010. |
| G44 sample history not section-scoped (W5-P GMP review; pre-existing) | User -> small backend batch, with G42 | `ReviewGateService.GetTimelineAsync` returns every laboratory's review events and the summary DTO drops the section, so a user limited to one laboratory sees the other laboratory's reviewer, decision, time and comment in the current Sample Summary history. Fix on the server (scope or redact by section, carry the section in the DTO). The pilot withholds the details when `allSectionsVisible` is false. |
| G45 two simultaneous incubation starts, server (W5-1.7 GMP review; pre-existing; code reading, not yet reproduced) | User -> backend batch | `IncubationStepRecorder.SelectMediaCoreAsync` (~56) and `PathogenConfirmationRecorder.StartSelectivePlatingIncubationCoreAsync` (~301) check for an open incubation and then insert, at READ COMMITTED with no row lock and no unique index. First steps are protected by the SOP-capture lock or the TestOrder update; for later steps both starts can commit, and the step can then never complete. Fix: lock the TestOrder row, add a partial unique index on open incubations (migration, existing duplicates reported first), 409 for the loser, PostgreSQL concurrency test that fails first. `TestWorkflowDialog.startIncubation` (~494) also lacks an in-flight guard. |
| G46 clickable test card wraps other controls (W5-1.7 Neon review; pre-existing) | Phase 3 testing workspace batch | `AssignedTestCard` is one focusable, unnamed clickable `Paper` around the Open Workflow button and the quick-setup drawer. Make the card a plain container with one named trigger. W5-1.7 only stops drawer clicks from opening the workflow and applies the preparation gate. |
| G47 archived sample PDF has no laboratory check (GAP-108) | User decided 2026-12-22 -> building, branch `gmp/w5-g47-archive-scope` | Access to all of the sample's laboratories: list and download. Some: sees only that a copy exists. None: nothing. A laboratory whose only trace is a "Not applicable" line does not count. Media and reference-strain archives unchanged. |
| G48 certificate signature line, laboratory only on the sample | Check first, then backend batch | Final certificate, single-laboratory sample reached only through `Sample.LabSectionId`: may print "Signature record unavailable" for a signed record. Check first. |
| G49 follow-ups of G42/G44 | Backend batch | G42/G44 follow-ups: certificate JSON still carries other laboratories' competency overrides, analysis comments and entered-by names; web report steps for limited viewers; event of a removed laboratory worded "not recorded"; `SampleSectionRollup.cs:60-81` copies one laboratory's reviewer to the sample; tests for a two-laboratory pathogen submit and an executable full-viewer PDF/Word comparison. |
| G50 flaky live-signal test | Test upkeep | `LiveSignalsPostgresTests.RevokedSession_ConnectionClosed` is an old flake (failed 2 of 3 alone on c75e7dab). |
| G51 ERP monitor and laboratory scope (G47 review; pre-existing) | User decision | `ErpMonitorService` payload view opens for a reader of any one of the sample's laboratories and shows the certificate file name, hash, decider, decision and all result rows. |
| G52 audit search has no laboratory scope (G47 review; pre-existing) | User decision | `AuditSearchService` returns rows of every laboratory to a holder of Audit.View, including the audit rows of archived records. |
| G53 archived report download is not audited (G47; pre-existing) | User decision | `GET /api/archived-records/{id}/download` leaves no audit row. |
| G54 deployment condition for G45 | Before the first deployment of G45 | Run the read-only duplicate check in migration `20261222073852_OneOpenIncubationPerOrderStep` on the live database. The migration refuses to install when an order and step has two open incubations, and no audited correction exists for finished samples: agree one with the user first. |
| G55 session confirmatory readings have no minimum incubation time (G45 review; pre-existing) | User decision | The multi-location pathogen session accepts a confirmatory reading before the configured minimum time; the single-test path refuses it. After G45 a start closes when its locations are read, so an early or late session reading raises a review exception and counts in the incubation KPIs. |
| G56 empty-type error body on file downloads (G47; pre-existing) | Later fix | `apiClient` does not decode a server error when the blob type is empty, so the server's message is not shown. |
| G57 slow dissolution test | Test upkeep | `DissolutionPanel.resultEntry.characterisation.test.tsx` times out at 20 s under parallel load (seen in two batches; passes alone). |
| G58 pathogen session gating around confirmatory groups (G45 review; pre-existing) | User decision, with G55 | Primary entry of a test is blocked while a confirmatory start is under its minimum time, so a location that grows later waits. The per-test view shows the confirmatory step as done after the first group closes, although completing the session is still blocked. |
| G59 closed sample accepted by incubation starts (G45 round 4; pre-existing) | Backend fix, check first | Only the session confirmatory start and the other session methods refuse a closed or cancelled sample. The per-test start and the batch start (`GroupedTestActionService`) have no such check. |
| G60 unchanged counts restamped (G45 round 4 review; pre-existing) | Backend fix, check first | `SaveResultMatrixCore` sets EnteredAt and EnteredBy on every cell sent, also when the value did not change, so the last person to save becomes the recorded reader of counts someone else entered. Attribution (ALCOA+). |
| G61 replacing a final identity can still deadlock (G45 follow-up) | Backend fix, with the review/approval lock item | The last biochemical entry, `CompleteSessionCoreAsync` and the reset lock the test order before the sample; replacing a final identity locks the sample first. Rare 40P01 error, a retry works. Cure: take the sample lock first there too. |
| G62 dialogs can be closed while saving (W5-2.1b) | **DONE** 2026-12-23 | `FormDialog`, `SignatureDialog`, `SignOffDialog` and many `FloatingDialog` callers can be closed while the request is in flight, so the answer is not seen. Done: closing is blocked until the server answers; after 30 seconds a warning with "Reload page". Open: 42 places that write from a raw `<Dialog>`, with their modules in Phase 3 (list in `REPORT-G62.md`). |
| G63 sample panel too wide on a phone (browser check 2026-12-22; pre-existing) | Phase 3, testing workspace | At 320 px the selected-sample panel is about 100 px wider than the screen and the page moves sideways. |
| G64 dialogs not yet on `AppDialog` (browser check 2026-12-22) | Phase 3, per module | About 50 files still use the raw MUI `Dialog`. Example: the pathogen session Reset dialog has no heading element in its title and does not focus Cancel. Also there: badges and chips inside some dialog titles, and the Compare dialog tabs are 36 px high in bench mode (target 48). |
| G65 button inside a button (browser check 2026-12-23; pre-existing) | Phase 3, monitoring | The monitoring plan calendar draws a button inside another button (React warning on `/monitoring-plan`); one admin table also has a `div` inside a `p`. Invalid HTML, unclear for screen readers. |
| G66 Reports overview shows 0 when loading fails, and invented percentages (W5-2.3; pre-existing) | DONE 2026-12-23 (own batch) | `OverviewService.ts`: the `catch` returns 0 for every tile, also Out of Spec; `deltaPercent` is 100, 0 or the raw count, drawn as a trend arrow with % although nothing is compared. Fix: show the load error; remove arrow and % (keep the caption line). CLAUDE.md 7.3, 9.3. |
| G67 dashboard panels show 100% on-time and 0 completed when there is no data (W5-2.3; pre-existing) | DONE 2026-12-23 (with G66; the server gives no value without finished incubations, CALC-083) | `AnalystPerformancePanel.tsx` 19-21, `CompletedTodayPanel.tsx` 18-19: missing metrics fall back to 100% or 0. Fix: blank while loading, "No data" or error otherwise. |
| G68 document control dashboard counts only the first 100 documents (W5-2.3; pre-existing) | Failed load DONE with G66 (audit panel loads separately, 403 no longer breaks the page); open: backend count endpoint | `DocumentControlDashboardPage.tsx` 82-107: five of six tiles, also overdue reviews, are counted in the browser from at most 100 rows. When loading fails, all six show 0 and "All current" under the error message. Fix: counts from the server; no numbers after a failed load (this part can go with G66). |
| G69 approved media tiles count differently from their list (W5-2.3; pre-existing) | Fix with inventory module | `ApprovedMediaListPage.tsx` 228-229: "In stock" uses OR where the filter uses AND; "Expiring soon" includes lots that are already expired; 0 is shown while loading. |
| G70 DetailTable and FilterBar options left out until a screen needs them (W5-2.4) | Phase 3, with the first module that needs one | Filter chips, "More filters", shortened cell text, expandable rows, grouped headings, clickable rows, custom heading content. Raw tables and ad hoc filter rows per module are listed in the W5-2.4 report. |
| G71 UV preview counts a missing standard purity as 100% and missing moisture as 0 (found in G66) | With the testing workspace module | `UvPanel.tsx` 459-460. Preview only: the server refuses a lot without purity (`UvRecorder.cs` 264). Fix: no preview value, with the reason; better, the value from the server (CLAUDE.md 1.2). |
| G72 acknowledgement dialog says "100% viewed" when the reading progress is not known (found in G66) | With the document control module, first item | `MyReadingListPage.tsx` 735 and the default in `DocumentAcknowledgementDialog.tsx` 42. The statement stands directly before a signed acknowledgement. Fix: say that the progress is not known. |
| G73 a failed load of OOS investigations looks like "no investigation" (found in G66) | With the testing workspace module | `SampleSummaryDialog.tsx` 324 and 580: when the first load or the reload after opening an investigation fails, the person who approves sees none. Checked: the server blocks approval, rejection and certificates on its own (`OosGate.cs`, `OosOpeningAndGatePostgresTests`). Fix: keep the list, add the opened one from the server's answer or show the load error. |
| G74 Reports overview prints "Analyst" when the name of the person is missing (found in G66) | With the reports module | `OverviewService.ts` `enteredBy`: a role in place of a name reads like an attribution. Fix: a dash or "Not recorded". |
| G75 about 45 lists are shown as empty when loading fails (found in G66) | Phase 3, each with its module | List with file and line in `.w5-artifacts/REPORT-G66.md` section 7 (copy: `briefs/w5-g75-silent-failures.md`). Most are choice lists (media, incubators, balances): the user sees no options and no reason. |
| G76 the reporting record says "Detected" when the biochemical test was negative (found in the G62 review) | **DONE 2026-12-23**, approved by the user, backend, also in `main` | Proven by a failing PostgreSQL test, then fixed: `ResultProjectionService` follows the recorded yes/no answer. `Result`, certificates and the public API were already right. Existing rows are not changed: they are mock data and need no correction (user, 2026-12-23); `scripts/2026-12-23-list-pathogen-result-mismatches.sql` (read-only) can list them. Tests: `PathogenReportedResultPostgresTests`. Do not use the backfill to correct them (G78). |
| G77 a biochemical result is accepted after the test is finished (found in the G62 review) | **NOT A DEFECT 2026-12-23** | The finding was wrong. Every pathogen step loads through `LoadOrderAndStepAsync`, which calls `RequireOrderNotFinalized`. Now proven by tests, also for two submissions at the same time. The screen is also right: `ANALYST_DECISION_ALREADY_RECORDED` can only come back after a reviewer return, when the form must open. |
| G78 the reporting backfill writes a result for tests that are not finished (found with G76) | **DROPPED by the user 2026-12-23** (all data is mock, cloud and local), backend, also in `main` | `ResultProjectionService.BackfillAsync` takes every test with any step result and does not check that the test is finished; a test still in incubation got "Not Detected" (seen in a temporary test, not kept). A pathogen session reset may also leave an old record behind (read by the reviewer, not run). Query 2 of the check script lists such rows. |
| G79 a pathogen step that is not the last one can be recorded on a voided or cancelled test (found by the Neon review of G76) | **DONE 2026-12-23**, approved by the user, backend, local only, also in `main` | Proven by failing PostgreSQL tests, then fixed: every pathogen and shared incubation or count step refuses a closed or superseded test before anything is written, locks the test first so a void at the same moment is seen, and shared enrichment leaves closed tests out (it used to set a voided test back to Pending). Reviewed by Opus twice. Tests: `ClosedTestPathogenStepPostgresTests`, `ClosedTestCountStepPostgresTests`, `ClosedTestBatchStepPostgresTests`. Session reset unchanged (G83). |
| G83 "Reset session" also resets voided, cancelled, rejected and approved tests of a sample that is still open (deletes their steps, sets them back to Pending) | **Kept as is, user decision 2026-12-23** | `PathogenSessionService.ResetSessionCoreAsync`. Found by reading during G79. Do not change it with G79. |
| G80 the analyst dashboard on-time rate (CALC-083) has no functional specification entry | Open, documents | Its tests carried a tag for a requirement that does not exist, which failed the tag check in the first full server run after G66; tags removed. QA to decide whether it needs an FS entry. |
| G81 older table quirks found in the W5-2.7 review, kept as they were | Open, screens, with the Phase 3 modules | Blank table when a saved or linked page number is past the last page; loading rows one column off on expandable tables; "Select all rows on page" not translated; phone cards have no expandable details or row highlight; tone border on the wrong side in Arabic for very long tables (`VirtualBody.tsx`); an export of selected rows on server-paged tables may miss rows from other pages. All by reading; details in `REPORT-2-7.md` (lead briefs folder). |
| G82 two shared parts stick out at phone width (seen in the state gallery at 390 px) | Open, screens, Phase 3 | `ResultSection` with a long title pushes its action 17 px outside; one loading skeleton is 39 px too wide. `DetailTable` also logs a developer warning about `:first-child`. |
| G84 an isolate can be added, sub-cultured or voided on a closed test (Opus review of G79; pre-existing) | **Done for voided samples with G88** (5a7dd304); open for tests that are cancelled, approved, rejected or replaced on a sample that is not voided | `IsolateService`, `IdentificationService` (~132) and `IdentificationAcceptance` (~135) check only that the isolate is open, not the status of its test. By reading. |
| G85 photos are accepted on a test replaced by a retest (Opus review of G79; pre-existing) | Backend fix, with G84 | `EvidencePhotoService` (~553) refuses closed tests but not superseded ones, and keeps its own copy of the closed status list. By reading. |
| G86 the record of a refused start is lost (Opus review of G79; pre-existing) | Backend fix, check first | `PathogenSessionService.EnsurePreparedAsync` adds a "TestStartRefused" audit row and then refuses; the transaction seems to roll the row back. By reading. |
| G87 confirmatory screen still offers locations of closed tests (Opus review of G79; pre-existing) | Phase 3, testing workspace | `GetEligibleLocationsForConfirmationAsync` does not leave out closed tests; a reading typed there is refused and holds up the save of the open tests. By reading; hard to reach. |
| G88 a voided sample can still be changed by many services (user rule of 2026-12-23: "No write actions can be done on any voided sample only read") | **Done 2026-12-23, local only** (5a7dd304), also needed in `main` | One central check when saving, clear refusals before signing or uploading. Exception decided by the user: moving, withdrawing and destroying the stored (retained) sample can still be recorded. A sample with an open OOS investigation cannot be voided; afterwards the investigation is read only. Cancelled, approved and rejected samples keep their rules. Covers G84, and G59 and G85 for voided samples. |
| G89 a voided stability sample blocks the stability report (Opus review of G88; pre-existing) | **Done 2026-12-24** (840eaf10), also needed in `main` | A voided sample can never complete a report. It is pulled again or, at time zero, linked again; after the window the Section Head signs a reason and a deviation is linked; when no replacement is possible the time point is closed as missed with a deviation. A voided retest that the report uses blocks it as well, judged per time point. The report lists the OOS investigations of a voided and replaced sample, without values. Small open points: when one time point has two tests with two different voided retests, the screen, deviation and report name only the first; with two voided retests the investigation line reads "retest sample A, B was voided". |
| G90 long administration lists have no paging (W5-3.1a) | **Done 2026-12-24** (W5-3.1b) | `RegisterTable` has an optional `label`; access review accounts, memberships, users and roles are paged. These lists have no table key, so no saved views or export (`UNKEYED_FILES` in `tableRegistry.test.ts`). |
| G91 administration dialogs close without asking (W5-3.1a) | **Partly done 2026-12-24** (W5-3.1b); rest open, Phase 5 at the latest | Done: setting, sign-in mode, maintenance, access review, test actions, company relink, second factor reset. Open: the other dialogs of `UsersPage` (profile, role, status, unlock, recovery, forced password) and role deletion. A setting saved without a signature can still be closed while the write runs. |
| G92 warning orange text and buttons are below 4.5:1 in the light theme (W5-3.1a browser check; pre-existing) | Theme, before Phase 5 | White on, or text in, `#ed6c02` gives 3.11:1: "Deactivate" on Organization, "Turn maintenance mode on" and the maintenance notice. The header search hint is 3.96:1. |
| G93 audit and signature times still in the browser zone on other screens | **Done 2026-12-24, local only** (user OK) | The V1/G34 fix (2405058a) is brought onto the Phase 3 stack: audit search, document audit, sample report and media/cryovial report signatures, and the retest signature on the CoA, in UTC. The CoA blocks keep the rule of `main`: only recorded signatures print a name and time. Still local time: the screens listed under G37, plus `ApprovalSignaturesCard`, OOS `PhaseOneSection` and `RetestPlanSection`, `NotApplicableTestsSection` and `SelectedMediaLotWorkspace`; each moves with its module. |
| G94 user actions need sideways scrolling at 1440 px (W5-3.1b browser check; pre-existing) | Phase 4 | Ten icons per row end outside the table frame. Move them to the row action menu of `RegisterTable`; the icons on phones are fine. |
| G95 two rules pinned as they were on users and roles (rows 52, 53) | **Done 2026-12-24** (user OK) | Administrator recovery needs a real reason and sends it trimmed. `RoleDetailPage` marks the codes a QA or R&D Manager role may not hold; one the role already holds stays ticked so it can be removed. The two "GMP RISK (pinned)" tests now test the fixed rule. |
| G96 customers: reactivation, version check and reason | **DONE 2026-12-24** (approved by the user; built by Sonnet, reviewed by the lead) | Inactive customers can be reactivated. `PUT /customers/{id}` refuses a stale version with 409. Edit, deactivate and reactivate need a reason (1-1000 characters), kept on the audit row; create does not. Migration changes the model snapshot only. |
| G97 error monitoring: a severity override or reopen asks for no reason or confirmation, and no action sends a record version (found in W5-3.1e; pre-existing) | Low; operational data, not a GxP record. Needs backend work if wanted | `IncidentRowDetail.tsx`, `ErrorMonitoringService.ts` |

## 7. Risks specific to this split

| Risk | Mitigation |
|---|---|
| Two builders edit the same file | Explicit file lists; Lead owns barrels, baselines, `common.json`, `ar`, `02`; shared primitives create/adopt separately |
| Shared change breaks an untested consumer | Phase 0 baseline (0.2, 0.4) must pass unchanged after every Phase 2 batch; full vitest every batch |
| Builder-created files block git cleanup | Commit, continue in a fresh worktree; cleanup only with user OK |
| Advisors disagree | Lead decides on evidence; GMP disagreement goes to the user |
| Machine load | No gate while a builder runs; vitest `--maxWorkers=2` |
| Usage limits | The other builder takes over from the report |
