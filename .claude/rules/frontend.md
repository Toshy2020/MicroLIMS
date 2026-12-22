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
5. **No Optimistic UI on Regulated Records:**
   - Show a new status, time, result or limit only after the server has confirmed it, exactly as the server returned it. Never set regulated state optimistically and never display a client-estimated end time, due date, result or limit.
   - Known debt: `AssignedTestCard.tsx` (incubation start). Its fix is a separate approved item (`docs/ui-modernization/07-implementation-roadmap.md`, 1.7); never copy the pattern.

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

### Keyboard, Contrast, and Motion
- Every interactive control must be reachable and operable by keyboard alone; overlays/popovers must dismiss on `Escape` and manage focus cleanly.
- Maintain ≥ 4.5:1 text contrast and ≥ 3:1 non-text UI contrast across both light and dark theme tokens (`theme.custom.status` and `theme.custom.chrome`). Never convey status by color alone.
- Preserve visible focus indicators (`*:focus-visible`) and respect `@media (prefers-reduced-motion: reduce)`.

## 9. Design Ops, Token Architecture & Design QA Acceptance Criteria

Every frontend feature, vertical slice, or UI refactor must satisfy these Design Ops standards before completion:

### 1. Semantic Token Discipline (Zero Unapproved Raw Hex)
- **Status Badges, Banners & Alerts:** Always use `theme.custom.status.<tone>.{bg, text, border}` (`notDetected`, `detected`, `inconclusive`, `pending`, `action`, `info`, `purple`, `pale`) or register new domain statuses in `frontend/src/theme/statusTokens.ts` (`STATUS_TONE`). Never write component-local `theme.palette.mode === "dark" ? ... : "#hex"` ternaries.
- **Surfaces & Chrome:** Use `theme.palette.background.{default, paper}` and `theme.custom.chrome.*`. Never use `<PinnedLightTheme>` on interactive dialogs (`SignatureDialog`, `FormDialog`, `ConfirmationDialog`); `<PinnedLightTheme>` and paper-ink hex tokens are reserved strictly for physical print/PDF CoA and report views.
- **Typography & Tabular Numerals:** Use `monospaceFontFamily` for sample/batch/order identifiers and enforce `fontVariantNumeric: "tabular-nums"` on all KPI metrics, countdown timers, and numeric/date table columns.

### 2. Shared Primitives & 9-State Completeness
- Reuse canonical primitives from `frontend/src/components/` (`LabPage`, `PageHeader`, `SectionTitle`, `SummaryTiles`, `KpiStrip`, `RegisterTable`, `EmptyState`, `PartialOutageBanner`, `FormDialog`, `ConfirmationDialog`, `SignatureDialog`).
- Account for all 9 UI states: **Empty** (`EmptyState`), **Loading** (skeletons / disabled submit spinner), **Populated** (sortable/paginated at `> 25` rows), **Partial Outage** (`PartialOutageBanner` on multi-endpoint views), **Overflow** (`<Tooltip>` on truncated metadata cells), **Error** (actionable field/alert messages), **Locked/GMP Gate** (explicit reason why an action is gated), **Focus/Hover**, and **GMP Signature/Confirmation** (`Cancel` auto-focused on destructive dialogs; human-readable roles via `formatRoleName`).
