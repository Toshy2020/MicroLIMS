# FS-EMA Environmental Monitoring Analytics Functional Specification

| Field | Value |
|---|---|
| Document number | FS-EMA |
| Title | Environmental Monitoring Analytics Functional Specification |
| Version | 0.3 |
| Status | Draft |
| Author | AI coding agent, draft from F1 |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-05 | AI coding agent | Initial draft from F1 and the lane 13 user decisions. |
| 0.2 | 2026-12-06 | AI coding agent | Added trend reports, flora, rule lifecycle, evaluation and firing effects. |
| 0.3 | 2026-12-07 | AI coding agent | Added read-only mapping-status and section-scoped targets projections for UI. |

## Functions

The PostgreSQL test methods below implement verification coverage. Execution results are recorded separately.

### FS-EMA-001
**Satisfies:** URS-EMA-001
**Function:** The Section Head maintains [SITE: grade names, display order, and active grades]. A one-time mapping covers [SITE: existing grade text and approved grade correspondence], and a read-only mapping-status query exposes completion state, pending distinct texts, and saved mappings. Room saves require an existing active grade after mapping, and legacy grade text is retained. Updating or deleting a grade requires its current record version.
**Code:** `backend/MicroLIMS.Application/Services/EmAnalytics/EmGradeService.cs`
**Verified by:** `Grade_crud_is_audited_and_duplicate_names_are_refused`, `Grade_update_and_delete_require_if_match_header_over_http`, `Grade_mapping_is_complete_idempotent_and_enforces_active_grade_on_subsequent_room_saves`, `Grade_mapping_status_reports_unmapped_texts_and_completed_mappings`, and `Down_refuses_mapped_site_without_drawings_and_preserves_grants_and_triggers`.

### FS-EMA-002
**Satisfies:** URS-EMA-002
**Function:** The Section Head configures [SITE: area names, section assignments, drawings, and marker positions]. Accept PNG and JPEG by content up to 20 MB. Refuse PDF with a coded message. Store a SHA-256 hash, dimensions, version, uploader, and UTC upload time. Drawing rows are append-only. Marker coordinates are in the inclusive 0 to 1 range. Each marker targets one room or one water sampling point, unique within its area. Uploading a new version preserves marker coordinates and requests confirmation. Moving a marker requires section access to both its current and proposed targets. A section-scoped targets projection supplies readable room, water sampling point, and section names.
**Code:** `backend/MicroLIMS.Application/Services/EmAnalytics/EmAreaService.cs`
**Verified by:** `New_drawing_version_keeps_relative_positions`, `File_type_size_content_and_invalid_marker_constraints_are_refused`, `Shared_area_marker_move_requires_scope_on_existing_and_proposed_targets`, and `Targets_projection_is_section_scoped_and_returns_readable_names`.

### FS-EMA-003
**Satisfies:** URS-EMA-003
**Function:** Use stored result statuses without re-evaluation. State precedence is AdverseTrend > Action > Alert > NeedsReview > Overdue > Within > NoData. A persisted `SampleLocationTrendFlag` on a reading in the selected period yields AdverseTrend. Use occurrences whose windows overlap the selected laboratory-date range. The existing occurrence status service evaluates them as of laboratory today. Overdue includes Overdue and Missed occurrences for sampling that remains unperformed. Read access requires EmAnalytics.View and applicable laboratory scope. EmAnalytics.Configure grants configuration access to Section Head. `WithinLimits`, `Absent`, and `NotDetected` map to Within. `AlertLimitExceeded` maps to Alert. `ActionLimitExceeded`, `OutOfSpecification`, and `Detected` map to Action. `RequiresReview`, `PendingConfirmation`, `Inconclusive`, `LimitsNotConfigured`, `NextStageRequired`, and unset or zero verdicts on recorded readings map to NeedsReview. Prepared locations without a recorded reading do not contribute a verdict. The room panel shows the latest recorded reading per test type, including an unset verdict as NeedsReview. The floor-plan screen presents NeedsReview with an icon and a text label alongside any colour cue.
**Code:** `backend/MicroLIMS.Application/Services/EmAnalytics/EmStateService.cs`
**Verified by:** `Every_stored_result_status_maps_to_a_marker_state`, `Marker_state_uses_the_highest_priority`, `Every_stored_verdict_including_zero_and_unset_has_a_marker_state`, `Workflow_prepared_location_is_no_data_until_batch_recording`, `Lab_date_boundaries_and_overlapping_missed_occurrence_drive_scoped_area_state`, and `Permission_migration_is_idempotent_and_grants_the_expected_system_roles`.

### FS-EMA-004
**Satisfies:** URS-EMA-004
**Function:** Link recorded readings from the requested room and open or join the open review for the room and source. On opening, the reading with the latest sampled date sets the origin sample, using highest reading ID to break a tie. Joining preserves that origin and adds each missing reading once. Opening evidence copies the exact stored verdict, including an unset verdict. A join that adds evidence advances the version required for signing. Replaying already-linked readings preserves that version. The detail response identifies each linked reading. System openings are audited as System (automatic), with no user ID.
**Code:** `backend/MicroLIMS.Application/Services/Oos/OosInvestigationService.ReadingExcursion.cs`
**Verified by:** `Opens_with_latest_origin_and_system_audit_joins_and_replays_without_duplicate_links`, `Concurrent_calls_open_one_review_and_link_both_readings`, `Prepared_reading_is_refused_and_unresolved_recorded_verdicts_are_preserved_on_one_order`, and `Closure_and_join_are_serialized_in_both_lock_orders`.

### FS-EMA-005
**Satisfies:** URS-EMA-005
**Function:** The Section Head maintains [SITE: named season month ranges] for assigned sections with audited changes and record-version checks. Season names are unique within each section. Trend reports apply a season only to readings from its owning section. Trend and flora reports require an entry timestamp. Trend reports count section-visible EM room readings by room, grade or test type over laboratory months, quarters or seasons. Alert includes action and out-of-specification statuses. Growth includes positive counts and presence detections. An empty bucket has no recovery rate. Flora shows final, non-voided EM isolate identities with isolate and sample links and the identified-plates-only note. Capture the user, filters, row count and UTC export time for CSV exports.
**Code:** `backend/MicroLIMS.Application/Services/EmAnalytics/EmTrendService.cs` and `backend/MicroLIMS.Application/Services/EmAnalytics/EmFloraService.cs`
**Verified by:** `Seasons_are_audited_and_require_the_current_version`, `Trends_group_recorded_readings_by_lab_period_and_scope`, `Recovery_rate_without_samples_is_no_data`, `Flora_uses_final_live_identities_and_exports_are_audited`, `Seasons_are_owned_by_the_readings_section`, `Status_without_entry_timestamp_is_excluded_from_all_analytics`, and `Oversized_trend_export_is_refused_before_reading_the_full_projection`.

### FS-EMA-006
**Satisfies:** URS-EMA-006
**Function:** The Section Head sets [SITE: adverse-trend rule thresholds, dates, and scope]. Section, grade, room, test type and rule type are fixed at creation. Changes append a future version, and retirement preserves history. The engine selects the version effective on each laboratory sampled date and uses stored verdicts. Approval queues work in its final decision transaction. A GxP worker processes queued requests every five minutes and runs window and rate rules nightly. After five failures it alerts the Section Head of the failing rule and stops retrying. Recovery-rate rules evaluate each room and test type separately for closed laboratory months or quarters fully covered by one effective version. Approval order does not limit the evaluated series. Repeat-organism rules without a test-type filter combine matching readings across test types within the room and section.
**Code:** `backend/MicroLIMS.Application/Services/EmAnalytics/EmTrendRuleEvaluator.cs` and `backend/MicroLIMS.API/BackgroundServices/EmTrendWorker.cs`
**Verified by:** `Earlier_results_judged_by_version_at_sampled_date_and_one_firing_per_pattern`, `Final_decision_queues_and_failed_evaluation_stops_after_five_attempts`, `Invalid_parameters_are_rejected_with_a_code`, `Append_only_triggers_refuse_update_delete_and_truncate`, `Down_refuses_populated_em_trend_data`, `Empty_downgrade_preserves_prior_append_only_protections`, `Earlier_approval_completes_a_pattern_with_a_later_approved_reading`, `Recovery_rate_skips_both_kinds_of_split_period`, `Recovery_rate_respects_quarter_boundary_and_presence_results`, `Unrestricted_repeat_organism_combines_test_types_in_one_room`, `Status_without_entry_timestamp_is_excluded_from_all_analytics`, and `A_grade_referenced_only_by_a_retired_rule_cannot_be_deleted`.

### FS-EMA-007
**Satisfies:** URS-EMA-007
**Function:** Serialize firing creation and deduplicate by rule version, room and the hash of sorted reading IDs. Create the firing, flags and linked excursion in one transaction. Recovery-rate firing evidence comprises only positive growth readings. Persist notification delivery in the same transaction. Send Section Head and QA notifications after commit and retry failed publication in the worker. Keep flags through result corrections. Use flags for the EM and water identification requirement and for AdverseTrend precedence.
**Code:** `backend/MicroLIMS.Application/Services/EmAnalytics/EmTrendExecution.cs`
**Verified by:** `Corrected_reading_keeps_firing_history`, `Adverse_trend_takes_precedence_over_action`, `Earlier_results_judged_by_version_at_sampled_date_and_one_firing_per_pattern`, `Closed_recovery_rate_keeps_rooms_and_sections_separate_and_flags_growth_only`, and `Worker_retries_a_failed_post_commit_delivery_without_repeating_the_firing`.
