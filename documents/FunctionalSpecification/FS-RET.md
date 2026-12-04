# FS-RET Functional Specification

| Field | Value |
|---|---|
| Document number | FS-RET |
| Title | Retained sample storage and chain of custody functional specification |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent, draft from F3 design |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-04 | AI coding agent | First draft from the approved F3 design and user decisions. |

## Functions

### FS-RET-001
**Satisfies:** URS-RET-001
**Function:** Retention defines `Retention.View` (Analyst, Reviewer, Section Head, QC Manager, QA), `Retention.Move` (Analyst, Section Head), `Retention.Manage` (Section Head) and `Retention.ApproveDisposal` (QA, disposal endpoints pending F3b). Manual registration and retained-sample label creation require `Retention.Move`. Storage locations use `StorageLocation.SectionId`. Register reads and writes use `RetainedSample.SectionId`. Placement verifies the actor's destination access before location details are evaluated.
**Code:** `backend/MicroLIMS.API/Controllers/Retention/RetentionController.cs`, `backend/MicroLIMS.Application/Labels/LabelDataSource.cs`, `backend/MicroLIMS.Shared/Constants/SegregationOfDutiesRules.cs`
**Verified by:** QaWriteRefusalPostgresTests.Qa_is_refused_every_write_endpoint_group, RetainedSampleRegisterPostgresTests.Manual_registration_preserves_approved_sample_and_refuses_duplicate_and_other_section, RetentionCustodyPostgresTests.Transfer_changes_owner_and_requires_access_before_destination_validation

### FS-RET-002
**Satisfies:** URS-RET-002
**Function:** Storage locations form a section-scoped hierarchy using `StorageLevel` (Room, Unit, Shelf, Box). Child levels must exceed the parent level and may skip levels. Each location has a globally unique code and optional `StorageCondition`. Only Unit locations may link equipment via `EquipmentId`. Only Box locations may have `GridRows` (1–26) and `GridColumns` (1–30). Gridded boxes require valid positions such as A1. A filtered unique index reserves each position for at most one non-disposed retained sample. Placement requires InService equipment for the destination and its ancestors. B1 labels use `StorageLocation`. Deactivation is refused while a non-disposed retained sample references the location or a descendant. Updating, deactivating and reactivating an existing location require If-Match.
**Code:** `backend/MicroLIMS.Application/Services/Retention/StorageLocationService.cs`, `backend/MicroLIMS.Application/Services/Retention/RetentionHelpers.cs`, `backend/MicroLIMS.Domain/Entities/Retention/StorageLocation.cs`, `backend/MicroLIMS.Persistence/Configurations/Retention/RetentionConfiguration.cs`
**Verified by:** RetentionLocationPostgresTests, RetentionControllerVersionTests, RetentionUnitTests.Grid_position_normalization_enforces_bounds, RetentionCustodyPostgresTests.PutAway_TakeOut_Return_Withdraw_Correct_and_ScanResolve, RetentionQueryTranslationTests.Storage_locations_translate_scope_sort_and_occupancy_projection_to_sql

### FS-RET-003
**Satisfies:** URS-RET-003
**Function:** One retained sample per `SampleId` receives an RS-{yyyy}-{seq:D5} number under `AdvisoryLockKeys.RetainedSample` using the laboratory-clock year. Allowed units are g, mg, kg, mL and L. Finished Product, Raw Material and Packaging Material may provide `RetentionQuantity` and `RetentionQuantityUnit` at receipt. The physicochemical target owns the receipt registration when present. Otherwise a sole target is selected automatically, or the receiver must pick an authorized target via `RetentionSectionId`. Pending test selection records are visible to their owning laboratory. Review requires quantity at the physicochemical review or at the first review when no physicochemical order exists. The registering review section may adjust it in a later review after another section signs. OOS retests (`OriginSampleId`), stability pulls (`StabilityPullId`) and other categories refuse retention input at review. The sample action response reports the retention check. Adjustments require a reason and the sample version, and are refused after withdrawal or while disposal is requested or complete. Review commits the registration and Registered event with the sample update. Manual registration writes the register and custody event while preserving the source sample.
**Code:** `backend/MicroLIMS.Application/Services/Retention/RetainedSampleService.cs`, `backend/MicroLIMS.Application/Services/SampleReviewService.cs`, `backend/MicroLIMS.Application/Services/ActionAvailabilityService.cs`, `backend/MicroLIMS.Application/Workflows/ProductWorkflowEngine.cs`
**Verified by:** RetainedSampleRegisterPostgresTests, RetentionQueryTranslationTests.Register_translates_scope_search_sort_and_paging_to_sql

### FS-RET-004
**Satisfies:** URS-RET-004
**Function:** The append-only RetainedSampleEvent ledger protects UPDATE, DELETE and TRUNCATE. PutAway, TakenOut, Returned and Transferred record location, position, holder and status. FromUserId and ToUserId attribute holder changes. A transfer requires write access in both laboratories, a location belonging to ToSectionId, and changes the register owner. Withdrawal records Purpose and reduces RemainingQuantity, with an optional OOS investigation of kind Oos covering the source sample. Movement, withdrawal and correction require If-Match and are blocked when disposal is requested or complete. A correction appends a Corrected event with Reason and CorrectsEventId. Scan resolution accepts retained sample and storage location labels. Unknown, ambiguous and other labels all receive Retention.ScanNotRetentionEntity with “This label is not a retained sample / location”. The out-too-long list is section-scoped and uses Retention:MaxOutHours. An empty setting returns no records.
**Code:** `backend/MicroLIMS.Application/Services/Retention/CustodyService.cs`, `backend/MicroLIMS.Domain/Entities/Retention/RetainedSample.cs`, `backend/MicroLIMS.Persistence/Migrations/20261204131435_AddRetainedSampleStorage.cs`
**Verified by:** RetentionCustodyPostgresTests, RetentionControllerVersionTests, RetentionUnitTests.System_setting_RetainedSampleMaxOutHours_allows_empty, AppendOnlyTriggerCatalogPostgresTests, RetentionQueryTranslationTests.Out_too_long_translates_scope_cutoff_and_sort_to_sql

### FS-RET-005
**Satisfies:** URS-RET-005
**Function:** Retention rules configure `MonthsAfterReceipt` or `MonthsAfterExpiry` per sample category with optional item override (planned for F3b; `RetentionEndDate` and `RetentionRuleId` remain null on `RetainedSample` until then).
**Code:** `backend/MicroLIMS.Domain/Entities/Retention/RetainedSample.cs` (register fields only, F3b behavior pending)
**Verified by:** Pending F3b (OQ-RET-05)

### FS-RET-006
**Satisfies:** URS-RET-006
**Function:** Due-for-disposal lists, disposal requests signed by Section Head (`Retention.Manage`), independent QA approval (`Retention.ApproveDisposal`), link checks against open OOS investigations, deviations or complaints, and disposal completion by scan are planned for F3b.
**Code:** `backend/MicroLIMS.Domain/Entities/Retention/RetainedSample.cs` (register fields only, F3b behavior pending)
**Verified by:** Pending F3b (OQ-RET-06)
