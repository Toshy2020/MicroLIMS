## 52. Self-Service Reports

*Draft — pending approval. Author: AI agent (Claude Haiku), draft from code. Not yet reviewed by a Section Head or QA.*

### Build a report

Use the **Builder** tab on the **Reports** page to build your own report from one dataset. Building needs the **Reports.Build** permission (by default: Analyst, Reviewer, Section Head, QC Manager, and QA).

> **Note for reviewers:** The permission is named here as it is stored (**Reports.Build** and **Reports.Share**). Confirm the label that administrators see on the permission screens before approval. (GAP-RPT-01)

Datasets (choose one under **Dataset**):

- **Results**
- **Media lots**
- **Equipment inventory**
- **Stock lots**
- **Sample turnaround**
- **Quality records**

1. Open the **Builder** tab.
2. Under **Dataset**, choose a dataset.
3. Under **Columns**, select **Add column** and choose a field. Use **Move up**, **Move down**, and **Remove** to change the order.
4. Under **Filters**, select **Add filter**. Choose a field and an operator, then enter a value. Use **Add value** for a list of values.
5. For a date field, use **Last N days** to filter the most recent days.
6. Under **Grouping and aggregates**, choose up to two group levels. Add aggregates with **Add aggregate**: **Count**, **Sum**, **Average**, **Minimum**, or **Maximum**.
7. Under **Sort**, select **Add sort** to sort by up to five fields.
8. Optional: under **Chart**, choose **Bar**, **Line**, or **Pie**, then a chart category and a chart value. The chart uses grouped results.
9. Select **Run preview**.

### What you see in the preview

- The preview shows the first 100 rows, or the first 100 groups.
- When there are more rows, the preview shows: "Preview limited to the first 100 rows. Export for the full report."
- When the server returns no rows, the preview shows: "The server returned no rows."
- Every date column shows the laboratory time zone in its heading.
- The **Reported value** column shows each result exactly as it was recorded.
- Numeric value, detection limit, and calculated columns (sum, average, minimum, maximum) are numbers. On screen they may drop trailing zeros, so 1.20 shows as 1.2.
- Exported CSV, Excel, and PDF files keep the exact stored values.
- A chart plots the groups returned by the preview.

### Scope and history

- Every dataset shows only rows from laboratories you may read. The system applies this rule before it groups or totals anything.
- Results show current results by default. Select **Include history** to add superseded, invalidated, and voided results. Each row then shows its history state.
- Media lots exclude rejected, quality-failed, and destroyed lots by default.
- Equipment inventory excludes retired instruments by default.
- Stock lots exclude rejected lots by default.
- Sample turnaround excludes voided and superseded samples by default.
- Quality records exclude cancelled records by default.
- Quality records also follow the same rules as the module they come from. For example, a user who does not hold the permission to view OOS investigations does not see them in a report.

### Units and grouping

- A result value is never averaged across different tests or units.
- To sum or average a value that has a unit, group the report by both the test and the unit.
- If you try to aggregate without this grouping, the report is refused with: "Group by both the test and unit before aggregating this field."

### Save, copy, and reload

1. Enter a **Report name** (1 to 200 characters, unique for you).
2. Select **Save report**. The message "Report saved" confirms the save.
3. To change a saved report, reopen it, make the change, and save again. If someone else changed the report in the meantime, the save is refused. Reload the saved report with **Reload saved report** and check your changes again.
4. To keep a copy of a report that was shared with you, select **Copy to my reports**. The copy is yours and is not shared.
5. A report that was shared with you is read-only. The screen shows: "This shared report is read-only."

If a saved report uses a field that is no longer available in its dataset, the field is shown as "(removed)" and the report runs without it. If the saved definition can no longer be read, the screen shows: "This saved report's definition can no longer be read."

### My reports

Open the **My reports** tab to see:

- **Mine**: reports you saved. The list shows the most recently updated reports first. If the list is shortened, the screen shows: "The server returned the most recently updated reports. Older reports may be omitted."
- **Shared with me**: reports other users shared with you.

For each report you can select:

- **Copy to my reports**
- **Schedules** (see the schedule section below)
- **Share** (only if you may share)
- **Delete**

Only the owner can change or delete a report. Deleting asks: "Delete saved report?" Deleting a report also deletes its schedules and their recipients. Snapshots of earlier runs are kept until their retention period ends (see below).

### Share a report

Sharing needs the **Reports.Share** permission (by default: Section Head, QC Manager, and QA).

1. Open **My reports** and select **Share** on the report.
2. Choose one or more laboratories, or select **Everyone**.
3. Select **Share**.

- You can share only with laboratories you can read. Only users who may view all laboratories see **Everyone**.
- A shared report runs with the reader's own access. A reader never sees rows that they could not see in the normal screens.
- Sharing a report needs the **Reports.Share** permission. The owner of a shared report can always stop sharing it, even without that permission.
- To remove a share, select **Unshare from** the laboratory or **Everyone**. The owner can remove a share without the sharing permission.
- Only the owner can share, unshare, change, or delete a report. Other users see: "Only the report owner can modify, share or delete this saved report."
- If you do not have the sharing permission, you see the message: "You do not have permission to share reports."
- Changes to shared reports are recorded in the audit trail.

### Export a report

Exporting needs the **Reports.Build** permission and the **Data.Export** permission.

1. Run the report or open the saved report.
2. Select **Export CSV**, **Export Excel**, or **Export PDF**.

- Files are produced on the server.
- Each file starts with a header that shows the report name, dataset, filters, the user who exported it, the time, the laboratory time zone, and the row count.
- A CSV file is saved in UTF-8 with a byte-order mark.
- An Excel file has typed columns and an About sheet with the same header.
- The export is recorded in the data export log before the file is released.
- The row limit is set by the system configuration (50,000 rows by default). If the report is larger, no file is made. The message is: "Narrow the filters to 50,000 rows or fewer." (The message shows the limit that is set.)
- Exports that a user runs with the same filters as on-screen tables (results, media and GPT, reference strains, KPI and control chart exports) are also produced on the server and recorded.

> **Note for reviewers:** The control chart image (PNG) download is still made in the browser and is not recorded in the data export log. This was decided by the user and is pending acceptance by Site QA. (GAP-RPT-02)

### Schedule a report

Use **Schedules** on the **My reports** tab to run a saved report on a set time. The **Schedules** dialog lists existing schedules and has **Create schedule**.

1. Choose **Frequency**: **Daily**, **Weekly**, or **Monthly**.
2. For **Weekly**, choose the **Weekday**.
3. For **Monthly**, enter the **Day of month**. Choose a day from 1 to 28.
4. Enter the time. The time is in laboratory time, and the zone is shown in the label.
5. Select **Create schedule**.

Recipients:

- You always receive the report. The text "You will receive this report." appears in the dialog.
- The **Other users** and **Laboratories** fields appear only if you may share. Use them to add recipients.
- Each recipient user must be active.
- Each laboratory must be active and readable by you.
- Scheduling for yourself needs the **Reports.Build** permission. Scheduling for anyone else also needs the **Reports.Share** permission.

How runs happen:

- Each run uses the owner's access.
- Times are calculated in laboratory time, including daylight-saving changes. When the clocks move forward and the time falls in the missing hour, the run happens at the first valid time after the gap. When the clocks move back and the time happens twice, the run happens once, at the first occurrence.
- If the system was not running at the scheduled time, the missed run happens once. The next run is the next future time.
- Each run stores a snapshot of the report rows and the filters used.
- Each recipient gets an in-app notification, titled "Scheduled report ready", and an email.
- The email contains only the report name, the run time in laboratory time, and a link. It does not contain report data. The recipient signs in and opens the link to see the snapshot with their own access.

Pauses and failures:

- The schedule shows **Active** or **Paused**, and the number of **Consecutive failures**.
- After three failed runs in a row, the schedule pauses. The owner receives the notification "Scheduled report failed" and an email with a link to the report.
- A schedule is paused at once, without a run, if its owner is deactivated, loses the permission it needs, or a recipient laboratory can no longer be read by the owner. The owner is told only if the owner is still active.
- To restart a paused schedule, select **Resume**. The system checks the recipients again before the schedule is restarted.
- To delete a schedule, select **Delete** and confirm "Delete this report schedule?"

Validation messages in the schedule dialog:

- "Choose a day from 1 to 28."
- "The schedule could not be saved. Try again." (when the save fails)
- "The schedule action failed. Try again." (when resume or delete fails)

### Snapshots and retention

- A snapshot holds the rows of one scheduled run, stored in compressed form, with the filters used and the run time.
- Open a snapshot from the link in an email or notification. The screen **Report snapshot** shows "Run at [time] ([zone])".
- Only the owner, the recipients, and current members of the recipient laboratories can open a snapshot. Anyone else sees: "Snapshot not found or no access."
- Each time a snapshot is opened, the system removes the rows that the reader may not see now. This applies to laboratories and to quality records that depend on the reader's permissions or ownership. Totals and groups are then calculated from the rows that remain.
- Snapshots are kept for 90 days by default. A background job deletes snapshots older than that.
- If the saved report is deleted, its snapshots are still kept until the retention period ends.
- Each deleted snapshot gets a summary entry in the audit trail. The summary includes a hash of the rows, not the rows.

### Audit trail

- Saving, changing, sharing, unsharing, copying, and deleting saved reports are recorded in the audit trail.
- Creating and changing schedules and their recipients is recorded in the audit trail.
- Snapshot rows are not copied into the audit trail. Each run adds one summary entry instead.

### Errors

| Situation | What you see |
|---|---|
| The preview cannot run | "Could not run the preview." |
| The report cannot be exported | "Could not export the report." |
| The report cannot be saved | "Could not save the report." |
| The report cannot be copied | "Could not copy the report." |
| The report builder cannot load | "Could not load the report builder." |
| The report row limit is reached | "Narrow the filters to 50,000 rows or fewer." |
| Aggregation mixes tests or units | "Group by both the test and unit before aggregating this field." |
| A report action fails | "The report action failed. Try again." |
| You are not the owner | "Only the report owner can modify, share or delete this saved report." |
| You may not share | "You do not have permission to share reports." |
| Everyone is chosen without access to all laboratories | "Sharing a report with everyone requires access to view all laboratories." |
| You may not schedule | "You do not have permission to schedule reports." |
| A snapshot is not available to you | "Snapshot not found or no access." |

### What happens next

- A saved report can be shared, scheduled, and exported at any time while you keep the permissions it needs.
- If you lose access to a laboratory, you no longer see its rows in reports or snapshots, even if the report was shared with you.
