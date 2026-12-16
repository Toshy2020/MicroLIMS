---
name: microlims-frontend-architecture
description: Use before writing or changing any MicroLIMS frontend code (frontend/src) - pages, components, hooks, services, routes, menu entries, theme or tests. Gives the verified conventions for React 19 + TypeScript 6 + MUI 9 in this repo, the shared components and tokens to reuse, how API calls, auth, permissions, concurrency and i18n work, and what not to add (duplicate components, new libraries, any).
---

# MicroLIMS frontend architecture

CLAUDE.md is binding and wins over this skill (§1 principles, §4 tests, §6 frontend, §8 accessibility, §9 design ops). This skill records *how the code is actually organised* (verified against `origin/main` 030ffa7a on 2026-12-09) so new work reuses it instead of inventing parallel versions. If something here no longer matches the code, trust the code, then fix this file.

## 1. Stack (do not change without an approved, justified change)

React 19, TypeScript 6 (`~6.0.3`), Vite 8, MUI 9 (+ `@mui/x-date-pickers` used only by `components/DateField.tsx`), Emotion, react-router-dom 7, axios, i18next 26 + react-i18next, recharts 3 (only chart lib), dayjs (only via DateField), sonner (toasts), `@tanstack/react-virtual` (inside RegisterTable), `@microsoft/signalr` (live updates), Vitest 5 + Testing Library + user-event. **Do not add** a second table, chart, date, form, state or styling library. No major upgrades as a side effect.

## 2. Folder map

| Path | What lives there |
|---|---|
| `routes/AppRoutes.tsx` | the route tree; every page is `lazy()`; guards with `PermissionRoute` |
| `routes/menuConfig.ts` | sidebar menu (groups, items, permission per item); `routes/routes.ts` has `PERMISSIONS` constants (route-path constants there are incomplete — prefer importing from it when present, never duplicate) |
| `routes/PermissionRoute.tsx` | `<PermissionRoute code={...}/>` — any-of list; redirects to `/my-work` on failure |
| `layouts/MainLayout.tsx` | app shell: header, sidebar, skip link, `<main id="main-content">`, error boundary per route |
| `components/` | shared primitives (see §3); `components/lab/` = page kit with barrel `components/lab/index.ts` |
| `modules/<feature>/` | feature code: `*Page.tsx`, `components/`, `dialogs/`, `services/`, `types/`, `hooks/`, `hints.ts` |
| `services/` | cross-module API clients; `services/apiClient.ts` is the only axios instance |
| `hooks/` | shared hooks (`useApi`, `useActionAvailability`, `useRecordChanged`, `useMyLabs`, `usePersistedTab`, `useUiState`, …) |
| `contexts/` | `AuthContext` (user, `useHasPermission`), `LiveContext` (SignalR), `SystemStatusContext` |
| `theme/` | `palette.ts`, `statusTokens.ts`, `chromeTokens.ts`, `benchTheme.ts`, `ThemeModeContext.tsx`, `PinnedLightTheme.tsx` |
| `i18n/` | i18next setup, `LanguageProvider` (RTL for Arabic), `testUtils.tsx` (`renderInArabic`) |
| `locales/` | translation JSON per namespace (`en`, `ar`) |

## 3. Reuse these — do not build a parallel one

| Need | Use | Notes |
|---|---|---|
| Page body | `LabPage` (`components/lab/LabPage.tsx`) | title, subtitle, actions, kpis, filters, children |
| Page title / h1 | `PageHeader` | one h1 per page; actions go in its children slot |
| Section heading | `SectionTitle` | not `Typography variant="h6"` |
| Register / list | `RegisterTable` | sort, paging, CSV export, saved views, density, selection, virtualisation. There is **no** `DataTable` component. |
| KPI tiles | `KpiStrip` (wraps `configHierarchy/SummaryTiles`) | do not create another KpiCard |
| Filters | `components/lab/FilterBar` | |
| Status | `StatusBadge` (+ `ToneBadge`, `MetaBadge`, `CauseBadge`, `CategoryBadge`) | new statuses go into `theme/statusTokens.ts` `STATUS_TONE` |
| Empty / error / outage | `EmptyState`, `LoadErrorAlert`, `PartialOutageBanner` | |
| Loading | `TableSkeleton`, `DialogBodySkeleton`, `WorkspaceSkeleton` | |
| Form in a dialog | `FormDialog` | |
| Work dialog | `FloatingDialog` | `benchFullScreen` for bench mode |
| Confirm | `ConfirmationDialog` (Cancel focused when destructive) | never `window.confirm` |
| E-signature | `SignatureDialog` | see skill `microlims-gmp-ui-guardrails` |
| Locked action | `GatedAction` / `GatedMenuItem` + `useActionAvailability` | shows the server's reason |
| Record history | `AuditHistoryDialog`, `SignedTimeline`, `RecordChangedBanner` | |
| Dates/times | `DateField`, `TimeField24`, `DateTimeField24`; format with the existing helpers (`formatLabDate` etc.) | always show time zone for regulated times |
| Pickers | `TestCodePicker(Multi)`, `OrganismPicker`, `MediaProductPicker`, `StorageLocationPicker` | extend before writing a module-local picker |
| Print | `PrintableTable`, `PrintButton`, `PinnedLightTheme` | print/CoA/report pages only |

Before creating a component: `grep -r "export function <Name>\|export const <Name>" frontend/src` and look in `components/` and `components/lab/`. Reference-quality modules to copy from: `modules/identification`, `modules/stability`, `modules/retention`, `modules/auditReview`.

## 4. Data and API

- Calls go through `apiClient` (`services/apiClient.ts`): base URL from `VITE_API_BASE_URL`, bearer token, **coalesced refresh on 401** (keep the shared `refreshPromise`), server message translation.
- Response envelope: `ApiResponse<T>` → read `res.data.data`.
- Simple GET in a page: `useApi<T>(url)` (`hooks/useApi.ts`) — aborts on URL change/unmount, returns `{ data, loading, error, reload }`. Custom effects must pass `{ signal: controller.signal }` (CLAUDE.md §6.2).
- Edits send the loaded row version: `ifMatch(version)`; reasoned edits use `withChangeReason(version, reason)` (`X-Change-Reason`); change control adds `withChangeControl(config, number)` (`X-Change-Control`). A 409 means someone else changed the record — show `RecordChangedBanner`/reload, never retry blindly.
- `isReasonRequiredError(err)` detects a server "reason required" field error.
- Types: write explicit interfaces matching backend DTOs in the module's `services/` or `types/` file. **No `any`** (ratchet in `test-debt-baseline.json`).
- Never compute lab results, limits, eligibility or workflow state in the frontend (CLAUDE.md Principle 2). Display what the server returns.

## 5. Auth, permissions, sections

- `useHasPermission(code | code[])` from `contexts/AuthContext`. Gate routes with `PermissionRoute`, menu items with `permission` in `menuConfig.ts`, buttons with `useActionAvailability` + `GatedAction`. All three are UX only; the backend enforces.
- Use permission codes, not role names. Seven base roles exist (SystemAdministrator, SectionHead, Reviewer, Analyst, QcManager, Qa, RdManager) plus custom roles; do not add new `role === "..."` checks (known legacy ones: dashboard variant, document-audit link, tour).
- Lab visibility: `useMyLabs` (MICRO / FP); `Sections.ViewAll` sees all. Remembered lab: `usePersistedLab`; remembered tab: `usePersistedTab`.
- System Administration and Laboratory Administration stay in separate menu groups (Frozen Principle 3).

## 6. Routing and menu changes

- Add the route in `AppRoutes.tsx` with `lazy()`, inside the right `PermissionRoute`.
- Add the menu item in `menuConfig.ts` with the **same** permission as the route (mismatches are a known bug class).
- Never break an existing URL: add a redirect (pattern: `routes/legacyAdminRedirects.tsx`). Favourites, recents, My Work targets (`modules/myWork/targetRoutes.ts`), help links and e-mails hold old paths.
- Menu labels are translated by `menuKey(label)` (`routes/menuText.ts`); add both `en` and `ar` keys.

## 7. Theme and styling

- Colours only from `theme.palette.*`, `theme.custom.status.<tone>`, `theme.custom.chrome.*`. No hex, no `palette.mode === "dark" ? … : …` ternaries in components (57 legacy ones exist — remove when touching the file, never add).
- Prefer `sx` with theme values over `style={{}}`; inline `style` bypasses RTL flipping.
- Mode: `useThemeMode()` (`theme/ThemeModeContext.tsx`, stored in `localStorage` `microlims-theme-mode`). Bench mode: `theme/BenchModeContext.tsx`, theme via `getTheme(mode, bench)`.
- `PinnedLightTheme` only on print/CoA/report views, never on interactive dialogs.
- Identifiers in `monospaceFontFamily`; numbers/dates with `fontVariantNumeric: "tabular-nums"`.
- RTL: Arabic sets `dir="rtl"` via `LanguageProvider`; use logical spacing; `Ltr` and `DirectionalIcon` for exceptions; print pages are English/LTR.

## 8. i18n

All visible text through `t()`; new keys in `locales/en/*.json` and `locales/ar/*.json`. The hard-coded-literal ratchet (`npm run i18n:check`, `i18n-debt-baseline.json`, 765 today) must never rise — convert literals instead of raising the baseline.

## 9. Tests (CLAUDE.md §4 is binding)

- Mount the real component tree; mock only `services/` modules or `apiClient`. No `vi.mock` of project components/hooks/contexts. `user-event`, not `fireEvent`. Ratchet: `npm run debt:check`; lower with `npm run debt:update` after migrating.
- Arabic rendering: `renderInArabic` from `i18n/testUtils.tsx`.
- Before claiming done, run from `frontend/`: `npm run lint`, `npx tsc -b`, `npm run debt:check`, `npm run i18n:check`, `npx vitest run --maxWorkers=2`, `npm run build`. Report exact counts.

## 10. Red flags — stop and reconsider

- Creating `XxxTable`, `XxxDialog`, `XxxBadge`, `XxxKpiCard`, `XxxPicker` when a shared one exists.
- Adding a dependency, or `any`, or `eslint-disable`.
- A frontend calculation of a result, limit, due time or status.
- A route without the matching menu permission (or vice versa).
- Optimistic display of a regulated state change (CLAUDE.md §6.6).
