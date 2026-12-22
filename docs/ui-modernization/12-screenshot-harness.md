# 12 — Screenshot + axe-core regression harness

**Batch:** W5-0.5 · **Runtime:** Node 22 ESM (`frontend/scripts/screens/*.mjs`, no build step) · **Dependencies:** `playwright-core`, `axe-core` (already installed dev dependencies).

This harness automates L4 (visual regression) and L5 (automated WCAG 2.2 AA `axe-core` checks) from [08-regression-test-strategy.md](08-regression-test-strategy.md) against a **disposable** PostgreSQL database populated strictly through the application's own REST API.

---

## 1. Safety checks (hard guards)

All guards are enforced in `frontend/scripts/screens/guards.mjs` and covered by `guards.test.mjs`:

1. **Disposable database only (`assertDisposableDatabaseTarget`):**
   - Host must be `localhost`, port `54329`, username `microlims_test` (trust auth).
   - Database name must match `^microlims_shots_[a-zA-Z0-9_]+$` (generated as `microlims_shots_<yyyymmddHHmm>`).
   - Any other host, port, username, or database name (such as `LIMSV2` or `postgres`) is refused before `CREATE DATABASE` or `DROP DATABASE`.
2. **Output strictly outside the repository (`assertOutDirOutsideRepo`):**
   - `--out <dir>` defaults to `%TEMP%/microlims-shots/<run-id>`.
   - Any path equal to or inside the git worktree is refused.
3. **Ephemeral per-run secrets:**
   - `env.mjs` generates a fresh `Seed__InitialAdminPassword`, `Jwt__Key`, and `Mfa__EncryptionKeys__shots-k1` per run and writes them only to `<outDir>/credentials.json` (outside the repository). Nothing is committed or written into the repo.

---

## 2. Commands (from `frontend/`)

| Script | Underlying command | Purpose |
|---|---|---|
| `npm run shots:smoke` | `node scripts/screens/smoke.mjs` | Runs `env` → `seed` → `capture --preset smoke` → `teardown` (teardown also runs in `finally` on failure) |
| `npm run shots:env` | `node scripts/screens/env.mjs up` | Creates `microlims_shots_*`, starts MicroLIMS API (migrates & seeds) + Vite on free ports (supports `--frontend-root <absPath>` and `--restart-vite`) |
| `npm run shots:seed` | `node scripts/screens/seed.mjs` | Seeds fake users, section memberships, items/specs, and samples via the REST API |
| `npm run shots:capture -- <flags>` | `node scripts/screens/capture.mjs` | Captures full-page PNGs + runs `axe-core` per shot |
| `npm run shots:compare -- <before> <after>` | `node scripts/screens/compare.mjs` | Reports added/missing shots, PNG pixel-diff ratio, file-size deltas, PDF diffs, and axe deltas (exits `1` on any diff/mismatch) |
| `npm run shots:teardown` | `node scripts/screens/env.mjs teardown` | Stops Vite + API process trees and drops the `microlims_shots_*` database |

Tests for the harness itself run with `npx vitest run scripts/screens` from `frontend/`.

### Browser lookup order

1. `--browser <path>`
2. `MICROLIMS_SHOTS_BROWSER` environment variable
3. Brave (`%LOCALAPPDATA%/BraveSoftware/Brave-Browser/Application/brave.exe`)
4. Microsoft Edge (`C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`)
5. Google Chrome

The browser always launches headless with an isolated throwaway profile.

---

## 3. Capture matrix and flags

`capture.mjs` reads `frontend/scripts/screens/routes.json` (path, slug, module, allowed roles, optional setup actions, states, and smoke flag).

Supported flags:
- `--preset smoke|print|module:<name>|full` (default `smoke`)
- `--media screen|print` (default `screen`; `print` also emits `<name>.pdf` via `page.emulateMedia({ media: "print" })` + `page.pdf({ format: "A4", printBackground: true })` and rasterises each PDF page to `pdf-pages/<name>--page-<N>.png`)
- `--roles analyst,reviewer,sectionhead,qa,admin,anon`
- `--routes /my-work,/receiving,...`
- `--themes light,dark`
- `--widths 1440,768,320`
- `--zoom 100|200`
- `--lang en,ar`
- `--bench on,off`
- `--states default,...`
- `--out <dir>` (must be outside every active git worktree)
- `--env-dir <dir>` (optional shared environment folder when capturing `before`/`after` into separate `--out` folders)
- `--browser <path>`

### Presets & special viewport methods

- **`smoke` preset:** 5 roles (`analyst`, `reviewer`, `sectionhead`, `qa`, `admin`) × their home route (`/my-work`) plus `/receiving` (for roles permitted to receive: `analyst`, `reviewer`, `sectionhead`) across `light` + `dark` at `1440` and `768` (`en`), plus one `ar` RTL shot, one `320` px reflow shot, and one `200%` zoom shot.
- **`print` preset (`--preset print --media print`):** resolves `:id` routes from `<outDir>/seed-ids.json` (`/samples/:id/coa` and `/samples/:id/report` as `qa`; `/cryovials/:id/report` and `/media/:id/report` when seeded as `analyst`) at width `1440`, `en`, `light` and `dark` (`dark` tests that `<PinnedLightTheme>` keeps print views light). Uses fixed browser clock (`2026-06-01T12:00:00.000Z`), `timezoneId: "UTC"`, and `locale: "en-GB"`. Skips any route whose ID is `null` in `seed-ids.json` and logs it under `skippedPrintViews` in `run-summary.json`.
- **320 px reflow:** viewport `320 × 720`, `deviceScaleFactor: 1`.
- **200% zoom (`--z200`):** simulates a `1280 × 900` CSS window zoomed to 200% using Playwright `viewport: { width: 640, height: 450 }` and `deviceScaleFactor: 2`.
- **Theme, bench density, and language:** applied through the application's own persistence (`localStorage` keys `microlims-theme-mode` and `microlims_bench_mode`, plus `PUT /api/me/ui-state/language` / seeded Arabic user for `LanguageProvider`), never by injecting CSS.
- **Readiness before capture:** waits for `networkidle` (bounded), visible `<h1>` (logged in `run-summary.json` when absent on legacy pages), `dir="rtl"` when `lang === "ar"`, and settled progress spinners before capturing a full-page PNG.

---

## 4. File naming and outputs

Inside `<outDir>`:

- **Screenshot:** `<role>--<route-slug>[--<state>]--<theme>--<width>[--z200][--ar][--bench].png`
  - Example: `analyst--my-work--light--1440.png`
  - Example: `analyst--my-work--light--1440--z200.png`
  - Example: `analyst--my-work--light--1440--ar.png`
- **PDF & page PNGs (`--media print`):** `<name>.pdf` (A4 with `printBackground: true`) and `pdf-pages/<name>--page-<N>.png` rasterised by the harness browser itself.
- **axe-core JSON:** `axe/<same-name>.json` (run with tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`).
- **`axe-summary.csv`:** aggregated `id,impact,count,pages` sorted by count descending.
- **`seed-ids.json`:** created IDs for parameterized print routes (`sampleId`, `cryovialId`, `mediaId`, plus `skipped` reasons).
- **`run-summary.json`:** shot count, zoom method, `notSeeded` list, `skippedPrintViews`, top 10 axe violations, and per-shot `consoleErrors`, `pageErrors`, `failedRequests`, `hasH1`, `dir`, `pdfPath`, `pdfPageCount`, `pdfOrientation`, and `pdfPages`. `compare.mjs` also compares PDF page counts, per-page PNG pixel diffs, and prints any non-zero diff with its file name.

---

## 5. Seeded fake data and what is not seeded

`seed.mjs` creates all data through the API (real audit logs and e-signatures):
- **Users:** `test_analyst1` (`Analyst`), `test_analyst_ar` (`Analyst`, Arabic UI preference), `test_reviewer1` (`Reviewer`), `test_sectionhead1` (`SectionHead`), `test_qa1` (`Qa`), plus seeded `admin` (`SystemAdministrator`).
- **Sections:** `MICRO` and `FP` (`Both` areas) assigned to Analyst, Reviewer, and Section Head.
- **Master data, samples, & cryovials:** `FAKE-QUAL-01` qualitative test definition, `FAKE-ITEM-001` (`Fake Tablet Product 001`) with specification, 4 samples in **Registered**, **InTesting** (assigned), **AwaitingReview** (qualitative result recorded and signed), and **Approved** (reviewed by `test_reviewer1` and approved by `test_sectionhead1` under SoD), plus one **Approved** cryovial batch (prepared by `test_analyst1`, approved by `test_sectionhead1`).

**Not seeded** (listed in `seed-summary.json` and `run-summary.json`):
- Microbiology count-entry and pathogen confirmatory chains (require 18–120 h incubation elapsed)
- Media GPT evaluation release with signed records (requires >=1 h / 72 h minimum reading window)
- Water, Environmental Monitoring, and After-Cleaning scheduled samples
- HPLC / GC / ICP instrument runs, titration, dissolution, and stability pulls
- Completed MFA TOTP enrolment

---

## 6. Attaching before/after evidence to a batch PR

Per [08-regression-test-strategy.md](08-regression-test-strategy.md) §4 item 7:

### Option A: Same-database before/after across two worktrees (recommended for print/CoA)

Keeping one API + one seeded disposable database while swapping Vite between the base worktree and the changed worktree eliminates server-timestamp drift between runs (no timestamp masking needed). `--frontend-root` must be an absolute path to a `microlims-frontend` folder, and `--out` / `--env-dir` are validated outside **both** worktrees:

```bash
cd frontend
# 1. Start API + disposable DB once, serving Vite from the base worktree
npm run shots:env -- --out %TEMP%\microlims-shots\shared-env --frontend-root I:\path\to\base\frontend
npm run shots:seed -- --out %TEMP%\microlims-shots\shared-env

# 2. Capture "before" baselines
npm run shots:capture -- --preset print --media print --out %TEMP%\microlims-shots\before --env-dir %TEMP%\microlims-shots\shared-env

# 3. Restart only Vite against the changed worktree (API + DB stay up)
npm run shots:env -- --restart-vite --out %TEMP%\microlims-shots\shared-env --frontend-root I:\path\to\changed\frontend

# 4. Capture "after" baselines
npm run shots:capture -- --preset print --media print --out %TEMP%\microlims-shots\after --env-dir %TEMP%\microlims-shots\shared-env

# 5. Compare (exits 0 only on zero pixel/page-count/orientation diffs and no added/missing files)
npm run shots:compare -- %TEMP%\microlims-shots\before %TEMP%\microlims-shots\after --out %TEMP%\microlims-shots\diff.json

# 6. Always teardown
npm run shots:teardown -- --out %TEMP%\microlims-shots\shared-env
```

### Option B: Separate runs per branch

1. **Before** starting edits on a module, capture the baseline on `main`:
   ```bash
   cd frontend
   npm run shots:env -- --out %TEMP%\microlims-shots\before-mod
   npm run shots:seed -- --out %TEMP%\microlims-shots\before-mod
   npm run shots:capture -- --preset module:<name> --widths 1440,768,320 --out %TEMP%\microlims-shots\before-mod
   npm run shots:capture -- --preset module:<name> --widths 1440 --zoom 200 --out %TEMP%\microlims-shots\before-mod
   npm run shots:capture -- --preset module:<name> --widths 1440 --lang ar --out %TEMP%\microlims-shots\before-mod
   npm run shots:teardown -- --out %TEMP%\microlims-shots\before-mod
   ```
   (Add `--bench on` where bench density applies.)
2. **After** implementing the batch changes, run the same captures to `%TEMP%\microlims-shots\after-mod`, then compare:
   ```bash
   npm run shots:compare -- %TEMP%\microlims-shots\before-mod %TEMP%\microlims-shots\after-mod --out %TEMP%\microlims-shots\diff-mod.json
   ```
3. Attach the `compare` summary, `axe-summary.csv` before/after delta, and the reviewed screenshots (kept outside the git repo unless curated) to the batch PR/report.

---

## 7. Role-based browser comparison (`e2e:receiving`)

`npm run e2e:receiving` (`frontend/scripts/screens/compare-tasks.mjs` + pure helpers in `compare-tasks-helpers.mjs`, tested by `compare-tasks-helpers.test.mjs`) compares `/receiving` (current layout) and `/receiving/pilot` using the same disposable `microlims_shots_*` database on `localhost:54329` (`microlims_test`), output strictly outside the repository (default `%TEMP%/microlims-shots/w5p-compare`), and full teardown in `finally`.

- **Users:** `test_analyst1`, `test_reviewer1`, and `test_sectionhead1` from `seed.mjs`, each signed in through the real `/login` page (layout order alternated A-B, B-A per role). If a role lacks both `Samples.Receive` and `Samples.ReceiveOwnLab` by default, no-access is recorded and `Samples.ReceiveOwnLab` is granted only via `PUT /api/roles/:id` inside the disposable database. Extra single-lab user `test_fp_only1` (`FP` only) and two retest analysts (`test_analyst_r1`, `test_analyst_r2`) are created via the REST API without altering `seed.mjs` output or presets.
- **Extra fake seed (REST API only):** two samples of `FAKE-ITEM-001` one character apart in batch (`CMP-LOT-10A` / `CMP-LOT-10B`), one dual-laboratory sample (`FP` + `MICRO`, where `MICRO` is reviewed and approved with sentinel comments while `FP` remains `UnderReview`), one reviewer self-work SoD sample (`CMP-SOD-01`), one `NewSampleRequest` origin + retest pair sharing item, batch, and control number (`CMP-RET-01`), one voided sample carrying a `SampleVoided` signature (`CMP-VOID-01`), one non-conforming OOS sample with an open investigation (`CMP-OOS-01`), and filler rows to guarantee page 2 (`>= 30` total rows).
- **Tasks (located by role and accessible name only, never CSS class or test id):**
  1. Find `CMP-LOT-10B` (not `CMP-LOT-10A`) and a specific retest (not origin or sibling retest); assert reference, batch, and control number (at 1440 px, 768 px, plus 320 px, Arabic RTL, and keyboard-only for `CMP-LOT-10B`).
  2. Read laboratory and current status; compare with `GET /api/samples/:id/summary`.
  3. Find why an action is blocked; compare shown text with `GET /api/actions/sample/:id`.
  4. Verify history, electronic signatures (name, meaning, UTC time), `SampleVoided` signature, OOS traceability/scope notice, and single-laboratory isolation (`test_fp_only1` must not see `MICRO`'s reviewer, comment, or decision anywhere in the pilot).
  5. Navigate to page 2, open and close a summary, and assert preserved list context and focus return to the row.
  6. Pilot only: verify no write control exists outside the read-only allowlist (plus `Receive` when permitted) and that `Open <ref> in current layout` lands on `/receiving` showing the same sample.
- **Outputs & stop criteria (exit `1`):** writes `results.json`, `results.md`, and per-task PNG screenshots (no machine "task time" is recorded). Exits `1` if the pilot opens a wrong record, hides or alters a server refusal, omits evidence (or leaks cross-laboratory details), loses list context or focus return, hides a critical control or adds a write control, introduces a new serious/critical `axe-core` violation vs. `/receiving`, or fails a task that `/receiving` completes.
- **Automated-evidence disclaimer:** This is automated evidence from headless browser checks with fake accounts and API-seeded data. It does not measure how real staff find, interpret, or misread information, and must **not** be described as user testing in validation documents. UAT with staff remains in Phase 5.
