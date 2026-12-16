# 08 — Regression test strategy

**Goal:** prove after every redesign batch that (1) every GMP control in `04-gmp-workflow-protection-matrix.md` still works, (2) no API call changed, (3) nothing broke for any role, theme, language or density, and (4) accessibility did not regress. CLAUDE.md §4 (anti-fake testing) is binding for every new or changed test.

---

## 1. Baseline (measured 2026-12-09 on `origin/main` `030ffa7a`, Windows, Node 22)

| Check | Command (from `frontend/`) | Result |
|---|---|---|
| Lint | `npm run lint` | **0 errors, 211 warnings** (exit 0) |
| Types | `npx tsc -b` | **pass** (exit 0) |
| Test-debt ratchet | `npm run debt:check` | **pass** — fireEvent 534, project mocks 106, `any` in source 93, `any` in tests 21 (all = baseline) |
| i18n ratchet | `npm run i18n:check` | **pass** — 765 hard-coded literals (= baseline) |
| Unit/component tests | `npx vitest run --maxWorkers=4` | **579 files / 3,298 tests passed**, but **12 files never started** ("Timeout waiting for worker to respond"; exit 1) — the machine was also running the API, Vite and a headless browser. Re-run of those 12 with `--maxWorkers=2`: 11 files passed; `testPayloadFixtures.characterisation.test.tsx` had 2 timeouts under load and then passed **18/18 alone** (159 s). No assertion failure seen. Full run took 25 min 40 s. |
| Build | `npm run build` | not run in the audit (no code changed) |
| Backend suites | `dotnet test …` | **not run** — this audit changed no backend code |

**Re-baseline (2026-12-16, `origin/main` `3114884f`):** lint 0 errors, 204 warnings; debt ratchet fireEvent 365, project mocks 88, `any` in source 93, `any` in tests 18; i18n 765 literals; CI Vitest (Linux) 625 files / 3,592 tests, 0 failures. These numbers replace the table above as the W5 starting point.

Test inventory (2026-12-09): 591 Vitest files (~3,460 tests). Lesson for every batch: run the full suite on an otherwise idle machine, or worker start-up timeouts show up as errors; `testPayloadFixtures.characterisation.test.tsx` is slow (≈160 s) and is the first to time out under load. Shared tests that read every module (e.g. `FieldHint.test`) mean a **full** suite run is needed after any batch, not only the module's tests.

## 2. Test layers

| Layer | What it proves | Tooling (already installed) | When |
|---|---|---|---|
| L1 Existing component tests | current behaviour | Vitest 5, Testing Library, user-event | every batch, full run |
| L2 **GMP characterization tests** | each matrix row's controls: signature opens and its password reaches the service call; required reason blocks submit; gate shows server reason; 409 shows reload; state shown only after server answer | same; mock only the `services/` module or `apiClient` (Rule 4.5) | written in Phase 0 for rows without coverage; must pass unchanged across the redesign |
| L3 API contract guard | compare URL, method, query, body, version and reason headers, request count and sequence | Exercise real service adapters with an apiClient boundary mock. A clean services diff alone misses changed caller arguments. Use synthetic credentials and redact captured evidence. | every batch |
| L4 Visual regression | layout, theme, overflow, empty/loading/error states | screenshot harness (route × role × theme × 1440/768) on a disposable fake-data DB; before/after attached to the PR; human review | every module batch |
| L5 Accessibility | keyboard, names, landmarks, focus, contrast | Testing Library role/name queries in L1/L2; token contrast script (Phase 0.4); manual keyboard pass; `axe-core` (dev dependency, approved 2026-12-16, D4) | Phase 1 shell; each module; Phase 5 full pass |
| L6 Role walkthrough (E2E smoke) | real flows still work end to end with real audit and signatures | scripted browser walk on the disposable DB: receive → prepare → incubate → record → review → approve; void; media release; document approve — as analyst, reviewer, section head, QA, admin | end of each phase, and before release |
| L7 Backend + PostgreSQL | unchanged backend | `dotnet test` incl. `[PostgresFact]` (CLAUDE.md §2) | CI every batch per §4. Also run locally for regulated changes and backend fixes. Zero skipped PostgresFact tests in the database run |

## 3. GMP characterization tests — first wave

Ordered by risk (row numbers from the matrix). For each: one positive path and the listed negative cases.

| Rows | Screen | Must prove |
|---|---|---|
| 2, 3, 4 | Edit sample / Void / Add laboratory | signature required; reason required; QA second-signature retry on `Erp.CorrectionApprovalRequired`; `If-Match` sent on correct |
| 13, 14, 15 | Count result, qualitative, physchem panels | values sent as typed (no client calculation); qualitative has no pre-selected answer and Sign stays disabled until every row is chosen; signature where required |
| 12 | Incubation start | status/end time shown only from the server response (after the G4 fix) |
| 21, 22, 23 | Return / review / approval | gate shows the SoD refusal text from the server; signature meaning shown; decision sent with signature; retention version sent when present |
| 34 | Media release / reject | release gated; signature; server refusal shown |
| 47, 49 | Document approval / void | signature dialog; note ≥ 10 characters enforced at submit; availability gate |
| 51-53 | User role / admin actions / role permissions | signature where present; reason required |
| shell | Routes and menu | each menu item's permission equals its route guard; blocked route shows the access page (after 1.3); focus moves to `<h1>` on navigation (after 1.2) |

Each test: separate render per scenario, assertions on the service-boundary mock (URL, payload, headers) **and** on what the user sees; mutation self-check (Rule 4.7) — invert the guard or drop the `await` and confirm the test fails.

## 4. Per-batch gate (definition of done for a UI batch)

1. `npm run lint` — 0 errors; warnings not above baseline.
2. `npx tsc -b` — pass.
3. `npm run debt:check` and `npm run i18n:check` — at or below baseline; lower the baseline (`debt:update` / `i18n:update`) when the batch removed debt, never raise it.
4. `npx vitest run --maxWorkers=2` — full suite green on every batch (not only shared ones); report files/tests counts. (`--maxWorkers=4` timed out 12 files under load in the audit.)
5. `npm run build` — pass.
6. Services diff = 0 lines (or an approved API change in a separate PR).
7. Screenshots before/after (1440, 768 and 320 px, 200% zoom, light and dark, Arabic for touched screens, bench density where relevant) and axe results attached.
8. Protection checklist (`04` §5) ticked for every matrix row touched.
9. CI green (both CI runs, including the PostgreSQL run, even for frontend-only PRs).

## 5. Acceptance criteria for a redesigned screen

- Uses the shared primitives (`06` §3); no new local table/dialog/badge/KPI/picker.
- Accounts for all 9 states with any exclusions justified per screen (CLAUDE.md §9.2) — checked in the state gallery and on the real screen.
- WCAG 2.2 AA in both themes: text ≥ 4.5:1, UI ≥ 3:1, targets ≥ 24 px (48 px bench), visible focus, keyboard-only operable, status never by colour alone, errors persist until resolved, failed submit keeps safe input. Clear credentials and never replay a signature. See [09](09-ux-review.md) for recovery scenarios.
- Regulated times show the time zone; identifiers monospace; numbers tabular.
- Works in Arabic RTL; print pages unchanged.
- No raw hex, no `palette.mode` ternary, no `any`, no `eslint-disable`, no `style={{}}` added.
- Every GMP control on the screen behaves exactly as before (L2 green).

## 6. Environments and data

- Disposable PostgreSQL database on the local test cluster (port 54329), created per walkthrough, dropped afterwards. **Never** production, never the developer's working database.
- Fake data only, created through the application's own API/UI so audit trails and signatures are real (rule from `documents/Screenshots/SCREENSHOT_PLAN.md`).
- Screenshots and credentials stay outside the repository; only curated, fake-data screenshots are committed.
