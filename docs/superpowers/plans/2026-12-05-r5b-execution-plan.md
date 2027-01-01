# R5b Execution Plan — E4 Identification → F1 EM Analytics, F2 Evidence Photos

**Date:** 2026-12-05 · **Base:** main 691b3f6d (R5 lanes 0–9 merged: PRs 190–194) · **Status:** APPROVED by the user 2026-12-05. VITEK 2 import (E4 Task 5) deferred until the site sends export files. One PR per package (E4, F1, F2), each checked with the full PostgreSQL suite before its push. Codex builds; a Claude Sonnet subagent reviews and translates while agy has no credits; Opus when needed.

**Source plans (unchanged; their "corrections" sections win):** `2026-11-11-build-order.md` (R5 row), `2026-11-11-microbial-identification.md` (E4), `2026-11-11-em-analytics.md` (F1), `2026-11-11-evidence-photos.md` (F2). Specs: `docs/superpowers/specs/2026-11-11-{microbial-identification,em-analytics,evidence-photos}-design.md`.

## 1. Prerequisite check (main 691b3f6d)

| Needed | Found |
|---|---|
| D4 competency guard | `ICompetencyGuard` |
| E2 correction gate (SAP-linked only) | `PostDecisionCorrectionGate` |
| Final-decision hooks | `IFinalDecisionHook` |
| D1 excursion API | `OpenManualExcursionAsync` yes; **`OpenExcursionForReadingsAsync` missing**. F1 builds it first (F1 correction 4, user decision 2026-11-26) |
| E1 instrument path (VITEK 2) | `InstrumentFormatKind`, pending instrument data / ingest versions exist |
| Lock keys | `AdvisoryLockKeys.Isolate` exists |
| Recorders to hook | `PathogenConfirmationRecorder.SubmitBiochemicalAsync`, `PathogenSessionService`, `LocationResultRecorder`, `IncubationStepRecorder`, media `RecordResultAsync` |
| Control charts, files, images | `ControlChartCalculator`, `IFileStorageService`, `MaterialDocumentFileValidator`, SkiaSharp, `ImageBlock` |
| C2 device drafts (F2 offline queue) | `useBenchDraft`, `services/drafts/draftStore.ts`, so F2 uses them, not a new IndexedDB queue |
| Not present (built here) | `Isolate`, `EmGrade`, `EvidencePhoto` |
| `SignatureMeaning` | appended at the end only (E4: `IdentificationConfirmed`; F2: none) with the pin test extended |

## 2. Working rules (as in R5)

- **Implementation:** Codex builds from a brief in `I:\MicroLIMS-wt-r4\briefs\`, with no git, no PostgreSQL and no Arabic; new keys go to `frontend/ar-new-keys.json`. When Codex is unavailable, Hydrogen builds instead.
- **Review and translation:** agy Neon reviews adversarially and translates. agy currently has no credits; see decision 4.
- **Opus:** briefs, review, targeted `[PostgresFact]` runs, the mutation check and commits.
- **Memory limits:** one build at a time, `-m:1`, vitest `--maxWorkers=4`. PostgreSQL is started only when needed, and processes are closed after use.
- **Checks per lane:**
  - frontend: **`npm run i18n:check`** (new: R5 lane 5 broke this CI ratchet), `tsc -b`, lint, `debt:check`, targeted tests, build;
  - backend: build, the lane's PG tests + `AppendOnlyTriggerCatalogPostgresTests` + architecture tests, `has-pending-model-changes`;
  - documents: `check-documents`, `build-manual --check`.
- **Before each push:** the complete PostgreSQL suite locally, then RTM regeneration with `--check`.
- **Documents:** URS/FS/RA per new area (`IDN`, `EMA`, `PHO`) are written in the area's first lane, so its tests carry FS tags. OQ, BusinessRules, the manual chapter and an SOP note come in its screens lane.

## 3. Lanes (in order)

| # | Lane | Content | Regulated |
|---|---|---|---|
| 10 | **E4a — organisms, isolates, manual IDs** | E4 Tasks 1–2: controlled organism list + genus; `Isolate` (one source, `ISO-{yyyy}-{seq:D5}`), sub-culture, void; kit / simple-test / typed VITEK 2 attempts, competency + section scope; triggers (facts immutable, status forward only, correction 1). URS/FS/RA-IDN. | Yes |
| 11 | **E4b — acceptance and requirements** | E4 Tasks 3–4: name mapping, thresholds (no defaults), accept / choose / Section Head confirm (signature `IdentificationConfirmed`); final identity change after approval = Section Head signature + reason, plus E2 gate for SAP-linked samples; requirement service (pathogen biochemical step, EM/water OOS + F1 trend flags once F1 lands), open-identification list + My Work, pathogen consistency, no approval gate. | Yes |
| 12 | **E4c — screens and documents** | E4 Task 6: isolates panel in the biochemical step and EM/water screens, method dialogs, Section Head queues, report mappers; BusinessRules, OQ-IDN, manual chapter, SOP note. **Task 5 VITEK 2 import only if the site's export files are provided** (decision 2). | UI + docs |
| 13 | **F1a — excursion API, grades, floor plans** | `OpenExcursionForReadingsAsync` + first caller test; F1 Tasks 1–2: grades + mapping of existing free text, areas, drawing versions (PNG/JPEG; PDF only if a renderer exists), markers (relative 0–1), room states. URS/FS/RA-EMA. | Yes |
| 14 | **F1b — trends and rules** | F1 Tasks 3–5: seasons, trends, flora from E4 isolates, CSV export logged; versioned trend rules + pure evaluator; evaluation **requests** written by the final-decision hook and processed by `EmTrendWorker` (never inside the approval; review correction 1); firings → `SampleLocationTrendFlag`, notifications after commit, excursion review opened or joined. | Yes |
| 15 | **F1c — screens and documents** | F1 Tasks 6–7: floor plan (keyboard marker editing, never colour alone), list view, room panel, trends, flora, rules, seasons, grade mapping; documents. | UI + docs |
| 16 | **F2a — photo record and rules** | F2 Tasks 1–3: append-only `EvidencePhoto` (original bytes + server hash, derivatives, dedupe, pending target binding), targets + scope + lock rules, required photos in every recorder incl. `PathogenSessionService`. URS/FS/RA-PHO. | Yes |
| 17 | **F2b — capture, review, report** | F2 Tasks 4–5: camera service + dialog (file chooser fallback), photo strip / viewer, review cards, queue through C2 device drafts, Test Master switch, report appendix; documents. | UI + docs |

Later (not in this plan unless chosen): A3 Tasks 2 and 7 (role guides, SOP templates), the A3 screenshot follow-up (demo data: count test + media lot; first manual "Screenshots" run), and the A2 backfill for the 26 existing areas.

## 4. Known risks

| Risk | Handling |
|---|---|
| Organism names in code | `OrganismLiteralTests`; tests use generated organisms |
| Recorder hooks miss a path (pathogen session screen) | E4b/F2a briefs list every recorder by name; one test per path |
| Trend evaluation slowing or rolling back approvals | Request rows + worker with retries; approval never waits |
| Photos: storage written before the DB row | Orphan files allowed and logged, never a row without a file |
| VITEK 2 file layout unknown | Fixtures only from the site's real files; otherwise Task 5 deferred |
| Memory | One lane at a time; PG only for targeted runs |
