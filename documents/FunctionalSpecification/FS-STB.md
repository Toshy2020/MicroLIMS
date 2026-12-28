# FS-STB Functional Specification

| Field | Value |
|---|---|
| Document number | FS-STB |
| Title | Stability study functional specification |
| Version | 0.3 |
| Status | Draft |
| Author | AI coding agent, draft from D3 design |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-03 | AI coding agent | First draft from the approved D3 design. |
| 0.2 | 2026-12-23 | AI coding agent | G89: a voided stability sample is replaced by a new pull or the time point is closed as missed (FS-STB-007, FS-STB-008, FS-STB-009). |
| 0.3 | 2026-12-25 | AI coding agent | W5-3.4a: study page sections, batch and condition choice, lasting refusals and the draft editor (FS-STB-010). |

## Functions

### FS-STB-001
**Satisfies:** URS-STB-001
**Function:** The R&D Manager system role receives Stability.View, Stability.Approve, Sections.ViewAll, Samples.TrackAll, Dashboards.LabOverview, Kpi.View, Messages.Use and Discussions.View. A role of this type or holding Stability.Approve is subject to the same permission incompatibilities as QA. Study operations are section-scoped. QA and R&D Manager can read across sections.
**Code:** `backend/MicroLIMS.Shared/Constants/SegregationOfDutiesRules.cs`, `backend/MicroLIMS.Application/Services/RoleService.cs`
**Verified by:** OQ-STB-01 and FS-STB-001 automated tests

### FS-STB-002
**Satisfies:** URS-STB-002
**Function:** The condition register starts with 25 °C ± 2 °C at 60% RH ± 5%, 30 °C ± 2 °C at 65% or 75% RH ± 5%, 40 °C ± 2 °C at 75% RH ± 5%, 5 °C ± 3 °C and −20 °C ± 5 °C. Only a stability approver may maintain it. A condition used by an approved protocol may only be deactivated. Updates use record version checks.
**Code:** `backend/MicroLIMS.Application/Services/Stability/StorageConditionService.cs`
**Verified by:** OQ-STB-02 and FS-STB-002 automated tests

### FS-STB-003
**Satisfies:** URS-STB-003
**Function:** Protocol numbers use STB-{yyyy}-{seq:D3} and an advisory lock spanning allocation and insertion in the laboratory year. The database protects copied specification rows and restricts approved protocol child mutations to approved amendments for that protocol. An item referenced by any stability protocol cannot be deleted.
**Code:** `backend/MicroLIMS.Application/Services/Stability/StabilityProtocolNumbering.cs`, `backend/MicroLIMS.Persistence/Migrations/20261203215848_AddStabilityProtocols.cs`, `backend/MicroLIMS.Application/Services/ItemService.cs`
**Verified by:** OQ-STB-03 and FS-STB-003 automated tests

### FS-STB-004
**Satisfies:** URS-STB-004
**Function:** Sample-level resolution uses the linked pull's limit set and applies the existing grade and stage rules. Recorded results retain the specification row and limits used. Routine queries exclude protocol rows.
**Code:** `backend/MicroLIMS.Application/Services/SpecificationLookup.cs`, `backend/MicroLIMS.Application/Abstractions/Persistence/SpecificationQueries.cs`
**Verified by:** OQ-STB-04 and FS-STB-004 automated tests

### FS-STB-005
**Satisfies:** URS-STB-005
**Function:** The Section Head of the study laboratory signs the finished-product protocol and amendments as author. A different R&D Manager signs approval. Protocol approval requires batches, conditions, time points, tests and unit counts and copies applicable stability-stage or general specification rows. An approved limit amendment creates a new set for future pulls. Signed discontinuation cancels open pulls in scope and records a reason.
**Code:** `backend/MicroLIMS.Application/Services/Stability/StabilityProtocolService.cs`, `backend/MicroLIMS.Application/Services/Stability/StabilityAmendmentService.cs`
**Verified by:** OQ-STB-05 and FS-STB-005 automated tests

### FS-STB-006
**Satisfies:** URS-STB-006
**Function:** Analysts and Section Heads with Stability.Pull record placements. Placement requires an approved protocol, the assigned chamber condition, current calibration and sufficient units for planned pulls and spares. An absent calibration due date counts as current (CONF-003). The nominal target is the placement date plus calendar months, clamped to month end. Month zero always stays on the placement date. For a later target on a non-working day, use the previous working day if it falls inside the approved window. Otherwise keep the nominal target. Windows are calculated from the nominal target and never shift. A non-working target alone never prevents placement. Inventory tracks units by placement and chamber. Placement and moves use chambers in the protocol laboratory. Moves require a reason and a destination with the same assigned condition and current calibration. Shortfall compares the total units left across chambers with the units and spares needed by remaining pulls.
**Code:** `backend/MicroLIMS.Application/Services/Stability/ChamberService.cs`, `backend/MicroLIMS.Application/Services/Stability/StabilityPlacementService.cs`, `backend/MicroLIMS.Application/Services/Stability/StabilitySchedule.cs`
**Verified by:** OQ-STB-06 and FS-STB-006 automated tests

### FS-STB-007
**Satisfies:** URS-STB-007
**Function:** An in-window pull atomically records units and receives one sample with the approved tests, batch details, stability stage, cause and assigned limits. It checks available units and calibration for the selected chamber. An expired calibration requires a signed Section Head justification and a sample warning. An approved release sample of the same item and batch can be linked at time zero with a signature. New and retained-sample OOS retests share the stability pull and its assigned limits. The pull allows one original sample.

A voided sample can never be used for the study report. When the sample of a pull (or the release sample linked at time zero) is voided, the pull row is left unchanged and read only, and a new pull row of the same placement and time point replaces it. The replacement takes new units from a chamber with the same unit, chamber and calibration checks as a normal pull, and receives a new sample. Inside the pull window the replacement needs Stability.Pull. After the window the replacement also needs Stability.Manage, a reason and the signer's password; a deviation is raised and linked to the new row, and the real pull date is kept and shown as late. When the calibration has also expired, one password covers both signatures and both reasons are recorded. At time zero another approved release sample of the same item and batch is linked on a new row with a signature. A pull is replaced at most once, and a voided replacement can itself be replaced. Only the row that nobody replaces counts for the results grid, trends, export, report, reminders and units; the units of a voided pull stay counted as taken. The server decides whether the replacement action is offered. The same applies when the retest sample whose result the report would use (the signed retest plan's reportable retest, the same selection the results grid uses) is voided: the pull is replaceable and blocks the report until it is pulled again or closed as missed, and the old sample and its retests are no longer used. A voided retest that the report would not use, while a valid reportable retest exists, does not block. Only the tests of the pull's own time point count, so a release sample linked at time zero in several storage conditions is judged for each condition separately. Once the study report is issued nothing can be replaced, re-linked or closed as missed any more, also for a discontinued study. The reason of a late replacement and of closing as missed is at most 3000 characters, longer text is refused and never cut. Report approval locks every sample whose decision it relies on (pulled samples, time-zero release samples and all retest samples made from them) in one descending order, the order in which a retest decision takes them, so a void and an approval cannot run past each other. A voided sample still awaiting replacement is shown as voided in the grid, counts its units as needed and is a My Work task for the people who record pulls.
**Code:** `backend/MicroLIMS.Application/Services/Stability/StabilityPullService.cs`, `backend/MicroLIMS.Application/Workflows/ProductWorkflowEngine.cs`, `backend/MicroLIMS.Application/Services/RetestSampleFactory.cs`
**Verified by:** OQ-STB-07 and FS-STB-007 automated tests

### FS-STB-008
**Satisfies:** URS-STB-008
**Function:** A missed-window pull is closed to execution and creates one linked deviation. Its units remain in inventory. My Work uses the laboratory's working-day reminder setting. The Section Head, R&D Manager and QA receive notifications. A chamber excursion links affected studies to a deviation, whose disposition governs whether pulls proceed.

When no replacement can be pulled for a voided sample (for example because no units are left in the chamber), a Section Head with Stability.Manage closes the time point as missed with a reason and a password signature. A new row with status Missed is created with a linked deviation; it has no sample and takes no units. This is also allowed while the protocol is discontinued, so that its report can still be completed. A late replacement after the pull window raises a linked deviation in the same way.
**Code:** `backend/MicroLIMS.API/BackgroundServices/StabilityPullWorker.cs`, `backend/MicroLIMS.Application/Services/Stability/StabilityDeviationService.cs`, `backend/MicroLIMS.Application/Services/Stability/StabilityReminders.cs`, `backend/MicroLIMS.Application/Services/MyWork/Sources/StabilityPullSource.cs`
**Verified by:** OQ-STB-08 and FS-STB-008 automated tests

### FS-STB-009
**Satisfies:** URS-STB-009
**Function:** The study reports effective results by condition, batch, time point and test, with trends and a logged CSV export. Each trend point carries the status recorded with its result, so the chart marks a result outside its specification without comparing values itself. The report captures the protocol, amendments, inventory, linked investigations and attachments. Completion requires resolved pulls (a pull whose sample is voided, or a time-zero link whose release sample is voided, is not resolved until it is replaced and decided or closed as missed; a time point closed as missed is resolved and the report shows the gap), a signed Section Head conclusion and approval by a different R&D Manager. Issuance freezes the snapshot and displays each signer's printed name, time with zone and signature meaning. The report lists each replaced voided sample with its number, the replacement, the real pull date, late status and the linked deviation, and never uses voided results. The report still lists the OOS investigations of a voided and replaced sample, with their number and outcome and the statement that the sample was voided and replaced, but none of its values. External shelf-life evaluations can be attached.
**Code:** `backend/MicroLIMS.Application/Services/Stability/StabilityResultsService.cs`, `backend/MicroLIMS.Application/Services/Stability/StabilityReportService.cs`, `backend/MicroLIMS.API/Controllers/Stability/StabilityReportsController.cs`
**Verified by:** OQ-STB-09 and FS-STB-009 automated tests

### FS-STB-010
**Satisfies:** URS-STB-010
**Function:** Authorized users can access the conditions register, study editor, placement and pull forms, results grid, trends, reports and stability identifiers on linked samples. The study page shows pulls, results and trends, study design, and amendments and signatures as separate sections; pulls and results show one batch and storage condition at a time, with problems of every placement listed above them. While records are reloaded after a change the page stays in place and its actions are unavailable. A refused action stays on screen until dismissed or retried. The draft editor asks before unsaved changes are left. Every entry window asks before typed entries are discarded. Windows for a pull, a replacement, a closed time point, a time-zero link and a move of units name the batch, storage condition and pack; those for one pull also name its time point, target date and window, and repeat them at the signature. A pull that cannot be recorded is shown read only with the reason from the server.
**Code:** `frontend/src/modules/stability/`, `frontend/src/services/stabilityService.ts`, `backend/MicroLIMS.API/Controllers/Stability/`, `backend/MicroLIMS.Application/Services/Stability/StabilitySampleContext.cs`
**Verified by:** OQ-STB-10 and FS-STB-010 automated tests
