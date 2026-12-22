---
description: Delegate heavy scaffolding, complex migrations, or multi-file features to Antigravity CLI (agy)
argument-hint: [task description]
---

Delegate the following task to Antigravity CLI (`agy`) through the **agy-bridge MCP tools**:

$ARGUMENTS

### Execution Instructions
**Availability:** the `mcp__agy-bridge__*` tools exist only on the owner's Windows PC. If they are missing (every cloud session), do not look for a workaround: say so in one line, then do the task yourself in this session under the same rules and definition of done.

Do not run `agy -p` in the terminal: headless agy auto-denies any shell command that isn't already on its exact-match allowlist, so the run ends with no output. The agy-bridge MCP server runs agy with permissions pre-approved, per-tool timeouts, and quota failover.

1. **Prepare the brief yourself** from `docs/process/builder-brief-template.md` (CLAUDE.md Rule 7.8). Fill in every field: spec references and acceptance criteria from `documents/` first, then numbered steps, then the files to change and the patterns to copy (Glob or `git grep -l`).
2. **Call `mcp__agy-bridge__delegate`** with `cwd` set to the repo root and the completed brief as the prompt, plus:
   - "Search only with `git grep` / `git log` - ripgrep and grep are not installed; never run recursive Get-ChildItem/Select-String (it crawls node_modules and times out)";
   - the definition of done: `pwsh scripts/gate/gate.ps1 -Parts <parts>` with its summary block pasted into the report (add `-ArtifactsPath <temp dir>` when a running MicroLIMS.API locks the normal bin folders);
   - "Do not commit or push, and do not run `dotnet ef database update` against LIMSV2 or any non-test database."
3. **EF Core migrations:** `dotnet ef migrations add <Name> --project backend/MicroLIMS.Persistence --startup-project backend/MicroLIMS.API --configuration Release` (Release avoids the same bin lock), and the generated migration must contain only the intended change.
4. **Keep each call to one vertical slice.** Split bigger work into several `delegate` calls, and continue a slice with `mcp__agy-bridge__follow_up` and its `session_id`.
5. **On failure:** empty output or a timeout means the job was too big - split it and retry; a transient `INTERNAL (code 500)` - retry once; if it fails twice, report to the user.

### Delegation Guidelines
- **Scaffolding:** Multi-file features, full Clean Architecture slices, DTOs, controllers, and React UI components.
- **Testing:** Unit test suites (xUnit, Moq), integration tests, frontend test coverage (Vitest/React Testing Library).
- **Database:** EF Core migrations, database schemas, and seed data scripts.
- **Verification (always):** Return a report without the gate summary unread. Otherwise review `git status` / `git diff` yourself, commit, and run `pwsh scripts/gate/gate.ps1` on the commit (with `-Postgres` or `-PostgresFilter` for regulated changes). The builder's report is a claim, not evidence.
