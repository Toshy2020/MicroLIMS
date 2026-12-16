---
name: microlims-ui-modernization
description: Use for any MicroLIMS UI modernization / redesign work - auditing a screen, restructuring navigation or information architecture, applying the light/dark design tokens, migrating a module to the shared components, capturing before/after screenshots, or deciding whether a redesigned screen is done. Defines the redesign method, batch order and acceptance criteria so every department's screens are modernized the same way.
---

# MicroLIMS UI modernization method

Binding order: CLAUDE.md → this skill → third-party UI skills (`ui-ux-pro-max`, `frontend-ui-engineering` are advice only; where they conflict with CLAUDE.md, follow CLAUDE.md and propose a CLAUDE.md edit). Use together with **`microlims-gmp-ui-guardrails`** (what must not be lost) and **`microlims-frontend-architecture`** (how the code is built).

Approved direction (user, 2026-12-09): hybrid enterprise/operational LIMS; full UI/UX restructuring; light and dark themes; keep the existing React + TypeScript + MUI frontend. Audit and proposals: `docs/ui-modernization/` (01 audit, 02 screen inventory, 03 navigation, 04 GMP matrix, 05 IA, 06 design system, 07 roadmap, 08 regression tests, 09 UX review, 10 execution plan). The audit, IA, design system and `10-execution-plan.md` were approved on 2026-12-16; follow `10` for batch order, builders, advisors and the per-batch gate.

## Hard limits for every batch

- No API contract change, no database/schema change, no removed or simplified GMP workflow, no mock data, no major dependency upgrade or new library without written justification and approval, no replacing working functionality.
- Existing URLs keep working (add redirects for any moved route).
- One module or one primitive per PR; merge only when CI is green.

## The method, per module

1. **Audit the screen** — open its rows in `02-screen-inventory.md` and `04-gmp-workflow-protection-matrix.md`. Capture *before* screenshots: each route × relevant roles × light/dark × 1440 and 768 px, plus Arabic for text-heavy screens, plus key dialogs open. Note the 9 states it shows or misses.
2. **Lock the behaviour** — make sure characterization tests exist for every GMP row on the screen (`08` §3). Write missing ones first, against the *current* code, and see them pass before touching layout.
3. **Map to the design system** — list each local element and the shared primitive that replaces it (`06` §3): page → `LabPage`/`PageHeader`; records → `RecordHeader`; lists → `RegisterTable`; read-only/entry tables → `DetailTable`; status → `StatusBadge`; KPIs → `KpiStrip`; dialogs → `AppDialog` family; filters → `FilterBar`; empty/error/loading → `EmptyState`/`LoadErrorAlert`/skeletons. Choose the layout pattern: Queue, Register, Record, Workbench, Configuration, Dashboard or Print (`06` §4).
4. **Migrate presentation only** — move markup onto the primitives; keep handlers, service calls, gating, signature and concurrency wiring as they are. Split very large files by extracting presentational pieces, not by rewriting logic.
5. **Theme both modes** — only `theme.palette.*`, `theme.custom.status`, `theme.custom.chrome` (+ new surface/border tokens once added). Remove `palette.mode` ternaries, raw hex and inline `style` in the files you touch. Print/CoA stays `PinnedLightTheme`.
6. **Density** — check office and bench density (bench: 48 px targets) for bench screens.
7. **Accessibility** — one `<h1>`; `SectionTitle` for sections; labelled controls; icon buttons with record-specific `aria-label`; focus order; Escape closes overlays; status never by colour alone; errors persist until fixed; failed submit keeps input; dirty-form guard on close/navigation.
8. **Prove it** — run the per-batch gate (`08` §4); capture *after* screenshots with the same matrix and compare; tick the protection checklist (`04` §5).
9. **Record** — update `02-screen-inventory.md` (module status), `08` baseline numbers if the ratchets went down, and the user manual screenshot list if a documented screen changed.

## Navigation and IA work

- Change the menu in `routes/menuConfig.ts`; keep each item's permission identical to its route guard in `routes/AppRoutes.tsx`.
- Follow the target tree in `05-information-architecture.md`: work-type groups; one entry per screen with the lab chosen by the header lab switcher; Laboratory configuration and Administration always separate.
- Labels in sentence case, translated (`en` + `ar`), no duplicates; three audit entries named by scope (System audit trail, Document audit trail, Audit trail reviews).
- A blocked route shows the access-not-available page, never a silent redirect.

## Screenshots

- Disposable database on the local test cluster (port 54329), fake data created through the app's own API/UI, never production (rule in `documents/Screenshots/SCREENSHOT_PLAN.md`).
- Browser: `playwright-core` with a locally installed Chromium-based browser, headless, throwaway profile.
- Naming: `<role>/<NNN>-<route-slug>[-<state>]-<light|dark>[-768].png`. Keep raw sets outside the repo; commit only curated fake-data shots under `docs/ui-modernization/screenshots/`.
- Stop the API, Vite, browser and the disposable database when done.

## Batch order (summary; `10-execution-plan.md` is authoritative)

Phase 0 safety net → Phase 1 foundation (tokens, shell a11y, access page, menu IA, signature autocomplete, optimistic-incubation fix) → Phase 2 primitives → Phase 3 modules: admin/publicApi → notifications/messages/help → reports/kpi → stability/retention/identification/auditReview/erp/myWork → inventory → laboratoryConfiguration → documentControl → quality/OOS/competency/monitoring/EM → HPLC/ICP/standards/solutions → receiving → testing workspace (last) → Phase 4 queues and record pages → Phase 5 validation.

## Done means

All acceptance criteria in `08` §5 met, per-batch gate green with exact counts reported, before/after screenshots attached, GMP rows unchanged in behaviour, and the user has seen the result. Report what was run and what was not (CLAUDE.md §7.5).
