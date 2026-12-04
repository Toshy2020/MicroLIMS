# FS-STB Functional Specification

| Field | Value |
|---|---|
| Document number | FS-STB |
| Title | Stability study functional specification |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent, draft from D3 design |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-03 | AI coding agent | First draft from the approved D3 design. |

## Functions

### FS-STB-001
**Satisfies:** URS-STB-001
**Function:** The R&D Manager system role receives Stability.View, Stability.Approve, Sections.ViewAll, Samples.TrackAll, Dashboards.LabOverview, Kpi.View, Messages.Use and Discussions.View. A role of this type or holding Stability.Approve is subject to the same permission incompatibilities as QA. Study operations are section-scoped. QA and R&D Manager can read across sections.
**Code:** `backend/MicroLIMS.Shared/Constants/SegregationOfDutiesRules.cs`, `backend/MicroLIMS.Application/Services/RoleService.cs`
**Verified by:** Proposed PostgreSQL and architecture verification

### FS-STB-002
**Satisfies:** URS-STB-002
**Function:** The condition register starts with 25 °C ± 2 °C at 60% RH ± 5%, 30 °C ± 2 °C at 65% or 75% RH ± 5%, 40 °C ± 2 °C at 75% RH ± 5%, 5 °C ± 3 °C and −20 °C ± 5 °C. Only a stability approver may maintain it. A condition used by an approved protocol may only be deactivated. Updates use record version checks.
**Code:** `backend/MicroLIMS.Application/Services/Stability/StorageConditionService.cs`
**Verified by:** Proposed PostgreSQL and architecture verification

### FS-STB-003
**Satisfies:** URS-STB-003
**Function:** Protocol numbers use STB-{yyyy}-{seq:D3} and an advisory lock spanning allocation and insertion in the laboratory year. The database protects copied specification rows and restricts approved protocol child mutations to approved amendments for that protocol. An item referenced by any stability protocol cannot be deleted.
**Code:** `backend/MicroLIMS.Application/Services/Stability/StabilityProtocolNumbering.cs`, `backend/MicroLIMS.Persistence/Migrations/20261203215848_AddStabilityProtocols.cs`, `backend/MicroLIMS.Application/Services/ItemService.cs`
**Verified by:** Proposed PostgreSQL and architecture verification

### FS-STB-004
**Satisfies:** URS-STB-004
**Function:** Sample-level resolution uses the linked pull's limit set and applies the existing grade and stage rules. Recorded results retain the specification row and limits used. Routine queries exclude protocol rows.
**Code:** `backend/MicroLIMS.Application/Services/SpecificationLookup.cs`, `backend/MicroLIMS.Application/Abstractions/Persistence/SpecificationQueries.cs`
**Verified by:** Proposed PostgreSQL and architecture verification

### FS-STB-005
**Satisfies:** URS-STB-005
**Function:** The Section Head of the study laboratory signs the finished-product protocol and amendments as author. A different R&D Manager signs approval. Protocol approval requires batches, conditions, time points, tests and unit counts and copies applicable stability-stage or general specification rows. An approved limit amendment creates a new set for future pulls. Signed discontinuation cancels open pulls in scope and records a reason.
**Code:** `backend/MicroLIMS.Application/Services/Stability/StabilityProtocolService.cs`, `backend/MicroLIMS.Application/Services/Stability/StabilityAmendmentService.cs`
**Verified by:** Planned verification

### FS-STB-006
**Satisfies:** URS-STB-006
**Function:** Analysts and Section Heads with Stability.Pull record placements. Placement requires an approved protocol, the assigned chamber condition, current calibration and sufficient units for planned pulls and spares. An absent calibration due date counts as current (CONF-003). The nominal target is the placement date plus calendar months, clamped to month end. Month zero always stays on the placement date. For a later target on a non-working day, use the previous working day if it falls inside the approved window. Otherwise keep the nominal target. Windows are calculated from the nominal target and never shift. A non-working target alone never prevents placement. Inventory tracks units by placement and chamber. Placement and moves use chambers in the protocol laboratory. Moves require a reason and a destination with the same assigned condition and current calibration. Shortfall compares the total units left across chambers with the units and spares needed by remaining pulls.
**Code:** `backend/MicroLIMS.Application/Services/Stability/ChamberService.cs`, `backend/MicroLIMS.Application/Services/Stability/StabilityPlacementService.cs`, `backend/MicroLIMS.Application/Services/Stability/StabilitySchedule.cs`
**Verified by:** Planned verification

### FS-STB-007
**Satisfies:** URS-STB-007
**Function:** An in-window pull atomically records units and receives one sample with the approved tests, batch details, stability stage, cause and assigned limits. It checks available units and calibration for the selected chamber. An expired calibration requires a signed Section Head justification and a sample warning. An approved release sample of the same item and batch can be linked at time zero with a signature. New and retained-sample OOS retests share the stability pull and its assigned limits. The pull allows one original sample.
**Code:** `backend/MicroLIMS.Application/Services/Stability/StabilityPullService.cs`, `backend/MicroLIMS.Application/Workflows/ProductWorkflowEngine.cs`, `backend/MicroLIMS.Application/Services/RetestSampleFactory.cs`
**Verified by:** Planned verification

### FS-STB-008
**Satisfies:** URS-STB-008
**Function:** A missed-window pull is closed to execution and creates one linked deviation. Its units remain in inventory. My Work uses the laboratory's working-day reminder setting. The Section Head, R&D Manager and QA receive notifications. A chamber excursion links affected studies to a deviation, whose disposition governs whether pulls proceed.
**Code:** `backend/MicroLIMS.API/BackgroundServices/StabilityPullWorker.cs`, `backend/MicroLIMS.Application/Services/Stability/StabilityDeviationService.cs`, `backend/MicroLIMS.Application/Services/Stability/StabilityReminders.cs`, `backend/MicroLIMS.Application/Services/MyWork/Sources/StabilityPullSource.cs`
**Verified by:** Planned verification

### FS-STB-009
**Satisfies:** URS-STB-009
**Function:** The study reports effective results by condition, batch, time point and test, with trends and a logged CSV export. The report captures the protocol, amendments, inventory, linked investigations and attachments. Completion requires resolved pulls, a signed Section Head conclusion and approval by a different R&D Manager. Issuance freezes the snapshot and displays each signer's printed name, time with zone and signature meaning. External shelf-life evaluations can be attached.
**Code:** `backend/MicroLIMS.Application/Services/Stability/StabilityResultsService.cs`, `backend/MicroLIMS.Application/Services/Stability/StabilityReportService.cs`, `backend/MicroLIMS.API/Controllers/Stability/StabilityReportsController.cs`
**Verified by:** Planned verification

### FS-STB-010
**Satisfies:** URS-STB-010
**Function:** Authorized users can access the conditions register, study editor, placement and pull forms, results grid, trends, reports and stability identifiers on linked samples.
**Code:** `backend/MicroLIMS.API/Controllers/Stability/StorageConditionsController.cs`, `backend/MicroLIMS.API/Controllers/Stability/StabilityProtocolsController.cs`, `backend/MicroLIMS.API/Controllers/Stability/StabilityOperationsController.cs`, `backend/MicroLIMS.API/Controllers/Stability/StabilityReportsController.cs`
**Verified by:** Planned verification
