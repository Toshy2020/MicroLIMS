# 01 — Current UI audit report

**Audit date:** 2026-12-09 · **Code baseline:** `origin/main` `030ffa7a` · **Scope:** the whole frontend (`frontend/src`, ~799 non-test `.tsx` files, ~90k lines, 586 test files) · **Status:** audit only — no production code, API, schema or dependency was changed.

Companion documents: `02` screen inventory · `03` navigation · `04` GMP matrix · `05` IA proposal · `06` design system · `07` roadmap · `08` regression tests. Screenshots: `screenshots/` (index in `screenshots/README.md`).

---

## 1. Executive summary

MicroLIMS already has a capable component kit (`LabPage`, `PageHeader`, `RegisterTable`, `StatusBadge`, `SignatureDialog`, `GatedAction`, `EmptyState`, `KpiStrip`…), real light and dark themes, a bench mode with 48 px targets, Arabic RTL, and strong GMP plumbing (server-gated actions with reasons, e-signatures, change control, row-version concurrency, live record-changed banners). Six modules (identification, stability, retention, auditReview, erp, myWork) use the kit consistently.

The problems are **fragmentation and findability**, not missing capability:

1. **Two of everything.** 113-146 files use raw MUI tables against 57 on `RegisterTable`; four dialog patterns plus ~55 raw `<Dialog>`s; 9+ local status badges; 7 local KPI card families; 11 local pickers; three signature dialog implementations; 37 tab strips styled six different ways.
2. **Navigation grew by module, not by task.** 8 groups and ~75 items; lab-specific duplicates; a configuration page reachable only by URL (Specifications); three items called "Audit Trail"; refused routes silently land on My Work.
3. **Theme leaks.** 57 `palette.mode === "dark"` ternaries in 35 files, 52 raw hex values (mostly print), 186 inline `style` uses, an off-palette dark table header, a declared but never-loaded font.
4. **Very large screens.** 32 files over 800 lines; the two most important bench/review dialogs are 1,553 and 996 lines and open further dialogs.
5. **A few GMP display gaps that pre-date this work** (CoA PDF signature times without a time zone, a client-written signature meaning, a missing `autoComplete` on the signature password, the known optimistic incubation start) — listed in `04` §4 for separate decisions.

The production-data audit (`docs/ux-audit-2026-11-production-data.md`) adds the user-impact view: bench rework is ~1%, but results wait **41.7 h (median) for review**. The redesign should therefore concentrate on queue visibility and fast, safe review/approval, and keep bench screens stable.

---

## 2. Architecture and workflows (as built)

| Area | Finding | Evidence |
|---|---|---|
| Stack | React 19.3, TypeScript 6.0, Vite 8.3, MUI 9.5, Emotion, react-router 7, axios, i18next 26, recharts 3, sonner, SignalR, Vitest 5 | `frontend/package.json` |
| Shell | `MainLayout` = Header + Sidebar (collapsible rail, mobile drawer) + skip link + `<main>` + per-route error boundary; forced password/signing-password/MFA redirects; idle timeout | `layouts/MainLayout.tsx` |
| Routing | ~150 routes, all `lazy()`; permission guard `PermissionRoute` (any-of) | `routes/AppRoutes.tsx`, `routes/PermissionRoute.tsx` |
| Data | single `apiClient` (coalesced token refresh, server-message translation); `useApi` with abort; `ifMatch` / `withChangeReason` / `withChangeControl` helpers | `services/apiClient.ts:220-275`, `hooks/useApi.ts` |
| Permissions | permission codes (`useHasPermission`); 7 base roles + custom roles; lab scope via `useMyLabs` | `contexts/AuthContext.tsx`, `hooks/useMyLabs.ts` |
| Live | SignalR hub drives My Work badge, record-changed banners, availability refresh | `contexts/LiveContext.tsx`, `hooks/useRecordChanged.ts` |
| Theme | light/dark palettes, 8 status tones, 22 chrome tokens, bench theme, `PinnedLightTheme` for print | `theme/*` |
| i18n | English + Arabic, RTL via stylis plugin; print pages forced English/LTR | `i18n/LanguageProvider.tsx` |
| Offline / bench | drafts, photo queue, wake lock, barcode scan | `services/drafts`, `services/photoQueue.ts`, `hooks/useWakeLock.ts` |

Core lab workflow through the UI: **receive** (Receive sample → multi-sample grid) → **assign** (analyst per test) → **prepare** (preparation confirm, signed) → **incubate** (media lot + incubator selection) → **record** (count readings / qualitative / pathogen steps / physchem panels; server calculates) → **review** (SampleSummaryDialog, SoD-checked, signed) → **approve / reject / retest** (signed decision) → **CoA / report**. Side workflows: OOS investigation, quality events, media preparation/GPT/release, reference strains, materials and equipment, solutions and working standards, HPLC/ICP runs, document control, stability, retention, EM monitoring and analytics, competency, administration.

---

## 3. Reusable components (keep and build on)

| Component | Files using it | Verdict |
|---|---|---|
| `RegisterTable` (797 lines: sort, paging, CSV export, saved views, density, selection, virtualisation) | 57 | Keep as the register; split internally |
| `PageHeader` / `LabPage` | 63 / 43 | Keep; make mandatory |
| `StatusBadge` + `STATUS_TONE` | 91 | Keep; add icon per tone |
| `SignatureDialog` | 69 | Keep behaviour; align the 2 other signature dialogs |
| `FloatingDialog` / `FormDialog` / `ConfirmationDialog` | 109 / 34 / 42 | Put a common base under them |
| `GatedAction` / `useActionAvailability` | 6 (+ menu item) | Keep; use for every regulated action button |
| `EmptyState`, `LoadErrorAlert`, `PartialOutageBanner`, skeletons | 26, 22, 21, 33 | Keep; mandatory for 9 states |
| `KpiStrip` / `SummaryTiles` | 9 / 8 | Keep one; move `SummaryTiles` to `components/lab/` |
| `FilterBar` | 18 | Keep as the only filter pattern |
| `AuditHistoryDialog`, `SignedTimeline`, `RecordChangedBanner` | various | Keep; standard slots in record header |
| Shared pickers, date/time fields | 2-37 | Keep; make pickers share one base |
| `PrintableTable`, `PrintButton`, `PinnedLightTheme` | 4-5 | Keep for print only |

Named in CLAUDE.md but **not present**: `DataTable` (RegisterTable is the only table primitive); `SummaryTiles` lives under `components/configHierarchy/`, not `components/lab/`.

---

## 4. Technical debt (ranked by impact on the redesign)

| # | Debt | Numbers / evidence |
|---|---|---|
| D1 | Raw tables outside the kit | 113-146 files with `<Table>` vs 57 on `RegisterTable`; 37 non-RegisterTable pages without pagination |
| D2 | Dialog fragmentation | 4 patterns + ~55 raw `<Dialog>`; ≥ 20 dialogs open another dialog; inventory has tab → dialog-with-tabs → dialog → dialog |
| D3 | Status / KPI / picker duplicates | 9+ local badges, raw `<Chip>` in 170 files; 7 local KPI families; 11 local pickers |
| D4 | Theme leaks | 57 mode ternaries (35 files); 52 hex (12 files); 186 inline `style` (56 files); dark `tableHeaderBg #424242`; legacy `brandColors` export; Inter declared, not loaded; only h4-h6 defined |
| D5 | Large files | 32 non-test `.tsx` > 800 lines (top: workspace page 1,622-1,762; `TestWorkflowDialog` 1,553; `DocumentDetailPage` 1,482) |
| D6 | Inconsistent page anatomy | 17 pages without `PageHeader`/`LabPage`; 6 tab styles and 3 tab mechanisms; primary actions in 4 different places |
| D7 | Loading / error / empty states | `CircularProgress` in 107-154 files vs skeleton primitives in ~30; raw error `Alert` in ~240 files vs `LoadErrorAlert` in 22 |
| D8 | Test coupling to markup | 534 `fireEvent` calls (62 files); 106 project-module mocks; `vi.mock(` 909 calls in 378 files |
| D9 | Types and hooks | 93 `any` in source (baseline); 29 `eslint-disable`, 28 of them `exhaustive-deps` |
| D10 | i18n | 765 hard-coded literals (303 in testingWorkspace) |
| D11 | Route constants | `routes/routes.ts` incomplete; GC subtree duplicates HPLC; mixed relative/absolute paths |
| D12 | Known GMP-UI debt | optimistic incubation start (`AssignedTestCard.tsx`); see `04` §4 |
| D13 | Dependencies | `@mui/x-date-pickers` used by one component; `react-is` has no source import (check with `knip` before removing) |

---

## 5. Usability and visual inconsistencies

From code review (screen-level evidence in `02` and screenshot observations in `screenshots/README.md`):

| # | Issue | Examples |
|---|---|---|
| U1 | Same task, different layout: primary action sometimes in the header, sometimes in a flex box, sometimes an inline form above the table, sometimes in a Paper toolbar | `DocumentLibraryPage.tsx:397-415`, `UsersPage.tsx:353`, `RolesPage.tsx:53`, `OrganizationPage.tsx:234` |
| U2 | Heading scale differs by module (document-control dashboards use h3/h4 numbers; help/auth pages own h4/h5) | `DocumentControlDashboardPage.tsx:175-307`, `HelpPage.tsx:74` |
| U3 | Page width and padding vary (maxWidth 800/900/960/1000/1100/1400; extra `pb:4`/`p:3` roots) | `DiscussionDetailPage.tsx:196`, `HplcSampleEntryPage.tsx:205` |
| U4 | Six tab styles | `Reports.tsx:60-76`, `EquipmentInventoryPage.tsx:284`, `ItemWorkspace.tsx:231` |
| U5 | Deep modal stacks on key workflows | `TestWorkflowDialog` → grid dialogs → step dialogs; `SampleSummaryDialog` → close/return/retained dialogs; `EquipmentDetailsDialog` (4 tabs) → calibration → upload |
| U6 | Mixed surfaces and density: Card vs Paper vs outlined; `fontSize: 12` literal 1,090 times; radius literals 1/1.5/2 | documentControl (21 Card, 36 Paper, 107 outlined) |
| U7 | Status shown differently per module (pills, chips, badges) | `StatusPill.tsx`, `EmMarkerStateBadge.tsx`, `SampleLifecycleBadge.tsx` |
| U8 | Loading spinners instead of skeletons; error alerts without retry | documentControl 70 spinners; `IntegrationsPage.tsx:130` |
| U9 | Hard-coded English on screen | `pages/Section.tsx:49,54`, `reportPrimitives.tsx:113` |
| U10 | Only `window.confirm` in the app (not themed, not accessible like the rest) | `SupplierAttributesSection.tsx:138` |
| U11 | Navigation findability and naming (see `03`) | Specifications URL-only; 3 "Audit Trail"; duplicated lab items |
| U12 | No focus move after navigation; mobile drawer without nav landmark | `03` N21-N22 |
| U13 | Runtime: sidebar ~2,000 px tall; persistent MFA banner; locked actions look like faded primary buttons; doubled status words; ~110-130 px register rows; columns cut at 768 px; clipped audit table with raw `xmin` values; heuristic DOM checks flag low contrast (54 light / 14 dark hits), small targets (111 pages), missing `<h1>` (55 pages), unlabelled inputs (10 pages) | `screenshots/README.md` R1-R12 |

---

## 6. Test baseline

See `08-regression-test-strategy.md` §1. Summary: lint 0 errors / 211 warnings; `tsc -b` pass; debt and i18n ratchets exactly at baseline; Vitest 579 files / 3,298 tests passed in the full run, 12 files failed to start under machine load and passed on re-run (one only when run alone). Backend suites were not run (no backend change).

---

## 7. What to keep (do not lose in the redesign)

Server-explained gated actions; e-signature flows with meaning and second signer; change-control prompt; row-version + live change banners; bench mode; Arabic RTL with English print; Ctrl+K search with barcode scan; favourites and recents; per-user remembered tab, lab and table views; first-login tour and page help; skip link; reduced-motion support; the clean modules as templates.
