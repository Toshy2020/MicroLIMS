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
**Function:** Retention defines `Retention.View` (Analyst, Reviewer, Section Head, QC Manager, QA), `Retention.Move` (Analyst, Section Head), `Retention.Manage` (Section Head) and `Retention.ApproveDisposal` (QA). Manual registration and retained-sample label creation require `Retention.Move`. Storage locations use `StorageLocation.SectionId`. Register reads and writes use `RetainedSample.SectionId`. Placement verifies the actor's destination access before location details are evaluated. `GET /api/retention/samples/by-sample/{sampleId}` (`Retention.View`) and `GET /api/retention/samples/writable-sections/{sampleId}` (`Retention.Move`) expose section-scoped lookup and writable-section discovery.
**Code:** `backend/MicroLIMS.API/Controllers/Retention/RetentionController.cs`, `backend/MicroLIMS.Application/Labels/LabelDataSource.cs`, `backend/MicroLIMS.Shared/Constants/SegregationOfDutiesRules.cs`
**Verified by:** OQ-RET-01, QaWriteRefusalPostgresTests.Qa_is_refused_every_write_endpoint_group, RetainedSampleRegisterPostgresTests.Manual_registration_preserves_approved_sample_and_refuses_duplicate_and_other_section, RetentionCustodyPostgresTests.Transfer_changes_owner_and_requires_access_before_destination_validation

### FS-RET-002
**Satisfies:** URS-RET-002
**Function:** Storage locations form a section-scoped hierarchy using `StorageLevel` (Room, Unit, Shelf, Box). Child levels must exceed the parent level and may skip levels. Each location has a globally unique code and optional `StorageCondition`. Only Unit locations may link equipment via `EquipmentId`. Only Box locations may have `GridRows` (1–26) and `GridColumns` (1–30). Gridded boxes require valid positions such as A1. A filtered unique index reserves each position for at most one non-disposed retained sample. Placement requires InService equipment for the destination and its ancestors. B1 labels use `StorageLocation`. Deactivation is refused while a non-disposed retained sample references the location or a descendant. Updating, deactivating and reactivating an existing location require If-Match.
**Code:** `backend/MicroLIMS.Application/Services/Retention/StorageLocationService.cs`, `backend/MicroLIMS.Application/Services/Retention/RetentionHelpers.cs`, `backend/MicroLIMS.Domain/Entities/Retention/StorageLocation.cs`, `backend/MicroLIMS.Persistence/Configurations/Retention/RetentionConfiguration.cs`
**Verified by:** OQ-RET-02, RetentionLocationPostgresTests, RetentionControllerVersionTests, RetentionUnitTests.Grid_position_normalization_enforces_bounds, RetentionCustodyPostgresTests.PutAway_TakeOut_Return_Withdraw_Correct_and_ScanResolve, RetentionQueryTranslationTests.Storage_locations_translate_scope_sort_and_occupancy_projection_to_sql

### FS-RET-003
**Satisfies:** URS-RET-003
**Function:** One retained sample per `SampleId` receives an RS-{yyyy}-{seq:D5} number under `AdvisoryLockKeys.RetainedSample` using the laboratory-clock year. Allowed units are g, mg, kg, mL and L. Finished Product, Raw Material and Packaging Material may provide `RetentionQuantity` and `RetentionQuantityUnit` at receipt. The physicochemical target owns the receipt registration when present. Otherwise a sole target is selected automatically, or the receiver must pick an authorized target via `RetentionSectionId`. Pending test selection records are visible to their owning laboratory. Review requires quantity at the physicochemical review or at the first review when no physicochemical order exists. Adjusting an already-entered quantity (including receipt-registered or transferred samples) requires an applicable review, membership in or review of the current owning section, a reason, and the sample version, and is refused after withdrawal or while disposal is requested or complete. OOS retests (`OriginSampleId`), stability pulls (`StabilityPullId`) and other categories refuse retention input at review. The sample action response reports the retention check. Review commits the registration and Registered event with the sample update. Manual registration writes the register and custody event while preserving the source sample.
**Code:** `backend/MicroLIMS.Application/Services/Retention/RetainedSampleService.cs`, `backend/MicroLIMS.Application/Services/SampleReviewService.cs`, `backend/MicroLIMS.Application/Services/ActionAvailabilityService.cs`, `backend/MicroLIMS.Application/Workflows/ProductWorkflowEngine.cs`
**Verified by:** OQ-RET-03, RetainedSampleRegisterPostgresTests, RetentionQueryTranslationTests.Register_translates_scope_search_sort_and_paging_to_sql

### FS-RET-004
**Satisfies:** URS-RET-004
**Function:** The append-only RetainedSampleEvent ledger protects UPDATE, DELETE and TRUNCATE. PutAway, TakenOut, Returned and Transferred record location, position, holder and status. FromUserId and ToUserId attribute holder changes. A transfer requires write access in both laboratories, a location belonging to ToSectionId, and changes the register owner. Withdrawal records Purpose and reduces RemainingQuantity, with an optional OOS investigation of kind Oos covering the source sample. Movement, withdrawal and correction require If-Match and are blocked when disposal is requested or complete. A correction appends a Corrected event with Reason and CorrectsEventId. Scan resolution accepts retained sample and storage location labels. Unknown, ambiguous and other labels all receive Retention.ScanNotRetentionEntity with “This label is not a retained sample / location”. The out-too-long list is section-scoped and uses Retention:MaxOutHours. An empty setting returns no records.
**Code:** `backend/MicroLIMS.Application/Services/Retention/CustodyService.cs`, `backend/MicroLIMS.Domain/Entities/Retention/RetainedSample.cs`, `backend/MicroLIMS.Persistence/Migrations/20261204131435_AddRetainedSampleStorage.cs`
**Verified by:** OQ-RET-04, RetentionCustodyPostgresTests, RetentionControllerVersionTests, RetentionUnitTests.System_setting_RetainedSampleMaxOutHours_allows_empty, AppendOnlyTriggerCatalogPostgresTests, RetentionQueryTranslationTests.Out_too_long_translates_scope_cutoff_and_sort_to_sql

### FS-RET-005
**Satisfies:** URS-RET-005
**Function:** Section Heads manage active rules by laboratory and sample category, with the active item rule taking precedence. A rule sets 1–600 months after receipt or expiry. Receipt, review and manual registration store the selected rule and add its months to the laboratory date of receipt or the sample's calendar expiry date, clamping to the last day of the target month. Where no rule applies or an expiry-based rule has no sample expiry, the retention period is not set. A change applies to new registrations. A version-checked recalculation applies the selected rule to InStorage and Out samples within the actor's sections that already reference it, with a reason and one Corrected event per record.
**Code:** `backend/MicroLIMS.Application/Services/Retention/RetentionRuleService.cs`, `backend/MicroLIMS.Application/Services/Retention/RetainedSampleService.cs`, `backend/MicroLIMS.API/Controllers/Retention/RetentionRulesController.cs`
**Verified by:** OQ-RET-05, RetentionRulePostgresTests, RetainedSampleRegisterPostgresTests.Receipt_and_review_registration_persist_the_applicable_schedule, RetentionControllerVersionTests.Rule_and_disposal_existing_record_writes_refuse_missing_if_match_before_calling_a_service, RetentionQueryTranslationTests.Retention_rules_translate_scope_filter_and_sort_to_sql, RetentionUnitTests.Retention_end_date_uses_calendar_expiry_date_and_lab_local_receipt_date_in_west_of_utc_zone

### FS-RET-006
**Satisfies:** URS-RET-006
**Function:** The scoped due list includes InStorage and Out samples whose retention end is on or before the laboratory date. Disposal requests are numbered DR-{yyyy}-{seq:D4} under an advisory lock using the laboratory year. Section Heads prepare requests and sign them with a password and reason. Independent QA approvers (cross-section scope via `Sections.ViewAll`) who did not create the draft, add any item, or sign the request sign with a password and reason and may remove entries with individual reasons bound into the approval signature. Each signature is bound to the submitted request version and displays the signer's printed name, timestamp with UTC offset and meaning. Draft and requested disposals can be cancelled. QA removals and cancellation restore the affected sample's previous custody status. Database triggers reject `DELETE`, `TRUNCATE`, and unauthorized post-submission edits on `DisposalRequests` and `DisposalRequestItems`. At add, at request signing, and at disposal, open OOS investigations covering the sample (directly or via a signed retest plan), open deviations or complaints explicitly linked to the sample, and open complaints matching both item and batch block the operation and name the blocking record. Lot matching ignores case and Unicode whitespace. An authorized operator scans or selects an approved item and records the method and disposal timestamp. The disposed register entry is permanent, the storage position is released and the request closes when all items are disposed or removed. Existing request writes require If-Match.
**Code:** `backend/MicroLIMS.Application/Services/Retention/DisposalService.cs`, `backend/MicroLIMS.Application/Services/Retention/DisposalLinkCheck.cs`, `backend/MicroLIMS.API/Controllers/Retention/RetentionDisposalController.cs`, `backend/MicroLIMS.Persistence/Migrations/20261204152647_AddRetentionRulesAndDisposal.cs`
**Verified by:** OQ-RET-06, RetentionDisposalPostgresTests, AppendOnlyTriggerCatalogPostgresTests, RetentionControllerVersionTests.Rule_and_disposal_existing_record_writes_refuse_missing_if_match_before_calling_a_service, RetentionQueryTranslationTests.Disposal_due_and_requests_translate_scope_filter_sort_and_paging_to_sql, RetentionUnitTests.Disposal_approval_fails_closed_when_requester_is_null
