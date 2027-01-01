# R6 Execution Plan — F5 Self-Service Reports → F6 Review by Exception

**Date:** 2026-12-08 · **Base:** main 1d1e321e (R5b merged: PRs 196 E4, 197 F1, 198 F2) · **Status:** APPROVED by the user 2026-12-08 (decisions 1–3 as recommended, section 4). R6 is the last release of the build order (R0–R6, "Insight").

**Source plans (unchanged; their "corrections" sections win):** `2026-11-11-build-order.md` (R6 row), `2026-11-11-self-service-reports.md` (F5), `2026-11-11-review-by-exception.md` (F6). Specs: `docs/superpowers/specs/2026-11-11-{self-service-reports,review-by-exception}-design.md`. Model notes: `2026-11-12-execution-breakdown.md` (F5 Task 1 and F6 Task 3 are the high-risk tasks).

## 1. Prerequisite check (origin/main 1d1e321e)

| Needed | Found |
|---|---|
| F5: export logging | `DataExportAuditService.LogExportAsync`, `DataExportLogs` |
| F5: Excel / PDF | ClosedXML referenced; `IPdfGenerator`, `ReportDocument` / `ImageBlock`, SkiaSharp |
| F5: turnaround numbers to reuse | `SampleTatKpi`, `StageTatKpi` (extracted to shared helpers with characterisation tests first) |
| F5: datasets | `ResultRecord`, `Media`, `EquipmentInventory`, `Material`, D1 `OosInvestigation`, D2 `QualityRecord` all present, so the Quality records dataset is built (not skipped) |
| F5: scope, clock, worker, email | `GetReadableSectionIdsAsync`, `ILabClock`, `BackgroundJobCatalog`, `INotificationPublisher` + `EmailOutbox` / `IEmailSender` (link-only email) |
| F5: browser exports to replace | `ReportResultsTable.tsx` CSV Blob, `exportPdf.ts`, `exportMediaGptPdf.ts`, `exportReferenceStrainPdf.ts`, `exportKpiPdf.ts` |
| F6: review path | `SampleReviewService.CompleteReviewCoreAsync`, `ReviewGateService.SignAndLogAsync`, `ReviewerQueueItemDto`, `ReviewerDashboardPage` |
| F6: exception facts | `IncubationWindowResolver`, `MinimumDurationOverriddenByUserId`, `IncubatorEquipmentId`, `CalibrationDueDate`, `ParameterResult`, `TestAnalysis`, `TestReturnEvent`, `SolutionPreparation`, `WorkingStandard` |
| F6: later-package sources (Task 5) | E1 `ValueProvenance`, D4 `CompetencyOverride`, F2 `EvidencePhoto.AddedLater`, `LimitsNotConfigured` (for `NoSpecification`): all present, so Task 5 sources are built in R6 |
| Not present (built here) | `SavedReport`, `ReportShare`, `ReportSchedule`, `ReportSnapshot`, `Reports.Build` / `Reports.Share` (no clash: only `Reporting.Admin` exists), `ReviewExceptionTick`, `ReviewExceptionRecord`, `Review:NearExpiryDays` |
| Documents | `URS-RPT` (001–012) and `FS-RPT`, `URS-REV` (001–013) and `FS-REV` exist as Draft; no `RA-` or `OQ-` file for either (decision 1) |

## 2. Working rules (as R5b, with its lessons)

- **Build:** Codex from a brief in `I:\MicroLIMS-wt-r4\briefs\` (no git, no PostgreSQL, no Arabic; new keys to `frontend/ar-new-keys.json`). When Codex is at its limit: Hydrogen through `mcp__agy-bridge__delegate` (the direct `agy --dangerously-skip-permissions` command is blocked by the permission check), one slice per call, under 30 minutes.
- **Review and Arabic:** Codex Astra (`gpt-6.2-astra`); Neon when Codex is at its limit. Fix rounds until 0 Blocker / 0 Important, then a short re-check.
- **Opus:** briefs, review of every regulated diff, `[PostgresFact]` runs, mutation checks (Rule 4.7), commits, the gate.
- **Lessons from lane 17:** each brief puts the tests beside each part (not last); split UI, tests and docs into separate runs; WIP-commit after every run; builders write their report incrementally; no builder edits shared code (e.g. `apiClient.ts`) outside its brief without saying so.
- **Checks per lane:** frontend `tsc -b`, lint, `debt:check`, `i18n:check`, targeted tests, build to a folder outside the worktree (`frontend/dist` in old worktrees is owned by the Codex sandbox); backend build, the lane's PG tests + `AppendOnlyTriggerCatalogPostgresTests` + architecture + `CodedMessageTests`, `has-pending-model-changes` (needs `DOTNET_ROOT`); documents `check-documents`, `build-manual --check`.
- **Before each push:** full no-database run, full PostgreSQL run with requirement tags, full vitest with JUnit, RTM regeneration + `--check`; test databases left behind are dropped.
- **Memory:** one build at a time, `-m:1`, vitest `--maxWorkers=2`, PostgreSQL only when needed, processes closed after use.
- **Migrations:** one per package (`AddReportBuilder`, `AddReviewExceptions`). A migration not yet pushed is edited in place by later lanes of the same package.

## 3. Lanes (in order)

| # | Lane | Content | Regulated |
|---|---|---|---|
| 18 | **F5a — dataset framework, Results dataset, server exports** | F5 Tasks 1–2: `ReportSpec` + validator, generic `IReportDataset<TRow>`, `ReportQueryCompiler.Compile<TRow>` (expression trees, parameters only), Results dataset with scope **inside** the query, preview 100 rows, lab-clock relative dates; CSV / Excel / PDF exporters, `POST api/reports/export`, every export logged; browser exports replaced. `Reports.Build` / `Reports.Share` permissions. URS/FS additions (decision 1). | Yes (scope, logging) |
| 19 | **F5b — saving, sharing, other datasets** | F5 Tasks 3–4: `SavedReport` (versioned) + `ReportShare`, copy, share rules, runs always as the reader; Samples-and-turnaround (KPI helpers extracted, characterisation tests prove KPI numbers unchanged), Media, Equipment, Stock, Quality records datasets with each module's scope. Migration `AddReportBuilder`. | Yes |
| 20 | **F5c — schedules and snapshots** | F5 Task 5: `ReportSchedule` (lab-time due dates, pause after 3 failures), `ReportSnapshot` rows carry `SectionId` (and `CustomerId`) and are filtered by the reader's current access, `ReportScheduleWorker` (catalog, runs as owner, link-only email after commit), retention cleanup. `AddReportBuilder` edited in place. | Yes |
| 21 | **F5d — builder screens and documents** | F5 Task 6: builder page (dataset → columns → filters → grouping → chart → preview), keyboard column reorder, My Reports, schedule dialog, snapshot page, "Builder" tab; BusinessRules section, OQ for the new requirements, manual chapter 52, SOP note. | UI + docs |
| 22 | **F6a — exception service and time-of-use checks** | F6 Tasks 1–2: sources for values, incubation (resolver window), results and history (incl. `NoSpecification`), materials and equipment judged at time of use (`ExpiredAtUse`, `NearExpiryAtUse`, `CalibrationOverdueAtUse`, `CouldNotBeChecked`); stable SHA-256 keys; superseded orders contribute only return history. URS/FS additions (decision 1). | Yes (read only) |
| 23 | **F6b — ticks bound to the review signature** | F6 Task 3 (high-risk): `ReviewExceptionTick` (audited, untick sets `UntickedAtUtc`, never deletes: review correction 1), check in `CompleteReviewCoreAsync` **before** signing, append-only `ReviewExceptionRecord` written after the existing writes in the same save, trigger + catalog entry; existing review preconditions, SoD and signature unchanged. Migration `AddReviewExceptions`. | Yes (signature path) |
| 24 | **F6c — later sources, screens, queue, documents** | F6 Task 5 step 1 (manual values on connected fields, competency overrides, added-later photos) and Task 4 (exceptions panel with labelled "Seen" checkboxes and `role="status"` counter, Complete disabled with reason, collapsed tests, queue counts and sort); BusinessRules review section, OQ, manual review chapter update. | UI + docs |

## 4. Decisions (user, 2026-12-08)

1. **Requirement documents:** new F5 / F6 requirements are added as new IDs to the existing `URS-RPT` / `FS-RPT` and `URS-REV` / `FS-REV`; new `RA-RPT`, `OQ-RPT`, `RA-REV`, `OQ-REV` files cover only the new IDs.
2. **Pull requests:** one PR per package, F5 (lanes 18–21) then F6 (lanes 22–24), each after its own full local gate.
3. **R5 leftovers** (first "Manual screenshots" run + demo data, A3 role guides and SOP templates, A2 backfill): after R6, as a short documentation batch.

## 5. Known risks

| Risk | Handling |
|---|---|
| A grouped query leaks counts from other laboratories | Scope inside every dataset query, before grouping; `Grouped_counts_respect_scope` |
| A shared report or snapshot shows data the reader may not see | Runs as the reader; snapshot rows filtered by the reader's current access at read time |
| User input reaching SQL | Expression trees only; field keys checked against the dataset; `ToQueryString` test for parameters |
| KPI numbers change when helpers are extracted | Characterisation tests before extraction |
| Exceptions judged with "now" instead of time of use | Recorded use times only; otherwise `CouldNotBeChecked` |
| Review signature path regresses | F6b is reviewed line by line by Opus; all existing review tests must stay green; mutation checks on the before-signing check and the record write |
| `CompleteReviewCoreAsync` touched by many packages | Check runs before signing, records after the existing writes, same save (cross-plan correction 1) |
| Memory / Codex limits | One lane at a time; Hydrogen fallback through the bridge; WIP commits after every run |
