# OQ-EMA Environmental Monitoring Analytics

Status **Draft**

Reference the applicable approved site procedures and attach objective evidence for every executed step.

### OQ-EMA-01

**ID:** OQ-EMA-01

**Requirements:** URS-EMA-001

**Objective:** Control cleanroom grades and complete one-time grade mapping

**Preconditions and test data:** An analyst with `EmAnalytics.View` only, a Section Head with `EmAnalytics.Configure`, and existing rooms with unmapped free-text `GradeClassification` values.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | As the viewer, inspect the EM Analytics hub tabs and challenge grade creation, editing, deletion, and mapping APIs. | Rules & Seasons and Grades tabs are hidden; all write requests are refused. | | | |
| 2 | As the Section Head, create active and inactive grades, edit a grade with a current and a stale `If-Match` version, and inspect the audit trail. | Active/inactive grades save with audit entries; stale `If-Match` is refused; duplicate grade names are refused. | | | |
| 3 | Complete the one-time grade mapping dialog mapping every distinct legacy grade text to an active grade, then attempt to save a room without or with an inactive grade. | All legacy texts map once and populate `Room.GradeId` (retaining legacy text); subsequent room saves refuse missing or inactive grades. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-EMA-02

**ID:** OQ-EMA-02

**Requirements:** URS-EMA-002

**Objective:** Manage areas, versioned drawings, and relative marker placement

**Preconditions and test data:** Two laboratory sections, a Section Head assigned to Section A only, valid PNG/JPEG drawings, an oversized (>20 MB) image, and a PDF file.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Upload a valid PNG drawing to an area, then challenge PDF and >20 MB uploads. | Valid drawing is stored with SHA-256, dimensions, version, uploader, and UTC timestamp; PDF and oversized files are refused with coded errors. | | | |
| 2 | Place room and water sampling point markers using relative coordinates (`0–1`), move a marker via keyboard (`Arrow` 1%, `Shift+Arrow` 5%), and attempt to target a room outside the user's section. | Marker coordinates persist within `0–1`; out-of-scope target placement or moves are refused. | | | |
| 3 | Upload a second drawing version with different dimensions, verify the confirm-markers banner, and confirm markers. | Existing marker relative positions are preserved, `ConfirmMarkers` prompts confirmation, and prior drawing versions remain readable. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-EMA-03

**ID:** OQ-EMA-03

**Requirements:** URS-EMA-003

**Objective:** Verify floor-plan states, precedence, list view, and room summary panel

**Preconditions and test data:** An area with rooms holding entered results (`WithinLimits`, `AlertLimitExceeded`, `ActionLimitExceeded`, `RequiresReview`, unset verdict), a room with an overdue monitoring occurrence, a room with a persisted trend flag, and an unplaced room.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | View the floor plan over the test period and inspect every marker badge, unplaced rooms list, and the equivalent list view. | Each marker shows colour token, icon, and text label (including `Needs review` and `Adverse trend`); precedence `AdverseTrend > Action > Alert > NeedsReview > Overdue > Within > NoData` holds; unplaced rooms appear under Not placed; list view matches plan counts and states. | | | |
| 2 | Focus a room marker with keyboard Tab and press Enter (and select a room from the list view) to open the Room panel. | Room panel displays grade, latest reading per test type (including `Needs review`), open excursion links, open deviations, and recent identified flora. | | | |
| 3 | Request area state and room panel endpoints as a user outside the section. | Out-of-scope area or room reads are refused. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-EMA-04

**ID:** OQ-EMA-04

**Requirements:** URS-EMA-004

**Objective:** Open and join room excursion reviews from trend readings

**Preconditions and test data:** Approved EM room readings and an open excursion investigation for the same room and trend source.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Trigger `OpenExcursionForReadingsAsync` for a set of recorded readings on a room and inspect the created excursion and audit trail. | Excursion opens with the latest sampled reading as origin sample (tie-broken by highest reading ID), exact stored verdicts copied, and System attribution in the audit trail. | | | |
| 2 | Call the API again for the same room and source with an additional reading, then replay an already-linked reading. | Open excursion is joined without duplicating existing links; adding evidence advances the concurrency version while replaying preserves it. | | | |
| 3 | Attempt to link an unrecorded reading or a reading from a different room. | Server refuses the request without altering the excursion. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-EMA-05

**ID:** OQ-EMA-05

**Requirements:** URS-EMA-005

**Objective:** Verify seasonal ranges, trend aggregations, flora summary, and CSV export auditing

**Preconditions and test data:** Section-owned seasons (including a year-end wrapping range such as November–February), entered EM room readings across sections, an empty bucket period, and final non-voided EM isolates.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Create, edit, and delete a wrapping season (November–February) using current and stale `If-Match` headers. | Wrapping season saves and appears in audit logs; stale `If-Match` and duplicate section season names are refused. | | | |
| 2 | Query Trends by Room, Grade, and Test Type across Month, Quarter, and Season, including a zero-sample bucket, and export CSV. | Seasons apply only to readings in their owning section; zero-sample buckets display `"No data"` (not `0%`); CSV export writes a `DataExportAudit` row with user, filters, row count, and UTC timestamp. | | | |
| 3 | Query Flora by room and grade, verify isolate/sample links and the identified-plates-only note, and export CSV. | Counts match final non-voided EM isolates, note `"Only identified plates appear."` is shown, and export is audited. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-EMA-06

**ID:** OQ-EMA-06

**Requirements:** URS-EMA-006

**Objective:** Configure versioned adverse-trend rules and verify decoupled worker evaluation

**Preconditions and test data:** Controlled grades, rooms, historical approved readings, and an evaluation request simulated to fail 5 consecutive runs.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open the Rules tab and verify offered rule types, defaults, and parameter validation. | All five rule types are offered with none active or pre-filled; invalid or negative parameters are refused. | | | |
| 2 | Create a rule, append a new version with a future effective date using `If-Match`, inspect version history, and retire the rule using `If-Match`. | History drawer preserves all immutable versions; earlier results remain evaluated under the version effective at their sampled date; retired rules preserve history and block deletion of referenced grades. | | | |
| 3 | Approve an EM sample and trigger `EmTrendWorker`, including an induced failure on one evaluation request. | Approval completes without waiting on trend evaluation; `EmTrendWorker` retries up to 5 attempts, notifies the Section Head on the 5th failure, and halts retries without blocking unrelated sections. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-EMA-07

**ID:** OQ-EMA-07

**Requirements:** URS-EMA-007

**Objective:** Verify trend firings, reading flags, post-commit notifications, and identification integration

**Preconditions and test data:** An active adverse-trend rule matching an approved EM series, Section Head and QA recipients, and a subsequent result correction.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Trigger rule evaluation across both approval-time queue and nightly pass for the same pattern. | Exactly one `EmTrendFiring` and set of `SampleLocationTrendFlag` rows persist (growth readings only for `RecoveryRate`); linked excursion opens or joins atomically. | | | |
| 2 | Verify post-commit notifications and retry after a simulated notification dispatch failure. | Section Head and QA receive notifications after commit without duplicating the firing on notification retry. | | | |
| 3 | Correct a flagged reading below alert level and inspect floor-plan state and open identifications. | Firing history and `SampleLocationTrendFlag` remain intact; floor plan continues to display `Adverse trend` precedence and E4 identification requirements list the flagged reading. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Automated evidence from lanes 13–15 (PostgreSQL integration tests, unit tests, and Vitest UI tests): `EmGradePostgresTests` (`Grade_crud_is_audited_and_duplicate_names_are_refused`, `Grade_mapping_is_complete_idempotent_and_enforces_active_grade_on_subsequent_room_saves`, `Permission_migration_is_idempotent_and_grants_the_expected_system_roles`); `EmGradeMappingStatusPostgresTests` (`Grade_mapping_status_reports_unmapped_texts_and_completed_mappings`); `EmGradeOptionsHttpPostgresTests` (`System_administrator_reads_em_grade_options_before_and_after_mapping_without_em_analytics_view`); `EmStateTests` (`Every_stored_result_status_maps_to_a_marker_state`, `Marker_state_uses_the_highest_priority`); `EmFloorPlanPostgresTests` (`New_drawing_version_keeps_relative_positions`, `File_type_size_content_and_invalid_marker_constraints_are_refused`, `Shared_area_marker_move_requires_scope_on_existing_and_proposed_targets`, `Targets_projection_is_section_scoped_and_returns_readable_names`, `Lab_date_boundaries_and_overlapping_missed_occurrence_drive_scoped_area_state`, `Every_stored_verdict_including_zero_and_unset_has_a_marker_state`, `Workflow_prepared_location_is_no_data_until_batch_recording`); `EmReadingExcursionPostgresTests`; `EmTrendPostgresTests`; `EmTrendRuleEvaluatorTests`; and frontend Vitest suites (`FloorPlanPage.test.tsx`, `TrendsAndFlora.test.tsx`, `RulesSeasonsGrades.test.tsx`, `EmPanels.test.tsx`). They support, and do not replace, the executed manual steps above.

Record any failed step on the deviation form and retain the original result.
