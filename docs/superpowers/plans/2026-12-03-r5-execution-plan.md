# R5 Execution Plan — D3 Stability, F3 Retained Samples, A2/A3 tooling

**Date:** 2026-12-03 · **Base:** main 2ddf5b8b · **Status:** APPROVED by the user 2026-12-03 as written. A2 scope: tooling plus the new STB/RET areas only (26-area backfill later, separate stream). Item-delete gap: fix all three cascaded tables as lane 0.

**Source plans (unchanged, their "corrections" sections win):** `2026-11-11-build-order.md` (R5 row), `2026-11-11-stability-studies.md` (D3), `2026-11-11-retained-sample-storage.md` (F3), `2026-11-11-traceability-validation-pack.md` (A2), `2026-11-11-user-manual-sop-templates.md` (A3). Specs: `docs/superpowers/specs/2026-11-11-{stability-studies,retained-sample-storage,traceability-validation-pack,user-manual-sop-templates}-design.md`.

**Scope of this plan:** the first half of R5 (user decision 2026-12-03): D3 and F3, with A2 and A3 tooling built alongside. The rest of R5 (E4 identification → F1 EM analytics, F2 photos) gets its own plan later. E4 Task 5 needs VITEK 2 export files from the site.

## 1. Prerequisite check (done 2026-12-03 against main 2ddf5b8b)

| Needed | Found in main |
|---|---|
| B4 QA role, independence rule | `RoleType.Qa = 5`; `SegregationOfDutiesRules.QaForbiddenCodes` |
| Lock keys | `AdvisoryLockKeys.StabilityProtocol`, `RetainedSample`, `DisposalRequest` |
| D2 system-raised deviations | `QualityRecord.RaisedByUserId` nullable + `RaisedBySystemProcess` |
| D2 links | `QualityLinkTargetType` 0–19 (D3 appends `StabilityProtocol` = 20) |
| Calibration helper | `Application/Helpers/EquipmentCalibration.IsCurrent` (E1 built it; D3 reuses it, CONF-003 behaviour) |
| Working days | `PlanWindowCalculator.PreviousWorkingDay` |
| Export logging | `DataExportAuditService.LogExportAsync` |
| Closing hooks, pre-signing checks | `IFinalDecisionHook`, `FinalizeClosedSampleAsync`, `ActionCheck` |
| B1 scanning (F3) | `Labels/LabelPayload.cs`, `ScanResolveService.cs` |
| F4 translation | `frontend/src/i18n`, `Shared/Messages` message codes |
| Worker pattern | `MonitoringDeviationWorker`, `BackgroundJobCatalog` |
| A1 documents | `documents/URS`, `FunctionalSpecification` (26 areas, no STB/RET yet), `scripts/docs/check-documents.mjs` |
| D3's internal `ExplicitTestCodes` | Not present (D3 Task 6 builds it, as planned) |
| A2 | Only `documents/Validation/RiskAssessment/RA-ERP.md`; no `build-rtm.mjs`, no `RequirementTagTests` |
| A3 | Guide still in `documentation/guide` (49 files); `roles/qa.md`, `roles/section-head.md` exist; no `tools/screenshots` |

Facts that differ from the 2026-11-11 plans:
- `Result` already has a global query filter (`InvalidatedAt == null`). This does not change D3: its review correction (explicit `Routine()` predicate plus an architecture test, no global filter on `Specification`) still holds. 64 `.Specifications` query sites in Application and API must be classified.
- Retention today is required only for **raw material** at the physicochemical review (`SampleReviewService.ValidateRetentionAsync`). F3 widens it to finished product, raw material and packaging material, optionally at receipt. That rule is recorded as a user decision in the F3 spec (§2, §9), so the existing review tests change on purpose.
- Line numbers quoted in the D3/F3 plans are stale. Briefs say "locate by name", not by line.

## 2. Working rules (unchanged from R4)

- **One Codex lane at a time** (low PC memory). Codex: heavy implementation from a brief file in `I:\MicroLIMS-wt-r4\briefs\`, inside its own worktree (`git worktree add -b <branch> I:/MicroLIMS-wt-r4/<name> origin/main`). Codex has no git and no PostgreSQL, and never writes Arabic. New keys go to `frontend/ar-new-keys.json`.
- **agy (Gemini 4 Neon (High))**: adversarial review of each lane's diff, Arabic translation of `ar-new-keys.json` (then delete the file), short mechanical steps.
- **Opus**: briefs, design calls, review of the diff's regulated parts, targeted `[PostgresFact]` runs locally (cluster I:\pgtest-r3, port 54329, started only when needed), `has-pending-model-changes`, mutation self-check (CLAUDE.md 4.7), commit, PR, merge.
- **One PR per lane**, merged only when every GitHub CI check is green (the full backend PG suite and frontend suite run in CI, not locally). Branch rebased on current main before merge; branch and worktree removed after.
- Lanes run strictly in order, so no two branches add migrations at the same time and nothing needs to be regenerated.
- The user reviews Arabic as it lands.

## 3. Lanes (in order) → PRs

| # | Lane | Content | Regulated? | PR |
|---|---|---|---|---|
| 0 | **Item-delete audit gap** (only if the user approves) | `ItemService.DeleteAsync`: load and remove the item's `SampleTests`, `Specifications` (plus their own cascaded child rows) and `SupplierStatedAttributes` as tracked entities before removing the item, so each gets an audit row with user, reason and change-control number. PG test: one audit row per removed child row, a fresh `DbContext`, refusal unchanged when samples exist. | Yes | `fix(items): audit every row removed with an item` |
| 1 | **A2 tooling** | A2 Tasks 1–4: risk-row check, `RequirementTagTests` (validate plus export), `build-rtm.mjs` + fixtures + baseline, CI `traceability` job and evidence artifact; `Templates/OQ-test-case.md`. No product code. It goes first so that D3 and F3 tests are tagged as they are written. | Tooling | `ci: traceability matrix and validation evidence` |
| 2 | **D3a — foundation** | D3 Tasks 1–3: R&D Manager role and stability permissions, storage conditions, `EquipmentType.StabilityChamber`, protocol schema, limit sets, append-only and amendment triggers (plus the trigger catalog entries), `Routine()` predicate plus architecture test, limit-set-aware `SpecificationLookup` (characterisation tests first). **Plus** `URS-STB.md`, `FS-STB.md`, `RA-STB.md`, so new tests carry `FS-STB-nnn` tags. | Yes (high risk: every specification reader) | `feat(stability): foundation — role, schema, limit sets, lookup` |
| 3 | **D3b — protocols to samples** | D3 Tasks 4–6: author/approve/return, amendments under `SET LOCAL`, discontinuation; chambers, placement, schedule (pure calculator plus unit tests), inventory; pull → sample via `ProductWorkflowEngine.ReceiveAsync` (`ExplicitTestCodes`), time-zero link, rollback test. **User decision 2026-12-04:** an OOS retest sample (new or retained) of a stability pull sample inherits the pull link and limit set (judged against the protocol limits); lane 4's grid shows it as the reportable retest. | Yes | `feat(stability): protocols, placement and pulls` |
| 4 | **D3c — missed pulls and report** | D3 Tasks 7–8: `StabilityPullWorker` (idempotent, system actor), excursions → one D2 deviation linking every affected protocol, reminders in My Work, notifier after commit; results grid, trend, CSV export (logged, not paged), signed report, snapshot, completion, PDF with signature manifestation. | Yes | `feat(stability): missed pulls, excursions, results and report` |
| 5 | **D3d — screens and documents** | D3 Task 9 (all screens, i18n keys, `userEvent`, recharts wrapper stub per Rule 4.5), Task 10 (`BusinessRules.md` stability section, `OQ-STB.md`, `roles/rd-manager.md`). agy translates the keys. | UI + docs | `feat(ui): stability studies` |
| 6 | **F3a — locations, register, custody** | F3 Tasks 1–3 plus `URS-RET.md`, `FS-RET.md`, `RA-RET.md`: storage location tree, register (receipt field, widened review rule, register-on-review in `CompleteReviewCoreAsync`, also as an `ActionCheck`), append-only custody events, concurrent-withdrawal guard, scan resolution via B1. | Yes | `feat(retention): locations, register and custody` |
| 7 | **F3b — rules and disposal** | F3 Tasks 4–5: retention rules and recalculation, disposal request/approval (QA, ≠ requester, two signatures), link checks against D1/D2 at add and at the disposal scan. | Yes | `feat(retention): retention rules and QA-approved disposal` |
| 8 | **F3c — screens and documents** | F3 Task 6, `BusinessRules.md` retention section, `OQ-RET.md`, SOP template note; agy translates. | UI + docs | `feat(ui): retained sample storage and disposal` |
| 9 | **A3 tooling** | A3 Task 1 (move the guide and pictures into `documents/`, manual checks, `build-manual.mjs`), Tasks 3–6 (capture tool with the localhost guard, demo data through the API, shot list, `screenshots.yml` manual workflow), Task 8 (template default checks). Screenshots run **only in the GitHub manual workflow**, never on this PC (memory). Note: the in-app Help imports chapters `?raw` from `../documentation` (`frontend/vite.config.ts` `server.fs.allow`), so the move must update those imports and the allow-list. | Tooling | `docs: user manual move and screenshot tool` |

Later, not in this plan: the A3 role guides and SOP templates (Tasks 2 and 7, written docs, usable by agy/Haiku), the A2 backfill for the 26 existing areas (if the user chooses it), then E4 → F1, F2.

## 4. Per-lane definition of done

1. The brief cites the source-plan tasks and their corrections, the test names from "Review Focus", and the files to locate by name.
2. Codex finishes. agy runs an adversarial review (looking for: export = list page, missing audit triad, `DateTime.UtcNow`, `!`, `any`, `fireEvent`, project mocks, organism/test-code literals, missing `CancellationToken`, missing message code).
3. Opus: build into a fresh `--artifacts-path I:/MicroLIMS-wt-r4/artifacts/<lane>`; run the lane's `[PostgresFact]` classes plus `AppendOnlyTriggerCatalogPostgresTests` and the architecture tests; **0 skipped**; `dotnet ef migrations has-pending-model-changes`; mutation self-check on the core guard of each new service; frontend lint, `tsc -b`, targeted tests, `debt:check` for UI lanes.
4. New enum values only at the end: `SignatureMeaning` (D3 nine, F3 two, in plan order) with the pin test extended; `RoleType.RdManager = 6`; `EquipmentType.StabilityChamber` after `Caliper`; `QualityLinkTargetType` appended.
5. Every new endpoint joins the authorisation-matrix architecture test; every new refusal has a message code; every new protected table is in `ProtectedTables` with its own UPDATE/DELETE/TRUNCATE test.
6. PR body: what changed, the tests run locally with exact counts, A2 tags added, open questions. Merge only when CI is green.

## 5. Known risks

| Risk | Handling |
|---|---|
| A routine sample picks up protocol limit rows (64 query sites) | Lane 2 classifies every site in the brief; architecture test plus `Routine_sample_never_sees_protocol_rows` per reader |
| The `SET LOCAL app.stability_amendment` trigger path is new | Lane 2 builds the trigger; lane 3 builds the only writer; PG tests on both the allowed and refused paths |
| `ReceiveAsync` begins its own transaction inside the pull's unit of work | Lane 3 checks `Database.CurrentTransaction` enlistment (CLAUDE.md 5.4) before building on it |
| The widened retention rule breaks existing review tests | Only the tests whose rule changed are updated, each named in the PR |
| Memory: Codex plus a dotnet build plus PG at the same time | One lane at a time; PG started only for the targeted run, then stopped |
| Flaky `LiveSignalsPostgresTests.RevokedSession_ConnectionClosed` | If it fails in CI: root-cause it in its own small PR, never a retry |
