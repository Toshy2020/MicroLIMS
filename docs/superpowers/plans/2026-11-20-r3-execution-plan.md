# R3 "Quality core" Execution Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. The task-level plans below hold the steps; this file only decides order, lanes, workers and gates.

**Goal:** Deliver D1 OOS investigation, D2 quality events, D4 competency gate and D5 SOP revision on test as one release (R3), each package gated and merged on its own.

**Architecture:** Four packages, built on `r3/integration`. Builders run as Codex CLI jobs in separate git worktrees. Sonnet subagents review each diff. An Opus advisor signs off the design and the diff of every task tagged "hard". Claude (the orchestrator) re-runs every gate itself.

**Tech Stack:** .NET 10 / EF Core 10 / PostgreSQL 18; React 19 / TypeScript / MUI / Vitest; Codex CLI 0.171.0 (`codex exec`).

**Date:** 2026-11-20 · **Status:** proposal, awaiting user approval. Nothing is built.

## Source plans (read the last two sections of each first; they win over the text above them)

| Pkg | Plan | Spec | Tasks |
|---|---|---|---|
| D1 | `2026-11-11-oos-investigation.md` | `specs/2026-11-11-oos-investigation-design.md` | 13 |
| D2 | `2026-11-11-quality-events.md` | `specs/2026-11-11-quality-events-design.md` | 14 |
| D4 | `2026-11-11-competency-gate.md` | `specs/2026-11-11-competency-gate-design.md` | 8 |
| D5 | `2026-11-11-sop-revision-on-test.md` | `specs/2026-11-11-sop-revision-on-test-design.md` | 4 |

Order from the build order: **D1 → D4 → D2 → D5** (D1 and D4 can overlap on their own files; merge D1 first, because both touch review and approval). Dependencies B4, C5, C8 are done (R1/R2).

## Global Constraints

- CLAUDE.md rules are binding: audit by default, append-only triggers re-created in migrations, `[PostgresFact]` for anything relational, injected clock, `CancellationToken`, no organism literals, one migration per entity change.
- Every new screen uses translation keys and every new refusal carries a message code (build order 2.7; F4 is merged).
- Models: **Codex builds, Sonnet reviews, Opus advises** (user, 2026-11-20). Haiku only for document-only tasks.
- At most 4 workers at once. **R3 is LOCAL ONLY (user, 2026-11-20): commit locally, never push, open a PR or merge to origin until the user says so.** This overrides the post-R2 push rule for R3. Never touch the untracked `docs/ux-audit-*` files.
- Shared names: `AdvisoryLockKeys` (exists since R0), `OosCauseCategory` (shared by D1 and D2), `ItemSopResolver` (extracted in D4 T2), `RecordingPointCoverageTests` (D4 owns it, D5 extends it). Do not invent second versions.

## Review Focus

1. A recorder or pathogen-session write that bypasses the competency guard. Expected: refused, and `RecordingPointCoverageTests` fails for any new result-writing method without the guard (D4).
2. The approval or certificate path reached while an OOS investigation is open. Expected: refused with a coded message (D1 T3).
3. The reviewer who recorded a result also opening, concluding or approving its investigation or quality record. Expected: refused by separation of duties.
4. A retest or legacy close path that skips `FinalizeClosedSampleAsync`. Expected: the same archive and close steps run (D1 T6).
5. A master-data edit without the change-control reference when the gate is on. Expected: refused; with the gate off, behaviour is unchanged (D2 T9).

## Worker setup

- Integration branch `r3/integration` from `origin/main` (82991431 or later). One worktree per lane under `I:\MicroLIMS-wt-r3\<lane>`, branch `r3/<pkg>-t<n>`. Do not reuse the old `r1-*`/`r2-*` worktrees.
- Junction `node_modules` into worktrees for speed; delete the junction before `git worktree remove`.
- Codex build job (run in the worktree, in the background, wrapped in `timeout`):
  `codex exec --cd <worktree> -s workspace-write "<brief>"`
  The brief names the plan file, the task number, the Cross-plan and Review corrections, the acceptance list, and "run only targeted tests in the foreground, commit locally, do not touch other tasks". Never include secrets. Resume a stalled job by session id.
- Test PostgreSQL: `I:\pgtest-r2\data`, port 54329 (start with `pg_ctl` if down). Use a per-worktree `--artifacts-path`, never the one the walk stack locks.
- Gates run by the orchestrator, one at a time on an idle machine: full backend suite with `MICROLIMS_TEST_POSTGRES` (0 skipped except the 3 LDAP tests), `has-pending-model-changes`, trigger catalog test; frontend `lint`, `debt:check`, `tsc -b`, `test`, `build`. Check for "Error(s)" before trusting a test count.

## Task protocol (every task)

1. **Brief** by the orchestrator: plan section plus corrections plus acceptance (below).
2. **Build** by Codex in its worktree, with the failing test first.
3. **Review** by a Sonnet subagent: reads the full diff against the plan, runs the targeted tests, checks the Rule 4.4 triad (saved state, audit entry, refusals).
4. **Orchestrator check:** own mutation check (comment out the save, invert the core condition; the test must fail; restore by reverse edit, never `git checkout`), then merge to `r3/integration`.
5. **Hard tasks** add an Opus advisor step before step 2 (design note on the approach and risks) and after step 3 (full-diff review). The advisor is read-only; findings go back to the Codex lane.

Acceptance for a task is the list in the execution breakdown section 3, plus each Review Focus line having a test.

## Lanes and order (revised after the Opus review, 2026-11-20)

Hard tasks are marked ◆ (Opus advisor required). **Model lane:** only one task that changes the database model runs at a time, in this order: D1 T2 → D4 T1 → D1 T4 → (later) D5 T1, D2 T1. Each later migration is regenerated after rebase, its trigger SQL re-applied, and the trigger catalog test re-run. `SignatureMeaning` numbers are taken at merge time and the pin test extended.

Existing facts: `AdvisoryLockKeys` already exists (R0; `OosNumber = 7_300_000_002L`), reuse it and ignore the `7_301_001` value. G5 already did D2 T8, so skip it. D2's gate default is false (`QualitySectionSetting.ChangeControlRequired`) and the migration name is fixed in D2's review corrections. Briefs name methods, not line numbers (the plans' line numbers are stale). Use `INotificationPublisher` with dedupe key `oos:{id}:{event}` for D1 T8 and D4 T6. Refusals go in the existing `CheckDecideAsync` / `CheckCompleteReviewAsync` checks with message codes.

### Wave 1 (3 lanes)

| Lane | Tasks |
|---|---|
| A: D1 | T1 Shared outcome reading → T2 Entities (model lane) → ◆T3 Opening at review and the gate → T4 Permissions (model lane, after D4 T1) |
| B: D4 | T1 Records, intervals, permissions (model lane, after D1 T2; attachments use the existing attachment policy, not D2) → ◆T2 The guard (extract `ItemSopResolver`) |
| C: docs | Deferred to close-out; D1 T13 and D4 T8 own the documents. |

**Do not merge D1 to main until T7 plus the UI (T11-T12) are done.** The T3 gate would strand failing samples otherwise. Waves land on `r3/integration` only; Nothing goes to origin until the user says so.

### Wave 2

| Lane | Tasks |
|---|---|
| A: D1 | T5 Templates, Phase I → ◆T6 Retest plan and `FinalizeClosedSampleAsync` (its brief includes D4 cross-plan correction 3: pass test order ids to `EnsureAssignableAsync`) → T7 Phase II, conclusion, reopen → T8 QA request and notifications |
| B: D4 | First a no-behaviour commit splitting `PathogenSessionService.cs` (1,488 lines of 1,500) → ◆T3 Recording points (no wait on D1 T3) → T4 Assignment points (after D1 T6) → ◆T5 Override and separation (after D1 T6) → T6 Switch, preview, reminders, matrix |

### Wave 3

| Lane | Tasks |
|---|---|
| A: D1 | T9 Excursion review → T10 Read API, report, trending |
| B: D5 | T1 Schema and capture (model lane; needs D4 T2; trigger needs a catalog entry and behavioural test) → T2 First-step calls (needs D4 T3 merged) → T3 Display (after D1 T10, shared mappers) |
| D: frontend | D1 T11-T12 after T10; D4 T7 and D5 T3 frontend in one lane (both touch `TestWorkflowDialog.tsx`) |

### Wave 4: D2 (starts after D1 T8, not after all of D1)

T1 (model lane) → T2 → T3 Deviation → T4 → T5-T7 (one lane each, max 3) → ◆T9 Master-data change-control gate → T10 → T11-T13 frontend.

### Close-out

D1 T13, D2 T14, D4 T8, D5 T4: Haiku updates documents (marked Draft until approved); the orchestrator runs verification itself.

## Extra gates (from the Opus review)

- Every new protected table gets UPDATE, DELETE and TRUNCATE rejection tests plus a `ProtectedTables` entry.
- Also run the suite with no database: every `[PostgresFact]` must report Skipped. Name the 3 LDAP skips and confirm they are not `[PostgresFact]`. Report the local PostgreSQL version (18 expected).
- The orchestrator reads the full diff of every task touching a regulated record, permission, migration or shared method. One failed attempt, or a rejected approach, moves the task up one model.
- Codex rules: resume by session id (never `--last` with parallel lanes); forbid `npm ci`/`npm install` in worktrees; remove junctions with `cmd /c rmdir`; demand exact Passed/Failed/Skipped counts, and the reviewer rejects Skipped above 0 (the sandbox may block localhost); use Git Bash `timeout`; never `--no-verify`; commits end with the attribution trailer.

## Self-review

- Coverage: all 39 tasks (13 + 14 + 8 + 4) appear in a wave; D1 T9 and T10 follow T8, D2 follows D1, D5 follows D4 T3.
- Hard tasks match the breakdown (D1 T3 and T6, D2 T9, D4 T2, T3, T5).
- Shared names are defined once and owned by one package.

## Carry-forward notes (from reviews)

- **D1 T6 (retest plan):** the retest join in `OosInvestigationService` finds the origin's investigation through `sample.OosGroupCode`. On a two-section origin that code holds only the first section's number. T6 must join retests through `OosRetestPlanSample` -> plan -> investigation, or through (`OriginSampleId`, section), and must not just copy `origin.OosGroupCode`.
- **D1 T7 (conclusion/reopen):** the conclusion must take the same investigation-row lock the opener takes when joining (see D1 T3 fix 3), so a retest cannot join an investigation that is being concluded.
- **D4 T8 (documents):** update FS-PAT-005 (confirmatory readings from another sample now reject the whole request) and the competency spec/FS wording for CONF-210..212 and the ambiguous-SOP rule.
