# RA-ERP SAP QM Integration Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-ERP |
| Title | SAP QM integration risk assessment |
| Version | 0.2 |
| Status | Draft |
| Author | AI coding agent, draft from code |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-02 | AI coding agent | Added ERP risk rows. |
| 0.2 | 2026-12-26 | AI coding agent | URS-ERP-006 controls updated for the QA signature request. Scores unchanged, pending QA review. |

## Risk assessment

Proposed — pending QA review. Rows are keyed by their URS IDs. Severity (S), probability (P) and detectability (D) use a 1–3 scale. D = 3 is hardest to detect. RPN is S × P × D. Low is below 6, Medium is 6–11 and High is 12 or greater. Verification activities below are proposed.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-ERP-001 | Unauthorized SAP input or outage during rotation | 3 | 2 | 2 | 12 | High | Key-kind policy, hashed keys, expiry and overlap | Challenge wrong kind, rotation and revocation |
| URS-ERP-002 | Duplicate inbound processing or stuck receipt | 3 | 2 | 2 | 12 | High | Unique inbox key and stale reclaim | Replay a duplicate and recover a stale row |
| URS-ERP-003 | Wrong lot or inactive material enters the receiving workflow | 3 | 2 | 2 | 12 | High | Mapped active plant, active item and unique lot; expected-sample lifecycle | Challenge inactive material, duplicate lot and cancellation before and after receipt |
| URS-ERP-004 | Wrong decision, result or certificate sent to SAP | 3 | 2 | 3 | 18 | High | Final-decision hook, mapping validation and SHA-256 attachment integrity verification | Compare signed records, effective results and archived bytes with outbound messages |
| URS-ERP-005 | Out-of-order, repeated or unconfirmed transfer | 3 | 2 | 2 | 12 | High | FIFO per lot, stable GUID, agent binding and retry state | Force non-2xx, lose an acknowledgment and attempt cross-agent confirmation |
| URS-ERP-006 | SAP retains a superseded decision or receives a duplicate release | 3 | 3 | 2 | 18 | High | Correction request signed by QA on their own screen, hold of undelivered messages while it waits, manual task, re-decision suppression and SOP reconciliation | Exercise reopen, re-decision and commented task closure |
| URS-ERP-007 | A stale or incomplete held message is delivered | 3 | 2 | 3 | 18 | High | Release signature, open-task guard and mapping rebuild; SOP review of correction-held payload | Challenge unresolved mapping, missing archive and an open task |
