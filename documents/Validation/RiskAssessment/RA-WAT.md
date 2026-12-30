# RA-WAT Water Sampling Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-WAT |
| Title | Water Sampling Risk Assessment |
| Version | 0.2 |
| Status | Draft |
| Author | AI coding agent |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | AI coding agent | Initial risk assessment for URS-WAT. |
| 0.2 | 2026-12-30 | AI coding agent | Added URS-WAT-009 (limit of a retest). Scores pending QA review. |

## Risk assessment

Scores proposed — pending QA review. Severity (S), probability (P) and detectability (D) are scored from 1 to 3, with D = 3 the hardest to detect. RPN is S × P × D. High is 12 or greater, Medium is 6–11, and Low is below 6.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-WAT-001 | Unauthorized or inactive-department receipt can misattribute regulated water sampling. | 3 | 2 | 2 | 12 | High | The receiving policy, department lookup and section checks gate receipt, while an accepted wrong-section record looks valid. | OQ-WAT-01 — Verify water receipt authority and reference uniqueness. |
| URS-WAT-002 | A sampling time after receipt corrupts the recorded collection sequence. | 3 | 2 | 1 | 6 | Medium | Receipt rejects future-to-receipt timestamps, which can also be compared directly in the saved record. | Attempt receipt with a sampling time later than receipt and verify refusal and absence of a saved record. |
| URS-WAT-003 | A water reference collision can prevent reconciliation of receipts and readings. | 3 | 2 | 2 | 12 | High | The unique index and collision retry protect receipt, while the collision path requires simultaneous attempts to observe. | OQ-WAT-01 — Verify water receipt authority and reference uniqueness. |
| URS-WAT-004 | Missing or wrong sampling point/test combinations can conceal incomplete water testing. | 3 | 2 | 3 | 18 | High | Preparation checks state and selected points and derives orders and locations, while omissions require reconciliation to point configuration. | OQ-WAT-02 — Verify water point preparation and refrigeration evidence. |
| URS-WAT-005 | Missing storage condition or duration can hide an unsuitable hold before testing. | 3 | 2 | 2 | 12 | High | Preparation checks the storage inputs and retains them with the sample, while a saved mismatch requires inspection of the preparation record. | OQ-WAT-02 — Verify water point preparation and refrigeration evidence. |
| URS-WAT-006 | A misclassified point count can hide a water excursion under a plausible reported count. | 3 | 2 | 3 | 18 | High | The batch recorder uses point/test limits and the comparison selects the most severe exceedance, while a wrong classification requires independent reconciliation. | OQ-WAT-03 — Verify result calculation and limit attribution at each water point. |
| URS-WAT-007 | An incorrect legacy single-point average can misclassify a water result. | 3 | 1 | 2 | 6 | Medium | The legacy path uses configured limits, and its separate use and displayed inputs make reconciliation possible where it is still used. | Hold legacy single-point acceptance pending CONF-064. |
| URS-WAT-008 | Not GxP — not assessed | | | | | | | |
| URS-WAT-009 | A limit changed after a failure lets the retest pass only because of the new limit. | 3 | 2 | 3 | 18 | High | The server keeps the judged limit with each result and judges a retest against the first one, while a wrong limit would look like a normal pass. | OQ-WAT-04 — Verify that a retest is judged against the limit of the first result. |
