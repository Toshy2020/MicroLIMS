# RA-REV Review Exceptions Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-REV |
| Title | Review Exceptions Risk Assessment |
| Version | 0.2 |
| Status | Draft |
| Author | AI coding agent, draft from F6 |
| Reviewer | [SITE: QA reviewer] |
| Approver | [SITE: QA approver] |
| Effective date | [SITE: effective date] |
| Requirement scope | URS-REV-014, URS-REV-015, URS-REV-016 |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-11 | AI coding agent | Initial draft from the F6 review-by-exception design, the lane 22 slices and the R6 decisions. Covers URS-REV-014 and URS-REV-015 only. |
| 0.2 | 2026-12-11 | AI coding agent | Added URS-REV-016 (per-reviewer "Seen" ticks, completion check before signing, and the signed exception list). |

## Risk assessment

Site QA assigns risk scores and classifications and approves the acceptance criteria.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-REV-014 | A reviewer is shown no exception for an out-of-window read, an overridden minimum duration, an OOS or detected result, or a return, or is shown an exception the record does not support; a changed fact keeps an old confirmation; superseded tests give current exceptions | [SITE: severity] | [SITE: probability] | [SITE: detectability] | [SITE: RPN] | Unassessed | FS-REV-012 server-computed exception list, stable SHA-256 keys from facts, section scope with one not-found answer, superseded orders limited to return history, OOS rows shared with the OOS opening rule | Challenge the inclusive window bounds, the superseded filter, the agreement with the OOS opening rule (`Results_source_agrees_with_oos_opening_rule`), the stable keys (`Keys_stable_across_calls`, `Changed_fact_gives_new_key`), and the scope refusals in `ReviewExceptionServicePostgresTests` |
| URS-REV-015 | A lot, solution or instrument used after its expiry or calibration due date is not flagged because a later renewal changed the current date, the expiry day or the lab date is judged wrongly near midnight, or a near-expiry warning is missing or shown when the section did not set it | [SITE: severity] | [SITE: probability] | [SITE: detectability] | [SITE: RPN] | Unassessed | FS-REV-013 value in force from the audit trail, lab calendar date rule (user decision 2026-12-11, CONF-250), per-section near-expiry setting (`ReviewSectionSettings`), could-not-be-checked for unreadable history | Challenge `Expiry_judged_at_time_of_use_not_now`, `A_later_change_of_the_expiry_does_not_change_the_answer_for_the_time_of_use`, `Expiry_day_is_usable_the_whole_lab_day_and_the_next_lab_day_is_not`, `Near_expiry_appears_only_when_the_setting_is_set_at_N_and_not_at_N_plus_one`, and `Calibration_judged_with_due_date_in_force_at_use` in `ReviewExceptionMaterialsPostgresTests` |
| URS-REV-016 | A reviewer completes a review with an exception they have not seen, or a tick from another reviewer or a stale tick counts; the password is checked before the exception check, or a refused completion leaves a signature behind; the signed exception list is missing, does not match the list checked at signing, or can be changed or deleted | [SITE: severity] | [SITE: probability] | [SITE: detectability] | [SITE: RPN] | Unassessed | FS-REV-014 active tick per reviewer and key (partial unique index), check before signing that runs before the password and before any write, list checked before signing reused for the records, header written for every completed review, append-only header and record tables with the trigger catalogue | Challenge `Completion_refused_with_unticked_exceptions`, `Unticked_exceptions_refuse_before_the_password_is_checked`, `New_exception_at_signing_refuses`, `Another_reviewers_ticks_do_not_count`, `Records_use_the_list_checked_before_signing`, `Completion_with_all_ticked_stores_records_bound_to_the_signature`, `Completion_with_no_exceptions_stores_an_empty_list_header`, `Parallel_double_tick_gives_a_coded_conflict_and_one_active_row`, `Record_tables_are_immutable` in `ReviewExceptionSignaturePostgresTests` and `ReviewExceptionTickPostgresTests`, and `Coded_conflict_is_409_with_code_and_english_message` in `ReviewExceptionTickEndpointTests` |
