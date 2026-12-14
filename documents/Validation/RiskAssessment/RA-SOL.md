# RA-SOL Solution Preparation Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-SOL |
| Title | Solution Preparation Risk Assessment |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | AI coding agent | Initial risk assessment for URS-SOL. |

## Risk assessment

Scores proposed — pending QA review.

S (severity), P (probability) and D (detectability) are scored from 1 to 3, with 3 hardest to detect. RPN = S × P × D. High ≥ 12, Medium 6–11, Low < 6.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-SOL-001 | An unauthorized user may see or alter a regulated preparation in another laboratory. | 3 | 2 | 2 | 12 | High | Controller permission and service scope checks constrain access, while permitted views do not establish whether other records were disclosed. | OQ-SOL-01 — Verify preparation scope and retained recipe. |
| URS-SOL-002 | An incorrect or changing recipe can invalidate all preparations made from it. | 3 | 2 | 3 | 18 | High | Active recipe and applicable method checks and a retained snapshot constrain the risk, while detecting recipe drift requires comparison with the original configuration. | OQ-SOL-01 — Verify preparation scope and retained recipe. |
| URS-SOL-003 | A wrong or unusable component can contaminate a preparation or invalidate its traceability. | 3 | 2 | 3 | 18 | High | Lot and source checks constrain selection, while later use can conceal a wrong component unless the lot links are reconciled. | OQ-SOL-02 — Verify ingredient eligibility and signed completion. |
| URS-SOL-004 | Incomplete or unsigned preparation can enter stock with incorrect quantities or expiry. | 3 | 2 | 3 | 18 | High | Completion checks, signing and stock deductions protect the transition, while detecting a silent discrepancy requires comparing the recipe and stock history. | OQ-SOL-02 — Verify ingredient eligibility and signed completion. |
| URS-SOL-005 | An unreleased preparation or a self-released bottle can enter analytical use without independent approval. | 3 | 2 | 3 | 18 | High | Signed release and picker exclusions constrain the workflow, while downstream bypass can resemble routine preparation use. | OQ-SOL-03 — Verify independent release and preparation disposition. |
| URS-SOL-006 | An expired or withdrawn preparation can re-enter use or lose the reason for disposition. | 3 | 2 | 2 | 12 | High | Effective status and disposition reason checks constrain the list, while a stale selection requires checking availability against the recorded expiry or action. | OQ-SOL-03 — Verify independent release and preparation disposition. |
| URS-SOL-007 | An incorrect standardization factor can bias all subsequent titration results. | 3 | 2 | 3 | 18 | High | The server evaluates factors against retained criteria and requires signing, while the result can look plausible without recalculation. | OQ-SOL-04 — Verify signed standardization and current factor. |
| URS-SOL-008 | A failed or outdated factor or an incorrect deduction can undermine titration and stock history. | 3 | 2 | 3 | 18 | High | Passed-factor selection and stock deduction constrain use, while history and lot reconciliation are needed to detect the wrong record. | OQ-SOL-04 — Verify signed standardization and current factor. |
| URS-SOL-009 | An incomplete availability or consumption list can conceal preparation provenance. | 2 | 2 | 2 | 8 | Medium | Filtered availability and lot links aid detection through comparison with known preparation records. | Reconcile available preparations and Consumed by Preparations with the fixture stock lot and method. |
