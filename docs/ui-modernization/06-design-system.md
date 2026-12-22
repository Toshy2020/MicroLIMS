# 06 — Proposed design system (hybrid enterprise / operational)

**Status:** proposal for approval · **Stack kept:** React 19, TypeScript 6, MUI 9, Emotion, recharts, sonner — **no new runtime dependency is required** by this proposal.

The approved direction is a *hybrid enterprise/operational* LIMS: calm, dense, record-centric screens for office work (registers, review, configuration, document control) and large, forgiving, glove-friendly screens for bench work (result entry, incubation, observation). MicroLIMS already has both halves — the normal theme and **bench mode** (`theme/benchTheme.ts`, 48 px targets, 18 px inputs). The design system turns them into one token system with two densities instead of two diverging themes.

Every rule in CLAUDE.md §6, §8 and §9 stays binding. Where this document and CLAUDE.md differ, CLAUDE.md wins.

---

## 1. Principles

1. **The record is the unit.** A sample, test order, document or batch always shows the same header: identifier (monospace), status badge, key metadata, then the actions the server allows — in that order, on every screen.
2. **Queues before menus.** The production data shows time is lost in review/approval queues (p50 41.7 h, `docs/ux-audit-2026-11-production-data.md` §3). Every role's home answers "what is waiting for me, and what is late?" first.
3. **The server decides, the UI explains.** Gated actions show *why* they are locked (`GatedAction` + reason code). Status, times, results and limits are shown exactly as the server returned them — never estimated (CLAUDE.md §6.5).
4. **One way to do each thing.** One table family, one dialog family, one badge, one header, one empty state. A screen that needs something new extends the shared primitive.
5. **Both themes are first-class.** Every token has a light and dark value that passes WCAG 2.2 AA (text ≥ 4.5:1, non-text ≥ 3:1). Print/CoA pages stay pinned to paper-light (CLAUDE.md §9.1).
6. **Two densities, one design.** `office` (default) and `bench` change sizes, not structure. A screen must work in both.

---

## 2. Tokens

Today: `theme/palette.ts` (palette + typography + overrides), `theme/statusTokens.ts` (8 tones, ~190-entry status map), `theme/chromeTokens.ts` (22 chrome tokens), `theme/benchTheme.ts`. The proposal keeps these files and adds structure; it does not rename `theme.custom.status` or `theme.custom.chrome`, because ~90 components already read them.

### 2.1 Layers

| Layer | Purpose | Lives in | Example |
|---|---|---|---|
| Reference | raw colour ramps (brand purple, neutral, green, red, amber, blue) | `theme/palette.ts` (new `ref` object) | `purple600 = #7b2d8e` |
| System | meaning: surface, text, border, focus, brand, status tones, chrome | `theme.palette.*`, `theme.custom.status`, `theme.custom.chrome`, new `theme.custom.surface` | `surface.raised`, `status.action.bg` |
| Component | only where a component needs its own value | MUI `components` overrides | `MuiTableCell` head background |

Components read **system** tokens only. Raw hex outside `theme/` is allowed only in print/report paper-ink tokens (moved to a new `theme/printTokens.ts`).

### 2.2 Colour (keeps the current brand)

| Token | Light | Dark | Note |
|---|---|---|---|
| primary | `#7b2d8e` | `#c084c8` | unchanged brand purple |
| secondary | `#15803d` | `#4ade80` | unchanged |
| background.default | `#F4F6F8` | `#12161C` | unchanged |
| background.paper | `#FFFFFF` | `#1A1F27` | unchanged |
| surface.sunken (new) | `#EEF1F4` | `#0F1217` | filter bars, table head |
| surface.raised (new) | `#FFFFFF` | `#212733` | dialogs, popovers |
| border.subtle / strong (new) | `#E3E7EB` / `#788491` | `#2C333E` / `#77869A` | strong for essential boundaries, subtle for decoration only |
| focus ring (new) | primary at 2 px + 2 px offset | same | one token used by `*:focus-visible` |
| chrome.tableHeaderBg | `#F4F6F8` | **fix `#424242` → surface.sunken** | today's dark value is off-palette |

Strong borders against paper measure 3.81:1 light and 4.46:1 dark (see 09). All rendered combinations must be checked with a contrast script in CI (see `08-regression-test-strategy.md` §5) before they are adopted; these remain proposed tokens.

### 2.3 Status tones (GMP meaning, never colour alone)

Keep the 8 tones (`notDetected`, `detected`, `inconclusive`, `pending`, `action`, `info`, `purple`, `pale`) and the `STATUS_TONE` map. Changes:

- Every badge shows **text + icon shape** per tone (e.g. check, cross, clock, warning triangle), so status never depends on colour (CLAUDE.md §8).
- Unknown status strings fall back to `pending` silently today (`statusTokens.ts:260`). Proposal: in development and tests, log/flag an unmapped status so new statuses get a deliberate tone.
- Alert / Action / OOS / OOT get fixed tone + shape + label, the same in tables, charts and badges.

### 2.4 Typography

Today: `'Inter', 'Segoe UI', Roboto…` but **Inter is never loaded** and only h4–h6 are defined (`palette.ts:61-72`); `variant="h6"` is used 90 times as a generic heading.

Proposal (no new dependency): system stack `'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif` (what lab Windows PCs render today anyway). If a brand font is wanted later, self-host it as a separate approved change.

| Role | Variant | Size / weight | Use |
|---|---|---|---|
| Page title | h1 | 1.5 rem / 600 | one per page, via `PageHeader` |
| Section | h2 | 1.125 rem / 600 | via `SectionTitle` |
| Sub-section | h3 | 1 rem / 600 | cards, dialog sections |
| Body | body1 / body2 | 0.9375 / 0.875 rem | |
| Label / caption | caption, overline | 0.75 rem | metadata labels |
| Identifier | `monospaceFontFamily` | inherit size | sample/batch/order IDs (CLAUDE.md §9.1) |
| Numbers | `fontVariantNumeric: tabular-nums` | | KPIs, timers, numeric/date columns |

### 2.5 Space, shape, elevation, motion

- 8 px grid with a 4 px half-step. Page padding 24 px (office) / 16 px (bench, small screens).
- Radius: 8 px cards/dialogs (current), 6 px inputs, pill for badges.
- Elevation: 0 (flat, bordered — default for cards and tables), 1 (sticky headers, menus), 2 (dialogs). No decorative shadows.
- Motion: ≤ 150 ms fades/slides only; everything off under `prefers-reduced-motion` (already in `CssBaseline` override).

### 2.6 Density

| Token | office | bench |
|---|---|---|
| control height | 36 px | 48 px |
| table row | 40 px (compact 32 px via `DensityToggle`) | 52 px |
| input font | 0.875 rem | 1.125 rem |
| min target | 24 × 24 px (WCAG 2.5.8) | 48 × 48 px |

Implemented by extending `getTheme(mode, bench)` (`theme/index.ts:56-59`), which already exists.

---

## 3. Component catalogue (target state)

Mapped to what exists today (counts from the 2026-12-09 inventory: number of files that render the component).

| Target primitive | Today | Plan |
|---|---|---|
| **AppShell** (header, sidebar, main, skip link, route focus) | `MainLayout`, `Header`, `Sidebar` | Keep; add focus-to-`<h1>` on route change; mobile drawer gets `<nav aria-label>`; new IA (see `05-information-architecture.md`). |
| **PageHeader** | `PageHeader` (63 files) + 17 pages with their own header | Only page header. Adds optional record header slot. Migrate the 17. |
| **RecordHeader** (new) | each detail page/dialog builds its own | ID (mono) + `StatusBadge` + metadata list + server-gated actions + audit-history button. |
| **LabPage** | `LabPage` (43) | Standard page body: header → KPI strip → filters → content. |
| **KpiStrip / SummaryTiles** | 9 + 8 files, plus **7 local KPI card families** | One `KpiStrip`; move `SummaryTiles` out of `configHierarchy/` into `components/lab/`; migrate local families. |
| **RegisterTable** | 57 files (797 lines) | Stays the register. Split internally (toolbar, body, paging, export) without API change. |
| **DataGrid-lite / DetailTable** (new) | **146 files with raw `<Table>`** | Thin styled wrapper for read-only detail tables and entry grids (tabular-nums, head token, empty row, overflow tooltip). Not a new library. |
| **FilterBar** | `FilterBar` (18) + ad hoc | One filter pattern: search, chips, "more filters", reset, result count with `aria-live`. |
| **Dialog family** | `FloatingDialog` (109), `FormDialog` (34), `ConfirmationDialog` (42), `BenchDialog` (6), ~55 raw `<Dialog>` | Base `AppDialog` (title, close, sizing, mobile full-screen, focus) under `FormDialog`, `ConfirmationDialog` (Cancel focused when destructive), `SignatureDialog`, `WorkflowDialog` (= today's FloatingDialog). Migrate raw `<Dialog>`s. |
| **SignatureDialog** | 69 files | **Do not restyle behaviour.** Visual alignment only; see `04-gmp-workflow-protection-matrix.md`. |
| **StatusBadge** | 91 files + 9 local badges, `<Chip>` in 170 files | One badge with tone + icon; local badges become thin adapters that map domain status → `StatusBadge`. |
| **GatedAction / GatedMenuItem** | 6 / 1 | The "locked/GMP gate" state for every regulated action button. |
| **EmptyState / LoadErrorAlert / PartialOutageBanner / skeletons** | 26 / 22 / 21 / 33 | Mandatory for the 9 states (CLAUDE.md §9.2). |
| **AuditHistoryDialog / SignedTimeline / RecordChangedBanner** | see matrix | Standard slots in `RecordHeader` and record pages. |
| **Pickers** | 5 shared, 11 local | One `EntityPicker` pattern (async search, recent, scan) that the specific pickers wrap. |
| **Charts** | recharts (7 files) | Chart frame with accessible name, summary, data-table toggle; non-colour series marks (CLAUDE.md §9.3). |
| **Print / CoA** | `PinnedLightTheme`, `PrintableTable` | Unchanged behaviour; hex moved to `theme/printTokens.ts`. |

### 3.1 The 9 states, per primitive

Account for all nine states per screen. Document inapplicable states with a reason and preserve existing signature requirements. Check Empty, Loading, Populated (sort/paginate > 25 rows), Partial outage, Overflow (tooltip), Error (actionable), Locked/GMP gate (reason), Focus/Hover, Signature/Confirmation. A Storybook-free **state gallery route** (dev-only, behind a build flag) is proposed in the roadmap so each state can be screenshotted in both themes.

---

## 4. Layout patterns

| Pattern | Used for | Shape |
|---|---|---|
| **Queue** | My Work, review queue, approval queue, reading list | KPI strip (counts by urgency) → grouped list (Overdue / Due today / Next 24 h / Later) → row opens the record. |
| **Register** | samples, media lots, documents, equipment, users | FilterBar → RegisterTable (saved views, export, bulk actions) → row opens record. |
| **Record** | sample, test order, document, investigation, batch | RecordHeader → tabs (Overview, Tests/Results, Documents, History/Audit) → side panel for next action. |
| **Workbench** | test workflow, pathogen session, HPLC/ICP run | Step rail (server-decided step order) → entry panel (bench density) → evidence/attachments → sign/submit footer. |
| **Configuration** | test master, specs, items, methods | Master list + detail editor; change-reason/change-control prompt on save; version history. |
| **Dashboard** | role dashboards, KPI, EM analytics | KPI strip → charts with data-table alternative → drill-down links into queues/registers. |
| **Print** | CoA, reports | Paper-light, English/LTR, unchanged. |

---

## 5. Accessibility baked in

- Focus ring token; `*:focus-visible` everywhere (already in `CssBaseline`).
- Route-change focus to `<h1>`; skip link kept.
- Targets ≥ 24 px office, ≥ 48 px bench.
- Status = text + icon + tone.
- Dialog titles use `component="span"` typography (no nested headings).
- Sticky headers use `scroll-padding` so focus is never hidden (WCAG 2.4.11).
- Drag actions (favourites, column order, step order) keep keyboard/button alternatives.
- Password and signature fields: no paste blocking, correct `autoComplete`.

## 6. Dependency position

No major upgrade and no new runtime library is proposed. Candidates looked at and rejected for now: MUI X DataGrid (licence/size, and RegisterTable already covers registers), a design-token build tool (TypeScript objects are enough), Storybook (a dev-only state-gallery route gives the same screenshots with no new toolchain). `react-is` appears unused in source but may be a peer of recharts/MUI — check with `knip` before removing.
