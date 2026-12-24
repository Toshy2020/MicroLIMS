# CLAUDE.md — MicroLIMS v2 AI Engineering & Quality Constitution

This document is the authoritative engineering and GMP domain constitution for AI coding agents working on **MicroLIMS v2** ([Toshy2020/MicroLIMS](https://github.com/Toshy2020/MicroLIMS/tree/main)). Every rule in this file is a binding constraint. Do not bypass, weaken, or work around these rules to make builds, linters, or tests appear green.

> **Regulatory Scope & Design Intent:** MicroLIMS v2 is engineered to support GMP-regulated pharmaceutical quality control (QC) laboratory operations, including microbiology and physicochemical testing, and the technical controls relevant to FDA 21 CFR Part 11, EU GMP Annex 11, and ALCOA+ data integrity principles. Formal regulatory compliance for a specific intended use is established through documented risk assessment, computer system validation (CSV), approved SOPs, and operational controls.

## 1. System Architecture & Frozen Guiding Principles

### Repository Layout
```text
MicroLIMS/
├── backend/
│   ├── MicroLIMS.API/            # REST Controllers, Middleware, Extensions, Program.cs
│   ├── MicroLIMS.Application/    # Business Services, Workflows, DTOs, Validators
│   ├── MicroLIMS.Domain/         # Core Entities, Enums, Value Objects (Zero external dependencies)
│   ├── MicroLIMS.Infrastructure/ # External integrations (PDF, S3, Email, JWT, SkiaSharp)
│   ├── MicroLIMS.Persistence/    # EF Core 10 (MicroLimsDbContext), Configurations, Migrations
│   ├── MicroLIMS.Shared/         # Cross-cutting primitives, ApiResponse<T>, Exceptions
│   └── MicroLIMS.Tests/          # xUnit, Architecture, Workflow, Inventory & Postgres Integration Tests
├── frontend/                     # React 19 + TypeScript 6 + Vite 8 + Material UI 9 + Vitest 5
├── database/                     # ERD, SQL scripts, seed data, backups
├── docs/ & documentation/        # Architecture & technical reference docs (non-authoritative for domain rules)
├── documents/                    # URS, FS, DS, Validation, SOPs (AUTHORITATIVE source for domain rules)
└── scripts/                      # Deployment, migration, and backup automation
```

### Source-of-Truth Precedence
When documents disagree, resolve in this order and flag the conflict to the user:
1. Approved specifications in `documents/` (URS → FS → DS)
2. This file
3. `docs/` and `documentation/` (descriptive only; never authoritative for laboratory formulas, limits, or workflow rules)

Before asking the user about a scientific or workflow rule (Rule 3.2, Rule 7.2), first search `documents/` for it. Ask only if it is absent, ambiguous, or contradictory.

### Frozen Guiding Principles (Never Violate)
1. **Configuration Drives Behavior:** Laboratory configuration created by the Section Head determines workflows, specifications, and test orders. Never hardcode item-specific test assignments.
   - **Engine vs. configuration boundary:** The backend engine enforces *generic* invariants (predecessor completion, incubation windows, eligibility, SoD, traceability checks). *Which* steps, media, incubation times, and limits make up a given workflow comes from configuration. Never hardcode a specific organism chain, medium, or limit into a service; examples in this file illustrate invariants and are not seed data.
2. **Backend Owns All Laboratory & GMP Logic:** The React frontend is strictly for presentation, user input, and workflow navigation. The backend is the sole authority for:
   - Dilution factors, CFU calculations, averaging, rounding, and precision rules
   - Specification evaluation, OOS/OOT classification, and Alert/Action limit comparisons
   - Workflow state transitions, incubation stage readiness, and test eligibility
   - Permission, section-scope, and Segregation of Duties (SoD) enforcement
   Every consequential input received from the frontend must be re-validated server-side.
3. **End-to-End Segregation of Duties (SoD):**
   - Administration (`Users.Manage`, `Roles.Manage`: user accounts, roles and permission grants) and GxP execution and approval remain strictly separated. No role may hold an administration code together with a code in `SegregationOfDutiesRules.GxpExecutionAndApprovalCodes`, and the backend refuses such a role (`SegregationOfDutiesRules.FindConflicts`, enforced by `RoleService` on the Roles screen).
   - Configuration and master data (`MasterData.Manage`, `Items.Manage`, `Kpi.ConfigureProfiles`, `Documents.ConfigManage`, `Sections.ConfigureAll`, `System.ConfigureSettings`) are administered jointly by the System Administrator (`SystemAdministrator`) and the Section Head (`SectionHead`) by site decision (`documents/Conflicts.md` CONF-040). These codes sit outside both SoD lists, and every configuration change stays audited.
   - Across the regulated record lifecycle (sample registration, test preparation, result entry/modification, technical review, QA/Section Head approval, OOS investigation, and retesting), an actor who performs or records a step **cannot** review or approve their own work.
   - Frontend button hiding/disabling is a usability aid only; the backend must reject unauthorized or self-approving requests.

## 2. Build, Lint & Test Commands

Always run verification commands from the repository root before claiming a task is finished.

**One command for all of it (Rule 7.6):** `pwsh scripts/gate/gate.ps1` runs every CI step below for the parts your change touches, records the result for the exact commit, and is what the pre-push hook checks. Add `-Postgres` (full) or `-PostgresFilter "<filter>"` (targeted) for the PostgreSQL run. The individual commands:

### Backend (.NET 10)
```bash
dotnet restore backend/MicroLIMS.sln
dotnet build backend/MicroLIMS.sln --configuration Release --no-restore
dotnet test backend/MicroLIMS.Tests --configuration Release --no-build
```
> `--artifacts-path` changes the output layout. If you use it, pass the **same** value to both `dotnet build` and `dotnet test`; otherwise `--no-build` will not find the compiled test assembly.

### Backend with PostgreSQL integration tests (required for regulated changes)
```bash
export MICROLIMS_TEST_POSTGRES="Host=localhost;Port=5432;Database=postgres;Username=postgres;Password=postgres"
dotnet test backend/MicroLIMS.Tests --configuration Release --no-build --logger "console;verbosity=normal"
```
- `MICROLIMS_TEST_POSTGRES` names a **maintenance** database (e.g. `postgres`), not the test database. `PostgresTestFixture` creates its own `microlims_test_<32 hex>` database, applies the committed EF migrations, runs the suite, and drops it. The role therefore needs `CREATEDB`.
- **Cloud agent sessions** (environment "MicroLIMS"): the setup script installs the .NET 10 SDK, `dotnet-ef`, PowerShell 7 (`pwsh`, for the gate), PostgreSQL, and Tesseract OCR, enables `trust` auth on localhost only, and creates the least-privilege role `microlims_ci` (`LOGIN CREATEDB`, not superuser), mirroring CI. It does not leave PostgreSQL running, so start it before running the suite:
  ```bash
  service postgresql start
  export Jwt__Key="$(openssl rand -base64 48)"   # test-only, per run, never committed
  export MICROLIMS_TEST_POSTGRES="Host=localhost;Port=5432;Database=postgres;Username=microlims_ci"
  ```
  The container has PostgreSQL 16, while CI and deployment use 18. A failure that shows up on only one of the two versions must be reported, not ignored.
- CI (`.github/workflows/ci.yml`) runs the suite twice: once with no database (every `[PostgresFact]` must report Skipped), then against PostgreSQL (the real gate). Mirror the second run locally.
- Any change touching persistence, migrations, audit trail, e-signatures, concurrency, or workflow state **must** be verified with this command.
- For such changes, a reported `Skipped` count greater than 0 for `[PostgresFact]` tests is a **failed verification**, not a pass (see Rule 4.2).

### Frontend (Node 24 in CI / Vite 8 / Vitest 5)
```bash
cd frontend
npm ci
npm run lint
npm run debt:check
npm run i18n:check
npx tsc -b
npm run test
npm run build
```

## 3. GMP Domain Invariants, Historical Record Immutability & Data Integrity

AI agents must ensure that code is not merely syntactically valid, but scientifically and regulatorily sound:

### Rule 3.1 — Historical Context & Specification Versioning (Immutable Evaluation Context)
Modifying master data (such as updating an Item Specification, STM, Alert/Action limit, Media formula, or Workflow Profile) **must never retroactively alter or re-evaluate previously recorded or approved historical results**.
* Historical `Sample`, `TestOrder`, and `Result` records must remain bound to the immutable specification version/snapshot, units, precision, and acceptance criteria that were active at the time the test was performed and approved.
* Corrections, invalidations, retests, and OOS investigations must append new linked records or versioned states while preserving the original recorded values, attribution, and reason for change.

### Rule 3.2 — Scientific & Analytical Workflow Invariants
Never invent, guess, or simplify a microbiological or analytical rule. If a formula or workflow rule is ambiguous, stop and ask the user before coding. Formulas, limits, and step sequences come from the approved method/test configuration (Principle 1); the backend engine applies them generically. Examples below illustrate *test types*, not seed data or special cases:
* **Microbial Enumeration (e.g., TAMC, TYMC, bioburden, environmental monitoring counts):** Enforce whole-number colony counts and apply the configured dilution-factor, countable-range, averaging, and rounding rules strictly in backend domain/application services.
* **Pathogen Workflows (e.g., *Salmonella*, *E. coli*, *P. aeruginosa*, *S. aureus*):** All pathogens run through the **same generic, configuration-driven pathogen workflow**; no organism is special-cased in code. Step order, media (enrichment, selective broth, selective/confirmatory plating), number of confirmatory media, and incubation windows come from the test's configured workflow steps (`TestWorkflowStep`). The engine only enforces the invariants: a step cannot be recorded before its predecessor step and required incubation are completed, and a confirmatory or review step cannot precede its prerequisites. Never branch on a test code or organism name (e.g., `TestCode.Contains("SALMONELLA")`); `OrganismLiteralTests` fails the build if an organism name appears in a string literal in Application, API, or Domain code.
* **Physicochemical & Instrumental Analysis (e.g., HPLC, GC, ICP, UV spectrophotometry, titration, dissolution, disintegration, weight variation, gravimetric loss/residue):** System suitability, calibration, assay, residual-solvent, elemental-impurity, and other calculations are performed in the backend from the approved method master (e.g., `HplcMethod`, `IcpMethod`) and specification, using its configured equation type, replicate rules, units, precision, and acceptance criteria. Never hardcode a method-specific constant, limit, or formula in a service or in the frontend.
* **Media & Reference Strain Traceability:** Media batches used in testing must have passed Growth Promotion Testing (GPT) and sterility checks, be within expiry, and be linked by prepared lot number to the test execution.
* **Equipment, Columns & Standards Traceability:** Active equipment, chromatography columns, and working/primary/reference standards linked to test execution must be within valid calibration/qualification status and expiry.
* **Certificate of Analysis Row Order (Product / Raw Material / Packaging):** Physicochemical first (qualitative tests such as appearance and identification, then assays, then the other physicochemical tests), then Microbiology (count tests, then pathogens), then any other section. The laboratory comes from the section code and the group from the test's configured workflow type (`CoaTestOrdering`); inside a group the Section Head's Test Master "CoA order" (`TestDefinition.CoaDisplayOrder`) decides, then the display name. Never order certificate rows by test code or name.

### Rule 3.3 — ALCOA+ Audit Trail & Electronic Signature Integrity
0. **What Counts as Regulated (audit-by-default):** There is no opt-in marker. `MicroLimsDbContext.SaveChanges`/`SaveChangesAsync` automatically audits **every** tracked insert/update/delete. The only exclusions live in `MicroLimsDbContext.AuditCaptureExcludedTypes`, each with a justification comment (append-only logs, operational monitoring, or entities audited explicitly by their own service). Adding a type to that list requires explicit user approval, and never for these types, which are always regulated: `Sample`, `TestOrder`, `Result` and its readings/plates, reviews/approvals, electronic signatures, OOS/OOT investigations, retests, specifications/STMs/limits, media batches & GPT/sterility records, reference strains, equipment calibration status, inventory release/deduction, controlled documents, users/roles/section assignments, and system configuration. One of these may be excluded from automatic capture **only** when a dedicated service writes an equivalent explicit audit record in the same transaction (as `SystemSettingsService` and `AccessReviewService` do today). Never infer non-regulated status from an entity's name.
1. **Transactional Atomicity:** Audit trail generation (`AuditLogs`) and the business state change it describes must succeed or fail together within the same database transaction (`MicroLimsDbContext.SaveChangesAsync`). If audit persistence fails, the business transaction must roll back. See Rule 5.4 for how this interacts with the retrying execution strategy.
2. **Required Audit Attributes:** Every regulated mutation must record: unique Audit ID, attributable `UserId` (or explicit agent/system identity), UTC timestamp (from injected clock/`TimeProvider`), `EntityName`, `RecordId`, `Action`, `OldValues`, `NewValues`, `CorrelationId`, and (where required by GxP workflow) the `Reason` and electronic signature linkage.
3. **Secret Redaction in Audit Payloads:** `OldValues` / `NewValues` must **never** contain password hashes, password salts, refresh/access tokens, MFA/TOTP secrets, recovery codes, API keys, or signing keys. Such fields are recorded only as a masked change indicator (e.g., `"PasswordHash": "[REDACTED – changed]"`). Redaction is applied centrally in `MicroLimsDbContext` by marking the property `[AuditRedacted]` (never ad hoc per service), and is covered by `AuditCredentialRedactionTests`. Any new secret-bearing property must carry `[AuditRedacted]`.
4. **Database-Level Append-Only Protection:** Regulated `AuditLogs` and signed records are protected against `UPDATE` and `DELETE` at both the application layer and PostgreSQL trigger level (behaviour verified by `AppendOnlyAuditHardeningPostgresTests` and the per-table `*PostgresTests`; trigger presence, shape and enabled state after all migrations verified by `AppendOnlyTriggerCatalogPostgresTests`). Never bypass, drop, or disable append-only triggers. Migrations that rebuild, rename, or re-create a protected table must explicitly re-create its triggers (see Rule 7.4).
5. **Electronic Signatures (21 CFR Part 11 Subpart C / Annex 11 §14):** Actions requiring an electronic signature (e.g., Document Control approval/acknowledgment, Sample/Result final approval, OOS closure, Admin critical overrides) must:
   - Verify the signer's identity using **both** components (user ID + password) at signing; never accept a session token or cached credential alone as the signature.
   - Capture the **meaning** of the signature (e.g., Review, Approval, Responsibility) and the reason.
   - Permanently bind the signature to the exact signed record version so it cannot be excised, copied, or transferred to another record or a later version.
   - **Signature manifestation (§11.50):** Every human-readable display and every generated PDF/report of a signed record must show the signer's printed full name, the UTC date/time of signing (displayed with explicit time zone), and the meaning of the signature.
   - Never let the frontend construct or assert signature content; the backend generates and binds it.

## 4-6, 8, 9. Rules by Area (`.claude/rules/`)

These sections are part of this constitution and equally binding; their numbers are unchanged. Claude Code loads each file when it reads or edits a matching file. **Read the file yourself before you plan, review or brief work in that area**, because it is not loaded yet at that point.

| Section | File | Covers |
|---|---|---|
| 4. Anti-fake testing | [`.claude/rules/testing.md`](.claude/rules/testing.md) | Rules 4.1-4.8 |
| 5. Backend, security, concurrency | [`.claude/rules/backend.md`](.claude/rules/backend.md) | Rules 5.1-5.6 |
| 6. Frontend, 8. Accessibility, 9. Design ops | [`.claude/rules/frontend.md`](.claude/rules/frontend.md) | Rules 6.1-6.5, WCAG 2.2 AA, tokens, shared primitives |

The ones that cost most when missed:
- **Tests:** separate `DbContext` for arrange, act and assert; a skipped `[PostgresFact]` is not a pass; no `vi.mock()` of project components; a test must fail when the line it protects is broken.
- **Backend:** check section scope on every record read or changed by ID; row version on critical transitions; time only from the injected clock; no nested transactions.
- **Frontend:** no lab calculation, no optimistic regulated state, no `any`, no raw hex, keyboard and label access on every control.

## 7. AI Agent Operating Rules & Change Control

1. **Inspect Before Coding:** Always read the existing controller, service, entity configuration, and test files before proposing or implementing changes. Never invent repository structures, DTO property names, database columns, or endpoints from memory.
2. **Ask on Scientific or GMP Ambiguity:** Never guess a laboratory formula, specification rule, incubation window, or approval workflow transition. First look for it in `documents/` (see Source-of-Truth Precedence). If it is still ambiguous, unspecified, or contradictory, stop and ask the user, citing the document and section you checked.
3. **No Mock Business Data in Production Code:** Never hardcode fake/mock laboratory records or stubbed calculation outputs inside production controllers, services, or React components to make an unfinished feature appear functional.
4. **Controlled Migrations & Schema Changes:** Every EF Core entity change must be accompanied by an explicit migration in `MicroLIMS.Persistence` and verified with `dotnet ef migrations has-pending-model-changes`. Never modify or delete already-applied historical migrations without explicit instruction.
   - **Trigger Preservation:** Before finalizing a migration, inspect the generated `Up()` for `DropTable`, `RenameTable`, table rebuilds, or column-type changes on any append-only/protected table. If present, the migration must explicitly re-create the append-only triggers via `migrationBuilder.Sql(...)`, and `Down()` must leave the table protected as well.
   - **Post-Migration Verification:** A `[PostgresFact]` test must apply all migrations to an empty database and then assert that every expected append-only trigger exists (query `pg_trigger` / `information_schema.triggers`) and that `UPDATE` / `DELETE` on each protected table is rejected. Run this test for every migration change. This is `AppendOnlyTriggerCatalogPostgresTests`. A new protected table must be added to its `ProtectedTables` list (the test fails if a table gets an `_immutable` trigger without an entry) and must get its own behavioural UPDATE/DELETE/TRUNCATE rejection test.
5. **Honest Verification Reporting:** In your final summary, explicitly distinguish between:
   - Commands and tests you **actually executed** and their exact pass/fail/skip counts
   - Checks that could **not** be executed in the current environment (e.g., if a PostgreSQL daemon was unavailable)
   Never claim tests passed if they were skipped or unexecuted.
6. **Definition of Done is the Gate:** Work is done only when `pwsh scripts/gate/gate.ps1` reports `Pushable: yes` on the committed change: every CI step for every part the change touches, including the **full** Vitest suite (never only the changed test files), the debt and hard-coded-text ratchets, and the backend run without a database. Regulated changes (persistence, migrations, audit trail, e-signatures, concurrency, workflow state) also need `-Postgres` or a `-PostgresFilter` run covering them; otherwise CI's PostgreSQL run is the full gate. The pre-push hook (`.githooks/pre-push`; the SessionStart hook in `.claude/settings.json` activates it; outside Claude Code run `git config core.hooksPath .githooks` once per clone) refuses a push without a passing gate on that exact commit. Never bypass it with `--no-verify` unless the user asks.
7. **Learn From Every Fix:** Read `docs/process/lessons-learned.md` before planning a change.
   - Every `fix` commit ends with an `Escaped-because:` trailer naming why the defect got past the checks (e.g. `Escaped-because: glossary test not run after a locale change`).
   - When a reason appears a **second** time, add or extend an automated check (test, lint rule, ratchet or gate step) in the same or the next PR, and record it in `lessons-learned.md`. A rule written only in prose, memory or a brief does not count as fixed.
   - At every handoff or close-out, run `python scripts/ai/session-corrections.py` and account for each correction the user made in the session: fixed, recorded in `lessons-learned.md`, or turned into a check.
8. **Delegation Briefs:** Every brief to another agent (Codex, agy, a subagent) starts from `docs/process/builder-brief-template.md`: spec references and acceptance criteria written **before** the build, numbered steps recorded one by one (so a usage limit loses one step, not a lane), the rules that apply (this file and `.claude/rules/`, which other agents do not load by themselves), and the gate summary block as the definition of done. A report without the gate summary is returned before review. The lead still reviews the diff and runs the gate on the commit; a builder's report is a claim, not evidence.
9. **Check Before Claiming:** Before stating a fact about an external system (a deployment, a hosting service, CI, an account), check that system itself (its CLI, MCP tool or dashboard), not only the repository. Before reporting a PR, a fix or a test as done, check its actual state (CI run, test counts), not the last message about it.
10. **Status File:** `STATUS.md` answers "what is still there". Update it in the same PR whenever an item starts, merges or waits on a decision. Read it before answering a status question.
11. **Which Skill Wins:** This file outranks every skill; then the `microlims-*` skills; then general plugin skills. Use a skill when it clearly fits the task, not on a small chance that it might: questions, status checks and read-only lookups need none. Where several plugins cover the same job, use one: `superpowers:systematic-debugging` for bugs, `superpowers:test-driven-development` for test-first work, `/code-review` for reviews, `design-skills:accessibility-audit` (WCAG 2.2) for accessibility.
12. **Guard Hook:** `.claude/hooks/guard.py` asks the user before a `--no-verify` or hook-path bypass, an edit to a migration already on `main`, or an edit to the ESLint configuration or a debt baseline. It is a safety net, not permission: never reach the same result another way (for example with `sed`).
