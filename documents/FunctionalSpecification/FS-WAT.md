# FS-WAT Functional Specification

| Field | Value |
|---|---|
| Document number | FS-WAT |
| Title | Water monitoring functional specification |
| Version | 0.5 |
| Status | Draft |
| Author | Claude (AI agent), draft from code |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-11-12 | Claude (AI agent), draft from code | First draft, written from the code as built. |
| 0.2 | 2026-12-30 | AI coding agent | A retest of a water chemistry result is judged against the limit of the first result (FS-WAT-009). |
| 0.3 | 2026-12-30 | AI coding agent | FS-WAT-001: cause of testing and sampled by are checked by the server (FS-RCV-017). |
| 0.4 | 2026-12-30 | AI coding agent | The limit of the first result also applies to the plate counts of a retest (FS-WAT-009). |
| 0.5 | 2026-12-31 | AI coding agent | FS-WAT-003: choice at receipt; negative storage hours are refused at receipt, preparation and correction. |

## Scope and reading notes

- This document covers `WaterController` (route `api/water`), `WaterService` and `WaterWorkflowEngine`: receipt, preparation, the daily report (the single-point calculation was removed, CONF-216). The plate-count recording for water (endpoint `water-batch-readings`) is in `IncubationStepRecorder` and is described in FS-MIC-008 and FS-MIC-006; the entry FS-WAT-005 here only adds what is specific to water.
- Every statement was written from the code files named in each entry. Nothing was run. Pharmacopoeia chapters are pointers only (to be confirmed by QA).
- Sampling points, their test assignments, the alert, action and specification limit texts and the unit are configured by the Section Head (sampling configuration). No limit is in the code.
- No method in this document calls `RecordVersion.EnsureCurrent` (no stale-form version check). `WaterService` is a thin wrapper: it calls the engine and maps the result.
- None of the methods here writes an explicit audit row. Whether the context's automatic audit capture covers the rows they change was not checked in this task.

## Functions

### FS-WAT-001
**Satisfies:** URS-WAT-001, URS-WAT-002
**Function:** Receive a water sample (`POST api/water/receive`). Permission: `Samples.ReceiveOwnLab`. Inputs: water department ID, cause of testing ID, sample quantity, sampled by, control number, optional sampled-at time, optional laboratory section ID. The received-by user is the caller. `WaterWorkflowEngine.ReceiveAsync` refuses when the department does not exist or is inactive. The laboratory section is resolved with `IUserSectionScopeService.ResolveSectionForCreateAsync` (write access) when the scope service is present; otherwise the requested section, or the section with the code `LaboratoryCodes.Microbiology`. When the resolved section is the section whose code is `PhyschemAreas.SectionCode`, the caller must hold the physicochemical area for the Water category, otherwise `UnauthorizedAccessException` ("Water samples are received by the RM & PM area."). The sample is created with status Received and preparation status NeedsPreparation. If the sampling time is after the receipt time, the method refuses; this check is made after the sample object is created and before it is added, so nothing is saved. The engine does not check the sample quantity text or the control number. No test orders are created at receipt (see FS-WAT-003). Before the engine is called, `WaterService` refuses a missing, unknown or inactive cause of testing and a blank sampled by (FS-RCV-017).
**Code:** `backend/MicroLIMS.Application/Workflows/WaterWorkflowEngine.cs` — `ReceiveAsync`
**Verified by:** reading (not run)

### FS-WAT-002
**Satisfies:** URS-WAT-003
**Function:** Reference number for a water sample. The number is made by `ReferenceNumberGenerator.GenerateAsync` (rule in FS-RCV-003, category code for Water). The sample is added and saved with `TrySaveChangesAsync` on the unique index of the reference number. If the first save fails on that index, a new number is generated and the save is tried a second time. If the second save also fails on the index, the method throws a business-rule error stating that nothing was saved and the sample must be received again. The same retry is not present for item-based samples (FS-RCV-003), nor in the EM and After Cleaning receipts unless stated in FS-ENV-001 and FS-ACL-001.
**Code:** `backend/MicroLIMS.Application/Workflows/WaterWorkflowEngine.cs` — `ReceiveAsync`
**Verified by:** reading (not run)
**Conflicts:** CONF-060

### FS-WAT-003
**Satisfies:** URS-WAT-004, URS-WAT-005
**Function:** Prepare a water sample (`POST api/water/prepare`; checklist screen). Permission: `Samples.ReceiveOwnLab`. Inputs: sample ID, sampling point IDs, storage condition, storage time in hours, optional monitoring occurrence IDs. The call is wrapped in a transaction (`UnitOfWork.RunAsync`) only when occurrence IDs are sent; otherwise it is a single `SaveChangesAsync`. Rules in order: the sample must exist; its preparation status must be NeedsPreparation (otherwise "already been prepared"); at least one point must be selected; a storage condition must be present; if the condition is exactly "Refrigerator" a storage time must be present (no check that it is not negative, and any other text is accepted as a condition; the correction method accepts only Refrigerator or RoomTemperature, see FS-RCV-009); every point must exist, be active and belong to the sample's water department. The laboratory is the sample's lab section, or the Microbiology section when empty. The tests allowed are those assigned to the points (`AssignedTestCodes`, configured by the Section Head) whose test definition belongs to that laboratory; for the physicochemical section also only tests whose area includes the area for the Water category. If no test remains the method refuses. Section access is then checked with `EnsureSectionsAccessAsync` for the caller (when the scope service is present). One `TestOrder` is created per distinct allowed test code (Pending, Waiting) and one `SampleLocation` (type water sampling point) per point and test code, linked to the point's sampling configuration for that test when one exists. Each new test order has the preparing user as its assigned analyst; `AnalystAssignmentRules` is not applied to that assignment. Storage condition and time (time is cleared unless Refrigerator) are written to the sample only after all checks pass. If occurrence IDs are sent, `MonitoringLinkService.LinkAsync` is called (FS-MON-004). The preparation status becomes Ready. The controller makes no sample-scope call; the section check is inside the engine. A second call after the first succeeds is refused by the status test. A negative storage time is refused at receipt, preparation and correction; zero is allowed. The points, rooms or parts may also be chosen while the sample is received (FS-RCV-020); Prepare is then already done.
**Code:** `backend/MicroLIMS.Application/Workflows/WaterWorkflowEngine.cs` — `PrepareAsync`, `PrepareCoreAsync`
**Verified by:** reading (not run)
**Conflicts:** CONF-061, CONF-066

### FS-WAT-004
**Satisfies:** URS-WAT-006
**Function:** Limit comparison used for water counts. The comparison is `WaterWorkflowEngine.Compare`, which calls `SpecLimitParser.Compare` (rule in FS-MIC-006): specification is tested first, then action, then alert, and the first one exceeded is returned; when no limit text gives a limit the status is LimitsNotConfigured. The interface comment in the same file describes the order as Alert, Action, Specification "in ascending order of severity"; the code tests Specification first. Another method with the same body exists in `IncubationStepRecorder.Compare`.
**Code:** `backend/MicroLIMS.Application/Workflows/WaterWorkflowEngine.cs` — `Compare`
**Verified by:** reading (not run)
**Conflicts:** CONF-006, CONF-064

### FS-WAT-005
**Satisfies:** URS-WAT-006
**Function:** Water batch readings, specific points only (the full rule is FS-MIC-008). Endpoint `POST api/testworkflow/{id}/water-batch-readings`, recorded by `IncubationStepRecorder.RecordWaterBatchReadingsCoreAsync` in one transaction. For each sampling-point location the readings are averaged directly; there is no dilution factor and no TNTC handling. The limits are taken from the location's own sampling configuration (alert, action and specification texts) and compared as in FS-WAT-004. The reported result is the average rounded to a whole number with `MidpointRounding.AwayFromZero`; the full-precision average is stored in the location's calculated result and CFU result. There is no "<" rule for a low count (CONF-011). The unit is the configured unit or, if none, "CFU/mL" for a water sampling point location. The three limit texts are copied onto the location at entry. Permission and section scope are those of FS-MIC-001. The order, the minimum incubation hours and the closing of the window are as in FS-MIC-008.
**Code:** `backend/MicroLIMS.Application/Workflows/TestWorkflow/IncubationStepRecorder.cs` — `RecordWaterBatchReadingsCoreAsync`, `DeriveBatchLocationUnit`
**Calculations:** CALC-006
**Verified by:** reading (not run)
**Conflicts:** CONF-010, CONF-011

### FS-WAT-007
**Satisfies:** URS-WAT-008
**Function:** Daily water report (`GET api/water/daily-report?date=`). Permission: logged-in user only. The read scope of the user (`GetReadableSectionIdsAsync`; null means all sections) limits the test orders. The engine selects all `Result` rows whose entered date (date part of `EnteredAt`, as stored) equals the requested date and whose test order belongs to a Water sample, loads them into memory (no paging) and, for each, reads the average and the status back out of the text field `InterpretedValue` by splitting on brackets; a value that is not a number becomes 0 and a missing status becomes "Unknown". The "exceeded limit" field is always empty. The result rows written by the batch method (FS-WAT-005) have the text "n locations: ... (worst: status)" in that field, so for them the parsed average is 0 and the status text is "worst: status". The date is compared without conversion to the laboratory time zone.
**Code:** `backend/MicroLIMS.Application/Workflows/WaterWorkflowEngine.cs` — `GetDailyAggregateAsync`, `ParseAggregateResult`
**Verified by:** reading (not run)
**Conflicts:** CONF-065

### FS-WAT-009
**Satisfies:** URS-WAT-009
**Function:** Result of a water sampling point and the limit it is judged against (`LocationResultRecorder` for physicochemical results entered per location, `IncubationStepRecorder` for plate counts). Each location is judged against its configured limit and the judged text is recorded on it. A retest of a failed location is judged against the limit of the first result: the complete limit (type, lower, upper, inclusive ends, expected text, unit) is kept on each location when its result is recorded, a retest location knows the location it retests, and a retest of a retest goes back to the first result. If no earlier location in the chain has a result, or the first result was recorded before limits were kept, the limit in force at entry counts. For a plate count the alert, action and specification texts and the unit are those recorded on the first result. The same applies to a quantitative value entered in the water result matrix. The result window gets the limit that will be used from the server, shows "Limit of the first result" on a retest, and offers the "No peaks" choices according to that limit. Judging itself, approved results and printed reports are unchanged.
**Code:** `backend/MicroLIMS.Application/Helpers/FirstResultLimits.cs` — `ForLocationsAsync`; `backend/MicroLIMS.Application/Workflows/TestWorkflow/IncubationStepRecorder.cs`; `backend/MicroLIMS.Application/Services/PathogenSessionService.cs`; `backend/MicroLIMS.Application/Workflows/TestWorkflow/LocationResultRecorder.cs`; `backend/MicroLIMS.Application/Services/RetestSampleFactory.cs` — `CloneFailedLocationsAsync`; `backend/MicroLIMS.Application/Services/CurrentStepViewService.cs`
**Verified by:** `RetestLimitPostgresTests` and `RetestLimitKindsPostgresTests` (run 2026-12-30), the screen by `LocationResultsPanel.firstLimit.test.tsx` (run 2026-12-30)
