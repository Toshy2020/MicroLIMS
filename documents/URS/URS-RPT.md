# URS-RPT User Requirements Specification

| Field | Value |
|---|---|
| Document number | URS-RPT |
| Title | Reporting, Certificate of Analysis and trending user requirements |
| Version | 0.5 |
| Status | Draft — pending approval |
| Author | Claude (AI agent), draft from code |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-11-12 | Claude (AI agent), draft from code | First draft, written from the code as built. |
| 0.2 | 2026-11-17 | AI coding agent, draft from code | Added the audited CSV export of register rows requirement (URS-RPT-010). |
| 0.3 | 2026-11-25 | AI coding agent, draft from code | Added Certificate of Analysis OOS gate and invalidated-result reporting requirement (URS-RPT-011; Draft — pending approval). |
| 0.4 | 2026-11-25 | AI coding agent, draft from code | Added captured method SOP revision display on sample reports and Certificates of Analysis (URS-RPT-012; Draft — pending approval). |
| 0.5 | 2026-12-09 | AI coding agent, draft from code | Added scheduled report definitions, execution, snapshots, link-only notifications, failure pause, and retention requirements (URS-RPT-024 to URS-RPT-026; Draft — pending approval). |

## Requirements

Each requirement below is a need that the code as built serves. Gaps found in the code are not written as requirements here; they are recorded in the functional specification entries and as conflicts (see `documents/_conflicts/CONF-task8.md`).

### URS-RPT-001
**Requirement:** The system shall limit every report, search, trend, comparison, export and control chart to the laboratory sections the user may read.
**GxP:** Yes
**Serves:** 21 CFR 11.10(d); EU GMP Annex 11 clause 12 (to be confirmed by QA)
**Status:** Active

### URS-RPT-002
**Requirement:** The system shall let a user search, sort and page recorded results and open one result record, with the page size capped.
**GxP:** No
**Serves:** Not applicable
**Status:** Active

### URS-RPT-003
**Requirement:** The system shall show a trend of a count test over time with mean, standard deviation, minimum and maximum, and shall compare subjects for one test.
**GxP:** No
**Serves:** Not applicable
**Status:** Active

### URS-RPT-004
**Requirement:** The system shall refuse a results export that matches more than 10,000 rows, and shall record every export in the data export log with the user, the time, the filter and the row count.
**GxP:** Yes
**Serves:** 21 CFR 11.10(e); EU GMP Annex 11 clause 9 (to be confirmed by QA)
**Status:** Active

### URS-RPT-005
**Requirement:** The system shall decide on the server whether each result on a Certificate of Analysis conforms, shall certify only results that conform, and shall state "Cannot certify" for a result that is missing or has no configured limits.
**GxP:** Yes
**Serves:** 21 CFR 211.188; EU GMP Annex 11 clause 4 (to be confirmed by QA)
**Status:** Active

### URS-RPT-006
**Requirement:** The system shall order the rows of a product, raw material or packaging Certificate of Analysis by laboratory, then by test group, then by the Test Master CoA order.
**GxP:** Yes
**Serves:** Not applicable
**Status:** Active

### URS-RPT-007
**Requirement:** The system shall produce an archived sample report that shows the identity, results, lifecycle timeline and, for each electronic signature, the signer's printed name, the date and time and the meaning.
**GxP:** Yes
**Serves:** 21 CFR 11.50; EU GMP Annex 11 clause 14 (to be confirmed by QA)
**Status:** Active

### URS-RPT-008
**Requirement:** The system shall compute control chart limits, special-cause rule flags and process capability for a series of results on the server.
**GxP:** No
**Serves:** Not applicable
**Status:** Active

### URS-RPT-009
**Requirement:** The system shall apply proposed alert and action limits to water and environmental monitoring configurations only with a written reason and the user's electronic signature, and shall refuse the change if the limits changed after the analysis was loaded.
**GxP:** Yes
**Serves:** 21 CFR 11.50, 11.200; EU GMP Annex 11 clause 14 (to be confirmed by QA)
**Status:** Active

### URS-RPT-010
**Requirement:** The system shall let a user who holds the data export permission export the rows of a register table, or only the rows the user has selected, as a CSV file of at most 5,000 rows; shall write the file as UTF-8 with a byte-order mark; shall stop any cell that a spreadsheet could read as a formula from running as one; and shall not produce the file unless the export has first been logged.
**GxP:** Yes
**Serves:** 21 CFR 11.10(b) (to be confirmed by QA)
**Status:** Active


### URS-RPT-011
*(Draft — pending approval)*
**Requirement:** The system shall block Certificate of Analysis generation while any OOS investigation covering the sample is open or while the reporting rule for multiple signed-plan retest samples after invalidation is unresolved, shall display the OOS investigation number against affected tests on the report, and shall never display an invalidated result as the reported value.
**GxP:** Yes
**Serves:** 21 CFR 211.188, 211.192 (to be confirmed by QA)
**Status:** Active

### URS-RPT-012
*(Draft — pending approval)*
**Requirement:** The system shall display each test order's captured SOP revision (or the reason it was not recorded) on the sample report, and shall list each distinct captured method document revision on the sample report header and Certificate of Analysis along with any newer-revision notice on the certificate screen.
**GxP:** Yes
**Serves:** 21 CFR 211.188; EU GMP Annex 11 clause 4 (to be confirmed by QA)
**Status:** Active


### URS-RPT-013
*(Draft pending approval)*
**Requirement:** The system shall offer predefined report datasets and restrict rows and aggregate results to laboratories the caller can read. The Results dataset shall use stored values and limits, show current results by default, and identify historical results when requested.
**GxP:** Yes
**Serves:** F5 self-service reporting design and R6 decision 1
**Status:** Active



### URS-RPT-014
*(Draft pending approval)*
**Requirement:** The system shall let permitted users select report columns, typed filters, sorting, up to two grouping levels, aggregates and an optional chart. The system shall refuse incompatible operations and aggregates that would mix tests or units.
**GxP:** Yes
**Serves:** F5 self-service reporting design and R6 decision 1
**Status:** Active



### URS-RPT-015
*(Draft pending approval)*
**Requirement:** The system shall show a preview of up to 100 rows or 100 groups under the caller's current access.
**GxP:** Yes
**Serves:** F5 self-service reporting design and R6 decision 1
**Status:** Active



### URS-RPT-016
*(Draft pending approval)*
**Requirement:** The system shall generate CSV, Excel and PDF reports on the server, include report provenance and the row count, and record successful exports before releasing a file. The system shall refuse exports exceeding the configured row limit.
**GxP:** Yes
**Serves:** F5 self-service reporting design and R6 decision 1
**Status:** Active



### URS-RPT-017
*(Draft pending approval)*
**Requirement:** The system shall replace unlogged browser exports for Results, Media GPT, Reference Strains, KPIs and Control Charts with logged server exports that preserve content and access.
**GxP:** Yes
**Serves:** F5 self-service reporting design and R6 decision 1
**Status:** Active



### URS-RPT-018
*(Draft pending approval)*
**Requirement:** The system shall enforce separate permissions for building and sharing reports, and shall require the existing data export permission for builder exports.
**GxP:** Yes
**Serves:** F5 self-service reporting design and R6 decision 1
**Status:** Active



### URS-RPT-019
*(Draft — pending approval)*
**Requirement:** The system shall let permitted users save, rename, update, delete and copy report definitions with optimistic concurrency and owner-only modification, and shall handle saved reports that reference fields removed from a dataset by listing the removed fields and running without them.
**GxP:** Yes
**Serves:** F5 self-service reporting design and R6 decision 1
**Status:** Active



### URS-RPT-020
*(Draft — pending approval)*
**Requirement:** The system shall let report owners who hold the share permission share saved reports with laboratories they can read, or with everyone when they can view all laboratories, shall let report owners unshare their own saved reports without requiring the share permission, and shall run every shared report preview and export under the caller's own access.
**GxP:** Yes
**Serves:** F5 self-service reporting design and R6 decision 1
**Status:** Active



### URS-RPT-021
*(Draft — pending approval)*
**Requirement:** The system shall provide predefined self-service report datasets for Media lots, Equipment inventory and Stock lots, each enforcing its module's laboratory read scope inside the query, computing calibration overdue and stock status with the same rules as the modules against the laboratory clock, and excluding rejected, quarantine-failed, retired or destroyed records by default where those states exist.
**GxP:** Yes
**Serves:** F5 self-service reporting design and R6 decision 1
**Status:** Active



### URS-RPT-022
*(Draft — pending approval)*
**Requirement:** The system shall provide a predefined self-service report dataset for Quality records uniting OOS/excursion investigations and quality events (deviations, CAPAs, change controls and complaints) from stored data, enforcing each module's read permissions, laboratory section scope (including site-wide quality events) and analyst ownership rules inside the query, and excluding cancelled quality events by default unless history is requested.
**GxP:** Yes
**Serves:** F5 self-service reporting design and R6 decision 1
**Status:** Active



### URS-RPT-023
*(Draft — pending approval)*
**Requirement:** The system shall provide a predefined self-service report dataset for Samples and turnaround with one row per sample and laboratory section, restricting rows and aggregates to laboratories the caller can read, computing whole-sample turnaround and per-laboratory stage durations, longest completed incubation, and per-laboratory on-time status using the same rules and half-to-even calendar-day rounding as the turnaround KPIs, and excluding voided samples and retest-superseded rows by default unless history is requested.
**GxP:** Yes
**Serves:** F5 self-service reporting design and R6 decision 1
**Status:** Active

### URS-RPT-024
*(Draft — pending approval)*
**Requirement:** The system shall let the owner of a saved report create, list, update, delete and resume recurring report schedules (daily, weekly on a chosen weekday, or monthly on day 1 to 28) at a laboratory-local time with optimistic concurrency and owner-only access, compute due times in the laboratory time zone including daylight-saving transitions (running a spring-forward gap at the first valid instant after the gap and a fall-back overlap once at its first occurrence), require the report-building permission for self-only schedules and the sharing permission plus active users and active readable laboratories for any other recipient, delete schedules and recipients with audit records in the same transaction when the saved report is deleted, and automatically capture schedule and recipient changes in the audit trail.
**GxP:** Yes
**Serves:** F5 self-service reporting design (section 5.4) and R6 decisions
**Status:** Active

### URS-RPT-025
*(Draft — pending approval)*
**Requirement:** The system shall re-verify owner activity, required scheduling/sharing permissions and active owner-readable recipient laboratories before each run (immediately pausing ineligible schedules without running or advancing failures), execute due active report schedules in the background once per catch-up under the report owner's access up to the configured export row limit (refusing rather than truncating oversized runs), store compressed ungrouped snapshot rows carrying each row's laboratory identifier and dataset gate keys so opening a snapshot filters rows by both the reader's current readable laboratories and dataset permissions/ownership before applying grouping, aggregates and sorting, restrict snapshot access to the owner and the copied recipients or active current members of copied recipient laboratories, send in-app notifications and link-only emails naming only the report, run time with laboratory zone and snapshot link, increment consecutive failures and pause a schedule after three consecutive failures while notifying the owner, retain snapshots until retention when their saved report is deleted, and exclude snapshot payloads from automatic audit capture while recording explicit summary audit entries (including a row-payload hash) in the same transaction.
**GxP:** Yes
**Serves:** F5 self-service reporting design (sections 5.4, 6, 7), R6 decisions, and user-approved audit exclusion (2026-12-09)
**Status:** Active

### URS-RPT-026
*(Draft — pending approval)*
**Requirement:** The system shall automatically delete scheduled report snapshots older than the configured retention period (`Reports:SnapshotRetentionDays`, default 90 days) in a housekeeping background job while recording an explicit summary audit entry in the same transaction for each deleted snapshot.
**GxP:** Yes
**Serves:** F5 self-service reporting design (section 7), R6 decisions, and user-approved audit exclusion (2026-12-09)
**Status:** Active


