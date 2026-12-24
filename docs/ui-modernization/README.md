# MicroLIMS UI Modernization — Pre-modernization audit

**Date:** 2026-12-09 (audit), 2026-12-16 (approval) · **Code baseline of the audit:** `030ffa7a` · re-baselined on `3114884f` (`08` §1, `10` §1)
**Status:** audit, IA and design system approved 2026-12-16 with the execution plan [`10-execution-plan.md`](10-execution-plan.md). This folder changes no production code, API contract, database schema or dependency.

Approved direction (2026-12-09): hybrid enterprise/operational LIMS design; full UI/UX restructuring; light and dark themes; keep the existing React + TypeScript + MUI frontend.

## Interactive prototypes

Open [Receiving](receiving.html), [Testing workspace](workspace.html) or [Users and access](access.html) locally. All three use synthetic examples and have no connection to production.

### Users and access

Follow [a user](screenshots/prototype-access.png) to [their role](screenshots/prototype-access-roles.png), then select [a permission](screenshots/prototype-access-permissions.png) to compare roles. The preview switch simulates visibility only. The permission list contains a subset of example grants and cannot determine effective access.

The current [routes](../../frontend/src/routes/AppRoutes.tsx) separate Users.Manage from Roles.Manage. Preserve the two entry points and authorize each data request independently in any implementation. [RolesPage](../../frontend/src/modules/roles/RolesPage.tsx) currently requests users for member counts even when the route only requires Roles.Manage. Omit the request and counts without Users.Manage. Never represent unavailable counts as zero.

The prototype omits changes and signing. Preserve reason requirements, section and area membership, reauthentication, audit and version handling in production. Check the QA and R&D independence rules on both create and edit. [CreateRolePage](../../frontend/src/modules/roles/CreateRolePage.tsx) passes forbidden codes to the matrix, while [RoleDetailPage](../../frontend/src/modules/roles/RoleDetailPage.tsx) currently passes only the segregation rules. This difference concerns UI guidance and does not establish a server authorization failure.

## Deliverables

| # | Document | Content |
|---|---|---|
| 01 | [Current UI audit report](01-current-ui-audit.md) | architecture, reusable components, technical debt, usability and visual inconsistencies, test baseline |
| 02 | [Existing screen inventory](02-screen-inventory.md) | every module: screens, tabs, dialogs, roles, workflow, size, shared vs ad-hoc patterns |
| 03 | [Navigation assessment](03-navigation-assessment.md) | routes, menu tree, roles and permissions, 24 findings |
| 04 | [GMP workflow protection matrix](04-gmp-workflow-protection-matrix.md) | 60 inventory rows, some grouping multiple actions × controls; shared GMP mechanisms; signature manifestation; existing gaps G1-G10; per-screen protection checklist |
| 05 | [Proposed information architecture](05-information-architecture.md) | new menu structure, role landing pages, record pages, open decisions |
| 06 | [Proposed design system](06-design-system.md) | tokens (light/dark, two densities), typography, component catalogue, layout patterns |
| 07 | [Prioritized implementation roadmap](07-implementation-roadmap.md) (original proposal, superseded for execution by 10) | phases 0-5, module order, separate GMP-fix track, risks |
| 08 | [Regression test strategy](08-regression-test-strategy.md) | baseline, test layers, GMP characterization tests, per-batch gate, acceptance criteria |
| 09 | [UX review and pilot plan](09-ux-review.md) | 2026-12-12 follow-up, design corrections, scope and recovery tests, acceptance evidence |
| 10 | [Execution plan](10-execution-plan.md) | approved 2026-12-16: re-baseline, decisions, builders and advisors, batches W5-0 to W5-5.3, per-batch gate, GMP-fix track |
| 11 | [Effective access](11-effective-access.md) | W5-0.1: every route vs its menu item and guard; known mismatches and new findings, pinned by tests |
| — | [Screenshots](screenshots/README.md) | 22 curated screens light/dark (+ 768 px), runtime findings R1-R12, full capture index |

## Project skills (in `.claude/skills/`, committed via a narrow `.gitignore` exception)

| Skill | Purpose |
|---|---|
| `microlims-gmp-ui-guardrails` | keeps ALCOA+, audit trail, e-signatures, permissions, SoD, workflow transitions and immutable records intact during UI work; never simplify a workflow by removing a GMP control |
| `microlims-frontend-architecture` | verified React/TS/MUI conventions, shared components, tokens, API/auth/concurrency/i18n patterns; prevents duplicate components and new dependencies |
| `microlims-ui-modernization` | the redesign method: audit → lock behaviour → map to design system → migrate presentation → theme → prove → record; batch order and acceptance criteria |

All three defer to `CLAUDE.md`.

## Decisions needed before implementation

Answered on 2026-12-16; see [`10-execution-plan.md`](10-execution-plan.md) §2. The list below is kept as originally asked.

1. Approve (or change) the audit, the IA (`05`) and the design system (`06`).
2. IA questions Q1-Q5 (`05` §5): keep URLs in Phase 1; add review/approval queue views; where Document Control configuration lives; global lab switcher; sample record page timing.
3. Design system: drop the unloaded Inter font for the system stack (no new dependency)?
4. Screenshot / visual-regression tooling: keep outside the repo, or add `playwright-core` as a dev dependency? Optional `axe-core` for accessibility checks?
5. GMP gaps G1-G10 (`04` §4): which to fix, and when (behavior changes require separate approval — not part of the visual work).

## Original verification (2026-12-09, historical results only)

| Check | Result |
|---|---|
| `npm run lint` | 0 errors, 211 warnings (exit 0) |
| `npx tsc -b` | pass |
| `npm run debt:check` | pass — 534 / 106 / 93 / 21 (= baseline) |
| `npm run i18n:check` | pass — 765 (= baseline) |
| `npx vitest run --maxWorkers=4` | 579 files / 3,298 tests passed; **12 files did not start** (worker start-up timeout under machine load, exit 1). Re-run of the 12: 11 passed; 1 file had 2 load timeouts, then passed 18/18 alone. |
| `npm run build` | not run (no code changed) |
| Backend `dotnet test` (incl. PostgreSQL) | **not run** — no backend change. The API was built (Release, 0 errors) only to run the app for screenshots. |
| Live app | API + Vite against disposable DB `microlims_uiaudit` (port 54329); 6 users, 17 samples, fake data through the app's own API; ~1,030 screenshots |

Code facts in these documents were gathered by read-only code research and spot-checked by hand where they drive a recommendation (route guard, focus handling, tokens, signature dialog, PDF time format, record-version check, meaning text). Counts from different searches differ slightly; ranges are given where they do.
