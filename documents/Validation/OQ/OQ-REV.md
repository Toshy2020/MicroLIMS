# OQ-REV Review by Exception

Version 0.1

Status **Draft — pending approval**

Author: AI agent (Claude Haiku), draft from code. Not yet reviewed by QA.

Reference the applicable approved site procedures and attach objective evidence for every executed step. Each test case covers one user requirement (`URS-REV-014` to `URS-REV-018`). Each case lists the automated tests that back it; those tests run against PostgreSQL where the requirement involves persistence. Where a case has a negative check, record the refusal shown and its code.

Test data: use fake placeholders only (for example "SMP-0001", "Section A", "Analyst A", "Reviewer B", "Lot ML-0001", "EQ-0001"). Use a non-production database. Where a step depends on a date, set the test clock and record the values used.

Scope of this document: it covers only the requirements added in R6 (`URS-REV-014` to `URS-REV-018`). It does not repeat the earlier review, approval and segregation-of-duties checks in `URS-REV-001` to `URS-REV-013`.

### OQ-REV-01

**ID:** OQ-REV-01

**Requirements:** URS-REV-014

**FS reference:** FS-REV-012

**Objective:** Verify that the server computes the review exceptions of a laboratory section, gives each one a stable key built from its facts, lets a superseded test contribute only its return history, and shows "Could not be checked" where a fact needed to judge a test cannot be determined.

**Preconditions and test data:** Reviewer B is a member of Section A. Sample SMP-0001 has two tests in Section A. One test has an incubation read one minute before the end of its window. The other test has an order that was superseded by a retest. A third incubation has no medium lot recorded.

**Backing automated tests:** `ReviewExceptionIncubationPostgresTests` (`One_minute_before_or_after_the_window_gives_read_outside_window_with_direction`, `Unresolvable_window_gives_could_not_be_checked`, `Superseded_and_other_section_orders_give_nothing`); `ReviewExceptionServicePostgresTests` (`Keys_stable_across_calls_and_list_in_set_order`, `Reviewer_not_a_member_of_the_section_is_refused`); `ReviewExceptionValuesPostgresTests` (`Earlier_entry_key_changes_when_the_row_changes_and_not_when_recomputed`); `ReviewExceptionResultsPostgresTests` (`Superseded_orders_excluded`); `ReviewExceptionKeyTests` (`Changed_fact_gives_new_key`).

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | As Reviewer B, open the review exceptions of SMP-0001 for Section A. | The list shows "Read outside the incubation window" for the early read, with the window, the actual read time, the direction and the difference in whole minutes. | | | |
| 2 | Open the same list again with no change in the record. | The same key is shown for each item. | | | |
| 3 | Change a fact of that incubation (for example its read time), then open the list again. | The item has a new key. A tick given on the old key does not count for the new one, and the reviewer must mark it again. | | | |
| 4 | Look at the superseded test order of SMP-0001 in the list. | Only its return events are listed. Its counts, incubations and materials are not judged. | | | |
| 5 | Look at the incubation with no medium lot recorded. | The item "Could not be checked" is listed, with the incubation ID and the missing fact "window" in its details. No window is guessed. | | | |
| 6 | Sign in as a user who is not a member of Section A and request the list for SMP-0001 and Section A. | Refused as not found. No exception list is returned. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-REV-02

**ID:** OQ-REV-02

**Requirements:** URS-REV-015

**FS reference:** FS-REV-013

**Objective:** Verify that each medium lot, solution and instrument used by a test is judged against the expiry or calibration due date in force at the recorded time of use, by lab calendar date, and that the near-expiry warning follows the setting of the section.

**Preconditions and test data:** Section A has a near-expiry setting of 7 days. Section B has no setting. Medium lot ML-0001 has an expiry date E. Medium lot ML-0002 expires within the near-expiry window of the time of use. Instrument EQ-0001 has a calibration due date D, which is later changed through the system. Use the test clock for every time of use.

**Backing automated tests:** `ReviewExceptionMaterialsPostgresTests` (`Expiry_judged_at_time_of_use_not_now`, `A_later_change_of_the_expiry_does_not_change_the_answer_for_the_time_of_use`, `Expiry_day_is_usable_the_whole_lab_day_and_the_next_lab_day_is_not`, `Near_expiry_appears_only_when_the_setting_is_set_at_N_and_not_at_N_plus_one`, `Near_expiry_setting_of_another_section_does_not_apply_and_equipment_is_never_near`, `Calibration_judged_with_due_date_in_force_at_use`, `Due_on_the_day_of_use_is_in_calibration_and_no_due_date_counts_as_in_calibration`, `In_calibration_at_use_but_overdue_now_gives_no_exception`, `History_that_cannot_be_read_could_not_be_checked_and_is_never_guessed`).

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Record ML-0001 used by an incubation that starts on its expiry date E (lab date). | No "Expired when used" item for ML-0001. The expiry day is usable for the whole lab day. | | | |
| 2 | Record ML-0001 used on the next lab day after E. | "Expired when used" is listed, with the lot, the expiry date and the time of use. | | | |
| 3 | With the Section A setting at 7 days, record ML-0002 used on a day inside the window. Then repeat with the setting at 6 days and at 7 days, using a lot that expires on the boundary day given in the test data. | The item "Near expiry when used" is listed with the setting at the boundary value and not one day beyond it, as checked by `Near_expiry_appears_only_when_the_setting_is_set_at_N_and_not_at_N_plus_one`. | | | |
| 4 | Record the same lot in Section B, which has no setting. Then clear the Section A setting and check again. | No near-expiry item appears in either section. | | | |
| 5 | Record EQ-0001 used on its calibration due date D. Then record it used on the lab day after D. | On D the instrument is in calibration and no item is listed. On the next lab day "Calibration overdue when used" is listed. | | | |
| 6 | Change the due date of EQ-0001 to a later date through the system, then check the use of step 5 again. | The answer for the time of use does not change: the due date in force at that time is used. | | | |
| 7 | Check the near-expiry rule for EQ-0001. | No near-expiry item is shown for equipment. | | | |
| 8 | Use a lot whose expiry date cannot be read from its history. | "Could not be checked" is listed with the record and what was missing. No date is guessed. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-REV-03

**ID:** OQ-REV-03

**Requirements:** URS-REV-016

**FS reference:** FS-REV-014

**Objective:** Verify that each reviewer marks each exception as "Seen" with an optional comment, that a marked item is shown as checked only after the server confirms it, that completion is refused while any exception is unmarked or new, and that the list checked at signing is stored with the review signature and cannot be changed or deleted.

**Preconditions and test data:** SMP-0001 has Section A under review with all tests at Ready. Reviewer B has not performed any test of Section A. Analyst A performed a test of Section A. Section A has at least two exceptions. Reviewer B has the review permission and the correct account password. The signature step is run with a wrong password once to check the order of the checks.

**Backing automated tests:** `ReviewExceptionTickPostgresTests` (`Tick_saved_and_listed`, `Untick_sets_unticked_time_and_keeps_the_row`, `Ticks_are_per_reviewer`, `User_who_performed_a_test_of_the_section_cannot_tick`, `Parallel_double_tick_gives_a_coded_conflict_and_one_active_row`, `Ticking_creates_no_new_exception`); `ReviewExceptionSignaturePostgresTests` (`Completion_refused_with_unticked_exceptions`, `Unticked_exceptions_refuse_before_the_password_is_checked`, `New_exception_at_signing_refuses`, `Another_reviewers_ticks_do_not_count`, `Completion_with_all_ticked_stores_records_bound_to_the_signature`, `Completion_with_no_exceptions_stores_an_empty_list_header`, `Wrong_password_writes_nothing`, `Record_tables_are_immutable`); `ReviewExceptionTickEndpointTests` (`Coded_conflict_is_409_with_code_and_english_message`); `AppendOnlyTriggerCatalogPostgresTests`; frontend (Vitest): `SampleSummaryDialog.reviewExceptions.test.tsx` (`shows a tick as checked only after the server confirms it`).

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | As Reviewer B, mark one item "Seen" and type a comment, then save. | The box shows as checked only after the server confirms the mark. The comment is saved with the mark, and the mark has its time. | | | |
| 2 | As Reviewer B, clear the mark. | The box is cleared. The earlier mark is kept on record with its untick time. | | | |
| 3 | As Reviewer B, with one item unmarked, submit the review with the correct password. | Refused with `Review.ExceptionsNotSeen`, naming the unmarked keys. No signature is stored. | | | |
| 4 | As Reviewer B, with one item unmarked, submit the review with a wrong password. | The same refusal is shown. The password is not checked first, and no signature is stored. | | | |
| 5 | As Analyst A, who performed a test of Section A, try to mark an item. | Refused, the same as for completion of the review. | | | |
| 6 | Mark every item. Add a new photo later to a test of Section A so that a new exception appears. Submit the review. | Refused at signing with `Review.ExceptionsNotSeen` for the new item. The new item is shown, and no signature is stored. | | | |
| 7 | Mark every current item, including the new one, then submit with the correct password. | The review is completed. A list header is stored with the review signature, with the exception count and the list hash, and one record for each exception with its mark and comment. | | | |
| 8 | Open a section with no exceptions and complete its review. | The review is completed and an empty list header is stored with the signature. | | | |
| 9 | Try to UPDATE, DELETE and TRUNCATE a stored list header and a stored record, in a test database. | Each statement is rejected by the database. | | | |
| 10 | Send two marks for the same item from the same reviewer at the same time. | One active mark is kept. The other request is answered with HTTP 409 and the code `Review.ExceptionTickConflict`. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-REV-04

**ID:** OQ-REV-04

**Requirements:** URS-REV-017

**FS reference:** FS-REV-015

**Objective:** Verify that a value typed by hand on an instrument-connected field of the sample's own records, a competency override and a photo added later are shown as review exceptions for the current tests of the section, and that a superseded test order shows none of them.

**Preconditions and test data:** SMP-0001 has Section A under review. Test T1 is a current order with an HPLC sample replicate weight entered by hand (reason "Balance out of service"), a replicate weight from the instrument, a competency override for Analyst A that has ended, and a photo added later with the reason "Photo missed at reading". It also has a photo added on time. Test T0 is a superseded order of the same test with the same kinds of record.

**Backing automated tests:** `ReviewExceptionLaterSourcesPostgresTests` (`Manual_value_shown_for_each_record_the_order_owns`, `Manual_value_absent_when_the_value_came_from_an_instrument_or_is_not_the_orders_own`, `Manual_value_without_a_reason_is_still_shown`, `Competency_override_shown_whether_or_not_it_has_ended`, `Photo_added_later_shown_and_a_photo_added_on_time_is_not`, `Superseded_order_shows_none_of_the_three`, `Ticking_still_creates_no_new_exception`, `Review_completes_after_ticking_new_kinds`).

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open the review exceptions of Section A for SMP-0001. | "Value typed by hand on an instrument field" is listed for the hand-typed replicate weight, with the field, the value, the reason and who entered it. | | | |
| 2 | Check the list for the instrument replicate weight. | The instrument value is not listed. | | | |
| 3 | Check the competency override. | Listed with the analyst, the reason, who granted it and when. The ended override shows its end time and end reason. | | | |
| 4 | Check the photo. | "A photo was added later" is listed with the reason, who added it and when. The photo added on time is not listed. | | | |
| 5 | Check the superseded order T0. | None of the three kinds is listed for T0. | | | |
| 6 | Mark every item and complete the review. | The review is completed. The stored list has a record of each kind. Ticking the new items did not add any new item. | | | |

Not covered by this case: hand-typed values on media lots and solutions are not listed (FS-REV-015 and FS-REV-013). No automated test covers this exclusion.

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-REV-05

**ID:** OQ-REV-05

**Requirements:** URS-REV-018

**FS reference:** FS-REV-016

**Objective:** Verify the review screen (grouped items, marks, counter, held completion with its reason), the approval flag, the reviewer queue counts and paging, and the per-section near-expiry setting, including its permission, section scope, range and version rules.

**Preconditions and test data:** Section Head SH-A is assigned to Section A. Section Head SH-B is assigned to Section B only. A System Administrator account is available. SMP-0001 has Section A under review with several exceptions. The reviewer queue holds more than 25 rows, and at least one row has no exceptions. One test result of SMP-0001 has the status "Limits not configured".

**Backing automated tests:** `ReviewSettingsPostgresTests` (`Head_saves_the_window_and_the_change_is_persisted_and_audited_with_old_and_new_values`, `Out_of_range_values_are_refused_and_nothing_is_written`, `A_stale_version_is_refused_as_a_conflict_and_nothing_is_written`, `Setting_the_window_empty_turns_near_expiry_off_and_the_next_compute_shows_none`, `A_head_of_another_section_gets_not_found_for_read_and_write_and_nothing_is_written`, `The_system_administrator_is_refused_even_though_the_role_configures_every_section`, `Queue_row_counts_its_exceptions_per_group_and_a_clean_row_counts_zero`, `Queue_is_paged_in_default_order_with_the_total_and_counts_only_for_the_page_rows`, `Queue_page_size_is_capped_at_100_a_missing_size_is_the_default_and_the_page_is_at_least_1`); `RolePermissionSeedDataTests` (`ReviewConfigure_IsSectionHeadOnly_NeverTheSystemAdministrator`); `RoleManagementTests` (`UpdatePermissionsAsync_RefusesReviewConfigureForAQaRole_AndChangesNothing`); frontend (Vitest): `SampleSummaryDialog.reviewExceptions.test.tsx` (`shows the exceptions grouped by group, with a counter that announces`, `holds Complete review with its reason until every exception is seen, then lets it through`), `ApprovalSignaturesCard.test.tsx` (`flags each tested result that has no specification, in words`), `ReviewerDashboardPage.exceptions.test.tsx` (`shows each row's count with its group split, and 0 for a clean row`, `keeps the server's order by default and sorts the page by count from the column header`, `pages the queue and reads the next page from the server`), `ReviewSettingsCard.test.tsx` (`saves a window with the version it loaded, and shows the server's answer`, `turns the window off by saving an empty value`, `on a 409 keeps what was typed, asks for a reload and holds Save until then`, `shows nothing to a user without Review.Configure and asks the server for nothing`).

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | As SH-A, open the Section Head dashboard. | The "Review exception settings" card shows a row for Section A with its window, or "Off". | | | |
| 2 | As SH-A, set Section A to 7 days with the version shown, then save. | The value is saved and the change is audited with the old and new values. The next review shows near-expiry items under the new setting. | | | |
| 3 | As SH-A, enter 0, then 366, then save. | Refused with the message for the range from 1 to 365. The typed value is kept. Nothing is saved. | | | |
| 4 | Change the setting of Section A from another session. Then, as SH-A, save with the old version. | HTTP 409. The screen asks for a reload and holds Save until the settings are reloaded. | | | |
| 5 | As SH-A, clear the value and save. | The setting is Off. No near-expiry item is listed for Section A. | | | |
| 6 | As SH-B, request the settings of Section A, then save a value for it. | Both are refused as not found. Nothing is saved. | | | |
| 7 | Sign in as the System Administrator. | The settings card is not shown, and a direct save is refused. | | | |
| 8 | Attempt to grant `Review.Configure` to a QA role. | Refused. The role is unchanged. | | | |
| 9 | Open the reviewer queue with more than 25 rows. | 25 rows are shown on the first page, with the total count and paging controls. A row with no exceptions shows 0. | | | |
| 10 | In the Exceptions column, check a row's count and hover over it. Select the column header to sort. | The count shows with its group names in a tooltip. Sorting orders the rows of the page by count. The server order is kept until a sort is chosen. | | | |
| 11 | Open SMP-0001 for review with exceptions. Leave one item unmarked. | "Submit Review" is disabled, with the reason "Mark every exception as seen: n left". | | | |
| 12 | Mark every item. | "Submit Review" is enabled. The counter reads "Seen n of m". | | | |
| 13 | Check the result with the status "Limits not configured". | It is listed under "Tests with no specification", with the flag "No specification" in words. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**
