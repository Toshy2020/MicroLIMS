---
paths:
  - "frontend/**"
---

Part of the CLAUDE.md constitution and equally binding. Section and rule numbers are CLAUDE.md numbers: "CLAUDE.md Rule 6.5" means the rule here.

## 6. React 19 + TypeScript 6 Frontend Engineering Standards (`frontend/`)

1. **Zero New `any` Types & Strict ESLint Compliance:**
   - **Never** weaken rules in `frontend/eslint.config.js` (e.g., changing `"error"` to `"warn"`) to make `npm run lint` pass.
   - Do not introduce `any` (`useState<any>`, `as any`, `: any`) in any new or modified `.ts` / `.tsx` file. Define explicit TypeScript interfaces matching the backend DTOs in the relevant `services/` file or the module's own types file. Existing `any` usages are legacy debt: remove them in files you touch, never add new ones.
   - Always satisfy `react-hooks/exhaustive-deps` properly rather than suppressing hook dependency warnings.
2. **Lifecycle Cancellation & Race Condition Prevention:**
   - Direct `useEffect` data-fetching hooks that trigger on mount or when filter/tab/sample IDs change must protect against out-of-order responses and unmount leaks (using `AbortController` with `{ signal: controller.signal }` passed to `apiClient`, or an approved query lifecycle manager).
3. **Authentication & Permission Integrity:**
   - UI permission checks (`useMenuGroups`, `<PermissionRoute>`, action buttons) are for user experience only; the backend enforces all security policies.
   - When handling `401 Unauthorized` in `apiClient.ts`, preserve the coalesced `refreshPromise` pattern so concurrent requests share a single token refresh call.
4. **Error Boundaries & User Feedback:**
   - Wrap lazy-loaded route trees (`React.lazy` + `<Suspense>`) in an error boundary (`AppErrorBoundary`) so network or chunk-loading failures present a clean recovery UI.
   - Always surface API validation and domain errors via `sonner` toast notifications (`toast.error(...)`) or inline form helper text—never swallow errors with empty `catch {}` blocks.
   - **Errors persist until resolved:** A blocking validation or domain error must stay visible until the user fixes or dismisses it. Either show it inline at the field (connected via helper text / `aria-describedby`) or raise it with `toast.error(..., { duration: Infinity })`; auto-dismissing toasts are for non-critical confirmations only. Toasts never steal focus.
   - **Failed submits keep input:** A rejected submit re-shows the form with every value the user entered, valid and invalid; never reset or clear it. When a submit fails with more than one field error, move focus to a focusable error summary that links each item to its field, and keep the inline field errors.
5. **No Optimistic UI on Regulated Records:**
   - Show a new status, time, result or limit only after the server has confirmed it, exactly as the server returned it. Never set regulated state optimistically and never display a client-estimated end time, due date, result or limit.
   - Known debt: `AssignedTestCard.tsx` (incubation start). Its fix is a separate approved item (`docs/ui-modernization/07-implementation-roadmap.md`, 1.7); never copy the pattern.

6. **Unsaved-Changes Guard:** Result entry, review, and configuration forms must ask for confirmation before navigation, dialog close, or cancel would discard edits — and only when something actually changed (dirty state). Losing unsaved entries is losing raw data.

## 8. Accessibility Requirements (WCAG 2.2 AA — Non-Negotiable)

Generate UI that conforms to WCAG 2.2 Level AA. When a requirement conflicts with brevity, choose accessibility.

### HTML Semantics & Structure
- Actions use `<Button>` or `<button type="button">`. Never attach `onClick` to a raw `<div>` or `<span>` without `clickable()` keyboard support (`Enter`/`Space`, `tabIndex={0}`, and appropriate role).
- Navigation uses `<Link>` / `<a href>`.
- Use landmarks (`<header>`, `<nav>`, `<main>`, `<section aria-label="...">`) and sequential headings (`<h1>`–`<h6>` via `PageHeader` and `SectionTitle`).
- Never nest heading elements (`<h6>` inside `<h2>`) inside dialog titles; use `component="span"` for styled typography inside `DialogTitle`.

### Accessible Names & Forms
- Icon-only buttons (`<IconButton>`) must always include a descriptive `aria-label` (with record context in tables, e.g., `Row actions for ${id}`).
- Every form control (`<TextField>`, `<Select>`, `<DateField>`, `<input type="file">`) must have a programmatic `<label>` or `aria-label`.
- Expose dynamic validation, search counts, and status updates with `aria-live="polite"` or `role="status"` / `role="alert"`.
- **Password & e-signature fields (SC 3.3.8 Accessible Authentication):** Never block paste or password managers (no `onPaste`/`onCopy` prevention). Sign-in, re-authentication, and e-signature password fields use `autoComplete="current-password"`; set/change-password fields use `autoComplete="new-password"`. This does not relax Rule 3.3.5: the backend still verifies user ID + password at every signing.

### Keyboard, Contrast, and Motion
- Every interactive control must be reachable and operable by keyboard alone; overlays/popovers must dismiss on `Escape` and manage focus cleanly.
- Maintain ≥ 4.5:1 text contrast and ≥ 3:1 non-text UI contrast across both light and dark theme tokens (`theme.custom.status` and `theme.custom.chrome`). Never convey status by color alone.
- Preserve visible focus indicators (`*:focus-visible`) and respect `@media (prefers-reduced-motion: reduce)`.
- **Skip link & route focus:** The app shell provides a "Skip to main content" link as the first focusable element (visible at least on keyboard focus) targeting `MainLayout`'s `<main>`. After a client-side route change, move focus to the new page's `<h1>` (or `<main>`) so keyboard and screen-reader users start at the new content.

### WCAG 2.2 Criteria New Since 2.1 (all AA-applicable; easy to miss)
- **2.5.8 Target Size (Minimum):** Pointer targets are at least 24×24 CSS px, or have enough spacing / an equivalent control per the SC's exceptions.
- **2.4.11 Focus Not Obscured (Minimum):** Sticky headers, `PartialOutageBanner`, drawers, and toasts must never fully hide the keyboard-focused control (use `scroll-padding` / `scroll-margin` for sticky chrome).
- **2.5.7 Dragging Movements:** Every drag action (reorder, resize, drag-to-assign) has a single-pointer and keyboard alternative (e.g., move up/down buttons).
- **3.3.7 Redundant Entry:** Do not ask for information the user already provided in the same process unless re-entry is essential (e.g., e-signature password re-entry is essential; re-typing a sample ID already selected is not).
- **3.2.6 Consistent Help:** Help, contact, and support mechanisms appear in the same relative order on every page that has them.
- **3.3.8 Accessible Authentication (Minimum):** See "Password & e-signature fields" above.

## 9. Design Ops, Token Architecture & Design QA Acceptance Criteria

Every frontend feature, vertical slice, or UI refactor must satisfy these Design Ops standards before completion:

### 1. Semantic Token Discipline (Zero Unapproved Raw Hex)
- **Status Badges, Banners & Alerts:** Always use `theme.custom.status.<tone>.{bg, text, border}` (`notDetected`, `detected`, `inconclusive`, `pending`, `action`, `info`, `purple`, `pale`) or register new domain statuses in `frontend/src/theme/statusTokens.ts` (`STATUS_TONE`). Never write component-local `theme.palette.mode === "dark" ? ... : "#hex"` ternaries.
- **Surfaces & Chrome:** Use `theme.palette.background.{default, paper}` and `theme.custom.chrome.*`. Never use `<PinnedLightTheme>` on interactive dialogs (`SignatureDialog`, `FormDialog`, `ConfirmationDialog`); `<PinnedLightTheme>` and paper-ink hex tokens are reserved strictly for physical print/PDF CoA and report views.
- **Typography & Tabular Numerals:** Use `monospaceFontFamily` for sample/batch/order identifiers and enforce `fontVariantNumeric: "tabular-nums"` on all KPI metrics, countdown timers, and numeric/date table columns.

### 2. Shared Primitives & 9-State Completeness
- Reuse canonical primitives from `frontend/src/components/` (`LabPage`, `PageHeader`, `SectionTitle`, `SummaryTiles`, `KpiStrip`, `RegisterTable`, `EmptyState`, `PartialOutageBanner`, `FormDialog`, `ConfirmationDialog`, `SignatureDialog`).
- Account for all 9 UI states: **Empty** (`EmptyState`), **Loading** (skeletons / disabled submit spinner), **Populated** (sortable/paginated at `> 25` rows), **Partial Outage** (`PartialOutageBanner` on multi-endpoint views), **Overflow** (`<Tooltip>` on truncated metadata cells), **Error** (actionable field/alert messages), **Locked/GMP Gate** (explicit reason why an action is gated), **Focus/Hover**, and **GMP Signature/Confirmation** (`Cancel` auto-focused on destructive dialogs; human-readable roles via `formatRoleName`).

### 3. Charts & Data Visualization
- Every chart has an accessible name and a short text summary of its key message (e.g., `role="img"` + `aria-label`, or a visible caption), plus a data-table view or data export of the plotted values. A chart alone is not accessible.
- Series, control limits, and OOS/OOT/Alert/Action points must be distinguishable without color (marker shape, line pattern, or direct label), with data marks ≥ 3:1 and data text ≥ 4.5:1 against the background in both themes.
- Plotted values, limits, and their precision come from the backend (Principle 2); charts never recompute, re-round, or re-classify them.
