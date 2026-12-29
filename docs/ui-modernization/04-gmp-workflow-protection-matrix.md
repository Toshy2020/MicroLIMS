# 04 — GMP workflow protection matrix

**Audit date:** 2026-12-09 · **Code baseline:** `origin/main` `030ffa7a` · **Purpose:** list every regulated UI operation and the controls that protect it today, so the redesign can prove that **no control is lost, weakened or moved out of the server's hands**.

Paths: frontend relative to `frontend/src/`; `BE:` = `backend/MicroLIMS.Application/Services/`; `API:` = `backend/MicroLIMS.API/Controllers/`.

**Rule for the redesign:** a screen may change layout, but each row below must keep every control marked "Yes", must keep calling the same endpoint with the same payload and headers, and its regression tests (see `08-regression-test-strategy.md` §3) must stay green. Gaps marked ⚠ are *existing* behaviour — the redesign must not make them worse, and fixing them is a separate, approved change (section 4).

Key: **Sig** e-signature with meaning shown · **Rsn** reason · **CC** change-control number · **Conc** concurrency guard (`If-Match` row version and/or live `RecordChangedBanner`) · **SoD** server-side segregation-of-duties check · **Gate** `useActionAvailability` + `GatedAction` · **Aud** audit/signed history visible in the UI.

---

## 1. Matrix

### 1.1 Sample receiving and assignment

| # | Screen | Operation | Endpoint | Sig | Rsn | Conc | SoD / scope (server) | Gate | Aud |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `receiving/dialogs/NewSampleDialog.tsx` | Register / receive sample(s) | `POST /samples/receive-batch`, `/samples`, water/EM/after-cleaning variants | — | — | — | own-lab scope `API:SampleController.cs:89-107` | — | Yes |
| 2 | `receiving/dialogs/EditSampleDetailsDialog.tsx` | Correct sample record | `PUT /samples/{id}/correct` | Yes | Required | `If-Match` | `SamplesCorrect` + `EnsureSampleAccess`; password re-checked `BE:SampleCorrectionService.cs:292` | permission only | Yes |
| 3 | `receiving/dialogs/VoidSampleConfirmationDialog.tsx` | Void sample | `POST /samples/{id}/void` | Yes | Required | ⚠ none | `SamplesCorrect` + scope; **QA second signature** when ERP-linked (`Erp.CorrectionApprovalRequired` → `modules/erp/QaApprovalDialog.tsx`) | `GatedMenuItem sample.void` | Yes |
| 4 | `receiving/dialogs/AddLaboratoryDialog.tsx` | Add laboratory | `POST /samples/{id}/laboratories` | Yes | Required | ⚠ none | `SamplesReceive`; QA second-signature retry | permission/status only | Yes |
| 5 | `receiving/dialogs/ChangeCustomerDialog.tsx` | Change customer | public-API service | QA (conditional) | Required | version sent | — | — | Yes |
| 6 | `receiving/dialogs/AssignAnalystDialog.tsx` | Assign analyst per test | `PUT /samples/{id}/test-assignments` | ⚠ — | optional | — | `SamplesAssignAnalyst`; refused once a result exists; competency override listed | `GatedMenuItem sample.assign` | Yes |
| 7 | `receiving/dialogs/BulkAssignDialog.tsx` | Bulk assign | `POST /samples/bulk-assign` | ⚠ — | optional | — | `SamplesAssignAnalyst` (scope check to confirm in service) | — | Yes |
| 8 | `receiving/dialogs/SelectRetestTestsDialog.tsx` | Periodic retest test selection | `POST /samples/{id}/test-selection` | Yes | comment | — | `SamplesCorrect` | role check in UI | Yes |
| 9 | `receiving/dialogs/SampleDocumentsDialog.tsx` | Void supplier CoA document | `POST /sample-documents/{id}/void` | ⚠ — | Yes | — | — | — | — |

### 1.2 Preparation, incubation and result entry

| # | Screen | Operation | Endpoint | Sig | Rsn | Conc | SoD / scope | Gate | Aud |
|---|---|---|---|---|---|---|---|---|---|
| 10 | `testPreparation/ConfirmPreparationForm.tsx`, `TestPreparationForm.tsx` | Confirm / manual preparation | `POST /sample-preparation[/confirm]` | Yes | — | — | `SamplesPrepare` + `EnsureSampleAccess` | — | — |
| 11 | `testPreparation/GroupedPreparationRow.tsx` | Grouped preparation | `POST /sample-preparation/batch-confirm` | Yes (one password, one signature per sample) | — | — | per-sample scope | — | — |
| 12 | `testingWorkspace/components/AssignedTestCard.tsx` | Select media/incubator, start incubation | `POST /test-workflow/{id}/select-media`, `/start-stage-2-incubation` | — | — | live banner | `TestWorkflowExecute` + `EnsureTestOrderAccess`; media GPT/expiry and equipment checks server-side | — | via audit |
| 13 | `testingWorkspace/TestWorkflowDialog.tsx` | Count readings → server-calculated result | `POST …/record-result` (+ `/preview-count-result`) | ⚠ — | dilution override note required | live banner, own-save echo suppressed | scope | — | Yes |
| 14 | `testingWorkspace/QualitativePanel.tsx` | Qualitative result (no pre-selected answer — user decision 2026-11-17) | `…/record-qualitative-result` | Yes | comment | — | `TestWorkflowExecute` | — | Yes |
| 15 | Measurement, Gravimetric, UV, Titration, Dissolution, Disintegration, Weight-variation panels | Physicochemical results | `record-*-result` / `-stage` | Yes (per panel) | comment | — | `API:TestWorkflowController.cs:207-438`; titration deducts stock after signing | — | Yes |
| 16 | `testingWorkspace/OutsourcedPanel.tsx` | Outsource / record outsourced result | `/outsource`, `/record-outsourced-result` | Yes | Required | — | `TestsOutsource`; scope in service | — | Yes |
| 17 | Location / Water / Pathogen grid dialogs | Batch results across locations | `/batch-results`, `/water-batch-readings`, `/batch-pathogen-results` | ⚠ — | — | — | scope | — | Yes |
| 18 | `testingWorkspace/pathogenSteps/*` | Broth, plating, confirmatory, biochemical steps; analyst decision | `submit-*`, `/biochemical-decision`, `/analyst-decision` | — | detection reason | — | step order enforced server-side; `TestWorkflowBiochemicalDecision` | — | Yes |
| 19 | `TestWorkflowDialog.tsx` | Override minimum incubation | `…/override-minimum-duration` | ⚠ — | ⚠ — | — | `TestWorkflowSupervise` | — | Yes |
| 20 | `myWork/components/MyWorkRow.tsx` | Take / release a test | `POST /testorders/{id}/release` | — | — | live | — | `test.take`, `test.release` | — |

### 1.3 Review, approval and release of samples

| # | Screen | Operation | Endpoint | Sig | Rsn | Conc | SoD (server) | Gate | Aud |
|---|---|---|---|---|---|---|---|---|---|
| 21 | `sampleSummary/TestResultsSection.tsx`, `ReturnToAnalystDialog.tsx` | Return test to analyst | `POST /samples/{id}/review/return-test` | ⚠ — | ⚠ optional | — | tester cannot return own work (`BE:SampleReviewService.cs:489`) | `review.return` | Yes |
| 22 | `SampleSummaryDialog.tsx`, `ApprovalSignaturesCard.tsx` | Complete technical review | `POST /samples/{id}/review/complete` | Yes | comment | `If-Match` only with retention qty; live banner | reviewer ≠ performer, ≠ override-granter (`BE:SampleReviewService.cs:276-282`) | `review.complete` | Yes |
| 23 | same | Approve / reject / retest / new-sample request | `POST /samples/{id}/approval/decide` | Yes (decision label as meaning) | ⚠ comment optional, even on reject | ⚠ banner only | approver ≠ reviewer/performer/override-granter (`BE:SampleApprovalService.cs:85-100`); blocked while OOS open | `approval.*` | Yes |
| 24 | `testingWorkspace/dialogs/CloseTestingDialog.tsx` | Close a lab's testing after another lab's rejection | `…/approval/sections/{id}/close` | Yes | Required | — | `SamplesApprove` | in-dialog | Yes |
| 25 | `SampleCoaPage.tsx`, `SampleReportPage.tsx` | CoA / report / PDF | `GET /samples/{id}/summary(/pdf/word)` | prints signatures | — | — | `EnsureSampleAccess(Read)` | — | signature blocks |

### 1.4 Instruments, OOS and quality

| # | Screen | Operation | Endpoint | Sig | Rsn | Conc | SoD | Gate | Aud |
|---|---|---|---|---|---|---|---|---|---|
| 26 | `hplcWorkspace/sst/SystemSuitabilityPanel.tsx` | HPLC SST confirm (deducts stock) | `…/runs/{id}/sst/confirm` | Yes | — | ⚠ none (DTO has version) | `HplcOperate` | — | — |
| 27 | `hplcWorkspace/.../SendForReviewDialog.tsx`, ICP twin | Submit run for review | `…/samples/{id}/submit` | Yes | — | — | `HplcOperate` | — | — |
| 28 | `icpWorkspace/calibration/*`, `IcpEligibleSampleDialog.tsx` | ICP calibration, eligible samples | `PUT …/calibration` | Yes | — | — | — | — | — |
| 29 | HPLC / ICP | Abandon run, remove sample | `/abandon`, `/samples/{id}/remove` | ⚠ — | Yes | — | — | — | — |
| 30 | `oosTracking/components/PhaseOneSection.tsx`, `RetestPlanSection.tsx`, `ConclusionSection.tsx` | OOS phase I, retest plan, conclusion/invalidation, excursion close | `/phase-one/sign`, `/retest-plans/{id}/sign`, `/conclude`, `/excursion/close` | Yes | Yes | **`If-Match` mandatory** (`API:OosInvestigationsController.cs:231`) | signer ≠ tester | — | SignedTimeline |
| 31 | `ConclusionSection.tsx` | Reopen OOS | `/reopen` | Yes | Required | `If-Match` | `OosManage` | — | Yes |
| 32 | OOS | Deviation request | `/deviation-requests` | — | Yes | `If-Match` | `OosRequestDeviation` | — | Yes |
| 33 | `quality/steps/stepKit.tsx` | Deviation / CAPA / change control / complaint steps | `qualityService.ts:608-730` | Yes | Required on destructive steps | `If-Match` on every mutation | raiser/owner rules (`BE:Quality/QualityRecordCore.cs:273`) | — | SignedTimeline |

### 1.5 Media, strains, materials, equipment, solutions, standards

| # | Screen | Operation | Endpoint | Sig | Rsn | Conc | SoD | Gate | Aud |
|---|---|---|---|---|---|---|---|---|---|
| 34 | `laboratoryConfiguration/media/*`, `SelectedMediaLotWorkspace.tsx` | Media lot release / reject | `POST /media/{id}/release` | Yes | comment | ⚠ none | cannot release own prepared/evaluated lot; evaluation must conform (`BE:MediaReleaseService.cs:61-90`) | release gated; ⚠ reject row action not gated | AuditHistory |
| 35 | `mediaEvaluation/MediaEvaluationPage.tsx` | GPT / sterility challenge result | `/media-evaluations/challenges/{id}/result` | ⚠ — | — | — | `TestWorkflowExecute` | — | — |
| 36 | `media/dialogs/MarkOutOfStockDialog.tsx` | Mark lot out of stock | `/media/{id}/mark-out-of-stock` | ⚠ — | optional | — | `MediaPrepare` | — | via audit |
| 37 | Change media/material/organism code dialogs | Master code changes | `masterDataOptions` | Yes | Required | `If-Match` | — | — | Yes |
| 38 | `cryovials/CryovialsPage.tsx` | Reference strain cryovial approval | `/cryovials/{id}/approve` | Yes | comment | — | — | — | Yes |
| 39 | Items, SpecificationWizard, TestMaster | Item / specification / test master edits | `ItemService`, `SpecificationService`, `masterDataOptions` | selected dialogs | varies; **change control: yes** (`useChangeControlGate`, `X-Change-Control` — the only area using it) | `If-Match` + banner | — | — | ItemWorkspace history |
| 40 | `inventory/materials/components/MaterialReleaseDialog.tsx` (from `MaterialsPage` and `MaterialRecordPage`) | Material release (no decision preselected; certificate state shown, never blocking) | `/materials/{id}/release` | Yes | comment (required on reject) | `EnsureCurrent` | receiver cannot release | — | AuditHistory |
| 41 | `inventory/equipment/components/RecordCalibrationDialog.tsx` (opened from `/inventory/equipment/:equipmentId`) | Record calibration (drives eligibility; the only way the calibration due date changes) | `…/instruments/{id}/calibrations` | Yes | — | — | `EquipmentWorkRecord` | — | Instrument page: Calibration and History tabs (audit trail) |
| 42 | `inventory/equipment/components/ChangeStatusDialog.tsx` (opened from `/inventory/equipment/:equipmentId`) | Equipment status change (back in service, out of service, retire); no choice preselected, an overdue instrument cannot be put back | `POST /inventory/equipment/{id}/status` | Yes (`EquipmentStatusChanged`, server meaning) | Required | `If-Match`, reload on 409 | — | — | Instrument page: History tab (status changes, audit trail) |
| 43 | `AddLogEntryDialog.tsx`, `MaintenanceLogSection.tsx` | Maintenance log add / void | `…/maintenance-log` | Yes | Yes (void) | — | — | — | Yes |
| 44 | `solutionPreparation/PreparationWizardPage.tsx`, `TitrantStandardizationDialog.tsx` | Complete preparation, standardize titrant | `/solution-preparations/{id}/complete` | Yes | — | — | `SolutionsPrepare` | — | — |
| 45 | `ReleasePreparationDialog.tsx` | Solution release / reject | `/release` | Yes | Required on reject | `EnsureCurrent` | preparer cannot release | — | Yes |
| 46 | `workingStandards/qualifications/SignOffDialog.tsx` | Working-standard review / approve / reject / return | `/working-standards/qualifications/{id}/…` | Yes (**bespoke dialog**) | Required on reject/return | — | submitter/reviewer cannot sign | — | Yes |

### 1.6 Document control

| # | Screen | Operation | Endpoint | Sig | Rsn | Conc | SoD | Gate | Aud |
|---|---|---|---|---|---|---|---|---|---|
| 47 | `documentControl/components/ApprovalWorkspaceDialog.tsx` → `ElectronicSignatureDialog.tsx` | Approve / make effective | `/document-control/approvals/{id}/sign` | Yes (**own dialog**) | reject/return note ≥ 10 chars | — | author and technical reviewer cannot approve, even a System Administrator (`BE:DocumentApprovalService.cs:502-503,830-869`) | `document-revision` availability | Yes |
| 48 | `TechnicalReviewDrawer.tsx` | Technical review decision | `/reviews/{id}/decide` | ⚠ — | optional | — | author cannot decide | — | Yes |
| 49 | `DocumentDetailPage.tsx` | Void master / cancel draft revision | `/documents/{id}/void`, `/revisions/{id}/cancel` | ⚠ — | Required ≥ 10 chars | banner | `[Authorize]` + service rules | — | Yes |
| 50 | `MyReadingListPage.tsx` | Read-and-understood acknowledgement | `…/acknowledgements/assignments/{id}/submit` | ⚠ checkbox, no password | optional | — | — | — | Yes |

### 1.7 Users, roles, system, audit

| # | Screen | Operation | Endpoint | Sig | Rsn | Conc | SoD | Gate | Aud |
|---|---|---|---|---|---|---|---|---|---|
| 51 | `users/UsersPage.tsx` | Change user role | `PUT /users/{id}/role` | Yes | Required | — | admin cannot change own role | — | Yes |
| 52 | `users/UsersPage.tsx` | Create, profile, status, unlock, reset password, force change, revoke sessions, MFA reset, e-mail | `UserService.ts` | ⚠ — | Required (`AdminActionReason.Require`) | `If-Match` on profile | `UsersManage` | — | via audit |
| 53 | `roles/RoleDetailPage.tsx`, `CreateRolePage.tsx` | Role permissions, create, delete | `/roles` | Yes | Required | `If-Match` on rename | cannot edit own role's permissions; SoD checks on base role | — | Yes |
| 54 | `admin/SettingsPage.tsx` | System setting change | `PUT /admin/settings/{key}` | security keys only | Required | — | `SystemConfigureSettings` | — | `/history` |
| 55 | `AccessReviewPage.tsx`, `CompanySignInPage.tsx`, `MaintenanceSection.tsx` | Access review sign, SSO mode, maintenance mode | `/admin/access-reviews/{id}/sign` … | Yes | Yes | — | — | — | Yes |
| 56 | `auditReview/AuditTrailReviewDetailPage.tsx` | Audit-trail review sign | `/audit-trail-reviews/{id}/sign` | Yes | — | `If-Match` | signer = review starter | — | Yes |
| 57 | `auditSearch/AuditSearchPage.tsx`, `AuditHistoryDialog.tsx` | View / export audit trail | `/audit/search`, `/audit/export` | — | — | — | `AuditView`; security events need `SystemViewSecurityAudit` | — | — |
| 58 | `pages/SetSigningPassword.tsx` | Set signing password (directory users) | `/auth/signing-password` | — | — | — | rate-limited | forced redirect | — |
| 59 | `authentication/components/ProfileSecuritySection.tsx` | MFA enrol / regenerate / remove | `/auth/mfa/*` | password + TOTP | — | — | — | — | — |
| 60 | Retention disposal, stability, isolate identification, monitoring plan, competency | various | `retentionService`, `stabilityService`, … | Yes | mostly required | `If-Match` (retention, stability, identification) | various | — | Yes |

---

## 2. Shared GMP mechanisms the redesign must keep

| Mechanism | File | Behaviour to preserve |
|---|---|---|
| `SignatureDialog` | `components/SignatureDialog.tsx` | Shows signer full name + role; names the step, the record and the values that are sent; the sign button names the action (W5-3.6, every production caller); English meaning always shown (Arabic aid below); password `type="password"`, no paste block; optional comment / required comment; second signer; directory users sign with the **signing password**; on failure stays open, shows server message, clears password; server re-verifies password and throttles/audits failures (`BE:ElectronicSignatureService.cs:41-90`). |
| Other signature dialogs | `documentControl/components/ElectronicSignatureDialog.tsx`, `workingStandards/qualifications/SignOffDialog.tsx` | Same contract, separate code — **must be inventoried and aligned in the same change** as `SignatureDialog`, or a fix will miss them. |
| `GatedAction` / `GatedMenuItem` + `useActionAvailability` | `components/GatedAction.tsx`, `hooks/useActionAvailability.ts` | `GET /actions/{kind}/{id}`; refused action stays focusable with `aria-disabled` and shows the server's translated reason; while loading or on failure the button works and the server decides. |
| Held ERP message release | `modules/erp/QaApprovalDialog.tsx` (built on `SignatureDialog`) | QA signs for themselves with a reason (1000 characters at most); password cleared as soon as it is sent; asks before dropping a typed password or reason. A second person's signature (Void, Add laboratory, Change customer) is a signature request signed on that person's own screen. |
| Change control | `hooks/useChangeControlGate.tsx`, `apiClient.withChangeControl` | Prompt up front if the section requires it, or after server refusal; retry the same save with `X-Change-Control`. |
| Concurrency | `apiClient.ifMatch` / `withChangeReason`, `RecordVersionMiddleware`, `RecordChangedBanner`, `useRecordChanged`, `useReloadedRecord` | Send the loaded version; on 409 never overwrite; banner asks before reloading a dirty form; own-save echo suppressed 5 s. Note: a missing `If-Match` means **no** version check (`BE:Helpers/RecordVersion.cs:15`) — the PostgreSQL `xmin` token still stops two saves racing. |
| `SignedTimeline` | `components/SignedTimeline.tsx` | Prints server-built meaning, name, role and `signedAtUtcText`. |
| `AuditHistoryDialog` | `components/AuditHistoryDialog.tsx` | Load failure shows an error, never "no entries". |
| Forced security redirects | `layouts/MainLayout.tsx:49,340-349,485-495` | Change password, signing password, MFA enrolment, idle timeout. |
| Print pages | `SampleCoaPage`, `SampleReportPage`, media/cryovial reports | English/LTR, `PinnedLightTheme`, signature blocks. |

---

## 3. Signature manifestation (21 CFR 11.50)

| Surface | Name | Meaning | Time + zone |
|---|---|---|---|
| `ApprovalSignaturesCard.tsx:245-262`, `SampleCoaPage.tsx:143-158` (screen) | Yes | Yes | Yes (`formatDateTimeWithTimeZone`, `utils/formatDate.ts:60`) |
| `SampleReportPage.tsx:383-391` (screen/print) | Yes | Yes | Yes |
| `SignedTimeline` (OOS, Quality) | Yes | Yes | Yes (server text) |
| Audit-trail-review / OOS / Quality PDFs | Yes | Yes | Yes — `yyyy-MM-dd HH:mm 'UTC'` |
| **Sample summary and CoA PDF** (`BE:ReportDocumentMapper.cs:30,58`) | Yes | Yes | ⚠ **No zone** — `dd-MMM-yyyy HH:mm` |

---

## 4. Existing gaps found by this audit (not caused by the redesign — need a separate decision)

These are **pre-existing** findings, verified in code on 2026-12-09. The UI modernization must not make them worse. Fixing them changes regulated behaviour or backend output, so each needs your approval as its own change.

| # | Severity | Finding | Evidence | Suggested handling |
|---|---|---|---|---|
| G1 | **High** | CoA / sample summary PDF prints signature times **without a time zone** (§11.50, CLAUDE.md Rule 3.3.5). | `BE:ReportDocumentMapper.cs:30` (`Dt` = `"dd-MMM-yyyy HH:mm"`), used for `SignedAt` at :58 | Backend fix + PDF regression test; separate change. |
| G2 | **High** | The review signature dialog shows a **client-composed meaning sentence** ("By submitting, I confirm I have reviewed all test results for {section}") while the record stores the server's `ReportVocabulary` meaning ("I have reviewed the test data and confirm it is complete and accurate."). The signer sees different words from what is recorded (CLAUDE.md Rule 3.3.5: the frontend must not construct signature content). | `SampleSummaryDialog.tsx:929-932`; `BE:Helpers/ReportVocabulary.cs:13-27` | Show the server's meaning text in the dialog. Check every `meaningStatement` prop for the same pattern. |
| G3 | Medium | Signature password field has **no `autoComplete="current-password"`** (CLAUDE.md §8, SC 3.3.8). | `components/SignatureDialog.tsx:147-158` | Assess local, directory signing and second-signer fields separately before selecting autocomplete behavior. |
| G4 | Medium | Optimistic incubation start with a client-estimated end time (known, CLAUDE.md §6.5). | `testingWorkspace/components/AssignedTestCard.tsx:84-85,148,161,193,408-445` | Fix before that card is redesigned. |
| G5 | Medium | Regulated actions with no signature or optional reason where peers have one: return to analyst; reject/retest decision comment optional; analyst assignment; GPT/sterility result; count result and location grids; override minimum incubation; document technical-review decision, acknowledgement (checkbox only) and void; user deactivate / MFA reset / unlock; non-security settings; mark media out of stock. | rows 6-7, 13, 17, 19, 21, 23, 35-36, 48-50, 52, 54 | Needs a GMP/QA decision per action (some may be intended). Check `documents/` URS/FS first. |
| G6 | Medium | `If-Match` is not required on sample review/approval, media release, HPLC/ICP SST, void, add laboratory — they rely on status guards + live banner. Only OOS mandates it. | rows 3-4, 22-23, 26, 34 | Decide per action; backend change. |
| G7 | Low | Three separate signature dialog implementations. | §2 | Consolidate visually in Phase 2 without changing contracts. |
| G8 | Low | Reject action on a media lot row is not gated while Release is. | `MediaLotRegisterTable.tsx:134` | Add gate (frontend only). |
| G9 | To confirm | Controllers for Add laboratory, test selection and bulk assign have no `EnsureSampleAccess`; check whether the services do. Legacy `PUT /users/{id}/deactivate` injects its own reason. | `API:SampleController.cs:197-209`, `API:UserController.cs:111-117` | Backend review. |
| G10 | Medium | At runtime the **System Administrator sees laboratory Items edit/delete controls** and lab tabs. The seed grants `SystemAdministratorGrants` include `MasterData.Manage` and `Items.Manage` (BE `PermissionConstants.cs:268-279`), so the separation between System Administration and Laboratory Administration (CLAUDE.md Frozen Principle 3) is not visible in the UI and may not hold in data. | `screenshots/admin--048-laboratory-configuration-items-*`; `03` §2 | Check `documents/` URS/FS for the intended admin scope; any grant change is a backend/permission change needing approval. The IA keeps the two groups separate either way. |

**Status update 2026-12-16 (origin/main `3114884f`; see `10-execution-plan.md` §1 and §6):**

| # | Status |
|---|---|
| G1 | **Fixed** (#203). The PDF mapper prints an explicit numeric UTC offset (`ReportDocumentMapper.cs:41,71`). |
| G2 | **Fixed** (#204, #207). Review and decision read the server meaning (`SampleSummaryDialog.tsx:1028,1040`); CONF-251 corrected 56 of the 75 inventoried signature usages (the other 19 already matched). |
| G3 | **Fixed** (#203). `current-password` for the ordinary signer, `off` for independent and second-signer credentials (`SignatureDialog.tsx:153,177`); tests must keep this distinction. |
| G4 | Open. Fix planned as W5-1.7. |
| G5, G6 | Open. Decisions per action (G5 with site QA) and per endpoint (G6). |
| G7 | Visual alignment in W5-2.1b, no contract change. |
| G8 | Open. Verify the server's reject eligibility and refusal before adding a UI gate. |
| G9 | Open. Service-level scope evidence and disposition of the hard-coded deactivate reason. |
| G10 | **Kept by decision** (CONF-040, 2026-12-12). Effective access is verified with separate system and laboratory administrator accounts before admin navigation changes. |
| New | Menu and route guards differ: the Stability dashboard menu item checks only `STABILITY_APPROVE` while its route needs `STABILITY_VIEW` and `STABILITY_APPROVE`; the Document audit menu item has a predicate while `/document-control/audit` has no `PermissionRoute`. Covered by W5-0.1. |

Not verified in this audit: reject-comment enforcement for media release, whether `analyst-decision` is signed, and service-level scope checks behind G9.

---

## 5. Redesign protection checklist (per screen)

Before a redesigned screen is merged, for every matrix row it touches:

0. Split grouped rows (especially 60) into individual actions before claiming coverage. Record the evidence listed in [09](09-ux-review.md).
1. Same endpoint, payload, headers (`If-Match`, `X-Change-Reason`, `X-Change-Control`) and query — compare requests at the HTTP boundary in addition to checking the services diff.
2. `SignatureDialog` (or the module's signature dialog) still opens with the same meaning source, signer name, role, comment rule and second-signer rule.
3. Reason fields keep their required/optional state and minimum length.
4. `GatedAction` still wraps the same action key; a refused action still shows the server reason.
5. `RecordChangedBanner` / `ifMatch` still wired; a 409 still shows "reload".
6. Audit history entry point still reachable from the record.
7. No optimistic state: the UI shows the new status only after the server answers, using server values.
8. Regression tests for the row pass (existing tests plus the characterization tests listed in `08-regression-test-strategy.md`).
