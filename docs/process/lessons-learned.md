# Lessons learned: repeated mistakes and the checks that stop them

Binding through CLAUDE.md Rule 7.7. Every agent session reads this file before planning a change.

**How this file works**

- Every `fix` commit names why the defect got past the checks, in an `Escaped-because:` trailer (Rule 7.7).
- When the same reason appears a **second** time, add or extend an automated check (a test, a lint rule, a ratchet, a gate step) and record it here. A rule that lives only in prose, memory or a brief has failed once already.
- One row per pattern. Keep the evidence short: commits, PRs, dates.

Sources for the first entries (2026-12-16): the last 400 commits on `main` (69 fix commits, 17%) and the 34 recorded agent sessions on this project.

## Patterns that are now blocked by a check

| # | Pattern | Evidence | Root cause | Check that blocks it now |
|---|---|---|---|---|
| L1 | Pushed before running every check CI runs | PR #194 (hard-coded text check never run locally), #207 (4 untouched screen tests broke after a shared-component change; only changed files were run), #209 (glossary locale test), agy commit raising the `fireEvent` debt count; "the last merge is red" / "the frontend failed in the PR" from the user in 3 sessions | Each actor ran a different subset of CI's steps and called that "done" | `scripts/gate/gate.ps1` runs CI's steps for every touched part (full Vitest suite, not changed files), and `.githooks/pre-push` refuses a push without a passing gate on that exact commit (Rule 7.6) |
| L2 | Builders report "done" with failing tests or missing work | Reviews found 10 issues (one lane), 6 failing PostgreSQL tests + 6 problems (lane 4), 7 problems (lane 5); a first test failure hid an unsaved Missed status | The builder's own claim was the definition of done | Briefs require the gate summary block in the report; a report without it is returned before review (`docs/process/builder-brief-template.md`, Rule 7.8) |
| L3 | Usage limits cut builders off mid-lane | 76 mentions in 11 sessions; half-finished files checked by hand, sometimes with no checks run | Lanes were one long task with one report at the end | Briefs are split into numbered steps; the builder records each finished step in the report before starting the next, so a cut-off loses one step (Rule 7.8) |
| L4 | Tests collide on fixed data in the shared PostgreSQL database | Two tests creating laboratories with the same name; a QA signer left by one class breaking an access review test; a CSV test asserting `,4,` that failed once an ID reached 4 | Fixed literals in a database shared by every class in the run | `FixedTestDataRatchetTests` + `TestData.Unique(...)` (Rule 4.8). Assertions on IDs must use the real value, never a substring that a growing ID can match |
| L5 | Multi-row `[PostgresTheory]` breaks CI's run-count check | R2 lesson | xUnit counts a skipped theory as one test | `PostgresTheoryRowTests` |
| L6 | Organism names, direct clock calls, banned test patterns | Earlier rounds | Prose rules | `OrganismLiteralTests`, `ClockUsageTests`, `npm run debt:check` (these have not recurred) |
| L12 | A check exists but is not running where the work happens | 2026-12-22 setup review: in cloud sessions `pwsh` and `dotnet-ef` were not installed and `core.hooksPath` was unset, so pushes were never gated; skills cited a "§6.6" rule that CLAUDE.md never contained | The gate relied on a manual step per clone; nothing reported its absence | `.claude/hooks/session_start.py` activates the hook in every Claude Code session and warns about missing tools; the cloud setup script installs them |

## Patterns still handled by discipline (candidates for a check)

| # | Pattern | Evidence | What to do until a check exists |
|---|---|---|---|
| L7 | Arabic glossary terms broken by grammar (a suffix changes the glossary word) | ~20 i18n/glossary/literal fix commits; "ودفعته" vs "دفعة"; #209 | Run `src/locales/locales.test.ts` after every locale change (the gate's full Vitest run includes it). If it recurs, add a glossary hint to the i18n check output |
| L8 | Claims about external systems made without checking them | Said the app does not deploy to Render after looking only for `render.yaml` | Before stating a fact about a service, deployment or account, check that system itself (its CLI, MCP tool or dashboard), not only the repo (Rule 7.9) |
| L9 | Leftover processes and test databases | Tests ran all night; 15 stale Codex processes; 24 leftover test databases; a Codex run killed for lack of memory | The gate stops what it starts (build servers, the PostgreSQL cluster it started). Builders end every process they start. Check free memory before a heavy job |
| L10 | Plan gaps found after building | ~21 "plan-check" / "gap N" / close-out fix commits in R3 | Write acceptance criteria from `documents/` (URS → FS → DS) into the brief before building, and check the brief against the spec, not the build against the brief |
| L11 | Codex sandbox file ownership blocks git operations | Post-R6 handoff | Commit, then rebase or cherry-pick in a fresh worktree; build with `--artifacts-path` when `obj/` is locked (`gate.ps1 -ArtifactsPath`) |

## Log

Add a line per fix whose `Escaped-because:` reason is new or repeats a row above.

| Date | Commit / PR | Row | Escaped because |
|---|---|---|---|
| 2026-12-16 | (this change) | L1-L4 | Initial entries from the history review |
| 2026-12-22 | Claude setup fixes | L12 | the gate's own prerequisites were never checked in a cloud session |
| 2026-12-22 | Claude setup fixes | L12 | the gate had only ever been run on Windows (two Linux-only faults: a hidden npm marker file, a symlinked `dotnet`). The active pre-push hook now makes cloud sessions run it on Linux before every push that needs it |
| 2026-12-24 | PR #216, screenshot guard test | L12 | the local gate runs on Windows, so a test with a fixed `I:/` path passed here and failed on CI's Linux runner; the gate also lacked the contrast check that CI has (added) |
| 2026-12-24 | PR #216, gallery test timeout | new | a test that drew the whole component gallery took 13 s of its 20 s limit on one CI run and timed out on a slower runner; tests above half their limit on CI must be made lighter or get a longer limit |
| 2026-12-25 | test and CI speed work, live signal tests | new | a test host started the application's background workers, which published signals for records other test classes had left; it only passed when the workers were slower than the test. A test that asserts "nothing was sent" must leave the workers out of its host |
| 2026-12-25 | two timing-sensitive frontend tests | new | one test waited for the first of two renders and then read a value set by the second; the other counted the loading of an on-demand dialog against its first wait. Put every value that arrives later inside the `waitFor`, and import an on-demand dialog in `beforeAll` |
