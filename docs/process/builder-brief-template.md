# Builder brief template (Codex, agy, subagents)

Binding through CLAUDE.md Rule 7.8. Copy this file into the brief, fill in every `<...>`, and delete nothing
under "Rules for the builder". A builder never sees CLAUDE.md unless the brief tells it to read it.

---

# <Batch id>: <one-line goal>

**Worktree:** `<absolute path>`, branch `<branch>` (the lead creates it; the builder does no git).
**Read first, in full:** `CLAUDE.md`; `.claude/rules/testing.md` and `.claude/rules/<backend|frontend>.md` for the area (same authority as CLAUDE.md, not loaded automatically outside Claude Code); `docs/process/lessons-learned.md`; <the existing files the change touches: controller, service, entity configuration, tests>.

## Source of truth

- Spec entries: <URS-…, FS-…, DS-… with file and section in `documents/`>.
- Decisions by the user: <date and decision, quoted>.
- If anything here contradicts `documents/` or CLAUDE.md, **stop and report the conflict**; never guess a laboratory rule, formula, limit or workflow transition (Rules 3.2, 7.2).

## Acceptance criteria (written before the build, checked against the spec)

1. <observable behaviour, with the role and section scope>
2. <refusal cases: wrong role or section, self-review or self-approval (SoD), stale version, wrong signature password, out-of-order step>
3. <what the audit trail records>

## Steps (finish, check and record one step before starting the next)

1. <step> — files: <…> — check: <exact command>
2. <step> — files: <…> — check: <exact command>

After each step, append a line to the report: step number, files changed, the check command and its result.
If you stop early (usage limit or a blocker), the report then shows exactly which steps are done.

## Rules for the builder (do not delete)

- **Tests first** for every behaviour change, following CLAUDE.md Rule 4: separate `DbContext` for arrange, act and assert; `.AsNoTracking()` in assert; the GMP triad (persisted state, audit entry, negative cases); `userEvent`, not `fireEvent`; no `vi.mock` of project components, hooks or contexts; no `any`.
- **Unique test data** in the shared PostgreSQL database: `TestData.Unique("PREFIX")` or an interpolated value, never a fixed code or name (Rule 4.8).
- **Mutation self-check (Rule 4.7):** for each new test, break the production line it protects, confirm the test fails, restore the line, and list the mutation in the report.
- **No git, no PostgreSQL server, no Arabic text** unless the brief says otherwise. The lead runs PostgreSQL and commits.
- **Shared component or shared hook changed?** Run the full Vitest suite, not only the files you touched.
- **Locale file changed?** Run `npx vitest run src/locales` (the glossary terms are required).
- **End every process you start** (vitest, dotnet, node) before you report. Keep the load low: `--maxWorkers=2`, `-m:2`.

## Definition of done (the report is returned unread without it)

Run the gate for your parts **without** PostgreSQL and paste its summary block:

```powershell
pwsh scripts/gate/gate.ps1 -Parts <frontend|backend|docs|agent>
```

The block starts with `=== GATE SUMMARY` and must show `Failed: none`. Then the report lists:

- every acceptance criterion with the test that proves it (file and test name);
- the mutation table (test, line broken, failing assertion);
- anything you could not do, and why.

The lead then commits, runs the gate on the commit (with `-Postgres` or `-PostgresFilter` for regulated changes), and pushes.
