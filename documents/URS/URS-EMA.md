# URS-EMA Environmental Monitoring Analytics User Requirements Specification

| Field | Value |
|---|---|
| Document number | URS-EMA |
| Title | Environmental Monitoring Analytics User Requirements Specification |
| Version | 0.2 |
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

## Requirements

### URS-EMA-001
**Requirement:** Maintain an audited, controlled list of room grades. Map each existing free-text value during upgrade and require an active controlled grade for subsequent room saves.
**GxP:** Yes
**Status:** Active

### URS-EMA-002
**Requirement:** Keep versioned site drawings and relative room and water sampling point markers, with confirmation after drawing replacement.
**GxP:** Yes
**Status:** Active

### URS-EMA-003
**Requirement:** Show section-scoped monitoring status for a laboratory-date range using stored results and the existing monitoring plan. Identify Needs Review with an icon and a text label alongside any colour cue.
**GxP:** Yes
**Status:** Active

### URS-EMA-004
**Requirement:** Open or join a room excursion for the readings from the same source, preserving the opening sample, attribution, and all distinct reading links.
**GxP:** Yes
**Status:** Active

### URS-EMA-005
**Requirement:** Report recorded results by room, grade, test type and laboratory period, including site-defined seasons scoped to their owning laboratory section. Show final isolate identities and retain an audit record for CSV exports.
**GxP:** Yes
**Status:** Active

### URS-EMA-006
**Requirement:** Configure and retain versions of section-owned adverse-trend rules, apply each version from its effective sampled date, and process evaluation requests outside approval with bounded retry.
**GxP:** Yes
**Status:** Active

### URS-EMA-007
**Requirement:** Retain each adverse trend firing and its reading flags, open or extend an excursion review, and reliably alert the responsible Section Head and QA after commit. Flags must remain visible after result correction and feed identification work and floor-plan state.
**GxP:** Yes
**Status:** Active
