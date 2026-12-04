# RA-RET Retained Sample Storage and Custody Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-RET |
| Title | Retained sample storage and custody risk assessment |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent, draft from F3 design |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-04 | AI coding agent | Added retained sample storage and custody risk rows. |

## Risk assessment

Proposed — pending QA review. Rows are keyed by their URS IDs. Severity (S), probability (P) and detectability (D) use a 1–3 scale. D = 3 is hardest to detect. RPN is S × P × D. Low is below 6, Medium is 6–11 and High is 12 or greater.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-RET-001 | Unauthorized custody or disposal approval compromises independence | 3 | 2 | 2 | 12 | High | Permission policies, section-scope checks and QA segregation rules | Challenge role permissions, section boundaries and QA refusal checks |
| URS-RET-002 | Samples stored in out-of-service unit, colliding grid position, or deactivated location | 3 | 2 | 2 | 12 | High | Hierarchy constraints, unit equipment InService check, filtered unique position index and deactivation guard | Exercise tree levels, unit status checks, grid collisions and non-empty deactivation |
| URS-RET-003 | Missing, duplicate, or improperly altered retained-sample registration | 3 | 2 | 3 | 18 | High | Advisory-locked numbering, unique SampleId, receipt ownership and review gates, version and reason checks, and withdrawal/disposal locks | Verify receipt/review/manual paths, exemptions, reason requirement and post-withdrawal refusal |
| URS-RET-004 | Tampered custody history or concurrent withdrawal below zero | 3 | 2 | 3 | 18 | High | Append-only database triggers, optimistic concurrency version check, scan validation and correction events | Exercise concurrent withdrawals, linked corrections, transfer ownership, trigger rejection, scan refusal and the out-too-long query |
| URS-RET-005 | Incorrect retention end date calculation | 2 | 2 | 2 | 8 | Medium | Item-rule precedence, laboratory date with month-end clamp, and audited recalculation with one correction per eligible sample | Verify receipt, review and manual schedules, missing expiry, and prospective rule changes |
| URS-RET-006 | Premature disposal of retained sample linked to open investigation or without QA sign-off | 3 | 2 | 3 | 18 | High | Version-bound signatures from separate actors, linked-record checks on addition and disposal, and permanent disposed records | Verify refusal by record type, matching complaint lots, newly linked records at scan, signature controls and position release |
