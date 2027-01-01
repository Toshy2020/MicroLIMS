# URS-ERP User Requirements Specification

| Field | Value |
|---|---|
| Document number | URS-ERP |
| Title | SAP QM integration user requirements |
| Version | 0.3 |
| Status | Draft |
| Author | AI coding agent, draft from code |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-02 | AI coding agent | First draft, written from the code as built. |
| 0.2 | 2026-12-26 | AI coding agent | URS-ERP-006: QA signs on their own screen and SAP messages are held while the change waits (user decision 2026-12-26). |
| 0.3 | 2026-12-30 | AI coding agent | URS-ERP-003: quantity, expiry and cause rules when an expected sample is received; correction of wrong SAP dates with a reason. |

## Requirements

### URS-ERP-001
**Requirement:** The system shall control access to the SAP interface and rotate ERP keys without interrupting deliveries.
**GxP:** Yes
**Status:** Active

### URS-ERP-002
**Requirement:** The system shall process each inbound SAP message once and return its processing status.
**GxP:** Yes
**Status:** Active

### URS-ERP-003
**Requirement:** The system shall use SAP materials and inspection lots to prepare laboratory receiving and handle lot cancellation. Receiving an expected sample shall require the sample quantity and, when both dates are given, an expiry date after the manufacturing date and an active cause of testing. When a date sent by SAP is wrong, the receiver shall be able to enter the right date with a reason; the values SAP sent shall be kept and the change shall be recorded on the audit trail (user decisions 2026-12-30).
**GxP:** Yes
**Status:** Active

### URS-ERP-004
**Requirement:** The system shall send the signed usage decision, effective mapped results and archived certificate for a linked sample.
**GxP:** Yes
**Status:** Active

### URS-ERP-005
**Requirement:** The system shall deliver ERP messages in inspection lot order and recover from delivery failures.
**GxP:** Yes
**Status:** Active

### URS-ERP-006
**Requirement:** The system shall require QA authorization for post-decision changes and track manual reconciliation with SAP. QA shall authorize by signing a request on their own screen, and the sample's undelivered SAP messages shall be held while the request waits (URS-SIG-005; user decision 2026-12-26).
**GxP:** Yes
**Status:** Active

### URS-ERP-007
**Requirement:** The system shall require a signed QA release for held ERP messages.
**GxP:** Yes
**Status:** Active
