# URS-IDN Microbial Identification User Requirements Specification

| Field | Value |
|---|---|
| Document number | URS-IDN |
| Title | Microbial identification user requirements specification |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent, draft from E4 design |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-05 | AI coding agent | First draft from the approved E4 design and user decisions. |

## Requirements

### URS-IDN-001
**Requirement:** Restrict organism master-data changes and support an optional genus.
**GxP:** Yes
**Status:** Active

### URS-IDN-002
**Requirement:** Trace each isolate and sub-culture to its source and retain voided history. Decision D (2026-12-05) identifies the pathogen source as the recorded reading of the plate from which the colony was picked, with a configured biochemical step before the next plating step.
**GxP:** Yes
**Status:** Active

### URS-IDN-003
**Requirement:** Record attributable identification attempts by manual kit, VITEK 2, or Gram and simple tests and preserve their facts.
**GxP:** Yes
**Status:** Active

### URS-IDN-004
**Requirement:** Hold unmapped instrument and kit names for Section Head mapping to the controlled list. Apply Section Head confidence thresholds, support analyst choice and signed confirmation, and preserve each accepted identity in history. Future work includes Section Head room and sampling-point settings under `Identification.Configure` (E4 design §5.7).
**GxP:** Yes
**Status:** Active

### URS-IDN-005
**Requirement:** Require identification and configured-target consistency in the existing biochemical step. Track one identification for each EM and water plate with an out-of-specification or out-of-trend reading, independently of sample approval.
**GxP:** Yes
**Status:** Active

### URS-IDN-006
**Requirement:** Support identification at the bench with method-specific entry, Section Head queues, and identity in applicable reports and certificates. Support configured VITEK 2 import and matching after real export files are available.
**GxP:** Yes
**Status:** Active
