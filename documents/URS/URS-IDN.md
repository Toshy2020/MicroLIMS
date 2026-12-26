# URS-IDN Microbial Identification User Requirements Specification

| Field | Value |
|---|---|
| Document number | URS-IDN |
| Title | Microbial identification user requirements specification |
| Version | 0.3 |
| Status | Draft |
| Author | AI coding agent, draft from E4 design |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-05 | AI coding agent | First draft from the approved E4 design and user decisions. |
| 0.2 | 2026-12-26 | AI coding agent | URS-IDN-004: user decisions of 2026-12-25 and 2026-12-26 on replacing a final identity and warning while a replacement waits. |
| 0.3 | 2026-12-26 | AI coding agent | URS-IDN-004: QA signs a replacement on their own screen where QA approval applies (user decision 2026-12-26). |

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
**Requirement:** Hold unmapped instrument and kit names for Section Head mapping to the controlled list. Lead decision 2026-12-05: there are no room or sampling-point settings, and the identification requirement stays fixed per decision F. Apply Section Head confidence thresholds, support analyst choice and signed confirmation, and preserve each accepted identity in history. Decision G requires a reasoned analyst choice and a Section Head signature for every simple-tests final identity. Decision H treats a signed review in the section of the isolate or an Approved or Rejected sample as post-approval for replacement of a final identity. Decisions of 2026-12-25 and 2026-12-26: replacing a final identity, before or after that point, requires a Section Head signature of a replace statement with a reason, given from the Section Head's own queue; the analyst only proposes, and the earlier identity stays final until the signature. A first identity can be accepted without a signature. While a replacement waits, section review and final approval warn without blocking. Decision of 2026-12-26: where the QA approval applies (decided SAP-linked samples), the Section Head's signature submits a request and the replacement takes effect only when QA signs it on their own screen (URS-SIG-005).
**GxP:** Yes
**Status:** Active

### URS-IDN-005
**Requirement:** Decision E requires a picked isolate for earlier biochemical steps and a final identity for the last biochemical step of each plating segment. Enforce consistency with the source plate target. Decision F requires one identification for a room or water point reading at action limit or out of specification, with F1 trend flags when available. Machine-part identification is optional. Sample approval is independent of open identification.
**GxP:** Yes
**Status:** Active

### URS-IDN-006
**Requirement:** Support identification at the bench with method-specific entry, Section Head queues, and identity in applicable reports and certificates. Lead decision 2026-12-05: reports list every recorded isolate and final identity per location of any type, while the requirement stays limited to rooms and water points. Support configured VITEK 2 import and matching after real export files are available.
**GxP:** Yes
**Status:** Active
