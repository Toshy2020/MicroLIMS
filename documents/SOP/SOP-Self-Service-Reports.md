# Self-Service Reports

**Draft template — not approved. Status: Draft — pending approval.**

Author: AI agent (Claude Haiku), draft from code. Complete the `[SITE: ...]` placeholders and obtain QA approval before placing this SOP into operational use.

## 1. Purpose

This procedure defines how users build, save, share, schedule, export and retain self-service reports in MicroLIMS (`URS-RPT-013` to `URS-RPT-026`).

## 2. Scope

Applies to the report datasets Results, Media lots, Equipment inventory, Stock lots, Sample turnaround and Quality records, and to the saved reports, shares, schedules, scheduled snapshots and exports built on them, across `[SITE: laboratory sections using self-service reports]`.

## 3. Responsibilities

- **Report builders (analysts, reviewers, Section Heads, QC Managers, QA)** build and save reports only for data they are allowed to read, and check the row count and filters before they export or share.
- **Section Heads, QC Managers and QA** (by default, holders of the sharing permission) decide which laboratories or users a report is shared with. `[SITE: confirm the sharing approvers]`
- **Schedule owners** keep the recipients of their schedules correct and respond to failure notices.
- **System administrators** set `Reports:MaxExportRows` and `Reports:SnapshotRetentionDays` and confirm the retention job is running. `[SITE: confirm the approved values]`
- **Document Control** keeps this SOP current.

## 4. Procedure

### 4.1 Building reports

1. Build the report on the **Builder** tab from one dataset. Use only the fields and filters needed for the question.
2. Run the preview. The preview shows at most the first 100 rows or groups. Do not use the preview as the report of record.
3. Do not average or sum a result across different tests or units. When the server refuses an aggregate, group by both the test and the unit.
4. Use **Include history** only when superseded, invalidated, voided, rejected, cancelled or retired records are needed for the question. Labelled history rows must be explained in the report notes.

### 4.2 Saving and copying

1. Save the report with a name that describes its purpose. Names are unique per owner.
2. Do not edit a report that others depend on without telling them. A shared report is read-only for its readers; a reader who needs a different version copies it.
3. When a saved report shows "(removed)" fields, update the report before using its results.

### 4.3 Sharing

1. Share only with laboratories or users who need the data for their work. `[SITE: sharing approval rule]`
2. Use **Everyone** only where the sharer may view all laboratories and the content is appropriate for all readers.
3. A shared report runs with each reader's own access. Readers see only the rows they are allowed to see.
4. The owner removes a share when it is no longer needed. The owner may stop sharing at any time.

### 4.4 Exports

1. Export only the report that is needed. Each export is recorded in the data export log with the user, time, filters and row count.
2. Exports above the row limit are refused. Narrow the filters and export again; do not split files to bypass the limit.
3. Each file carries a header with the report name, dataset, filters, user, time and laboratory time zone. Keep the file with its header.
4. The control chart PNG download is not recorded in the data export log. Record any use of it on the chart report. `[SITE: approved handling of the unrecorded PNG download]`

### 4.5 Scheduling

1. Create a schedule only for a report that has been reviewed. Choose the frequency and laboratory time.
2. Check the recipients. Recipient users must be active, and recipient laboratories must be readable by the owner.
3. A schedule pauses at once if the owner is deactivated or loses the needed permission. A schedule pauses after three consecutive failed runs. The owner receives a notice and must investigate and then select **Resume** only after the cause is resolved. `[SITE: deviation or escalation route for a paused schedule]`
4. Notices are links only. Open the report with your own sign-in. A notice or email is not evidence that a result was reviewed.

### 4.6 Snapshots and retention

1. A snapshot is the stored result of one scheduled run. It is kept for `Reports:SnapshotRetentionDays` days (default 90), including after the saved report is deleted, and is then deleted automatically.
2. When a snapshot is opened, rows the reader may not see now are removed before totals are calculated. Totals on a snapshot may therefore differ from the original run. Record this when a snapshot is used as evidence.
3. `[SITE: retention period for snapshots used as evidence, and the approved method of keeping them longer]`
4. Each deletion is recorded in the audit trail as a summary entry.

### 4.7 Display precision

The Reported value column always shows each result exactly as it was recorded. The numeric value, detection limit and calculated columns (sum, average, minimum, maximum) may drop trailing zeros on screen (1.20 shows as 1.2). Exported CSV, Excel and PDF files keep the exact stored values. Use the export for any record that needs the exact recorded precision.

## 5. Records

- Saved reports, shares, schedules and their recipients are recorded in the audit trail.
- Exports are recorded in the data export log.
- Snapshots are kept for the retention period. Their rows are not copied into the audit trail.

## 6. Open site decisions

- `[SITE: confirm the approved values for the row limit and the snapshot retention period]`
- `[SITE: confirm which laboratories may use Everyone]`
- `[SITE: decide how the unrecorded control chart PNG download is handled]` (CONF-249, pending Site QA acceptance)
- `[SITE: confirm the permission labels and default roles shown in the administration screens]`
