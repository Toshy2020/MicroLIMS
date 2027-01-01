# R4 "Integration" Execution Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (or `superpowers:executing-plans`). The task-level plans below hold the steps; this file decides order, lanes, shared-contract overrides, and gates.

**Goal:** Deliver **E1 Instrument connectivity**, **E2 ERP (SAP QM) integration**, and **E3 Public API and webhooks** as one release (**R4**), in strict dependency order (`E1 → E2 → E3`), with each package gated and merged into `r4/integration` on its own.

**Architecture:** Three packages built on `r4/integration` (cut from `main` at `f8239014` or later). One sequential database-model lane (`AddInstrumentFormats` → `AddInstrumentReadings` → `AddCapturedValueProvenance` → `AddIntegrationMessaging` → `AddErpMappingAndExpectedSamples` → `AddPublicApi`), plus parallel non-model, frontend, agent, and documentation lanes where files do not collide.

**Tech Stack:** .NET 10 / EF Core 10 / PostgreSQL 18; .NET 10 Worker Service + SQLite (`agent/MicroLIMS.Agent/`); React 19 / TypeScript / MUI / Web Serial API / Vitest.

**Date:** 2026-11-28 · **Status:** proposal, awaiting user approval. Nothing is built.

---

## Source plans (read the Cross-plan and Review corrections at the bottom of each first; they win over earlier text)

| Pkg | Plan | Spec | Tasks |
|---|---|---|---|
| E1 | `docs/superpowers/plans/2026-11-11-instrument-connectivity.md` | `docs/superpowers/specs/2026-11-11-instrument-connectivity-design.md` | 9 |
| E2 | `docs/superpowers/plans/2026-11-11-erp-integration.md` | `docs/superpowers/specs/2026-11-11-erp-integration-design.md` | 7 |
| E3 | `docs/superpowers/plans/2026-11-11-public-api-webhooks.md` | `docs/superpowers/specs/2026-11-11-public-api-webhooks-design.md` | 6 |

Total: **22 tasks**. Order from `docs/superpowers/plans/2026-11-11-build-order.md`: **E1 → E2 → E3** (E2 file transport uses E1's agent; E3 reuses E2's shared outbox, `IntegrationClient`/`IntegrationClientKey`, and `PostDecisionCorrectionGate`). Dependencies B4, D1, D2, D4, and F4 are already merged on `main`.

---

## Global Constraints & Programme Overrides

- **`CLAUDE.md` / `AGENTS.md` binding rules:**
  - Audit-by-default in `MicroLimsDbContext`: `AuditCaptureExcludedTypes` additions are restricted strictly to the 3 user-approved types from 2026-11-11 (`IntegrationInboxMessage`, `IntegrationOutboxMessage`, `ApiAccessLogEntry`), each with a justification comment. Nothing else may be excluded without explicit user approval.
  - Database-level append-only triggers on all new immutable/append-only tables, registered in `AppendOnlyTriggerCatalogPostgresTests.ProtectedTables`, with explicit `UPDATE`, `DELETE`, and `TRUNCATE` rejection `[PostgresFact]` tests.
  - `[PostgresFact]` tests must execute against real PostgreSQL 18 with **0 skipped** (except the 3 non-`[PostgresFact]` LDAP tests when no LDAP container is running locally).
  - Injected `TimeProvider` / `ILabClock` (never `DateTime.UtcNow`), `CancellationToken`, `HasPrecision(28,10)` for parsed instrument numbers with verbatim text stored beside each number, `[AuditRedacted]` on all secret/key-hash properties, `authorization-matrix.txt` updated for every new endpoint, central package versions in `Directory.Packages.props`, and no external HTTP or file I/O inside database transactions (Rule 5.4).
- **Translation & coded refusals (build order §2.7; F4 is merged):** every new UI screen must use translation keys (`frontend/src/i18n`) and every new server refusal must carry a `MessageCodes` entry.
- **Frontend debt ratchet:** `frontend/test-debt-baseline.json` currently stands at `fireEventCalls: 544`, `projectModuleMocks: 107`, `anyInSource: 93`, `anyInTests: 21`. Never raise any count; use `@testing-library/user-event` and mount real component trees mocking only `services/` boundaries (or `serialPort.ts` in E1 T6).
- **Branch & safety rule:** **R4 is LOCAL ONLY** on `r4/integration` (cut from `main`) until the user explicitly approves pushing or opening a PR. Never touch untracked `docs/ux-audit-*`, `AGENTS.md`, `scripts/dev-start.ps1`, or `docs/superpowers/plans/2026-11-20-r3-execution-plan.md`. Never use `--no-verify`.
- **Shared names & cross-plan overrides (mandatory — override the individual plan bodies):**
  - `EquipmentCalibration.IsCurrent(Equipment equipment, DateTime nowUtc)` — built by **E1** (D3 is in R5); per CONF-003 (user 2026-11-11), equipment with a missing calibration due date counts as in calibration (matching `IncubatorEligibilityService`).
  - `IFinalDecisionHook` (`Task OnFinalDecisionAsync(Sample sample, ArchivedRecord? certificate, CancellationToken ct)`) — introduced by **E2 Task 4** inside `SampleApprovalService.FinalizeClosedSampleAsync`. When `certificate` is null, E2 writes `UsageDecision` and `Results` normally and writes the `Certificate` outbox row as `Held` with an alert to QA and the administrator. **E3** registers its `sample.decided` webhook writer on the same hook.
  - `IntegrationClient` (`Kind`: `Erp = 1`, `ServiceAccount = 2`) + `IntegrationClientKey` (multiple keys per client, overlap rotation, expiry, revocation — built in **E2 Task 1** from the start; no key column on `IntegrationClient`). One authentication scheme `ClientKey`, header `X-Api-Key`, key prefix `lims_client_`, `client_kind` claim so ERP keys cannot call Public API endpoints and Public API keys cannot call ERP endpoints. **E3** extends `IntegrationClient` with `AccountType` (`Internal | Customer`), `CustomerId?`, `RequestsPerMinute?`, and `ServiceAccountScope` rows — **no** separate `ServiceAccount` / `ServiceAccountKey` tables and **no** `ApiKey` scheme.
  - `IntegrationOutboxMessage` (built in **E2 Task 1**, shared with E3): includes `Channel` (`Erp = 1`, `Webhook = 2`) and `OrderingKey` (inspection lot number for ERP, subscription ID for webhooks), with `InspectionLotNumber` and `SampleId` nullable. Worker is named `IntegrationOutboxWorker` (registered as `BackgroundJobClassification.Gxp`). Webhook 24-hour continuous-failure auto-pause is enforced by `WebhookTransport`, independently of ERP's `Erp:MaxAttempts` rule.
  - `PostDecisionCorrectionGate.EnsureAllowedAsync(int sampleId, PostDecisionChangeKind kind, PostDecisionApproval? approval, CancellationToken ct)` with `PostDecisionChangeKind { ResultCorrection, Reopen, Void, CustomerChange, IdentificationChange }` — built in **E2 Task 5**, reused in **E3 Task 3**. Applies **only to SAP-linked samples** (user decision 2026-11-11); non-SAP samples return immediately and follow normal rules.
  - `SignatureMeaning` (`backend/MicroLIMS.Domain/Enums/SignatureMeaning.cs`): currently 64 members (`0`–`63`, ending at `ChangeControlGateChanged = 63`). **E2** appends `ErpCorrectionApproved` at the end and extends `SignatureMeaningPinTests`.

---

## Verified Post-R3 Codebase Facts & Pitfalls

1. **`SampleApprovalService.FinalizeClosedSampleAsync`** (`backend/MicroLIMS.Application/Services/SampleApprovalService.cs`) is already extracted (R3 D1 T6) and called by direct approval/rejection, OOS retest resolution (`PropagateOosOutcomeAsync`), and `SectionClosureService.CloseTestingAsync` — hooking `IFinalDecisionHook` there covers all three closing paths. Currently `var archived = await _archive.ArchiveAsync(...)` does not pass `archived` onward; pass `archived` to each registered `IFinalDecisionHook`.
2. **`RecordArchiveService.ArchiveAsync`** (`backend/MicroLIMS.Application/Services/RecordArchiveService.cs`) saves the PDF bytes via `IFileStorageService.SaveAsync` before `_db.SaveChangesAsync()` and before the outer transaction commits. This confirms the orphan-file finding E2 Task 4 checks: record it as a verification finding in E2 Task 7 (orphan storage file on rollback, no data loss) and do **not** refactor `RecordArchiveService` inside E2.
3. **`InstrumentAgentService.cs`** currently restricts `RegisterCoreAsync` to `EquipmentType.Hplc`, uses `MaxCodeLength = 50`, and throws coded `BusinessRuleException`s via `MessageCodes`. `EquipmentType` already contains `Balance`, `PhMeter`, `IcpOes`, and `Gc` — no enum append is needed.
4. **Test workflow recorders location:** `TitrationRecorder.cs`, `UvRecorder.cs`, and `WeightVariationRecorder.cs` live under `backend/MicroLIMS.Application/Workflows/TestWorkflow/` (not `Services/`).
5. **File size cap (`SourceFileSizeTests`, `MaxLines = 1500`):** `SolutionPreparationService.cs` is already 930 lines — keep edits focused or extract helpers so no production `.cs` file approaches 1,500 lines.
6. **System/client audit attribution:** `MicroLimsDbContext` supports `CurrentUserId`, `CurrentAgentCode`, and `CurrentSystemProcessName`. For `ClientKey`-authenticated inbound requests (E2), ensure `AuditMiddleware` (or the auth/service boundary) stamps `CurrentSystemProcessName = $"IntegrationClient:{clientCode}"` so automatic audit capture never attributes writes to user `0`.
7. **Secret protection:** `ISecretProtector` (`AesGcmSecretProtector`) already exists from R1 B2 — E3 Task 5 uses it directly for `WebhookSubscription.SecretProtected` (never stored in plain text or logged in audit).
8. **Trigger catalog reverse check:** `AppendOnlyTriggerCatalogPostgresTests.ProtectedTables` fails if any table gets an `_immutable` trigger without an entry in `ProtectedTables`. Every new append-only table in R4 (`InstrumentFormatVersions`, `InstrumentReadings`, `InstrumentReadingUses`, `BalanceCheckRecords`, `BalanceCheckResults`, etc.) must be registered in `ProtectedTables` and verified with `UPDATE`/`DELETE`/`TRUNCATE` rejection tests.
9. **Local PostgreSQL test instance:** `I:\pgtest-r3` exists locally from R3; confirm PostgreSQL 18 is running (or provision `I:\pgtest-r4`) before executing full `[PostgresFact]` gates.

---

## Review Focus (15 Mandatory Tests Across R4)

1. `Reading_used_once_under_concurrency` (E1 T2) — unique index prevents two connections/tabs consuming the same reading.
2. `Frame_with_comma_decimal_refused_or_parsed_exactly` (E1 T3) — comma-decimal/padded frames parsed by invariant rules or refused, never ×10⁴.
3. `Typed_weight_on_unchecked_balance_refused` (E1 T4) — typed weight cannot bypass daily balance check.
4. `Daily_check_uses_lab_date` (E1 T4) — laboratory day boundary uses `ILabClock`, not raw UTC date.
5. `Outbox_resends_after_restart_and_server_keeps_one_copy` (E1 T7) — agent SQLite outbox durability + server idempotency.
6. `Rolled_back_decision_leaves_no_outbox_rows` (E2 T4) — transaction rollback leaves zero `IntegrationOutboxMessage` rows.
7. `Concurrent_workers_claim_row_once` (E2 T3) — worker claim uses `FOR UPDATE SKIP LOCKED`.
8. `Same_lot_number_twice_creates_one_expected_sample` (E2 T2) — inbound deduplication and lot uniqueness.
9. `Cancel_after_receipt_alerts_and_changes_nothing` (E2 T2) — cancelled lot after receipt leaves sample unchanged and alerts Section Head.
10. `Every_post_decision_change_path_requires_qa_approval` (E2 T5) — correction, void, and reopen paths on SAP-linked samples require QA approval (`PostDecisionCorrectionGate`).
11. `Customer_filter_is_in_the_query_and_counts_match` (E3 T3) — customer filter applied in SQL before count/paging.
12. `Partially_decided_sample_returns_only_approved_sections` (E3 T2) — only approved-section results exposed.
13. `Old_key_stops_after_overlap` (E3 T1) — rotated key expires at end of overlap window.
14. `Event_not_queued_for_out_of_scope_subscription` (E3 T5) — webhook scopes enforced at queue time.
15. `OpenApi_v1_contract_is_unchanged` (E3 T2) — committed `Contracts/public-api-v1.json` contract check.

---

## Worker, Branch & Gate Protocol

- **Integration branch:** `r4/integration` cut from `main`. Per-task branches `r4/<pkg>-t<n>` in isolated worktrees under `I:\MicroLIMS-wt-r4\<lane>` (never reuse `r1-*` / `r2-*` / `r3-*` worktrees).
- **Hard tasks (`◆`):** `◆E2 T1`, `◆E2 T4`, `◆E2 T5`, `◆E3 T1` — require an explicit design review before coding and a full-diff audit before merging to `r4/integration`.
- **Task protocol (every task):**
  1. Write failing test(s) first satisfying `CLAUDE.md` Rule 4.1–4.6 (separate `DbContext` instances for Arrange/Act/Assert with `.AsNoTracking()`; GMP triad: persisted state, `AuditLogs` entry, negative/refusal cases).
  2. Implement the task + apply Cross-plan and Review corrections + translation keys and `MessageCodes`.
  3. Run targeted tests + Rule 4.7 mutation self-check (temporarily invert core condition or comment out `SaveChangesAsync`, confirm test fails, restore cleanly).
  4. Review full diff against spec, plan, and `CLAUDE.md`, then merge to `r4/integration`.
- **Package gates (run after E1 T9, E2 T7, and E3 T6):**
  - Backend Run 1 (no `MICROLIMS_TEST_POSTGRES`): every `[PostgresFact]` reports Skipped.
  - Backend Run 2 (`MICROLIMS_TEST_POSTGRES` against PostgreSQL 18): 0 failed, 0 skipped (except the 3 non-`[PostgresFact]` LDAP tests when no LDAP container is running).
  - `dotnet ef migrations has-pending-model-changes` clean; `AppendOnlyTriggerCatalogPostgresTests`, `SignatureMeaningPinTests`, `AuthorizationMatrixTests`, and `SourceFileSizeTests` all green.
  - Agent (`agent/MicroLIMS.Agent.Tests`) build & test pass (plus Windows CI job added to `.github/workflows/ci.yml` in E1 T7).
  - Frontend: `npm run lint`, `npm run debt:check`, `npx tsc -b`, `npm run test`, `npm run build` all pass.

---

## Migration Sequence (Sequential Model Lane — Strictly One at a Time)

1. `AddInstrumentFormats` — E1 T1 (`InstrumentFormat`, `InstrumentFormatVersion`, `InstrumentAgentEquipment`, `Equipment` fields, permissions)
2. `AddInstrumentReadings` — E1 T2 (`InstrumentReading`, `InstrumentReadingUse`, append-only triggers)
3. `AddCapturedValueProvenance` — E1 T4 + E1 T5 (`BalanceCheck*` tables + triggers, `ValueProvenance` owned columns across connected entities)
4. `AddIntegrationMessaging` — E2 T1 (`IntegrationClient`, `IntegrationClientKey`, `IntegrationInboxMessage`, `IntegrationOutboxMessage` with `Channel` + `OrderingKey`, permissions)
5. `AddErpMappingAndExpectedSamples` — E2 T2 + E2 T4/T5 (mapping tables, `ExpectedSample`, `ErpManualCorrectionTask`, `Item.ExternalCode`, `Sample.ExpectedSampleId`/`InspectionLotNumber`)
6. `AddPublicApi` — E3 T1 + E3 T3 + E3 T5 (`IntegrationClient` extensions, `ServiceAccountScope`, `ApiAccessLogEntry`, `Customer`, `Sample.CustomerId`, `WebhookSubscription`, permissions)

*(Keep `has-pending-model-changes` clean at every commit; never combine two packages in one migration; re-apply and verify hand-written trigger SQL after any migration regeneration.)*

---

## Waves & Task Breakdown (22 Tasks)

### Wave 1 — E1 Foundation & Frame Parsers (2 lanes)

| Lane | Tasks | Notes |
|---|---|---|
| A: Model | `E1 T1` (Instruments, formats, permissions) → `E1 T2` (Readings & browser frame route) | `AddInstrumentFormats`, then `AddInstrumentReadings` + append-only triggers + `Reading_used_once_under_concurrency` |
| B: Pure logic (parallel) | `E1 T3` (MT-SICS, Sartorius SBI, PatternFrameParser) | Read official Sartorius SBI manual section before coding SBI; `Frame_with_comma_decimal_refused_or_parsed_exactly` |

### Wave 2 — E1 Provenance, Connected Fields, Browser UI & Agent

| Lane | Tasks | Notes |
|---|---|---|
| A: Model | `E1 T4` (CapturedValueService, `EquipmentCalibration.IsCurrent`, BalanceCheck) → `E1 T5` (Connect 7 entity/service areas) | `AddCapturedValueProvenance`; `Typed_weight_on_unchecked_balance_refused`, `Daily_check_uses_lab_date` |
| B: Frontend (after E1 T2 + T5) | `E1 T6` (`serialPort.ts`, `CapturedValueField`, `SourceBadge`, `BalanceCheckDialog`, review manual-count badges) | `userEvent`, mock only `services/serialPort` & `services/instrumentService`, translation keys |
| C: Agent & Health (after E1 T2) | `E1 T7` (`agent/MicroLIMS.Agent/` Worker + SQLite outbox + DPAPI + Serial/TCP/FolderCourier + server ingest/heartbeat + `InstrumentHealthService` + Integrations UI + Windows CI) | `Outbox_resends_after_restart_and_server_keeps_one_copy` |

### Wave 3 — E1 Export Adoption & Package Gate

| Lane | Tasks | Notes |
|---|---|---|
| Single / Doc | `E1 T8` (CSV/XML export parsers, `PendingInstrumentDataService`, `InjectionMatcher`, HPLC/ICP adoption + `InstrumentOcr` marking + run-page UI) → `E1 T9` (Docs & **E1 Full Gate**) | Build T8 generically with synthetic CSV/XML fixtures; ChemStation-specific Phases 3–4 remain held for site answers Q8–Q11 |

### Wave 4 — E2 ERP (SAP QM) Integration

| Order | Task | Notes |
|---|---|---|
| 1 | `◆E2 T1` Clients, inbox, shared outbox schema, `ClientKey` auth, permissions | `AddIntegrationMessaging`; `IntegrationClientKey` multi-key from day 1; `client_kind` claim; `AuditCaptureExcludedTypes` for inbox/outbox; stamp `CurrentSystemProcessName` |
| 2 | `E2 T2` Mapping tables, `ErpInboxService`, inbound handlers, `ExpectedSample` | `AddErpMappingAndExpectedSamples`; `Same_lot_number_twice_creates_one_expected_sample`, `Cancel_after_receipt_alerts_and_changes_nothing` |
| 3 | `E2 T3` `IntegrationOutboxWorker` (`FOR UPDATE SKIP LOCKED`), `RestErpTransport`, `AgentFileErpTransport` | `Concurrent_workers_claim_row_once`; GxP worker catalog entry; agent pickup/confirm endpoints |
| 4 | `◆E2 T4` `ExpectedSampleService` receiving + `IFinalDecisionHook` on `FinalizeClosedSampleAsync` | `Rolled_back_decision_leaves_no_outbox_rows`; null-certificate `Held` rule; record `RecordArchiveService` orphan-file finding |
| 5 | `◆E2 T5` `PostDecisionCorrectionGate` (SAP-linked samples only), `ErpCorrectionApproved`, `ErpManualCorrectionTask` | `Every_post_decision_change_path_requires_qa_approval`; extend `SignatureMeaningPinTests` |
| 6 | `E2 T6` ERP monitoring, mapping, integration-clients card, QA manual-correction tasks, receiving "Expected samples" tab | Translation keys + `userEvent` tests |
| 7 | `E2 T7` `documents/Interfaces/SAP-QM-Interface-Specification.md`, requirements/SOP notes, **E2 Full Gate** | Report `RecordArchiveService` finding |

### Wave 5 — E3 Public API and Webhooks

| Order | Task | Notes |
|---|---|---|
| 1 | `◆E3 T1` Extend `IntegrationClient` + `ServiceAccountScope`, rate limit (`PublicApi`), `ApiAccessLogMiddleware`, permissions | `AddPublicApi`; `Old_key_stops_after_overlap`; `ApiAccessLogEntry` excluded from automatic audit |
| 2 | `E3 T2` Public v1 samples, approved-section results, archived certificates (`X-Content-SHA256`), items, OpenAPI snapshot | `Partially_decided_sample_returns_only_approved_sections`, `OpenApi_v1_contract_is_unchanged` (`Contracts/public-api-v1.json`) |
| 3 | `E3 T3` `Customer` master, `Sample.CustomerId`, SQL customer scoping, `PostDecisionCorrectionGate` reuse, `Certificates:ShowCustomer` | `Customer_filter_is_in_the_query_and_counts_match` |
| 4 | `E3 T4` Public v1 OOS investigations, quality records (no free text), effective documents/files, KPIs | Customer keys receive 404 on all four |
| 5 | `E3 T5` `WebhookSubscription`, `WebhookEventWriter`, `WebhookTransport` on E2 outbox (`Channel = Webhook`) | `ISecretProtector`, HMAC header, 24h continuous-failure auto-pause, `Event_not_queued_for_out_of_scope_subscription` |
| 6 | `E3 T6` Admin & Customer UI screens + `documents/Interfaces/Public-API-v1-Guide.md` + **R4 Final Gate** | Translation keys + `userEvent` tests |

---

## Open Decisions / Site Inputs to Confirm Before Starting

1. **Branch & push policy:** Confirm creating `r4/integration` locally from `main` and keeping all commits local-only until you approve pushing / opening a PR (matching R3).
2. **E1 Task 8 scope:** Confirm building the generic CSV/XML export parser, `PendingInstrumentDataService`, and HPLC/ICP adoption flow using synthetic fixtures, while keeping only ChemStation-specific Phases 3–4 held for site answers Q8–Q11.
3. **E2 generic build:** Confirm building all of E2 generically (both `RestErpTransport` and `AgentFileErpTransport` plus configurable mapping UI), with site-specific SAP plant/decision/characteristic codes configured at deployment.

---

## Self-Review

- **Coverage:** All 22 tasks (`9 + 7 + 6`) across E1, E2, and E3 appear in a wave and dependency order (`E1 → E2 → E3`).
- **Hard tasks:** All 4 hard tasks (`◆E2 T1`, `◆E2 T4`, `◆E2 T5`, `◆E3 T1`) are flagged for design review and full-diff audit.
- **Review Focus:** All 15 mandatory tests are mapped to their exact tasks.
- **Shared contracts:** `EquipmentCalibration.IsCurrent`, `IFinalDecisionHook`, `IntegrationClient`/`IntegrationClientKey` (`ClientKey` scheme), shared `IntegrationOutboxMessage`/`IntegrationOutboxWorker`, and `PostDecisionCorrectionGate` each have one owner and no duplicate definitions.
