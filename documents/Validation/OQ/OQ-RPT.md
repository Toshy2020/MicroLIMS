# OQ-RPT Self-Service Reports

Status **Draft — pending approval**

Author: AI agent (Claude Haiku), draft from code. Not yet reviewed by QA.

Reference the applicable approved site procedures and attach objective evidence for every executed step. Each test case covers one functional specification item (`FS-RPT-013` to `FS-RPT-029`). Where a case has a negative check, record the refusal shown and its code.

Test data: use fake placeholders only (for example "SMP-0001", "Product A", "Lot L-0001", "Analyst A"). Use a non-production database. For the scheduling and retention cases, set the clock or the schedule times in the test environment and record the values used.

### OQ-RPT-01

**ID:** OQ-RPT-01

**Requirements:** URS-RPT-014

**FS reference:** FS-RPT-013

**Objective:** Verify that the builder specification is validated on the server before any query runs (field keys, operators, limits, summability, unit mixing, chart axes, and date-only boundaries).

**Preconditions and test data:** A user with the **Reports.Build** permission and access to at least one laboratory. Results data for two tests with different units.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Submit a report spec that uses an unknown field key. | The request is refused with a validation error. No rows are returned. | | | |
| 2 | Submit a spec with three grouping levels. | Refused. At most two grouping levels are accepted. | | | |
| 3 | Submit a spec with a relative-days filter of 3661 days. | Refused. The allowed range is 1 to 3660 days. | | | |
| 4 | Submit a spec with a Sum aggregate of the result value grouped by test only. | Refused with the message "Group by both the test and unit before aggregating this field." (code `Reports.MixedUnits`). | | | |
| 5 | Submit the same aggregate grouped by test and unit. | Accepted. The totals are returned per test and unit. | | | |
| 6 | Submit a chart whose category is not a grouped field. | Refused. | | | |
| 7 | Filter a date field with a single day in a laboratory time zone that has a daylight-saving change. Compare the rows with the day start and next day start in UTC. | Rows are selected between the laboratory-local day start and the next day start, converted to UTC. | | | |
| 8 | Submit a date-only value whose laboratory-local midnight cannot be converted to UTC. | Refused with code `Reports.InvalidValues`. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-RPT-02

**ID:** OQ-RPT-02

**Requirements:** URS-RPT-015

**FS reference:** FS-RPT-014

**Objective:** Verify that the preview returns at most 100 rows or 100 groups under the caller's access.

**Preconditions and test data:** More than 250 result rows in the caller's laboratory and at least 50 rows in another laboratory the caller cannot read.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In the **Builder** tab, choose the **Results** dataset with no filters and select **Run preview**. | The preview shows 100 rows. The message "Preview limited to the first 100 rows. Export for the full report." is shown. | | | |
| 2 | Group the same report by one field so that more than 100 groups exist. Run the preview. | The preview shows 100 groups. | | | |
| 3 | Check that no row from the other laboratory appears in any preview. | No row from the other laboratory appears. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-RPT-03

**ID:** OQ-RPT-03

**Requirements:** URS-RPT-016

**FS reference:** FS-RPT-015

**Objective:** Verify server exports in CSV, Excel, and PDF, the file header, the row count, the row limit, and the export log.

**Preconditions and test data:** A user with **Reports.Build** and **Data.Export**. A report with 20 rows. The row limit is set to 5 in a test configuration for the refusal step, and to its default for the success steps.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Select **Export CSV** for the 20-row report. | A file is returned. It starts with a UTF-8 byte-order mark. The header shows the report name, dataset, filters, user full name, run time, laboratory time zone, and row count of 20. | | | |
| 2 | Select **Export Excel**. | The file has typed columns and an About sheet with the same header. | | | |
| 3 | Select **Export PDF** with the chart included. | The PDF has the table and a labelled chart. | | | |
| 4 | Open the data export log. | One entry for each successful export, with the user, time, spec, row count, and the action `Report:csv`, `Report:xlsx`, or `Report:pdf`. | | | |
| 5 | Set the row limit to 5 and export the 20-row report. | Refused with "Narrow the filters to 5 rows or fewer." (code `Reports.RowLimit`). No file is returned. | | | |
| 6 | Open the data export log after step 5. | No entry is written for the refused export. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-RPT-04

**ID:** OQ-RPT-04

**Requirements:** URS-RPT-017

**FS reference:** FS-RPT-016

**Objective:** Verify that legacy report downloads use logged server endpoints, validate their input, enforce row caps and scope, and neutralise spreadsheet formulas.

**Preconditions and test data:** A user with access to two laboratories. More than 10,000 result rows in total. A result record in a laboratory the user cannot read.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | On the **Record Search** tab, select **Export CSV** with the **all** mode and a filter that matches more than 10,000 rows. | Refused with code `Reports.RowLimit`. Nothing is written to the export log. | | | |
| 2 | Send a Results PDF request with a null `Filters` value. | Refused with `400` and code `Reports.InvalidShape`. | | | |
| 3 | Send a selected-rows Results CSV request that includes one record ID the user cannot read. | Refused with `403`. No file is returned. No log entry is written. | | | |
| 4 | Send a selected-rows Results CSV request with an empty ID list. | Refused with `400` and code `Reports.RecordIdsRequired`. | | | |
| 5 | Export a Results CSV in which a text cell starts with `=`. Export a row with a negative number. | The text cell is not run as a formula. The negative number is kept as a plain number. | | | |
| 6 | Check the export log after a successful legacy export. | One scoped log entry for the export. | | | |
| 7 | Download a control chart PNG image. | The image is downloaded in the browser. No log entry is written. This is the known exception recorded as CONF-249 and must be accepted by Site QA. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-RPT-05

**ID:** OQ-RPT-05

**Requirements:** URS-RPT-018

**FS reference:** FS-RPT-017

**Objective:** Verify the built-in permission grants for report building and sharing, and the denial rules.

**Preconditions and test data:** One test user for each of these roles: Analyst, Reviewer, Section Head, QC Manager, QA, and RD Manager. A user with **Reports.Build** and no **Data.Export**.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Check the default grants for **Reports.Build**. | Granted to Analyst, Reviewer, Section Head, QC Manager, and QA. | | | |
| 2 | Check the default grants for **Reports.Share**. | Granted to Section Head, QC Manager, and QA only. | | | |
| 3 | Attempt a builder export as the user with **Reports.Build** and no **Data.Export**. | Refused. The **Export CSV**, **Export Excel**, and **Export PDF** buttons are not shown to that user, and the server refuses the export request. | | | |
| 4 | Attempt to share a report as an Analyst. | Refused with "You do not have permission to share reports." (code `Reports.SharePermissionRequired`). | | | |

**Note for reviewers:** The default grants in step 1 and step 2 are stored in the seed data and must be compared with the approved role matrix. The design specification also mentions "all laboratory roles" for building; the functional specification and the seed data name five roles. Record the decision.

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-RPT-06

**ID:** OQ-RPT-06

**Requirements:** URS-RPT-019

**FS reference:** FS-RPT-018

**Objective:** Verify saved report lifecycle: naming, list caps, visibility, owner-only changes, optimistic concurrency, copy, removed fields, unreadable definitions, and audit capture.

**Preconditions and test data:** Owner A and user B (not shared). A saved report owned by A. A saved report whose definition includes a field that is no longer in its dataset. A saved report with a definition that cannot be read.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | As Owner A, save a report with a 201-character name. | Refused. The name must be 1 to 200 characters after trimming. | | | |
| 2 | As Owner A, save a report named the same as an existing report of Owner A. | Refused. Names are unique per owner. | | | |
| 3 | As user B, request the saved report of Owner A. | Not found (`404`, code `Reports.SavedReportNotFound`). | | | |
| 4 | As user B, try to update or delete the report after it is shared with B (read-only). | Refused with code `Reports.OwnerOnly`. | | | |
| 5 | As Owner A, update the report using an old version. | Refused because the version is stale. The stored report is unchanged. | | | |
| 6 | As user B, copy the shared report. | A new personal report owned by B is created with no shares. | | | |
| 7 | Open the report with the removed field. | The removed field is listed as removed, and the report runs without it. | | | |
| 8 | Open the report with the unreadable definition. | The report is returned with `SpecUnreadable = true`. Preview and export are refused with code `Reports.SpecUnreadable`. | | | |
| 9 | Check the audit trail after steps 2 to 6. | Create, update, and delete actions for the report and its shares are recorded. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-RPT-07

**ID:** OQ-RPT-07

**Requirements:** URS-RPT-020

**FS reference:** FS-RPT-019

**Objective:** Verify sharing rules and that shared reports run with the reader's own access.

**Preconditions and test data:** Owner A with **Reports.Share** and access to Laboratory 1 only. Reader B with access to Laboratory 1 only. A report owned by A that shows results from Laboratory 1 and Laboratory 2.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | As Owner A, share the report with Laboratory 1. Then open it as Reader B and run the preview. | Shared. Reader B sees only Laboratory 1 rows. | | | |
| 2 | As Owner A, share the report with **Everyone** without access to view all laboratories. | Refused with "Sharing a report with everyone requires access to view all laboratories." (code `Reports.ShareEveryoneRequiresViewAll`). | | | |
| 3 | As Owner A, share with Laboratory 2 (not readable by A). | Refused with code `Reports.ShareSectionNotReadable`. | | | |
| 4 | As Owner A, call unshare with no target. | Refused with code `Reports.ShareTargetRequired`. | | | |
| 5 | As Owner A without **Reports.Share**, call unshare for an existing share. | Accepted. The share is removed. | | | |
| 6 | Remove Owner A's access to Laboratory 1. Then open the report as Reader B. | Existing share is kept. Reader B sees only the rows Reader B can still read. | | | |
| 7 | Send two share requests at the same time for the same target. | One share is created. The second request is treated as success. | | | |
| 8 | Check the audit trail. | Share and unshare actions are recorded with the user. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-RPT-08

**ID:** OQ-RPT-08

**Requirements:** URS-RPT-021

**FS reference:** FS-RPT-020

**Objective:** Verify the Media lots dataset: scope, default exclusions, history labelling, and fields.

**Preconditions and test data:** Media lots in two laboratories. Lots with approval status Rejected, quality failed, and destroyed. A lot with an evaluation of each type and a lot with no evaluation row.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Run the **Media lots** dataset with no filters. | Only lots in the caller's readable laboratories appear. Rejected, quality-failed, and destroyed lots do not appear. | | | |
| 2 | Run the same report with **Include history**. | The excluded lots appear, and each row shows its history state. | | | |
| 3 | Check a lot with no evaluation row. | The evaluation type shows Growth Promotion. | | | |
| 4 | Check the field list. | No sterility outcome field is offered. | | | |
| 5 | Group by laboratory and count. | Counts match the rows visible to the caller. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-RPT-09

**ID:** OQ-RPT-09

**Requirements:** URS-RPT-021

**FS reference:** FS-RPT-021

**Objective:** Verify the Equipment inventory dataset: section scope including unassigned items, the overdue flag, and the retired state.

**Preconditions and test data:** Equipment in two laboratories and one item with no laboratory (unassigned). One item with a calibration due date before the laboratory date, one with a due date after it, and one retired item. A user with section-restricted access and a user with the view-all permission.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | As the section-restricted user, run the dataset. | Only items in the user's readable laboratories appear. The unassigned item does not appear. | | | |
| 2 | As the view-all user, run the dataset. | The unassigned item appears. | | | |
| 3 | Check the overdue flag for the two calibration dates. | The flag is true for the item due before today and false for the other. The flag matches the module's own overdue result on the equipment screen. | | | |
| 4 | Run the dataset with no filters. | Retired items do not appear. | | | |
| 5 | Run the dataset with **Include history**. | Retired items appear with status Retired. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-RPT-10

**ID:** OQ-RPT-10

**Requirements:** URS-RPT-021

**FS reference:** FS-RPT-022

**Objective:** Verify the Stock lots dataset: scope, stock status, unit rules for quantity totals, and history.

**Preconditions and test data:** Stock lots of the same material in two units. A lot with an expiry date before today, a lot with zero quantity, and a lot with approval status Rejected. Lots with expiry dates on the day boundary in the laboratory time zone.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Sum **Quantity remaining** grouped by material only. | Refused with "Group by both the test and unit before aggregating this field." (code `Reports.MixedUnits`). | | | |
| 2 | Sum **Quantity remaining** grouped by material and unit. | Accepted. Totals are shown per material and unit. | | | |
| 3 | Check the **Stock status** of the expired, zero-quantity, and in-stock lots. | Expired, Depleted, and In stock respectively. | | | |
| 4 | Check the status of a lot whose expiry is on the day boundary, at the laboratory day change. | The status matches the stock status shown on the stock screen. | | | |
| 5 | Run the dataset with no filters, then with **Include history**. | Rejected lots are excluded by default and shown with history state Rejected when history is included. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-RPT-11

**ID:** OQ-RPT-11

**Requirements:** URS-RPT-022

**FS reference:** FS-RPT-023

**Objective:** Verify the Quality records dataset: permission isolation for each record kind, section scope including site-wide records, analyst ownership, and cancelled records.

**Preconditions and test data:** One OOS investigation and one quality record (deviation) in a laboratory. One site-wide quality record with no laboratory. One cancelled quality record. Users: U1 with **Quality.View** only; U2 with **Oos.View** only; U3 as an Analyst with **Quality.View** and no investigate, conclude, or approve permission, who raised one record; and U4 with **Quality.View** and no access to the laboratory of the deviation.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Run the dataset as U1. | Quality records appear, including the site-wide record. No OOS investigation appears. | | | |
| 2 | Run the dataset as U2. | The OOS investigation appears. No quality records appear. | | | |
| 3 | Run the dataset as U3. | Only the record U3 raised or holds an action on appears. | | | |
| 4 | Run the dataset as U4. | The deviation in the other laboratory does not appear. The site-wide record appears. | | | |
| 5 | Run the dataset with no filters, then with **Include history**. | The cancelled record is excluded by default. With history included it appears with history state Cancelled. | | | |
| 6 | Check the **Type** and **Status** values, including an unmapped value if one can be created in test data. | Each type and status is shown with its known name. An unmapped value is shown as Unknown. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-RPT-12

**ID:** OQ-RPT-12

**Requirements:** URS-RPT-023

**FS reference:** FS-RPT-024

**Objective:** Verify the Samples and turnaround dataset: one row per sample and laboratory, half-to-even day rounding, on-time status, incubation, retest clones, and history exclusion.

**Preconditions and test data:** A sample approved in two laboratories with stage times that produce a tie of 0.125 days, and a second sample with 0.625 days. A retest clone sample. A superseded test order. A voided sample that was approved.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Run the dataset and find the sample with stage durations of 0.125 and 0.625 days. | 0.125 days rounds to 0.12 and 0.625 days rounds to 0.62 (half to even). Values match the turnaround KPI for the same sample. | | | |
| 2 | Find the sample with two laboratories. | One row per laboratory. Each row shows its own stage times. | | | |
| 3 | Find the retest clone. | Whole-sample turnaround is empty for the clone row. Its per-laboratory stage times are shown. | | | |
| 4 | Check the on-time status of a laboratory whose review took longer than the 24-hour review limit. | The laboratory is shown as not on time. | | | |
| 5 | Run the dataset with no filters. | Voided and superseded rows are excluded. | | | |
| 6 | Run the dataset with **Include history**. | Superseded rows appear with history state Superseded. Voided rows appear with history state Voided. | | | |
| 7 | Run the dataset as a user with access to one laboratory only. | Rows from the other laboratory do not appear, and grouped counts match the visible rows. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-RPT-13

**ID:** OQ-RPT-13

**Requirements:** URS-RPT-024

**FS reference:** FS-RPT-025

**Objective:** Verify schedule creation, updates, and deletion, recipient and permission rules, laboratory-time calculation with daylight-saving changes, concurrency, and cascade deletion with audit.

**Preconditions and test data:** Owner A with **Reports.Build** and **Reports.Share**. User C with **Reports.Build** only. A laboratory zone with a daylight-saving change in the test period. Two schedules, one for Owner A and one with a recipient user.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | As Owner A, create a daily schedule for the owner only. | Created. The next run time is calculated in laboratory time and stored in UTC. | | | |
| 2 | As User C, create a schedule with another user as recipient. | Refused with code `Reports.ScheduleSharePermissionRequired`. | | | |
| 3 | As Owner A, create a weekly schedule without a weekday. | Refused with code `Reports.ScheduleWeekdayRequired`. | | | |
| 4 | As Owner A, create a monthly schedule with day 29. | Refused with code `Reports.ScheduleDayOfMonthInvalid`. The dialog shows "Choose a day from 1 to 28." | | | |
| 5 | Create a daily schedule with a time inside the daylight-saving gap. | The run is at the first valid time after the gap. | | | |
| 6 | Create a schedule with a time inside the fall-back overlap. | The run happens once, at the first occurrence. | | | |
| 7 | As a user with no access to the saved report, request its schedules. | Not found (`404`, code `Reports.SavedReportNotFound`). | | | |
| 8 | As a shared, non-owner user with **Reports.Build**, change a schedule. | Refused with code `Reports.OwnerOnly`. | | | |
| 9 | Update a schedule with a stale version. | Refused as stale. The stored schedule is unchanged. | | | |
| 10 | Delete the saved report. | Its schedules and recipients are deleted in the same transaction. Each deletion is recorded in the audit trail. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-RPT-14

**ID:** OQ-RPT-14

**Requirements:** URS-RPT-025

**FS reference:** FS-RPT-026

**Objective:** Verify the scheduled run: pre-run checks, snapshot creation, link-only notices, failure handling, pause after three failures, row limit refusal, and audit summary.

**Preconditions and test data:** A due schedule with Owner A and one recipient user. A schedule whose owner has been deactivated. A report that produces more rows than the configured row limit in a test configuration. The background worker enabled with a short interval in the test environment.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Let the due schedule run. | One snapshot is stored. The schedule's next run time moves to the next future run. The failure count is 0. | | | |
| 2 | Check the notice sent to the recipient. | An in-app notice "Scheduled report ready" and an email. The email contains the report name, the run time in laboratory time, and a link only. It does not contain report rows. | | | |
| 3 | Deactivate Owner A and let the schedule become due. | The schedule is paused at once. No snapshot is stored. Neither the next run time nor the last run time is advanced. The failure count is not increased. | | | |
| 4 | Let a schedule fail three times in a row (use a test fault). | After the third failure the schedule is paused. The owner is notified "Scheduled report failed" with an email link to the report. | | | |
| 5 | Let a run exceed the row limit. | The run is refused. No partial snapshot is stored. | | | |
| 6 | Check the audit trail after a successful run. | One summary entry for the snapshot. It includes the row-payload hash. The compressed row data is not copied into the audit trail. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-RPT-15

**ID:** OQ-RPT-15

**Requirements:** URS-RPT-025

**FS reference:** FS-RPT-027

**Objective:** Verify snapshot access and read-time filtering: who can open a snapshot, filtering by the reader's current access, quality record gating, and the no-permission rule for readers.

**Preconditions and test data:** A snapshot with rows from two laboratories, owned by Owner A and copied to recipient user R and to a laboratory L. User X who is not a recipient. A quality record in the snapshot that R may not read.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | As User X, open the snapshot. | Not found (`404`, code `Reports.SnapshotNotFound`). | | | |
| 2 | As recipient R, who has no **Reports.*** permission, open the snapshot. | The snapshot opens. R is not refused for lack of a report permission. | | | |
| 3 | Remove access to one laboratory for R, then open the snapshot again. | Rows from that laboratory are no longer shown. | | | |
| 4 | Open the quality snapshot as R, when R may not read one of the records. | That record is not shown. Grouped totals include only the visible rows. | | | |
| 5 | Open the snapshot as a member of recipient laboratory L who was added after the run. | The snapshot opens and shows rows from the laboratories the member may read. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-RPT-16

**ID:** OQ-RPT-16

**Requirements:** URS-RPT-026

**FS reference:** FS-RPT-028

**Objective:** Verify snapshot retention: the 90-day cut-off, batch deletion, the summary audit per deleted snapshot, survival after the saved report is deleted, and the enable switch.

**Preconditions and test data:** Snapshots dated 89, 90, and 91 days before the test time, and more than 100 snapshots older than the cut-off. A saved report that has snapshots. The retention worker enabled with a short interval in the test environment.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Run the retention job. | Snapshots older than 90 days are deleted. The 89-day snapshot is kept. The boundary is strict: a snapshot at exactly the cut-off is not deleted. | | | |
| 2 | Check the number of deleted snapshots when more than 100 are old. | All old snapshots are deleted in batches of 100. | | | |
| 3 | Check the audit trail. | One summary entry per deleted snapshot, with the snapshot ID and row-payload hash. | | | |
| 4 | Delete a saved report that has a snapshot still within retention. | The snapshot is kept until the retention period ends. | | | |
| 5 | Set the retention switch to off and let the job run. | No snapshot is deleted. | | | |
| 6 | Force a failure during a batch deletion. | The whole batch is rolled back, including its audit entries. No snapshot is partly deleted. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-RPT-17

**ID:** OQ-RPT-17

**Requirements:** URS-RPT-001

**FS reference:** FS-RPT-029

**Objective:** Verify that the archived copy of a sample report follows laboratory scope: opened only by a user who has access to all of the sample's laboratories, listed without detail for a user who has access to some, and not shown to a user who has access to none.

**Preconditions and test data:** An approved sample "SMP-0001" tested in two laboratories, Laboratory A and Laboratory B, so that an archived copy exists. Users: "Analyst AB" with access to both laboratories, "Analyst A" with access to Laboratory A only, "Analyst B" with access to Laboratory B only, "Analyst C" with access to neither, and "QA Viewer" holding the permission to view all laboratory sections. A second sample "SMP-0002" tested in Laboratory A only. A sample "SMP-0003" whose laboratories cannot be determined, if the test environment can produce one.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Sign in as "Analyst AB". Open the sample report of "SMP-0001". In the archived copies block, click Download. | The row shows the reason, the person, the date and the size. The PDF downloads. | | | |
| 2 | Sign in as "QA Viewer" and repeat step 1. | The same row is shown and the PDF downloads. | | | |
| 3 | Sign in as "Analyst A" and open the sample report of "SMP-0001". | The archived copies block shows a row "Archived copy" with its date and the text "You need access to all of this sample's laboratories to open it". The row shows no reason, person, file name, size or hash, and has no Download control. | | | |
| 4 | As "Analyst A", request the download of the archived copy directly through the application programming interface (for example with a browser developer tool). | The request is refused with status 403 and the message "You need access to all of this sample's laboratories to open its archived copy." (code `Report.ArchiveNeedsAllLaboratories`). No file is returned. | | | |
| 5 | Repeat steps 3 and 4 as "Analyst B". | The same result as for "Analyst A". | | | |
| 6 | Sign in as "Analyst C". "Analyst C" cannot open the sample report page of "SMP-0001", so use a browser developer tool (or a REST client with the same sign-in) to list the archived copies of "SMP-0001" and to request the copy directly. | The list is empty. The direct request answers 404, with the same text as a request for an archive number that does not exist. | | | |
| 7 | Sign in as "Analyst A" and open the sample report of "SMP-0002". Click Download. | The PDF downloads: "Analyst A" has access to every laboratory of this sample. | | | |
| 8 | As "Analyst C", open the report of a media lot and of a cryovial batch that has an archived copy, and download the copy. | Both download as before; laboratory scope is not applied to these. | | | |
| 9 | As "Analyst A", list and request the archived copy of "SMP-0003" with a browser developer tool (the report page is not available to a user without a readable laboratory). As "QA Viewer", list and request the same copy. | "Analyst A" gets an empty list and 404. "QA Viewer" can list and download it. | | | |
| 10 | Check the audit trail after steps 1 to 9. | No entry records the download itself (known: downloads are not audited). The archived rows, their hashes and the audit entries written when the copies were made are unchanged. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**
