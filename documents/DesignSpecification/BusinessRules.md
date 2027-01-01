# MicroLIMS — Business Rules (Frozen Logic)

Every rule below is implemented in exactly one place in the codebase.
If a rule needs to change, change it there — never re-implement it in
a controller, a frontend component, or a second service. File
references are given so this document and the code can be cross-checked.

---

## 1. Frozen Architectural Principles

1. **Configuration drives behavior.** The Section Head's Master
   Configuration (`Item.AssignedTests`) determines what tests are
   auto-created — nothing is created manually.
2. **Workflow before implementation.** Every feature is discussed,
   prototyped, approved, and frozen before coding.
3. **Backend owns laboratory logic.** The frontend never implements
   GMP or microbiology rules — it only collects input and displays
   what the backend decides.
4. **Role separation.** System administration and laboratory
   administration remain separate (`RoleType` enum: SystemAdministrator,
   SectionHead, Reviewer, Analyst).
5. **Traceability.** Every action is auditable
   (`MicroLimsDbContext.SaveChanges` + `WorkflowHistory`).
6. **Consistency.** Product, Water, EM, and After Cleaning share a
   common workflow-engine shape (`IStatefulWorkflowEngine`) while
   keeping domain-specific rules.
7. **Automation.** Repetitive laboratory tasks (test order generation,
   audit logging, average calculation) are automated.

---

## 2. Automatic Test Order Generation

**File:** `Application/Workflows/ProductWorkflowEngine.cs` (and the
Water/EM/AfterCleaning equivalents)

```
Receive Sample → Read Item Configuration → Generate Test Orders → Assign Status → Return Workspace Cards
```

- A sample cannot be received against an Item with zero assigned
  tests — `ProductWorkflowEngine.ReceiveAsync` throws.
- One `TestOrder` is created per configured test, starting at
  `WorkflowStep.Waiting` / `ApprovalStatus.Pending`.
- **No user, at any role, can manually create a TestOrder.** The only
  entry points are the five `ReceiveAsync` methods on the workflow
  engines.

---

## 3. Pathogen Engine

**File:** `Application/Workflows/PathogenWorkflowEngine.cs`

**Universal chain** (any pathogen except Salmonella):

```
TSB → Observation → Continue → Detection Media → Growth = Detected / No Growth = Absent
```

- The chain completes as soon as one `PathogenObservation` is recorded.
- The interpretation is the growth/no-growth value of that single observation.

**Salmonella exception:**

```
TSB → RVS → XLD+TSI → Detected / Absent
```

- Steps must be recorded strictly in order (`TSB` → `RVS` → `XLD_TSI`).
  Recording out of order throws `InvalidOperationException`
  ("workflow order violation").
- A **negative result at TSB or RVS closes the chain early** as
  `Absent` — no further steps can be recorded once closed.
- Final result is `Detected` only if TSB, RVS, and XLD+TSI are all
  positive/positive/positive respectively; otherwise `Absent`.
- `InterpretAsync` throws if called before the chain is complete —
  there is no partial/best-guess interpretation.

---

## 4. Water Calculation Engine

**File:** `Application/Workflows/WaterWorkflowEngine.cs`

```
Enter readings → Average → Compare against Alert → Action → Specification limits
```

- Comparison order of severity, most severe first: **Specification →
  Action → Alert**. The first (most severe) limit exceeded wins; a
  result can only be flagged with one status.
- Status values: `WithinLimits`, `AlertLimitExceeded`,
  `ActionLimitExceeded`, `OutOfSpecification`.
- Limits are read from `SamplingConfiguration`, matched by
  `TestCode` + the sample's `WaterSamplingPoint`.
- At least one numeric reading is required — throws otherwise.

---

## 5. EM (Environmental Monitoring) Engine

**File:** `Application/Workflows/EMWorkflowEngine.cs`

```
Room Selection → Incubation Step 1 → Incubation Step 2 → Average → Automatic OOT Detection
```

- Step 2 cannot start before Step 1 is completed
  (`CompletedAt is not null`) — enforced, not just UI-guided.
- A step cannot be completed twice — throws
  "workflow order violation" if attempted.
- **OOT (Out Of Trend) rule:** `(Step1Count + Step2Count) > ActionLimit`.
  This is computed automatically on Step 2 completion and persisted to
  `RoomMonitoring.IsOutOfTrend` — never left to human judgment.

---

## 6. After Cleaning Engine

**File:** `Application/Workflows/AfterCleaningWorkflowEngine.cs`

```
Machine → Selected Parts → ONE collective pathogen sample (if configured) + ONE individual TAMC per part
```

- Collective pathogen sampling is opt-in per `MachinePartConfiguration.IsCollectivePathogenSample`
  — if none of the selected parts require it, no collective TestOrder is created.
- Every selected part always gets its own individual TAMC TestOrder
  (`TestCode = "TAMC:{partName}"`), regardless of the collective sample.
- At least one part must be selected — throws otherwise.

---

## 7. GPT (Growth Promotion Test) Engine

**File:** `Application/Workflows/GptWorkflowEngine.cs`

```
Media Preparation → Sterility → Recovery → Release (or Rejected)
```

- Stages advance strictly forward, one at a time — cannot skip or go
  backward. Advancing from `Release` or `Rejected` throws.
- At the **Recovery** stage, at least one `GptChallengeResult` must be
  recorded before advancing — throws otherwise.
- **A media lot passes GPT only if every recorded challenge organism
  passed.** If any organism failed, the stage becomes `Rejected`
  instead of `Release`, and the lot can never be released.
- `Media.IsReleasedForUse` is `true` only when `GptStage == Release`
  **and** `Status == Active` **and** not expired — all three
  conditions, checked together (`IsReleasedForUseAsync`).

---

## 8. Review Engine

**File:** `Application/Services/ReviewService.cs`

- A test order cannot be reviewed before its status is `ResultEntered`
  — throws otherwise.
- Two modes, both ending in the same `Reviewed` state:
  - **Detailed** — one test order at a time, full workflow history visible.
  - **Quick table review** (`QuickReviewBatchAsync`) — reviews a batch;
    silently skips any test order in the batch that isn't eligible
    (still `Waiting`, etc.) rather than failing the whole batch.

---

## 9. Approval Engine

**Files:** `Application/Services/SampleApprovalService.cs`, `Application/Services/Oos/OosGate.cs`, `Application/Services/Oos/OosRetestPlanService.cs`, `Application/Services/Oos/OosInvestigationService.cs` (and partial files `.PhaseOne.cs`, `.Conclusion.cs`, `.Excursion.cs`)

*Draft — pending approval (updated 2026-11-25 to match the code as built, including D1 OOS investigation and CONF-209..220).*

- **Per-section decision (`DecideCoreAsync`):** A laboratory section cannot be decided before its `SampleSectionSignoff` status is `UnderApproval` and the acting user is a member of that section (`SampleSectionRollup.CheckSection`).
- **Reachable decisions:** Only four of the six `ApprovalDecision` enum values are reachable at sample approval: `Approve`, `Reject`, `RetestRetainedSample`, and `NewSampleRequest`. `Investigation` and `OOSInvestigation` remain in the `ApprovalDecision` enum as persisted integer values for historical records and `PathogenConfirmationRecorder` workflow events, but are not offered on the approval screen and are rejected by `DecideCoreAsync` (`Sample.InvalidApprovalDecision`).
- The sample review and approval dialogs display the English meaning supplied by the server for the signature being requested. The section and, for approval, the selected decision appear separately above it. Signing requires the recorded statement to be available. An available Arabic translation is displayed below the English text.
- **Comments and signatures:** Comments are optional on all four approval decisions. Every decision records a `ReviewWorkflowEvent` (`ApprovalDecisionMade`) and an `ElectronicSignature` (`Approved`, `Rejected`, `RetestRequested`, or `NewSampleRequested`) in the same transaction before state changes are saved.
- **Segregation of duties:** The decider cannot have overridden competency on the sample, cannot be the section's reviewer (`ReviewedByUserId`), and cannot have performed any current test order in the section (`SegregationOfDutiesGuard`).
- **OOS gate (`OosGate.CheckSectionMayBeDecidedAsync`):** Before signing, the gate enforces:
  - Direct `RetestRetainedSample` and `NewSampleRequest` decisions are refused (`Oos.RetestNeedsApprovedPlan`) when any `Oos`-kind investigation covers the sample and section; retests must go through a signed `OosRetestPlan` instead.
  - `Approve` and `Reject` are refused (`Oos.InvestigationOpen`) while any covering `Oos`-kind investigation is not `Concluded`.
  - Any current reviewed test order in the section with outcome `Fails` (`OosOpeningRule.ReadFailingOrdersAsync`) that lacks an `Oos`-kind `OosInvestigationResults` link blocks approval/rejection (`Oos.FailingResultWithoutInvestigation`).
  - For `Approve` only:
    - Refused if any covering `Oos`-kind investigation is `Concluded` with `Confirmed` (`Oos.ConfirmedCannotBeApproved`).
    - Refused if any current test order fails and the sample is linked to a signed `OosRetestPlan` for that section (`Oos.FailingRetestCannotBeApproved`, CONF-219).
    - Refused if any `Oos`-kind investigation on the sample and section is `Concluded` with `Invalidated` while any sample linked to its signed retest plan(s) is not `SampleStatus.Approved` (`Oos.RetestSamplesNotApproved`).
- **Excursions are separate:** `Excursion`-kind reviews (`OosInvestigationKind.Excursion`) are opened for `ActionLimitExceeded` (and `AlertLimitExceeded` when enabled on the section's Excursion template, unless the sample belongs to a `MonitoringOccurrence`) or manually via `OpenManualExcursionAsync`. `OosGate` filters strictly on `OosInvestigationKind.Oos`; excursion reviews never block sample approval or certificates (CONF-209).
- **Approval-only technical checks:** When `decision == Approve`, every test requiring system suitability must be an HPLC workspace test (`HplcMethodAssay` or `Dissolution`) with a passed SST run, and every analysis test must have an active `TestAnalysis` with no `NextStageRequired` parameter results.
- **Signed retest plans (`OosRetestPlanService`):** For an `Oos`-kind investigation in `AwaitingRetest` or `PhaseTwo` (after Phase I is signed), `DraftAsync` saves a plan of 1 to 10 retests per revision (no cumulative cap, CONF-218) on current, non-superseded failing orders linked via `OosInvestigationResults`, with a judging rule and one assignable analyst per sample (for `NewSample`, no analyst who performed an investigated order; for `RetainedSample`, the original analyst is eligible). Amendments (`Revision > 1`) require an `AmendmentReason`. `SignAndCreateAsync` signs `OosRetestPlanApproved` (signer cannot be in the analyst list or have performed any investigated or retest order) and creates the linked retest samples with `OosGroupCode = investigation.Number` via `RetestSampleFactory` without superseding original orders or changing the origin section signoff status. If a planned retest sample later fails at review, it joins the investigation and moves `AwaitingRetest` to `PhaseTwo` (CONF-219).
- **Signed conclusion replacing automatic finalisation:** `SampleApprovalService.FinalizeIfClosedAsync` calls `FinalizeClosedSampleAsync` (refreshing result projection approval fields and archiving the report document when `Sample.Status` is `Approved` or `Rejected`) and then `PropagateOosOutcomeAsync`. `PropagateOosOutcomeAsync` is skipped when the origin sample and section have an `Oos`-kind `OosInvestigation` row — closing retest samples does not automatically approve, reject, or finalise the origin sample. Instead, an independent Section Head must sign the investigation conclusion (`OosInvestigationService.ConcludeAsync`, meaning `OosInvestigationConcluded`):
  - `Invalidated` (requires a signed retest plan with created samples, all planned retest samples' section reviews completed, and an assignable cause category other than `IsNoCauseFound`) marks only the origin sample's investigated orders `IsSuperseded = true` and `OosInvestigationResults.IsInvalidated = true` (CONF-219).
  - `Confirmed` reverses any remaining origin invalidation and supersession flags (CONF-219), leaving `Approve` blocked and `Reject` allowed.
  - A signed conclusion can be reopened (`ReopenAsync`, meaning `OosInvestigationReopened`) only while the origin section is not yet `Approved` or `Rejected`, reversing origin invalidation/supersession flags and returning the investigation to `PhaseTwo` while preserving the prior conclusion in `OosInvestigationReopenings` (CONF-219).
  - For legacy retest chains without an `Oos`-kind `OosInvestigation` row, `PropagateOosOutcomeAsync` still mirrors the closed retest outcome to the origin section and calls `FinalizeClosedSampleAsync` when the origin closes.
- **Certificate gate (`OosGate.EnsureCertificateAllowedAsync`):** Certificates are blocked while any covering `Oos`-kind investigation is not `Concluded`, and also when a `Concluded`/`Invalidated` investigation on the sample has a governing signed retest plan (highest `Revision`) whose reportable sample is unclear (`OosReportableRetest.ResolveAsync` checks `ReportableSampleId`, else a single linked sample; refuses with `Oos.CertificateMultipleRetests` when multiple linked samples have no named reportable sample, CONF-220). When resolved, `SampleSummaryService` skips non-reportable child samples linked to signed plans of that investigation and attaches the 21 CFR 11.50 `ReportableRetest` manifestation from the plan's `ElectronicSignature`.

---

## 10. Security Rules

**File:** `Application/Services/AuthenticationService.cs`

- **Account locking:** 5 failed login attempts locks the account for
  15 minutes (`MaxFailedAttempts` / `LockDuration`). A locked account
  cannot log in even with the correct password until the lock expires.
- **Refresh tokens** rotate on every use — the old token is revoked
  and a new one issued (`RefreshAsync`), 7-day lifetime.
- **Password reset tokens** are single-use (`UsedAt` set on
  consumption), 1-hour lifetime, and the API never reveals whether a
  given username exists (`RequestPasswordResetAsync` always returns
  a generic success message).
- Every login attempt — success or failure, with reason — is recorded
  in `LoginHistory`.

### 10.1 Quality Assurance independence

**Files:** `Shared/Constants/SegregationOfDutiesRules.cs`,
`Application/Services/RoleService.cs`

- A role of type Quality Assurance (the system role `QA` and any custom
  role based on it), and any role holding `Audit.Review` or
  `Access.Review.Sign`, can never hold an administration permission or
  a laboratory execution or approval permission. The only approval
  permissions it may hold are `Documents.Review` and
  `Documents.Approve`. The forbidden list is
  `SegregationOfDutiesRules.QaForbiddenCodes`.
- The rule is checked on the server when a role is created and whenever
  its permissions are changed. A refused change returns the message
  "A Quality Assurance role cannot hold: <codes>."
- Quality Assurance reads all laboratories through `Sections.ViewAll`
  and has no section membership, so every write that needs membership
  is refused.

### 10.2 Access review signer

**File:** `Application/Services/AccessReviewService.cs`

- Recording findings on, and signing, an access review needs
  `Access.Review.Sign`.
- While no active, unlocked user holds `Access.Review.Sign`, the
  administrator who manages access reviews may still decide and sign,
  so a site is not blocked on the day of upgrade. From the moment such a user exists, anyone
  without `Access.Review.Sign` is refused with "Access reviews are
  decided and signed by Quality Assurance."
- A person named in a finding cannot sign the review (unchanged).

### 10.3 Audit trail review

**File:** `Application/Services/AuditTrailReviewService.cs`

- A review fixes its scope when it is started: period, scope, the
  highest audit entry ID at that moment (the cut-off) and the entry
  count. Entries written later are not part of the review; the review
  reports how many newer entries exist.
- Starting a review, recording findings, signing and closing need
  `Audit.Review`. Reading reviews needs `Audit.View`.
- A review is completed by an electronic signature (user ID and
  password) with the meaning "I have reviewed the audit trail entries in scope and attest to the conclusion.". A signed review
  and its findings cannot be changed or deleted; PostgreSQL triggers
  enforce this.
- The scope columns cannot be changed after the review is started, even
  before it is signed.

### 10.4 Quality Assurance approver for controlled documents

**Files:** `Application/Services/DocumentControl/DocumentApprovalService.cs`,
`DocumentEffectiveDateService.cs`

- A Quality Assurance user may be assigned as reviewer or approver of a
  document. Section Head override powers are not given to Quality
  Assurance.
- A document type may be set to require a Quality Assurance approver
  (`DocumentType.RequiresQaApprover`, off by default). When it is on, a
  revision of that type can only be approved by a Quality Assurance
  user. The author of a revision cannot approve it (unchanged).

---

## 11. Audit Trail

**File:** `Persistence/DbContext/MicroLimsDbContext.cs`

- Every `Add`/`Update`/`Remove` tracked by EF Core is captured
  automatically in `AuditLog` on `SaveChanges` — **no service can
  forget to log a change**, because it isn't manual.
- Records the entity name, entity ID, action, previous value (JSON),
  new value (JSON), user ID, and UTC timestamp.
- `WorkflowHistory` additionally captures test-order-specific state
  transitions with a human-readable note.
- **Nothing is ever hard-deleted from these two tables** — treat them
  as append-only.

---

## 12. Dashboard Notification Triggers

**File:** `Application/Services/DashboardNotificationService.cs`

| Trigger | Condition | Severity |
|---|---|---|
| Media Expiry | `Media.ExpiryDate` within 7 days (or already past) | `warning` / `error` if already expired |
| Incubation Ready | An `Incubation` with `CompletedAt` set, whose `TestOrder` is still `Incubating`/`Running` | `info` |
| Approval Waiting | Any `TestOrder.Status == Reviewed` (shown to SectionHead/Admin only) | `info` |
| Review Waiting | Any `TestOrder.Status == ResultEntered` (shown to Reviewer/SectionHead/Admin) | `info` |

- Notifications are deduplicated per user within a 12-hour window (by
  exact message text) to avoid spamming the same alert repeatedly.
- `severity == "error"` notifications additionally trigger an email
  via `IEmailSender` (no-op if SMTP isn't configured) and a real-time
  push via `INotificationService`.

---

## 13. Analyst Competency Gate *(Draft — pending approval)*

**Files:** `Application/Services/Competency/*`, `Application/Services/ItemSopResolver.cs`, `Application/Services/AnalystAssignmentRules.cs`, `Application/Services/SegregationOfDutiesGuard.cs`, `Tests/ArchitectureTests/RecordingPointCoverageTests.cs`

### 13.1 Per-Laboratory Gate Switch & Impact Preview
- The competency gate is configured per laboratory section (`CompetencySectionSetting.GateEnabled`) and ships **OFF** by default in every laboratory (an absent row means the gate is off).
- Enabling or disabling the gate (`CompetencySettingsService.SetGateAsync`) requires `Competency.Manage`, section configure scope, a non-blank reason, optimistic concurrency (`expectedVersion`), and an electronic signature (`SignatureMeaning.CompetencyGateChanged`).
- `CompetencySettingsService.GetImpactAsync` previews all open, assigned, non-superseded test orders (`Pending`, `InProgress`, `RetestRequested`) in the section as if the gate were enabled, listing per-analyst refused orders and reasons (active overrides count as allowed).

### 13.2 Qualification Records & Requalification Intervals
- `QualificationService.QualifyAsync` (`Competency.Manage`, section configure scope) records an `AnalystQualification` with `Basis` (`ObservedPractice`, `ProficiencySample`, `PreviousQualification`, `Other`), `Evidence`, optional `EvidenceSampleId`, `QualifiedOn` (no later than `LabToday`), optional attachments (`QualificationAttachment`), and an electronic signature (`SignatureMeaning.AnalystQualified`).
- Self-qualification is refused; the analyst must be active and a member of the test's laboratory section.
- Expiry is `QualifiedOn.AddMonths(TestDefinition.RequalificationMonths)` (`DateOnly`), or no expiry when `RequalificationMonths` is null; a qualification is expired when `LabToday > ExpiresOn`.
- Requalification intervals (`RequalificationMonths`, 1–120 or null) are configured only through the Test Master update (`MasterData.Manage`, CONF-210). Moving a test to another laboratory in Test Master preserves existing qualifications, while assignment and recording still require membership in the test's current section (CONF-211).
- `QualificationService.WithdrawAsync` (`Competency.Manage`, section configure scope) withdraws a qualification once with a non-blank reason and electronic signature (`SignatureMeaning.AnalystQualificationWithdrawn`). `AnalystQualification` rows are protected against `DELETE` and `UPDATE` (except setting the four withdrawal columns once from null).
- The **latest** `AnalystQualification` record by `Id` governs each `(UserId, TestDefinitionId)` pair.

### 13.3 Guard Decision & SOP Resolution
- `CompetencyGuard` evaluates `(userId, testOrderId)` (or `CompetencySubject` for not-yet-created orders):
  1. **Gate off** for the section → Allowed.
  2. **Active override** (`CompetencyOverride` for that `(userId, testOrderId)` where `EndedAtUtc == null`, order is not superseded and not `Reviewed`, `Approved`, `Rejected`, `Voided`, or `Cancelled`) → Allowed (`ViaOverrideId`).
  3. **Qualification check** (latest record by `Id`): missing, withdrawn, or expired (`LabToday > ExpiresOn`) → Refused with coded reason.
  4. **SOP check** (when the sample has an `ItemId`, via `ItemSopResolver.ResolveManyAsync`):
     - `Effective` → Allowed if the user has a `DocumentTrainingAssignment` for the current effective revision with status `Acknowledged` or `CompletedPassed`, OR is in the **grace period** (acknowledged the immediately superseded revision AND holds an open assignment in status `Assigned`, `Reading`, or `KafPending` for the current revision with `DueDateUtc >= nowUtc`); otherwise Refused.
     - `NoSopNumber`, `NotFound`, `NoEffectiveRevision`, or `Ambiguous` (defensive only: since CONF-212 the database holds document codes unique ignoring case, so data written after migration `20261126160621_EnforceCaseInsensitiveDocumentCodes` cannot produce `Ambiguous`) → Allowed, with `SopNotChecked` text included in the audit entry's reason field when recording.

### 13.4 Guard Points (Recording & Assignment)
- **Recording points:** Every result-recording entry point calls `ICompetencyGuard` (`TestWorkflowSupport`, `IncubationStepRecorder`, `PathogenConfirmationRecorder`, `PathogenSessionService`, `GroupedTestActionService`, `SamplePreparationService`, and physicochemical/instrument recorders). `RecordingPointCoverageTests` enforces that every public method in `Application/Workflows` or `Application/Services` that writes a result entity calls `_competency` and `_sopCapture` (with `SopCapture` preceding the first write), unless explicitly exempted. Batch paths (`PathogenSessionService`, `GroupedTestActionService`) skip refused orders with their reasons and record allowed orders.
- **Assignment points** (`AnalystAssignmentRules.EnsureAssignableAsync` and `ICompetencyGuard`):
  - **Whole-sample assignment** (`SampleAssignmentService.PrepareSampleAssignmentAsync`): mixed qualification across a sample's tests is refused all-or-nothing (`Competency.AssignmentRefused`) with per-test reasons.
  - **Per-test and bulk assignment** (`AssignTestsAsync`, `SampleBulkAssignmentService`): refused for unqualified assignees; bulk assignment records failed rows with reasons.
  - **Self-assignment ("Take"), auto-assignment at workflow start, and new-sample requests at approval** (`TestSelfAssignmentService`, `EMWorkflowEngine`, `WaterWorkflowEngine`, `AfterCleaningWorkflowEngine`, `SamplePreparationService`, `SampleApprovalService`): unqualified users are refused before persisting.
  - **Automatic analyst carry-over** (sample correction inheritance in `SampleCorrectionService` and retained-sample retest in `SampleApprovalService`): unqualified carried-over analysts are cleared (left unassigned) and the action succeeds.
  - **Planned OOS retests** (`OosRetestPlanService`): no override is allowed; drafting and signing are refused until the analyst is qualified or replaced.
  - **Assignment options** (`GetAssignmentOptionsAsync`): lists qualified analysts first and includes per-test `CompetencyRefusals`.

### 13.5 Signed Override & Whole-Sample Separation of Duties
- `CompetencyOverrideService.GrantAsync` (`Competency.Override`, section write scope) grants a one-time, electronically signed (`SignatureMeaning.CompetencyOverride`) override for one analyst on one open (`Pending` or `InProgress`, not superseded, not outsourced, not an OOS retest plan sample) test order when the gate is on and the analyst is currently refused (refused as not needed if the gate is off or the analyst is already allowed).
- Self-override is refused, a user who has already reviewed or decided approval for the sample cannot grant an override, and at most one active override may exist per test order (partial unique index). `CompetencyOverride` rows are append-only (except setting `EndedAtUtc` and `EndReason` once).
- An override ends automatically when the test order is reviewed, cancelled, voided, superseded, or reassigned to a different analyst.
- **Whole-sample separation:** `SegregationOfDutiesGuard.DidUserOverrideCompetencyAsync` checks *all* overrides on the sample (including ended overrides) and blocks the granting user from reviewing (`Sample.CannotReviewOverrode`) or approving (`Sample.CannotApproveOverrode`) the whole sample, and excludes them from review/approval notifications. Review and approval DTOs carry the override manifestation details.

### 13.6 Qualification Matrix & Expiry Reminders
- `CompetencyMatrixService` (`Competency.View`) returns analysts × tests with cell statuses (`NotQualified`, `Qualified`, `ExpiringSoon`, `Expired`, `Withdrawn`) and effective item SOP code/revision; analysts see only their own rows even on the laboratory matrix endpoint.
- `CompetencyReminderService.GetExpiringAsync` returns qualifications expiring within `CompetencySectionSetting.ReminderDaysBeforeExpiry` based on `LabToday` (a withdrawn latest record never reminds).

---

## 14. SOP Revision Capture on Test Orders (Rule 3.1 Note) *(Draft — pending approval)*

**Files:** `Application/Services/SopRevisionCapture.cs`, `Application/Services/ItemSopResolver.cs`, `Application/Services/TestOrderSopDisplay.cs`, `Application/Services/CertificateOfAnalysisBuilder.cs`, `Application/Services/ReportDocumentMapper.cs`, `Tests/ArchitectureTests/RecordingPointCoverageTests.cs`

- **Immutable evaluation context (Rule 3.1):** When a sample has an `ItemId`, the item's effective SOP revision is captured once on each `TestOrder` (`SopRevisionCapture.CaptureIfNeededAsync`) at its first recorded step and never changes afterward. The PostgreSQL trigger `test_orders_sop_capture_immutable` rejects any modification to the eight capture columns once `SopCaptureStatus` is set; concurrent first-step writers lock the `TestOrders` row (`FOR UPDATE` on Npgsql) and adopt the already-stored capture (`AdoptStoredCaptureAsync`).
- **Ambiguous / unresolved SOPs:** If `ItemSopResolver` returns `NoSopNumber`, `NotFound`, `NoEffectiveRevision`, or `Ambiguous` (cannot occur for data written after CONF-212; the branch is defensive), the status and capture timestamp are recorded without blocking testing, and displays show `"SOP not recorded: {reason}"`.
- **Pre-capture test orders (Rule 3.1 / CONF-243):** Test orders recorded before SOP revision capture was installed (`SopCaptureStatus` is null) are never retroactively backfilled. Instead, migration `RecordSopCaptureStartDate` records the installation UTC instant once in `SystemSettings` (`sopCapture.startDateUtc`, non-editable), and item-based displays (test dialog, review screen, sample report, and Certificate of Analysis) show `"Not recorded (before {date})"` in the laboratory time zone.
- **Newer-revision notice (CONF-222):** Later effective revisions on the captured `DocumentMasterId` (with higher `RevisionSequence`, effective date after `SopCapturedAtUtc` and on or before `nowUtc`, while the test is open or before its `Ready` transition) never alter the captured test-order record; they only surface a non-blocking notice on the test workflow dialog, review screen, sample report, and Certificate of Analysis. Reassigning the item to a different SOP does not trigger a notice.
---

## 15. Quality Records (D2) *(Draft — pending approval)*

**Files:** `Application/Services/Quality/*` (`QualityRecordCore`, `DeviationService`, `CapaService`, `ChangeControlService`, `ComplaintService`, `QualityConfigService`, `QualityLinkService`, `QualityAttachmentService`, `QualityCommentService`, `QualityDueDateService`, `QualityQueryService`, `QualityReportBuilder`, `QualityNotifier`), `Domain/Entities/Quality/*`, `Domain/Enums/QualityEnums.cs`, `API/Controllers/Quality/*`, `API/Controllers/QualityRecordsController.cs`, `API/BackgroundServices/QualityOverdueWorker.cs`, `Shared/Constants/SegregationOfDutiesRules.cs`, `Persistence/Migrations/20261124201920_AddQualityRecords.cs`. Specification: `FS-QLT`; conflicts: CONF-223 to CONF-226 and CONF-228 to CONF-241.

Scope of this section: the merged D2 Tasks 1 to 8, Task 9 (the master-data change-control gate, 15.14) and Task 10 (15.13). The screens are not described here; they are described in the user guide, chapter 46 (Quality Events).

### 15.1 Types, numbers and status paths
- Four types, one root row (`QualityRecord`) and one detail row each (`DeviationDetail`, `CapaDetail`, `ChangeControlDetail`, `ComplaintDetail`). Numbers are `DEV-`, `CAPA-`, `CC-` and `CMP-` followed by the laboratory year and a four-digit sequence, counted per type and year under a per-type advisory lock (`ReferenceNumberGenerator.GenerateQualityNumberAsync`).
- Each type is created only by its typed service (`DeviationService` raise routes, `CapaService.CreateAsync`, `ChangeControlService.ProposeAsync`, `ComplaintService.ReceiveAsync`). There is no generic create route; `POST api/quality/{type}` was removed (CONF-230).
- **Deviation:** Raised → Assess → Investigation → lab conclusion → LabConcluded → Approve → Approved → Close → Closed. Raised → Reject → Rejected (final). LabConcluded → Return → Investigation.
- **CAPA:** Plan → approve plan → PlanApproved → verify completion → CompletionVerified → effectiveness check → Closed (for either result). Plan → return plan → Plan.
- **Change control:** Proposed → sign assessment → Assessed → Approve → ApprovedForImplementation → Close → Closed. Proposed or Assessed → Reject → Rejected (final).
- **Complaint:** Received → request investigation → Investigation → sign lab report → LabReported → Conclude → Concluded → Close → Closed.
- **Cancel:** `Quality.Approve` (QA by default), with reason and signature. Allowed from Raised, Investigation, LabConcluded and Approved (deviation; CONF-224); from any status except Closed and Cancelled (CAPA); from any status except Closed, Rejected and Cancelled (change control); from Received, Investigation, LabReported and Concluded (complaint). The record stays visible with `IsCancelled` and the reason (`QualityRecordCore.CancelAsync`).
- **Terminal states:** `QualityConfigService.IsOpenExpression` treats as not open: any cancelled record, deviation Rejected, Closed or Cancelled, CAPA Closed or Cancelled, change control Closed, Rejected or Cancelled, and complaint Closed or Cancelled. Checklist answers, extension requests and ordinary links (`QualityLinkService.AddAsync`) refuse a record that is not open (`Quality.RecordTerminal`). Comments and attachments remain allowed as a dated addendum (CONF-238).

### 15.2 Who may do each step
- Permissions: `Quality.View` (read), `Quality.Raise`, `Quality.Investigate`, `Quality.LabConclude`, `Quality.Approve`. Defaults are in FS-QLT-017. `Quality.Approve` is held by QA only; `Quality.Investigate` and `Quality.LabConclude` may not be held by QA (`SegregationOfDutiesRules.QaOnlyCodes`, `GxpExecutionAndApprovalCodes`).
- Raise a deviation, comment, link, upload: `Quality.Raise` (Section Head, Reviewer, Analyst, QC Manager, QA by default).
- Propose a change control: `Quality.Raise` and role Section Head, QC Manager or QA.
- Create a CAPA: `Quality.Investigate` or `Quality.Approve`. Receive a complaint: `Quality.Approve`.
- Assess, reject, return, approve, close and cancel a deviation, a CAPA step, a change-control step or a complaint step (except the lab report): `Quality.Approve`.
- Save the deviation investigation or complaint findings: the owner, or `Quality.Investigate` when the caller does not hold `Quality.Approve`.
- Lab conclusion (deviation) and lab report (complaint): `Quality.LabConclude` (Section Head and QC Manager by default).
- Save a CAPA plan and complete a CAPA action: the owner of the CAPA; the responsible person of the action.
- Save and sign a change-control assessment: the named owner (Section Head or QC Manager) or a non-QA user with `Quality.Investigate` (CONF-236); QA (`Quality.Approve`) is refused. Complete a change task: the responsible person.
- Request an extension: the record owner (record due date or action due date) or the action's responsible user (action due date) (CONF-237). Decide an extension: `Quality.Approve`.
- Remove a link or void an attachment: the record owner or `Quality.Investigate`.
- Save site checklist templates, classifications and due rules: `Quality.Approve`. Save a section checklist template: `Quality.Investigate` with configure scope for the section.
- The role types allowed per endpoint are listed in `backend/MicroLIMS.Tests/ArchitectureTests/authorization-matrix.txt`. Policies are necessary but not sufficient: the service refuses where it makes the decision.

### 15.3 Separation rules
- **Raiser or owner cannot approve, close, cancel or decide extensions.** `QualityRecordCore.EnsureNotRaiserOrOwner` refuses with `Quality.RaiserOrOwner` on: deviation approve, return and close; CAPA plan approve and return, completion verification and effectiveness check; change control approve, reject and close; complaint conclude and close; cancellation of any of the four types (`QualityRecordCore.CancelAsync`); and extension decisions (`QualityConfigService.DecideAsync`) (CONF-228, CONF-229). It is not applied to deviation assessment or rejection.
- A null `RaisedByUserId` never matches a user, so a record with no raising person (treated as "System") excludes no one.
- **Owner cannot sign the laboratory part.** `Deviation.OwnerLabConclusion` and `Complaint.OwnerLabReport`. Another user holding `Quality.LabConclude` signs. QA approval does not replace the laboratory signature (specification section 9, item 4).
- **Analyst cannot own a result-based deviation.** `Deviation.AnalystOwner`, when the analyst performed a linked test order or an investigated OOS order (`SegregationOfDutiesGuard`).
- **QA cannot own or act in the laboratory.** An owner or responsible person with role QA is refused (`Deviation.InvalidOwner`, `Complaint.InvalidOwner`, `Capa.InvalidOwner`, `Capa.ActionResponsibleInvalid`). A change-control owner must be an active Section Head or QC Manager.
- **Extension self-decision.** The requester cannot decide the request (`Quality.ExtensionSelfDecision`).

### 15.4 Signed steps and signature meanings
- A signed step calls `IElectronicSignatureService` with the user's identity and password, the meaning, the optional comment (4000 characters), and a snapshot of the content. It writes one append-only `QualityRecordStep` bound to the signature (FS-QLT-003, FS-QLT-004). Signed step rows, and signed extension requests, cannot be updated or deleted.
- **Deviation:** Assess → `DeviationAssessed`; Reject → `DeviationRejected`; lab conclusion → `QualityLabConclusion`; Approve → `QualityApproved`; Close → `QualityClosed`; cancel → `QualityCancelled`.
- **CAPA:** plan approval → `CapaPlanApproved`; verification → `CapaCompletionVerified`; effectiveness → `CapaEffectivenessChecked`; cancel → `QualityCancelled`.
- **Change control:** assessment → `ChangeImpactAssessed`; approval → `ChangeApproved`; rejection → `ChangeRejected`; closure → `QualityClosed`; cancel → `QualityCancelled`.
- **Complaint:** lab report → `QualityLabConclusion`; conclusion → `ComplaintConcluded`; closure → `QualityClosed`; cancel → `QualityCancelled`.
- **Extension decision:** `QualityExtensionDecided`.
- Not signed: receipt, investigation and findings saves, deviation return (the comment is kept as a `QualityComment`), CAPA plan save and return, action completion, change-control assessment save, task completion, extension request, links, attachments and comments.

### 15.5 Concurrency
- Every change to an existing record needs the current version in `If-Match`. A different version is refused with `Quality.Stale`. The record row is locked (`SELECT … FOR UPDATE`) before the version is read, and again inside every signed step.
- A missing `If-Match` is refused with `Quality.VersionRequired`.

### 15.6 Deviation rules
- Occurrence time must be UTC and not in the future (`Deviation.OccurrenceUtc`, `Deviation.FutureOccurrence`). Immediate action is required. Location is optional, up to 200 characters.
- Assessment requires `Accept = true`, an active classification and a valid owner. The due date is the one entered (not before the laboratory date) or the due rule's date (FS-QLT-007).
- The laboratory conclusion requires a complete investigation: impact assessment, root cause category (an active `OosCauseCategory`, shared with OOS), root cause description and proposed actions.
- **CAPA required (CONF-223).** Closure with `CapaRequired` needs a non-cancelled linked CAPA in PlanApproved, CompletionVerified or Closed. A cancelled CAPA never qualifies, even if its plan was signed before cancellation.
- Closure is refused while any action of the record is unfinished (`Deviation.UnfinishedActions`).
- **Source raises (CONF-224).** One non-cancelled deviation per monitoring deviation, audit finding, or already-addressed OOS request. A second raise is refused and the existing deviation is named.

### 15.7 CAPA rules
- A plan needs at least one action. Each action is Corrective or Preventive, has a responsible laboratory user and a due date not before the laboratory date. Effectiveness criteria, method and a planned date are required. The planned date must be after the latest action due date (`Capa.EffectivenessDateOrder`). Actions cannot be removed (`Capa.ActionCannotBeRemoved`).
- After the plan is approved, the planned fields of each action are protected by a database trigger (`ProtectApprovedCapaActions`), and so are the completion fields once recorded.
- Only the responsible person completes an action; completion needs evidence and may cite an evidence link of the same record. An action cannot be completed twice.
- Verification needs every action complete.
- The effectiveness check cannot be signed before the planned date by the laboratory date (`Capa.EffectivenessEarly`). A NotEffective result needs a new non-cancelled CAPA whose `SourceRecordId` is this CAPA (`Capa.NewCapaRequired`).

### 15.8 Change-control rules
- Affected records can be Item, Specification, TestDefinition, Equipment, DocumentMaster, WaterSamplingConfiguration, RoomTestConfiguration, MachinePartConfiguration, HplcMethod, WaterSamplingPoint or Room. Workflow steps and document revisions cannot be selected as affected records (CONF-235). An existing record must be readable; a new item, test definition, equipment or document that does not exist yet is named by a record code (up to 100 characters). New location configurations and HPLC/GC methods use the planned codes in 15.14. A specification must name an existing specification (`ChangeControl.SpecificationRequiresId`; a new specification is listed by its item or test, CONF-227). Duplicates are refused.
- The affected list is frozen when the impact assessment is signed (CONF-226). The refusal is `ChangeControl.AffectedFrozen`; its English and Arabic texts say that records cannot be added after the impact assessment is signed (CONF-231).
- Assessment requires a saved impact summary and an answer to every active checklist item (`ChangeControl.ChecklistIncomplete`). Checklist answers are refused after signing (`ChangeControl.AssessmentAlreadySigned`).
- Tasks are laboratory users with due dates. Completion is by the responsible person with evidence. Closure needs every task complete and a post-change review.
- **Closure and unchanged records.** Closure needs an unchanged justification for every listed record with no `ChangedAtUtc`. The master-data gate (15.14) sets `ChangedAtUtc` on the matching link when a gated write is saved under that change control, so a listed record that no gated write has changed still needs the justification (CONF-232).
- Writes to test workflow steps and to test freeze or unfreeze check laboratory scope (`TestConfigurationScope`). Updates, moves and deletes of steps, and the freeze and unfreeze, also check the record version (`RecordVersion.EnsureCurrent`). This is the Task 8 fix, commit 9ed6ced.
- Master-data change-control gate: see 15.14.

### 15.9 Complaint rules
- Receipt is by QA. The received date cannot be in the future (`Complaint.FutureReceivedOn`). An item, when given, must be active. The lot is free text (CONF-233).
- The laboratory report needs findings and a signer who is not the owner. The conclusion needs an outcome (Justified, NotJustified or Inconclusive) and a summary. When the outcome is `Justified`, a linked non-cancelled follow-up deviation or CAPA is required (existing `QualityRecordLink` or `FollowUpRecordId` in `ConcludeComplaintRequest`, refused with `Complaint.FollowUpRequired`); it is optional for `NotJustified` and `Inconclusive` (CONF-234).
- Closure needs no unfinished action.

### 15.10 Due dates, classifications and extensions
- A due date is computed in working days from the rule for the record's type and classification, or the site rule. Working weekdays come from the monitoring settings and holidays from the laboratory calendar. When a classification rule has an empty `WorkingDays`, it falls back to the site rule for that type (CONF-239). With no non-empty rule for either, there is no due date.
- Classifications and due rules are set by `Quality.Approve`; every change is audited (CONF-225). Seeded classifications: Minor, Major, Critical.
- An extension is requested with a reason and a later date. QA decides with a signature. Approval replaces the record's or the action's due date in the same transaction. The request and its decision are kept; a decided request cannot change.
- Overdue listing (`ListOverdueAsync`): open records whose due date is before the laboratory date, and unfinished actions on approved-plan CAPAs (`PlanApproved`+) or approved change controls (`ApprovedForImplementation`+) whose due date is before it (O2). See 15.13 for overdue notifications.

### 15.11 Links, attachments and comments
- A link is chosen from the system and its target must be readable by the user. A duplicate link is refused. Links can be removed only before the first signed step, and after that the core target columns are fixed by a database trigger.
- A link to a target the reader cannot read shows its number only.
- Attachments: allowed types with a content check, at most 10 MB, SHA-256 stored. A download is audited, and an integrity failure blocks delivery and is audited. Voiding keeps the row and the reason. Nothing is deleted.
- Comments: up to 2000 characters, no edit and no delete.
- On a closed, rejected or cancelled record: adding links is refused (`Quality.RecordTerminal`); comments and attachments are allowed as a dated addendum (derived from the terminal step timestamp vs the comment/attachment timestamp), marked "Added after closure" in the UI and PDF report; signed content never changes (CONF-238).

### 15.12 Reading scope
- A user reads a quality record with `Quality.View` and when the record is site-wide or in a laboratory section the user may read. A user without `Quality.Investigate`, `Quality.LabConclude` or `Quality.Approve` whose role is Analyst reads only the records they raised, own, or hold an action in. A record outside that scope is reported as not found (`Quality.NotFound`).

### 15.13 Queries, reports, trending, notifications and overdue job *(Draft — pending approval)*
- **Register and detail:** `GET api/quality/records` filters by type, status (including `Cancelled`), classification, section, owner, overdue (reusing `QualityConfigService.IsOpenExpression` / `IsNotOpenExpression`) and raised date range (date-only `to` includes the entire day, O4), with paging normalised by `Paging.Normalize` (page size capped at 100). `GET api/quality/records/{id}` returns the full record detail (type detail, path steps, signed timeline with signer full name, UTC time with explicit `UTC` zone and `ReportVocabulary` meaning text, actions, attachments, links count). `GET api/quality/for-target/{type}/{targetId}` lists readable records linked to a target. All queries use `AsNoTracking` and SQL projections under `QualityRecordCore.ReadableRecords`.
- **PDF report:** `GET api/quality/records/{id}/pdf` generates a PDF via `IPdfGenerator.GenerateReportAsync` showing record identity, type details, actions, resolved links (restricted links show number/code + `"Restricted"` only; when links exceed the 100-link cap, `"N more linked records not shown"` is printed), and electronic signatures (printed name, username, role, UTC time with zone, meaning text). Every export is logged in `DataExportLogs` (`QualityRecordPdf`).
- **Trending:** `GET api/quality/trends` defaults `from`/`to` to the last 365 lab days, caps the window at 5 years (`Quality.TrendWindowTooLarge`), and treats date-only `to` as inclusive of the whole day (O4). It groups readable records by `type`, `classification`, `cause`, `section`, `item` (O1: direct `Item` link, else `ComplaintDetail.ItemId`, else `Sample.ItemId` via linked `Sample`, `TestOrder` or `OosInvestigation`) or `source` (invalid `groupBy` refused with `Quality.TrendGroupByInvalid`), using SQL grouping for `type`/`classification`/`section`/`cause`. Cancelled and rejected records are excluded from repeat-cause detection, time-to-close, on-time rate and CAPA effectiveness rate, and are reported as `CancelledCount`/`RejectedCount` while `TotalCount` counts all (O3). Repeat causes report only the contiguous cluster inside `repeatWindowDays` and mask out-of-scope equipment names as `"{Code} (Restricted)"`; links to configuration items (`Equipment`) and to registered instruments (`RegisteredInstrument`) are both counted.
- **Dashboard:** `GET api/quality/dashboard` returns role-scoped lists each capped at 50 items plus `TotalCount` (O5): waiting-for-decision records (complete non-returned CAPA plans; deviations ready to close only when `CapaRequired == false` or an approved CAPA exists), my open records and actions, overdue records and approved-plan actions (O2), CAPA effectiveness checks due, and `LaboratoryOpenRecords`/`LaboratoryOpenActions` for Section Head users (O5).
- **Notifications and overdue worker:** `QualityNotifier` sends post-commit notifications (`QualityRecordRaised`, `QualityRecordAssigned` when owner != creator, `QualityRecordReturned`, `QualityAwaitingQa` including deduped CAPA plan save and last CAPA action / CC task completion, `QualityActionAssigned`, `QualityRecordClosed`, `QualityRecordRejected`, `QualityRecordCancelled`) using `CancellationToken.None` via `IPermissionRecipientResolver`; every exception including cancellation is logged and never rolls back a committed step. `QualityOverdueWorker` (`Gxp`, `QualityOverdue:Enabled`, `QualityOverdue:IntervalMinutes` default 60) acquires `AdvisoryLockKeys.QualityOverdueWorker` and sends at most one `QualityRecordOverdue` / `QualityActionOverdue` notification per recipient per item per lab day for open records and approved-plan actions (O2) using `NotificationPublisher.PublishBatchAsync` and `ILabClock`.

### 15.14 Master-data change-control gate (CONF-227) *(Draft — pending approval)*
- **Switch.** One row per laboratory section (`QualitySectionSettings.ChangeControlRequired`). With no row, the gate is off. `QualityConfigService.SetSectionSettingAsync` requires `Quality.Approve`, a non-blank reason (up to 4000 characters), the current section-setting version in `If-Match` (`Quality.VersionRequired` when it is missing; `StaleSectionSettingException` on a mismatch), and an electronic signature with meaning `ChangeControlGateChanged`. The section row is locked while it is changed, and the change is audited.
- **Check.** While a laboratory's gate is on, each gated write runs `ChangeControlGate.EnsureAllowed…` inside its own transaction. The gate takes a shared row lock on the section setting and on the named change control (`FOR SHARE`). It refuses the write, with a coded message, unless the request names a change control (`X-Change-Control`, held in `IChangeControlContext`) that: exists (`ChangeControl.GateNotFound`); is not cancelled and is `ApprovedForImplementation` (`ChangeControl.GateNotApproved`); is site-wide or belongs to every laboratory touched by the write (`ChangeControl.GateWrongLaboratory`); and lists the record as an affected record (`ChangeControl.GateRecordNotListed`). No number at all is refused with `ChangeControl.GateRequired`. A gated write outside a database transaction is refused with `ChangeControl.GateTransactionRequired`.
- **Matching.** An existing record is matched by its ID on an affected link. A record to be created is matched by its planned code (`NewRecordCode`, trimmed, case-insensitive) on an affected link with no target ID. A specification create is matched by an `Item` link or a `TestDefinition` link (CONF-227, D2). A specification update, delete or reinstate is matched only by the specification's own ID on an affected link, so a listed item or test does not cover it (CONF-227, D2 matching rule).
- **Recording.** When a gated write saves an audited change, the matched affected link receives `ChangedAtUtc` and `ChangeAuditLogId` (`ChangeControlGate.RecordAppliedAsync`). A gated write that changes nothing does not mark the link (CONF-227, D1). Closure of the change control uses these fields (15.8).
- **Header.** `ChangeControlHeaderMiddleware` refuses a malformed `X-Change-Control` value with `ChangeControl.HeaderInvalid` on every endpoint, including when the gate is off (CONF-227, D4). With the gate off, a valid header is ignored.
- **Gated writes.** Specification and Test Master writes retain their existing scope, including test workflow steps and stage replicates. The extension covers water sampling, room test and cleaning machine-part configuration creates, updates and deletes. It also covers HPLC and GC method creation, edits, availability and child writes (mobile phases, gradient, oven, analytes and impurities), plus ICP element edits under the owning TestDefinition. Item test additions and removals, deletion and activation changes are gated. Item display text changes are outside the gate. Water point and room changes affecting which limits apply require the affected configuration links.
- **Location availability and deletion (CONF-227, decision 9).** Deactivation, reactivation and permitted deletion require the water sampling point or EM room's own ID on the change control. The rule applies even when the location has no limits. Use Test Master sections from location configurations, plus assigned tests and laboratory frequencies for water points. An existing test code without a Test Master mapping is subject to the unmapped-code refusal. A location with neither a test nor a laboratory assignment is shared master data. When any laboratory gate is on, its availability changes and deletion require a site-wide change control listing the location. There is no planned code for these location types.
- **Laboratory resolution.** Location limits and item assignments use their test codes to resolve Test Master sections. Item assignment edits use changed codes. Method writes use the method laboratory. A code with no mapping is refused with `ChangeControl.GateTestCodeUnmapped` when any laboratory has the gate on. A site-wide change control can cover every section touched by the same save when it lists each affected record.
- **Planned record codes.** Use `pointId:testCode` for water, `roomId:testType:testCode` for EM, `machinePartId:testType:testCode` for cleaning and `sectionId:abbreviation` for HPLC or GC. A successful audited creation binds its planned link to the new record ID for subsequent edits under the same open change control.
- **Workbook and bootstrap.** Workbook validation reports affected rows during a rollback rehearsal. Import enforces the gate. The seed runs on fresh install, before any gate can be enabled.
- **Item deletion (CONF-227, D3).** `ItemService` refuses to delete an item while any of its specifications belongs to a test in a section whose gate is on, with the message "Delete or retire this item's specifications first; each specification change needs an approved change control."
- **Status.** Decided under CONF-227 (base gate confirmed 2026-11-26, extension confirmed 2026-12-03).

## 16. Stability studies

- **Protocol limits.** Approval fixes the acceptance limits. Only an approved amendment changes the limit set for subsequent pulls. Completed pulls retain their original limit set. A retest of a stability pull inherits the pull link and the protocol limits of the original pull.
- **Calendar and pull windows.** The target is the placement date plus the configured number of calendar months. If the target month has fewer days, the target uses its last day. Month zero uses the placement date. A non-working-day target moves to the previous working day only when that day lies inside the original window. The window boundaries remain fixed. The server uses the laboratory date and includes both window boundaries.
- **Missed pulls.** The server refuses early and late pulls. After the window closes, the scheduled pull becomes Missed and the system automatically opens one linked deviation. The units remain in stock.
- **Placement and inventory.** Users with `Stability.Pull` record placements, pulls, unit moves and chamber excursions. The Analyst and Section Head roles hold that permission by default. The ledger records units per placement and chamber, including placements, withdrawals and transfers. The system refuses placement in a mismatched chamber or one with expired calibration. Pulling from an expired chamber requires a signed Section Head justification. A missing calibration due date counts as current under CONF-003.
- **Reportable results.** The stability results grid uses the same reportable-result rule as the certificate of analysis. The grid displays the investigation state and reports an approved reportable retest when the original result was invalidated. While a reportable retest is pending the cell has no reportable value.
- **Independent decisions.** A Section Head signs as author and signs the report conclusion. An independent R&D Manager approves protocols, amendments and reports and signs discontinuations. The author cannot approve their own work. Issued reports retain the printed name, UTC time and meaning of each signature.

---

## 17. Retained sample storage and chain of custody

**Files:** `Domain/Entities/Retention/*`, `Domain/Enums/RetentionEnums.cs`, `Application/Services/Retention/*`, `API/Controllers/Retention/*`, `Persistence/Configurations/Retention/*`. Specification: `FS-RET-001` to `FS-RET-006`.

### 17.1 Permissions and laboratory ownership
- `Retention.View` is held by Analyst, Reviewer, Section Head, QC Manager and QA; `Retention.Move` by Analyst and Section Head (register, move, withdraw, dispose after approval, print retained-sample labels); `Retention.Manage` by Section Head (locations, location labels, rules, disposal requests, event corrections); `Retention.ApproveDisposal` by QA only (joins `SegregationOfDutiesRules.QaOnlyCodes`).
- Storage locations are owned by `StorageLocation.SectionId`. Retained samples are owned by `RetainedSample.SectionId`. Cross-section placement checks the actor's destination write access before evaluating location details.

### 17.2 Storage location hierarchy
- Hierarchy uses `StorageLevel` (`Room = 1`, `Unit = 2`, `Shelf = 3`, `Box = 4`). A child's level must exceed its parent's level; intermediate levels may be skipped. Location `Code` is globally unique (case-insensitive). Each location may carry an optional `StorageCondition`.
- `EquipmentId` is permitted only on `Unit` locations and must belong to the same section (if section-scoped). Placement into a location requires `EquipmentOperationalStatus.InService` on the destination and every ancestor unit, and all ancestors must be active.
- `GridRows` (1–26) and `GridColumns` (1–30) are permitted only on `Box` locations. Gridded boxes require a valid normalized position (`A1`, …); a filtered unique index reserves each `(LocationId, Position)` for at most one non-disposed retained sample.
- Deactivation is refused while any non-disposed retained sample (`InStorage`, `Out`, `DisposalRequested`) references the location or any descendant. Editing, deactivating and reactivating require `If-Match`.

### 17.3 Retained-sample register
- One retained sample per `SampleId`, numbered `RS-{yyyy}-{seq:D5}` under `AdvisoryLockKeys.RetainedSample` using the laboratory-clock year. Allowed units: `g`, `mg`, `kg`, `mL`, `L` (`0 < qty < 1,000,000`).
- **Receipt (optional):** Finished Product, Raw Material and Packaging Material samples may supply `RetentionQuantity` and `RetentionQuantityUnit` at receipt. The physicochemical section owns the receipt registration when it is a target; otherwise a sole target owns it, or the receiver picks an authorized target (`RetentionSectionId`).
- **Review (widened rule):** When not already registered at receipt, a retained quantity is required for Finished Product, Raw Material and Packaging Material at the physicochemical section review (case-insensitive section code match), or at the first section review when the sample has no physicochemical test order. OOS retest samples (`OriginSampleId != null`), stability pull samples (`StabilityPullId != null`), and all other categories are exempt and refuse retention input at review. `SampleReviewService.CompleteReviewCoreAsync` commits the registration and initial `Registered` event in the same transaction; `ActionAvailabilityService` exposes the retention check.
- **Adjustments (`SampleReviewService`):** Adjusting an already-entered retention quantity before any withdrawal or disposal lock is evaluated during an applicable section review (`FP` when the sample has current `FP` orders; otherwise the section recorded on the `Registered` event). Even when `RegisteredAtReceipt` is true (`DescribeRetentionAsync` reports `Sample.RetentionRecordedAtReceipt` so review does not re-prompt), a reviewer may adjust the quantity at an applicable review when `CanAdjustRetentionAsync` holds: either the reviewing section equals `RetainedSample.SectionId` or the acting reviewer holds section membership (`GetMemberSectionIdsAsync`) in `RetainedSample.SectionId` (governing receipt-registered samples and samples transferred to another laboratory via `Transferred`). Adjustments require a non-empty review comment (recorded on the `Corrected` event and `RetainedSampleQuantityAdjusted` audit log) and the sample `If-Match` version, and are refused after any `Withdrawn` event (`Sample.RetentionAlreadyInUse`) or while disposal is `DisposalRequested` or `Disposed` (`Retention.CannotMoveDisposed`).
- **Manual registration:** Authorized users (`Retention.Move`) can register a retained portion for any sample without modifying the source `Sample` record.

### 17.4 Chain of custody, scanning and out-too-long
- `RetainedSampleEvent` is append-only; PostgreSQL triggers reject `UPDATE`, `DELETE` and `TRUNCATE`.
- Moves (`PutAway`, `TakenOut`, `Returned`, `Transferred`), `Withdraw` and `Correct` require `If-Match` and are blocked once the sample is `DisposalRequested` or `Disposed`.
- `Transferred` transfers ownership (`RetainedSample.SectionId = ToSectionId`), requires write access in both current and destination laboratories, and requires the destination location to belong to `ToSectionId`.
- `WithdrawAsync` enforces `quantity <= RemainingQuantity` under optimistic concurrency, records `Purpose` and `Reason`, and optionally links an `OosInvestigation` by checking **only** existence, `Kind == OosInvestigationKind.Oos`, and `oos.SampleId == retained.SampleId` (it deliberately does **not** check investigation status or whether a signed retest plan exists).
- `CorrectAsync` appends a `Corrected` event with reason and `CorrectsEventId` pointing at the corrected event.
- `ResolveScanAsync` delegates to B1 `IScanResolveService` and accepts only `RetainedSample` or `StorageLocation` labels; anything else is refused with `Retention.ScanNotRetentionEntity` (`"This label is not a retained sample / location"`).
- `ListOutTooLongAsync` returns `Out` samples in readable sections exceeding `Retention:MaxOutHours` (empty setting returns no records).

### 17.5 Retention rules and end dates
- `RetentionRule` is configured per `(SectionId, Category)` with an optional `ItemId` override; active item rules take precedence over category rules. Basis is `MonthsAfterReceipt` (from lab local receipt date) or `MonthsAfterExpiry` (from calendar `Sample.ExpDate`), `1–600` months, clamped to the last day of the target month.
- Missing rules or `MonthsAfterExpiry` without a sample `ExpDate` leave `RetentionEndDate` unset (`"Retention period not set"`).
- Rule edits apply prospectively to new registrations only. `RecalculateOpenAsync` requires `If-Match` and a reason, updates open (`InStorage` / `Out`) samples under that rule in the actor's sections, and appends one `Corrected` event per sample.

### 17.6 Disposal and QA approval
- The section-scoped due list includes `InStorage` and `Out` samples with `RetentionEndDate <= LabToday`.
- Disposal requests are numbered `DR-{yyyy}-{seq:D4}` under `AdvisoryLockKeys.DisposalRequest` using the laboratory year. Section Heads (`Retention.Manage`) prepare drafts, add/remove items, and sign `DisposalRequested` with password and reason (moving items to `DisposalRequested` and storing `PreviousStatus`).
- Independent QA (`Retention.ApproveDisposal`, cross-section via `Sections.ViewAll`) signs `DisposalApproved` with password and reason; QA cannot be the creator, item adder, or requester (`Retention.DisposalSelfApproval`). QA may remove items with per-item reasons bound into the approval signature payload; removed items return to `PreviousStatus`.
- **Linked-record blocks (`DisposalLinkCheck`):** Link checks run at **item addition** (`CreateAsync` / `AddItemsAsync`), at **request signing** (`RequestAsync`), and at **disposal execution/scan** (`DisposeItemAsync`). They refuse any sample covered by an open OOS investigation (`Kind == Oos && Status != Concluded`, matching either direct `OosInvestigation.SampleId == sampleId` or coverage via a signed `OosRetestPlan` in `OosRetestPlanSamples` where `SignedAtUtc != null`), linked via `QualityLink` to an open deviation or complaint, or matching an open complaint's `ComplaintDetail.ItemId` and `LotText` (ignoring case and Unicode whitespace), naming the blocking record (`Retention.DisposalLinked`). Closed OOS investigations, closed deviations/complaints, and same-item open complaints for a different batch do not block.
- Authorized operators (`Retention.Move`) dispose approved items by scan (or list pick fallback) with disposal method and UTC timestamp, marking the sample `Disposed` permanently, freeing its box grid position, and auto-closing the request when all items are disposed or removed. Cancelling a `Draft` or `Requested` request restores `PreviousStatus`. Database triggers protect `DisposalRequests` and `DisposalRequestItems` from `DELETE`, `TRUNCATE`, and unauthorized post-submission edits.


## 18. Microbial identification

- **Source and custody (A, D).** An entered room, water point or machine-part reading can supply an isolate regardless of result status. For pathogen work, the source is a read selective or confirmatory plating result whose recorded step number, name and type match the configured step, with a biochemical step before the next plating step. Sub-cultures link to their parent and inherit its source. A void retains the record and requires a reason and current version.
- **Attempt evidence (B, C, D).** Record manual kit, typed VITEK 2 or simple-test evidence. Type VITEK 2 results from the instrument printout with a reason. Import awaits real site exports. Location isolates allow Gram, Catalase, Oxidase and Coagulase. Pathogen isolates use the configured tests across biochemical steps of their plating segment, with the legacy single-test field as a fallback per step. The server excludes antibiogram, kit and duplicate test types from simple-test entry and preserves attempt facts and details.
- **Mapping and confidence.** Controlled organism list writes require MasterData.Manage. Genus is optional. The Section Head maps names per method to an organism or genus. An unmapped name is held. A mapping releases held attempts against their frozen applied thresholds. The VITEK 2 card threshold takes precedence over the method threshold. Thresholds have no default. A mapped result with sufficient confidence is proposed for analyst acceptance.
- **Choice and confirmation (G).** A low-confidence or unthresholded attempt requires a reasoned analyst choice and independent Section Head confirmation. Simple-test attempts also follow that path. Accept requires a mapped organism or genus. A simple-test attempt can proceed with genus only, Gram/morphology only, not identified, repeat or another method. A mapped genus-only choice uses the mapped organism's genus, and a simple-test genus-only choice records the analyst's genus. Confirmation records electronic signature attribution and meaning. An accepted replacement retains prior attempts.
- **Replacing a final identity (H, user decisions 2026-12-26).** Replacing an existing final identity always needs an independent Section Head signature of the replace statement and a reason, before and after the section review, given from that Section Head's own identification queue. The analyst only proposes: on an isolate with a final identity a proposed result cannot be accepted, the analyst records the choice to accept and a reason, the attempt waits, and the old identity stays final until the replacement is signed (it stays after a rejection). A proposal cannot be withdrawn; a rejected one needs a new attempt. A first identity can still be accepted by the analyst without a signature. While a replacement waits, the section review and final approval windows warn and do not block. A signed review in the isolate's test-order section or a sample decision of Approved or Rejected additionally triggers the QA gate below. Exactly one Section Head signs: the one confirming, whose username and own password the server verifies. Each signature records its decision (confirm, reject or replace final identity) and the displays label it accordingly. The QA approval is signed against the sample and is listed with the isolate for that sample. On a SAP-linked sample under the QA correction gate the Section Head's signature only submits a signature request, and the replacement takes effect when QA signs it on their own screen (section 24). The first final identity can be set independently of approval.
- **Biochemical submission (E and lead clarification).** Earlier biochemical steps in a plating segment require a non-voided isolate from that source. The last requires a non-voided isolate with a final identity. A blank result uses the final-identity summary when available. The configured target is the nearest preceding plating step's organism ID. The server refuses Not Detected when that target was identified and requires a recorded reason for Detected without an accepted target identity.
- **Location requirements (F).** A room or water point at action level or out of specification requires one non-voided isolate with a final identity. An alert-only reading and a machine-part reading have no required identification. Adverse trend flags follow F1. Requirements reflect corrections to readings while keeping the isolate history. Open work appears in My Work and the register. Sample approval proceeds independently. These criteria are fixed.
- **Reporting.** Display final species and genus in the pathogen test's report and applicable certificate rows. Report every recorded isolate and its final identity for its location, whatever the location type (room, water sampling point or machine part). Lead decision 2026-12-05: only the identification requirement (decision F) is limited to rooms and water points. A voided isolate stays visible as voided and is excluded from the identified organisms of a pathogen test. Preserve the existing certificate ordering and result evaluation.

## 19. Environmental monitoring analytics

- **Controlled grades and one-time mapping (`EmGradeService`).** Cleanroom grades are maintained as an audited controlled list (`EmGrade`: unique `Name`, display `Order`, `IsActive`) requiring `EmAnalytics.Configure` and `If-Match` concurrency on edits and deletions; grades referenced by rooms, mappings, or rules (including retired rules) cannot be deleted. A one-time audited mapping (`MapGradesAsync`, tracked via `EmGradeMapping` and `EmGradeMappingCompletion`) maps every distinct existing `Room.GradeClassification` value to an active grade, updating `Room.GradeId` while retaining legacy `GradeClassification` text. Once mapping is complete, room creation and updates require an active `GradeId`. `GetMappingStatusAsync` reports completion status, remaining unmapped texts, and completed mappings.
- **Floor plans, drawings, and markers (`EmAreaService`).** Areas (`EmArea`) belong to an optional laboratory section (shared across sections when null). Drawings (`EmAreaDrawing`) are append-only versions storing PNG or JPEG bytes up to 20 MB (PDF drawings are rejected with `EmAnalytics.DrawingPdfUnsupported`), pixel dimensions, SHA-256 hash, uploader, and UTC timestamp. Room and water sampling point markers (`EmMarker`) store normalized coordinates (`0` to `1` inclusive), target exactly one room or water point uniquely per area, and preserve relative positions across drawing replacements. Uploading a new drawing sets `ConfirmMarkers = true` until cleared via `confirm-markers`. Marker edits require section access to both existing and proposed targets. `GetTargetsAsync` projects section-scoped rooms, water points, and active sections with readable names.
- **Floor-plan states and accessibility (`EmStateService`, UI).** Area state uses stored verdicts without re-evaluating limits over the requested laboratory-date range. Precedence is `AdverseTrend` > `Action` > `Alert` > `NeedsReview` > `Overdue` > `Within` > `NoData`: any reading in the period with a persisted `SampleLocationTrendFlag` produces `AdverseTrend`; `ActionLimitExceeded`, `OutOfSpecification`, and `Detected` map to `Action`; `AlertLimitExceeded` maps to `Alert`; `RequiresReview`, `PendingConfirmation`, `Inconclusive`, `LimitsNotConfigured`, `NextStageRequired`, and unset/zero verdicts on entered readings map to `NeedsReview`; overdue or missed monitoring-plan occurrences overlapping the period yield `Overdue`; `WithinLimits`, `Absent`, and `NotDetected` map to `Within`. Prepared locations without an entered reading contribute no verdict. Every marker and room-panel reading renders a status colour token, icon, and short text label (never colour alone), supports keyboard navigation (Tab/Enter to inspect; Arrow / Shift+Arrow for 1% / 5% moves in edit mode), and provides an equivalent keyboard-accessible list view.
- **Trends, seasons, and flora (`EmSeasonService`, `EmTrendService`, `EmFloraService`).** Seasons (`EmSeason`) are section-owned month ranges (`1–12`, supporting year-end wrap such as November–February) with unique names per section and `If-Match` concurrency. Trend aggregations group entered EM room readings by `Room`, `Grade`, or `TestType` over laboratory `Month`, `Quarter`, or `Season` (applying each season only to readings in its owning section); buckets with zero samples return `RecoveryRatePercent = null` (rendered as `"No data"`, never `"0%"`). Flora reports aggregate final, non-voided EM isolate identities by Organism, Genus, or Gram group with isolate and sample links and the `"Only identified plates appear."` disclosure. CSV exports enforce row limits (`CsvExport.MaxRows`) and record `DataExportAudit` entries.
- **Versioned adverse-trend rules (`EmTrendRuleService`, `EmTrendRuleEvaluator`).** Five rule types are offered (`ConsecutiveAlert`, `CountInWindow` by sample count or days, `RecoveryRate`, `RepeatOrganism`, and `ControlChart` with optional settings overrides); none are active and no numbers are pre-filled by default. Rule type, section, grade, optional room, and optional test type are fixed at creation. Edits append an immutable `EmTrendRuleVersion` with a future `EffectiveFrom` date and `If-Match`, so earlier results are never re-judged under newer parameters; retirement preserves history. Each version evaluates stored verdicts using the version effective on each laboratory sampled date; `RecoveryRate` evaluates each room and test type over closed months or quarters fully covered by one version, and `RepeatOrganism` without a test-type filter combines matching readings across test types within the room and section.
- **Worker decoupling, firing effects, and superseded flag (`EmTrendWorker`, `EmTrendExecution`).** Final section approval writes an `EmTrendEvaluationRequest` row in the same transaction (`IFinalDecisionHook`) rather than running trend evaluation inline, ensuring trend failures never slow or roll back sample approvals. `EmTrendWorker` processes queued requests every 5 minutes (retrying up to 5 times before alerting the Section Head and halting retries for that request) and runs window and rate rules nightly. Firings are serialized and deduplicated by `(RuleVersionId, RoomId, PatternKey)` (hash of sorted reading IDs), atomically creating `EmTrendFiring`, append-only `SampleLocationTrendFlag` rows (growth readings only for `RecoveryRate`), durable post-commit notifications to the Section Head and QA, and opening or joining an `Excursion` review (`OpenExcursionForReadingsAsync`, `sourceRef = "trend:{ruleVersionId}:{roomId}"`). Flags remain visible across subsequent result corrections and feed E4 identification requirements and `AdverseTrend` floor-plan precedence. The legacy `RoomMonitoring.IsOutOfTrend` column is unused dead schema left untouched for compatibility and is superseded by `SampleLocationTrendFlag`.

## 20. Plate and evidence photos

**Files:** `Domain/Entities/EvidencePhotos/*`, `Application/Services/EvidencePhotos/*`, `Infrastructure/Imaging/PhotoDerivatives.cs`, `API/Controllers/EvidencePhotosController.cs`, `Application/Services/SampleSummaryService.cs`, `Infrastructure/Pdf/ReportPdfRenderer.cs`, `frontend/src/components/photos/*`, `frontend/src/services/photoQueue.ts`. Specification: `FS-PHO-001` to `FS-PHO-006`.

- **Single-target binding and pre-save pending keys (`EvidencePhotoService`, `PhotoRequirementService`).** Each `EvidencePhoto` row binds to exactly one parent target (`CountReading`, `StepResult`, `Location`, `MediaChallenge`, or a temporary pre-save `Pending` key scoped to `(TestOrderId, StepName, SampleLocationId?, PlateKey?)`) and retains coherent `TestOrderId`/`MediaEvaluationId` context. Original bytes are persisted unchanged at `evidence-photos/{yyyy}/{guid}/{sha256}{ext}` with server-computed SHA-256, byte size, normalized content type, uploader ID, UTC receipt time from `TimeProvider`, optional caption (<= 200 chars), and optional device-reported capture text (<= 100 chars). Only `.jpg`, `.jpeg`, `.png`, and `.webp` matching declared MIME type, magic bytes, image dimensions/pixel caps, and `EvidencePhotos:MaxFileSizeBytes` (default 25 MB) are accepted; SkiaSharp generates upright display (`<= 1600 px`) and thumbnail (`<= 320 px`) JPEG derivatives honoring EXIF orientation without modifying the original bytes, and `IPhotoDerivatives.ToPng` renders oriented PNG bytes for Sample Report PDF embedding. Once the matching reading, step result, or location reading is recorded, a pre-save `Pending` upload is refused (`EvidencePhoto.PendingTargetAlreadyRecorded`) and must be added again directly to the saved reading with an added-later reason. Duplicate `(Sha256, target)` uploads return the existing non-voided photo idempotently.
- **Database append-only protection, voiding, and downloads.** PostgreSQL triggers (`trg_evidencephotos_immutable` and `trg_evidencephotos_no_truncate`) block `DELETE`, `TRUNCATE`, and arbitrary `UPDATE`, permitting only one-time pending-to-reading binding and one-time voiding (`VoidedAtUtc`, `VoidedByUserId`, `VoidReason`). Voiding requires a 10–1,000 character reason, writes an `AuditLogs` entry, leaves the voided record visible in listings with attribution, excludes voided photos from active photo counts and requirement satisfaction, and clears uniqueness so corrected photos can be uploaded. Downloading the original file verifies its stored SHA-256 hash before streaming and writes an `EvidencePhotoOriginalDownloaded` audit entry (`IAuditEventService`).
- **Permissions, section scope, competency, added-later, and lock rules.** Photo upload and void actions require `TestWorkflowExecute`, section write scope (`IUserSectionScopeService`), and D4 analyst competency (`ICompetencyGuard` on test-order targets). Uploading after a reading is recorded (`CountReading`, non-pending `StepResult` or submitted confirmatory step, entered/confirmed `SampleLocation`, or `MediaChallenge` with `ReadAt`) requires a 10–1,000 character `addedLaterReason` and flags the photo `AddedLater = true`. Uploads and voids are refused once the owning sample section is approved/closed, the test order/sample is in a terminal state, or the `MediaEvaluation` is `Completed`.
- **Configuration-driven requirements and historical snapshots (`TestWorkflowStep`, `MediaEvaluationPhotoSetting`).** Section Heads (`MasterData.Manage`) configure `PhotoRequired` per workflow step on supported reading step types (`PlateCount`, `SelectivePlating`, `ConfirmatoryPlating`, `BiochemicalTest`; refused on `BrothEnrichment` and `SelectiveBroth` with `EvidencePhoto.StepTypeNotSupported`) and per `(SectionId, EvaluationType)` for `GrowthPromotion`, `IndicationInhibition`, and `EnrichmentCharacteristics`. When `PhotoRequired` is active, all count, batch, water, location, pathogen confirmation, pathogen session, and media evaluation recorders atomically bind matching pending photos, refuse missing non-voided photos with `EvidencePhoto.Required`, and snapshot `PhotoRequiredAtReading` onto the saved reading so subsequent master-data changes never alter historical requirements or evaluation context (Rule 3.1).
- **Sample listing, Sample Report PDF appendix, and Certificate of Analysis exclusion (`SampleSummaryService`, `ReportPdfRenderer`).** `EvidencePhotoService.ListForSampleAsync` enforces readable section scope (`UserSectionScopeService.EnsureSampleAccessAsync`) and returns all sample photos across readable sections in chronological order. Sample Report PDF export supports `includePhotos` (default `false`); when enabled, `SampleSummaryService.GenerateSummaryPdfAsync` appends an `Evidence Photos Appendix` with oriented non-voided photos and wrapped multi-line captions with continuation lines as needed, excluding voided photos. The upload time in each caption follows FS-RPT-006: laboratory time and UTC offset at upload, with `+00:00` when no laboratory zone is configured. `CertificateOfAnalysisBuilder` and `/api/certificates/...` never embed evidence photos.
- **Offline bench queue semantics (`draftStore.photoQueue`, `photoQueue.ts`).** When an upload fails due to a network/connectivity error, the browser stores the blob and metadata in IndexedDB (`photoQueue`) scoped to the signed-in user and renders it in `PhotoStrip` with its file name, `"Not yet recorded"` (or `"Upload failed: ..."` on server refusal such as post-approval or `EvidencePhoto.PendingTargetAlreadyRecorded`), and Retry/Discard controls. Queued items are client-side drafts only—never laboratory records, never audited, and never counted toward server `EvidencePhoto.Required` enforcement until uploaded and confirmed by the server.

## 21. Self-service reports *(Draft — pending approval)*

**Files:** `Application/Services/Reports/*`, `Application/Services/Reports/Datasets/*`, `Application/Services/Reports/ScheduleProcessor*`, `API/Controllers/ReportsBuilderController.cs`, `API/Controllers/SavedReportsController.cs`, `API/Controllers/ReportSchedulesController.cs`, `API/Controllers/ReportSnapshotsController.cs`, `API/BackgroundServices/ReportScheduleWorker.cs`, `API/BackgroundServices/ScheduledReportSnapshotRetentionWorker.cs`, `frontend/src/modules/reports/builder/*`. Specification: `FS-RPT-012` to `FS-RPT-028`. Requirements: `URS-RPT-013` to `URS-RPT-026`. Author: AI agent (Claude Haiku), draft from code.

- **Datasets and scope (`ResultsDataset`, `MediaDataset`, `EquipmentDataset`, `StockDataset`, `QualityRecordsDataset`, `SamplesTurnaroundDataset`).** Each dataset is a fixed list of fields. Readable laboratory scope, and each source module's own read rules (including `Oos.View`, `Quality.View` and analyst ownership), are applied inside the SQL query before any filter, grouping or aggregate. Another laboratory's rows never enter a report, a preview, an export or a snapshot. Default queries exclude history states (invalidated, superseded and voided results; rejected, quality-failed and destroyed media lots; retired equipment; rejected stock lots; cancelled quality records; voided and superseded sample rows). With history included, each row carries its history state.
- **Specification validation and unit rules (`ReportSpecValidator`, `ReportQueryCompiler`).** The server validates field keys, operator compatibility, typed values, at most two grouping levels, spec size limits and chart axes before any query is built. An aggregate other than Count over a unit-bearing measurement requires grouping by both the test and the unit (`Reports.MixedUnits`). Date-only filters are whole laboratory-local days converted to UTC across daylight-saving changes. Typed expression trees and database parameters are used; no free SQL is accepted.
- **Preview and export (`ReportRunner`, `ReportExportService`).** A preview returns at most 100 rows or groups. Exports run on the server in CSV, Excel or PDF, count rows first, and refuse runs above `Reports:MaxExportRows` (default 50,000) with `Reports.RowLimit` rather than truncating. A successful export is recorded (caller, time, spec, row count, `Report:{format}`) before the file is released; refused or failed runs write no export record.
- **Permissions and sharing (`SavedReportService`, `PermissionConstants`).** `Reports.Build` is needed to build, save, schedule for self and preview; builder export also needs `Data.Export`. `Reports.Share` is needed to share and to schedule for other users or laboratories. Sharing with specific laboratories requires each laboratory to be readable by the sharer; sharing with everyone requires access to view all laboratories. The owner can always remove a share. A shared report runs with the reader's own access, never the owner's.
- **Saved reports and concurrency (`SavedReportService`, `ReportSpecSanitizer`).** Names are 1 to 200 characters and unique per owner. Only the owner can update or delete (`Reports.OwnerOnly`); other visible users receive a 404 for reports they cannot see. Updates and deletes use the row version. Fields removed from a dataset are stripped and listed, and the report still runs. An unreadable definition is returned flagged and cannot be previewed or exported. Saved report and share changes are captured automatically in the audit trail.
- **Schedules and recipients (`ReportScheduleService`, `ReportScheduleCalendar`).** Daily, weekly (weekday required) and monthly (day 1 to 28) schedules run at a laboratory-local time. A time inside a daylight-saving gap runs at the first valid instant after the gap; a time inside an overlap runs once, at its first occurrence. Recipients must be active users and active laboratories readable by the owner. Deleting a saved report deletes its schedules and recipients in the same transaction; each deletion is audited.
- **Scheduled runs and pre-run checks (`ReportScheduleProcessor`, `ReportScheduleWorker`).** Before each due run the owner must be active and hold the permissions the schedule needs, and recipient laboratories must still be readable by the owner. If a check fails, the schedule is paused at once without a run and without advancing its times or its failure count. A run executes as the owner with the row limit applied, and stores one compressed, ungrouped snapshot with a row hash. Missed runs after downtime catch up once. Notices are link-only: the report name, the run time in laboratory time and the snapshot link. Three consecutive failures pause the schedule and notify the owner.
- **Display precision.** The Reported value column is text and always shows the result exactly as recorded. The numeric value, detection limit and calculated columns (sum, average, minimum, maximum) are numbers: on screen trailing zeros may be dropped (1.20 shows as 1.2), while CSV, Excel and PDF exports keep the exact stored values.
- **Snapshot access and retention (`ReportSnapshotService`, `ReportSnapshotPayload`, `ScheduledReportSnapshotRetentionService`).** Opening a snapshot requires only an active signed-in user who is the owner, a copied recipient, or a current member of a copied recipient laboratory (anyone else receives a 404). Rows the reader may not see now are removed before grouping, using the stored laboratory and the reader's current gates; the quality dataset also re-checks the reader's current access per record. Snapshots are kept for `Reports:SnapshotRetentionDays` (default 90) from the run time, also after the saved report is deleted. Snapshot payloads are excluded from automatic audit capture; each run writes a summary entry with the row hash, and each retention deletion writes a summary entry.

## 22. Review by exception *(Draft — pending approval)*

**Files:** `Application/Services/ReviewExceptions/*`, `Application/Services/SampleReviewService.cs`, `Application/Services/DashboardService.cs`, `API/Controllers/SampleReviewController.cs`, `API/Controllers/ReviewSettingsController.cs`, `frontend/src/modules/testingWorkspace/review/*`, `frontend/src/modules/dashboard/components/ReviewSettingsCard.tsx`. Specification: `FS-REV-012` to `FS-REV-016`. Requirements: `URS-REV-014` to `URS-REV-018`. Author: AI agent (Claude Haiku), draft from code.

- **Exception kinds and groups (`ReviewExceptionService`).** Values: earlier entry replaced, change with a reason, manual value on an instrument field. Incubation: read outside the window, minimum duration overridden. Materials and equipment: expired when used, near expiry when used, calibration overdue when used. Results and history: alert, action, out of specification, detected, no specification, returned to analyst, competency override, photo added later. Any group: could not be checked. A superseded order contributes only its return history. A source that fails makes the whole list fail; no partial list is shown.
- **Stable keys.** The key is the SHA-256 of the kind, the test order and the sorted facts. A changed fact gives a new exception, which needs its own mark.
- **Time of use and lab calendar date (CONF-250).** Expiry and calibration are judged with the date in force at the recorded time of use, not the current date. A medium lot, lot or solution is past its date only when the lab-local date of use is after the date part of its expiry date. An instrument is overdue only when the lab-local date of use is after the date part of its calibration due date. The expiry or due day is usable for the whole lab day. Near expiry is counted in whole days, with the expiry day included, against the section setting (1 to 365 days, or off). It never applies to equipment.
- **Marks ("Seen" ticks).** One active mark per reviewer and key. Only a user who could complete the review of the section may mark or unmark, and a user who performed a test of that section cannot. Unmarking keeps the row and its time. The comment is optional, up to 1000 characters. Marking creates no exception.
- **Before-signing check.** Completion is refused while any current exception has no active mark from the reviewer completing the review. The check runs after the review checks (section scope, Ready steps, segregation of duties) and before the password is checked. A refusal writes nothing. An exception that appears after the marks refuses the signature, and the new item is shown.
- **Signed list.** Every completed review stores, with its review signature, a list header (sample, section, reviewer, exception count, list hash, time) even when there are no exceptions, and one record per exception (key, group, kind, test order, summary, details, evidence reference, comment, mark time and mark ID). Both tables are append-only.
- **Queue counts and paging (`DashboardService`).** The reviewer queue shows each row's exception count and its groups. Counts are computed only for the rows of the page. The default page size is 25 and the maximum is 100. The Section Head review queue uses the same computation for its first ten rows.
- **Near-expiry setting and permission.** `Review.Configure` is held by the Section Head role and by no other built-in role, and a QA role cannot hold it. The card lists configurable sections in name order. Holders of both `Review.Configure` and `Sections.ConfigureAll` see every section. The value is saved with its version (`If-Match`; a stale version is a conflict) and audited with its old and new values. The System Administrator does not hold the permission.
- Evidence links open the specific material lot, media lot report, solution preparation or OOS investigation. Photo evidence opens the image. Other references show the record type and ID.

## 23. Report display times (FS-RPT-003, FS-MED-005)

The results, media/GPT and reference-strain CSV exports display date-times in the laboratory time zone with the UTC offset in effect at the instant. Date-only columns keep their recorded dates. The cryovial source on a media/GPT report shows the thaw time in the laboratory time zone with its UTC offset.

## 24. Signature requests: the second person signs on their own screen (user decision 2026-12-26)

- **No two signatures in one window (`SignatureRequestService`).** A change that needs a second person is stored as a request and is not applied until a different, eligible person signs it in their own session. Refusal and withdrawal need a reason and no password. A request whose record changed is outdated and applies nothing.
- **Six cases.** SAP-linked sample after its final decision: void, customer change, added laboratory and replacement of a final identity (also once the section review is signed); second signer QA (`Erp.ApproveCorrection`, not an original approver of the sample). Always: monitoring window or target-date change, and closing deviations; second signer another holder of `MonitoringPlan.Approve`. Other samples are changed at once as before.
- **What each side signs.** The requester signs a request statement at submission (none for a customer change). The second person signs the statement of the change. Both signatures are bound to the request. The change is recorded as made by the requester at the time of the second signature.
- **SAP messages.** Undelivered ERP messages of the sample are held at submission and nothing of that sample is picked up while a request waits. They are restored on refusal, withdrawal or outdating, except messages already being sent, which stay held for QA to verify in SAP. A held message cannot be released while a request waits.
- **Tables.** `SignatureRequests` (kind, status `Waiting`, `Signed`, `Refused`, `Withdrawn` or `Outdated`, record, version, proposed change, reason, required permission, requester, decider, both signatures, delivery warning); `SignatureRequestTargets` (every record a request covers, with its version; a batch closure lists each deviation); `SignatureRequestOutboxHolds` (each held ERP message and its earlier state). Unique indexes allow one waiting request of a kind per record, and one waiting request per listed target. Database triggers refuse deletion and truncation and allow only the workflow's one-time updates.
