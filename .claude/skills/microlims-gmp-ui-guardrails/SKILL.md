---
name: microlims-gmp-ui-guardrails
description: Use before changing, moving, restyling, merging or removing any MicroLIMS screen, dialog, button or menu entry that touches a regulated record - samples, results, preparation, incubation, review, approval, release, OOS/OOT, retests, media/GPT, reference strains, equipment calibration, inventory release or deduction, solutions and standards, document control, users/roles/permissions, settings, audit trail, e-signatures. Protects ALCOA+, audit trail, electronic signatures, role and section permissions, segregation of duties, controlled workflow transitions and immutable records during UI restructuring. Never simplify a workflow by removing a GMP control.
---

# MicroLIMS GMP UI guardrails

CLAUDE.md §1 (Frozen Principles), §3 (GMP invariants, Rule 3.3 audit & e-signatures), §4 (anti-fake tests) and §6.5 (no optimistic UI) are binding and win over this skill. This skill turns them into checks for UI work. The full per-screen inventory is `docs/ui-modernization/04-gmp-workflow-protection-matrix.md` — open it for the rows your change touches.

## The one rule

**A redesign may change how a screen looks and where things sit. It may not change what is recorded, who may do it, what they must confirm, or what the server checks.** If making a screen simpler would remove a signature, a reason, a confirmation, a gate, a version check, an audit entry point or a step, stop: that is a GMP change, not a UI change, and it needs the user's explicit approval as its own change (and a check of `documents/` URS → FS → DS first, CLAUDE.md §7.2).

## Controls that must survive every UI change

| Control | Where it lives today | What "kept" means |
|---|---|---|
| Electronic signature | `components/SignatureDialog.tsx`; also `documentControl/components/ElectronicSignatureDialog.tsx` and `workingStandards/qualifications/SignOffDialog.tsx` | Same trigger point; signer full name + role shown; meaning shown; password re-entered every time (signing password for directory users); comment rule and second-signer rule unchanged; no paste block; `autoComplete="current-password"` for the signer, `"off"` for an independent or second signer; server verifies. Change all three dialogs together. |
| Meaning of signature | prop `meaningStatement` + server `ReportVocabulary` | Never invent or reword a meaning in the frontend. Show the server's meaning text (G2 fixed 2026-12: dialogs read the recorded meaning). |
| Reason for change | request body, or `X-Change-Reason` via `withChangeReason` | Required stays required; minimum lengths kept (e.g. document notes ≥ 10 chars). |
| Change control number | `useChangeControlGate().run(...)`, `withChangeControl` (`X-Change-Control`) | Saves on master data/specifications still go through the gate. |
| Segregation of duties | backend services (e.g. `SampleReviewService`, `SampleApprovalService`, `MediaReleaseService`, `DocumentApprovalService`) | UI never hides the server's refusal; never adds a client-side "allow". Hiding a button is a usability aid only. |
| Action availability | `useActionAvailability` + `GatedAction` / `GatedMenuItem` | Same action key; refused action stays focusable with `aria-disabled` and shows the server reason. Do not replace with a permission-only check. |
| Permissions & section scope | `PermissionRoute`, `menuConfig.ts` permission, `useHasPermission`, `useMyLabs` | Route, menu and button use the same permission code. Never widen visibility in a menu regroup. Keep System Administration and Laboratory configuration in separate groups. |
| Concurrency | `ifMatch(version)`, `withChangeReason(version, …)`, `RecordChangedBanner`, `useRecordChanged`, `useReloadedRecord` | Send the version the form loaded; on 409 show reload, never retry blindly; banner asks before discarding a dirty form. |
| Second signer / QA approval | `modules/erp/QaApprovalDialog.tsx` retry on `Erp.CorrectionApprovalRequired` | Void, add laboratory, change customer keep the retry path. |
| Audit visibility | `AuditHistoryDialog`, `SignedTimeline`, Document Control audit tab | Every regulated record keeps an entry point to its history; load failure shows an error, not "no entries". |
| Workflow order | server (`TestWorkflowStep`, incubation windows, eligibility) | UI shows steps in the order the server gives; never reorders, skips or pre-fills a step; never pre-selects a pass answer (qualitative "Complies" must be chosen — user decision 2026-11-17). |
| Server values only | all regulated displays | No optimistic state, no client-estimated end times/due dates/results/limits (known debt: `AssignedTestCard.tsx`). Show status after the server confirms, with server timestamps. |
| Time display | `formatDateTimeWithTimeZone` (`utils/formatDate.ts`) | Regulated times always show the time zone; stored in UTC. |
| Print / CoA | `SampleCoaPage`, `SampleReportPage`, `PinnedLightTheme` | Signature block = printed name + time with zone + meaning; English/LTR; paper-light. |
| Security flows | `MainLayout.tsx` forced redirects; idle timeout | Change password, signing password, MFA enrolment and idle sign-out stay forced. |

## Before you change a regulated screen

1. Find its rows in `04-gmp-workflow-protection-matrix.md`. If the screen is not listed but touches a regulated record, add the row first (CLAUDE.md Rule 3.3.0: audit-by-default — never infer "not regulated" from a name).
2. Read the service call(s) in `services/` or `modules/<m>/services/` and note endpoint, payload and headers.
3. List the existing tests for the screen (`*.test.tsx` next to it). They are the safety net; do not weaken or delete them.
4. If the change touches a GMP control's behaviour (not just its look), stop and ask the user using the approval-question style (multiple choice, recommended option first).

## While changing it

- Keep the `services/*.ts` diff for the screen at **zero lines** unless the task is an approved API change. No API contract changes in UI work.
- Move components, do not rewrite their logic. If a 1,500-line dialog must be split, extract presentational parts first and keep the handlers (`handleReviewConfirm`, `onConfirm`, retry closures) untouched.
- Keep conditional controls that live inside one component (QA second signature, change-control prompt, retention version in review) — they disappear silently when a screen is rebuilt from scratch.
- Frontend checks that mirror server rules are hints only; never add a frontend-only rule as if it were a control.

## Proving nothing was lost (definition of done)

- Existing tests for the screen pass unchanged (a changed assertion needs a stated reason).
- For each matrix row touched, a test proves: the signature dialog opens and its password reaches the service call; a required reason blocks submit when empty; a refused gate shows the server reason; a 409 shows the reload path; the UI shows the new state only after the mocked server answers. Mock only the `services/` boundary (CLAUDE.md Rule 4.5), use `user-event` (Rule 4.6), and do the mutation self-check (Rule 4.7).
- `npm run lint`, `npx tsc -b`, `npm run debt:check`, `npm run i18n:check`, `npx vitest run --maxWorkers=2`, `npm run build` — report exact counts.
- Before/after screenshots of the signature dialog and the record's audit entry point in both themes.

## Red flags — stop

- "This confirmation is redundant, let's drop it." · "Combine review and approve into one click." · "Pre-fill the observation so it's faster." · "Show the new status straight away, the server will catch up." · "Hide the reason field to keep the dialog small." · "Same permission is fine for menu, we'll guard the route later." · "Write the meaning text in the component." · "Use a toast that disappears for this refusal."
