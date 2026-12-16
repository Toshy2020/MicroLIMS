# 03 — Navigation, routes and roles assessment

**Audit date:** 2026-12-09 · **Code baseline:** `origin/main` at `030ffa7a` · **Status:** audit only, no code changed

All paths are under `frontend/src/` unless marked **BE** (backend). Sources: `routes/AppRoutes.tsx` (AR), `routes/menuConfig.ts` (MC), `routes/routes.ts`, `routes/PermissionRoute.tsx`, `hooks/useMenuGroups.ts`, `components/Sidebar.tsx`, `components/Header.tsx`, `layouts/MainLayout.tsx`, BE `MicroLIMS.Domain/Enums/RoleType.cs`, BE `MicroLIMS.Persistence/Seed/DbSeeder.cs`, BE `PermissionConstants.cs`.

---

## 1. How navigation works today

| Mechanism | What it does | Where |
|---|---|---|
| Route tree | ~150 routes. Every page is `lazy()`-loaded. One `<Suspense>` around all routes, plus an `AppErrorBoundary` keyed by path around `<Outlet/>` in MainLayout. | AR:18-170, `layouts/MainLayout.tsx:472` |
| Route guard | `PermissionRoute` takes one code or a list (any-of). On failure it **silently redirects to `/my-work`**. No "access denied" page. | `routes/PermissionRoute.tsx:11-13` |
| Sidebar menu | 8 groups built from `menuConfig.ts`; items filtered by permission; empty parents dropped; lab areas shown only for the user's labs (or everyone with `Sections.ViewAll`). | MC:~283-337, `hooks/useMyLabs.ts` |
| Sidebar shell | 250 px, collapses to a 68 px icon rail with hover/arrow-key flyouts; below `md` a temporary drawer. | `Sidebar.tsx:24-25,527-568` |
| Header | Menu button, brand, search (Ctrl+K), bench-mode switch, theme switch, drafts, live-updates chip, Help menu, notification bell, account menu. | `Header.tsx:~183-553` |
| Breadcrumbs + title | group › section › page › record; `document.title` = `record · page · section · MicroLIMS`. | `components/AppBreadcrumbs.tsx:41-137` |
| Favourites / Recents | Sidebar sections (max 15 favourites), keyboard reorder. | `modules/navigation/*` |
| Tabs | Three different mechanisms: `?tab=` query (Reports, Items, Media, Cryovials, EM Analytics, Master Testing Materials), path segments (Admin, HPLC/ICP run screens), `?lab=` (dashboard, solutions, equipment). | `hooks/usePersistedTab.ts`, `modules/admin/adminTabs.ts` |
| Skip link | Present, targets `<main id="main-content">`. | `MainLayout.tsx:373-394,425-430` |
| Focus after route change | **Missing.** Only `document.title` changes (CLAUDE.md §8 requires focus to move to the new `<h1>` or `<main>`). | grep: no `.focus()` in `layouts/` or `AppBreadcrumbs.tsx` |

### Current menu tree (as rendered)

1. **OVERVIEW**: My Work (live badge), Dashboard, ERP Messages · then Favourites and Recents
2. **RECEIVING**: Receive Sample, Tracking Board
3. **LABORATORIES**
   - Microbiology Laboratory: Workspace, Media Preparation & Evaluation, Solution Preparation, Reference Cryovials, Biological Waste Destruction, Materials Stock, Equipment Inventory
   - Microbiology Configuration: Test Master, Environmental Monitoring, Solutions, Equipment, Label Formats
   - Physicochemical Laboratory: FP Workspace, RM & PM Workspace, Solution Preparation, Working Standards, HPLC Workspace, GC Workspace, ICP Workspace, Materials Stock, Equipment Inventory
   - Physicochemical Configuration: FP Test Master, RM & PM Test Master, Equation Types, Physicochemical Instruments, Chromatography Columns, Solutions, HPLC Methods, Label Formats
   - Open identifications, Identification queues, EM Analytics
4. **GENERAL LABORATORY CONFIGURATION**: Items, Master Testing Materials, Receiving Configuration, Master Data Workbook, Water, After Cleaning, Working Hours, Escalation Rules, OOS Templates
5. **QUALITY & COMPLIANCE**: Document Control (8 children), Qualification Matrix, My Qualifications, Reports, Monitoring Plan, OOS Tracking, Quality Events, Quality Configuration
6. **STABILITY**: Stability studies, Stability dashboard, Storage conditions
7. **RETENTION**: Retained samples, Storage locations, Retention rules, Disposal
8. **ADMINISTRATION**: Service Accounts, Webhooks, API Access Log, Customers, Users, Roles, Audit Trail, Audit Trail Reviews, Error Log, Settings, Organization, Jobs, Access Review

That is **8 groups, ~75 leaf items**, with laboratory operations, laboratory configuration and inventory mixed inside the same lab parents.

---

## 2. Roles

Seven built-in roles (BE `RoleType.cs:5-11`): System Administrator, Section Head, Reviewer, Analyst, QC Manager, QA, R&D Manager. **Custom roles** are supported: they copy a base role's grants after segregation-of-duties checks (BE `RoleService.cs:86-108`) and are edited on `/admin/roles`. Access in the UI follows **permission codes**, not role names — with three exceptions that still key on the base role string: the dashboard variant, the Document Control audit link, and the first-login tour / What's New.

| Role | What the menu shows by default (derived from MC + seed grants; not verified at runtime — see screenshots for the runtime view) |
|---|---|
| System Administrator | Overview, Tracking Board, both labs (workspaces, HPLC/GC/ICP, standards — no bench actions), all configuration, Reports, Document Control, Monitoring Plan, all Administration. **No** receiving, OOS, quality events, stability, retention, competency or EM analytics (by SoD design, BE `PermissionConstants.cs:261-279`). |
| Section Head | Nearly everything in its own labs, all configuration, quality & compliance, stability (no dashboard), retention incl. rules; Admin: Customers, Audit Trail, Audit Trail Reviews. |
| Reviewer | Receive (own lab), own-lab workspaces, media and cryovials, Document Control incl. audit, competency, OOS, quality events, stability and retention lists, EM analytics, open identifications. |
| Analyst | As Reviewer plus Solution Preparation, Materials Stock, Equipment Inventory, retention moves; no Document Control audit. |
| QC Manager | Own-lab workspaces, Items (via final-approve), Working Hours, Escalation Rules, competency, OOS, quality events, monitoring plan, stability/retention lists, EM analytics. **Lands on Items instead of a dashboard.** |
| QA | Both labs (read), Tracking Board, ERP Messages, Quality Configuration, OOS, quality events, competency; Admin: API Access Log, Audit Trail, Audit Trail Reviews, Access Review. |
| R&D Manager | My Work, Dashboard, Tracking Board, both labs' workspaces, Stability (incl. dashboard), Reports, Document Control (no audit/config). |

Note: the seed grant list gives **no role** `Oos.Manage`; it comes from migration `20260928122856` and was later adjusted. Whether a fresh database grants it to anyone is unverified — check before designing the OOS Templates entry point.

---

## 3. Findings

Severity: **H** = blocks or misleads users / accessibility rule broken · **M** = confusing, slows people down · **L** = tidiness.

### 3.1 Access and guards

| # | Sev | Finding | Evidence |
|---|---|---|---|
| N1 | H | A refused route silently lands on My Work. The user cannot tell the page was blocked, nor why. Bookmarks to legacy paths behave the same. | `PermissionRoute.tsx:12` |
| N2 | M | `/document-control/audit` has a menu rule (Reviewer/Section Head or `Audit.View`) but no route guard; the server is the only gate. | MC:~151-170, AR:424 |
| N3 | M | Stability dashboard: menu needs `Stability.Approve`, route needs `View` **and** `Approve`. A custom role with Approve only sees a link that bounces. | MC:~83, AR:338-349 |
| N4 | M | ERP Mappings is linked from ERP Messages (`Erp.Monitor`) but needs `Erp.Configure`: link bounces for monitor-only users. | AR:328-331 |
| N5 | M | Dashboard choice, Document Control audit link, tour and What's New still key on the base role string, so a custom role gets the wrong dashboard/tour. | `modules/dashboard/DashboardPage.tsx:~45-66` |

### 3.2 Findability

| # | Sev | Finding | Evidence |
|---|---|---|---|
| N6 | H | **Specifications** page (`/laboratory-configuration/specifications`) has no menu entry and no in-app link — URL-only. | grep: only AR, MC constants |
| N7 | M | Orphans reachable only from another page: Organisms, Media Evaluation (only from My Work), ERP Mappings, OOS Trends, Quality Trends. | AR:265,331,388 |
| N8 | M | Admin tabs Company Sign-in, Integrations, Database Overview are not in the sidebar; users must know to open `/admin`. Some Admin items (API, Customers, Audit Trail Reviews) live outside the tab shell, so the tab bar appears for some admin pages and not others. | `adminTabs.ts:9-21`, AR:318-331,377 |
| N9 | M | Messages and Discussions are only in the account menu; unread count sits on the avatar. | `Header.tsx:527-545` |
| N10 | M | ERP Messages (integration monitoring) sits in OVERVIEW next to My Work. | MC:~75 |
| N11 | M | Inventory (Materials Stock, Equipment Inventory) and configuration are buried inside lab parents; the same item appears twice (once per lab), distinguished only by `?lab=`. | MC |

### 3.3 Naming

| # | Sev | Finding |
|---|---|---|
| N12 | M | Three different "Audit Trail" entries: `/admin/audit`, `/document-control/audit`, plus "Audit Trail Reviews" outside the admin shell. |
| N13 | M | Two "Solutions" and two "Solution Preparation" items; "Equipment" (config) vs "Equipment Inventory" vs "Physicochemical Instruments". |
| N14 | L | "Media Preparation & Evaluation" points to `/media`; evaluation is a different page. "Quality Events" → `/quality`, "Storage conditions" → `/stability/conditions`. |
| N15 | L | Mixed title case and sentence case in menu labels; group names are upper-case strings that double as translation keys and URL slugs (renaming a group changes its URL). |

### 3.4 Structure and code hygiene

| # | Sev | Finding | Evidence |
|---|---|---|---|
| N16 | M | `/gc-workspace/*` duplicates the whole `/hplc-workspace/*` subtree with the same components; `routes/routes.ts` has no GC entries. | AR:279-313 |
| N17 | L | `routes/routes.ts` claims to list all routes but misses admin tabs, GC, ICP and has two keys for `/receiving-testing`. Other code uses string literals. | `routes/routes.ts` |
| N18 | L | Relative and absolute paths mixed in the route file (`public-api/*`, `customers`, `erp/*`). | AR:318-331 |
| N19 | M | Deepest route has 6 segments (`/hplc-workspace/:instrumentId/run/:runId/qualification/:runSampleId`); breadcrumbs stop at the run unless the page adds a crumb. | AR:279-289 |
| N20 | M | Three tab mechanisms; favourites store a path, so a tab choice is lost unless `?tab=` is in the URL. | see §1 |

### 3.5 Shell accessibility

| # | Sev | Finding | Evidence |
|---|---|---|---|
| N21 | H | No focus move to `<h1>`/`<main>` after client-side navigation (CLAUDE.md §8 "Skip link & route focus"). | grep |
| N22 | M | Mobile drawer content has no `<nav aria-label>` landmark (desktop has one). | `Sidebar.tsx:529-546` |
| N23 | L | Menu for lab sections appears after an async call, so the sidebar can shift after load. | `hooks/useMyLabs.ts` |
| N24 | L | Hiding the My Work badge also hides the whole favourites block, so section order shifts. | `Sidebar.tsx:488-504` |

### 3.6 What works and must be kept

Skip link, collapsible rail with keyboard flyouts, breadcrumbs with record crumb and document title, Ctrl+K global search with barcode scan, favourites with keyboard reorder, recents, per-user remembered tab and lab, Help menu with page help and keyboard-shortcut sheet, first-login tour, bench mode (48 px targets), Arabic/RTL with English-only print pages, live My Work badge, idle-timeout dialog and forced password / signing-password / MFA redirects. The production-data audit (`docs/ux-audit-2026-11-production-data.md` §2-3) shows the time is lost **waiting in the review/approval queues (p50 41.7 h from result to review)**, not on the bench — so the new navigation should make queues more visible, not add bench steps.
