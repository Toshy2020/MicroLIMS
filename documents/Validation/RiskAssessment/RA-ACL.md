# RA-ACL After-Cleaning Verification Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-ACL |
| Title | After-Cleaning Verification Risk Assessment |
| Version | 0.3 |
| Status | Draft |
| Author | AI coding agent |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | AI coding agent | Initial risk assessment for URS-ACL. |
| 0.2 | 2026-12-30 | AI coding agent | Added the Other tests group to URS-ACL-002 and URS-ACL-005. Scores unchanged, pending QA review. |
| 0.3 | 2026-12-30 | AI coding agent | Added URS-ACL-009 (limit of a retest). Scores pending QA review. |

## Risk assessment

Scores proposed — pending QA review. Severity (S), probability (P) and detectability (D) are scored from 1 to 3, with D = 3 the hardest to detect. RPN is S × P × D. High is 12 or greater, Medium is 6–11, and Low is below 6.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-ACL-001 | Unauthorized or untraceable after-cleaning receipt can attach results to the wrong machine or prior batch. | 3 | 2 | 2 | 12 | High | Receipt checks the machine, section and prior batch, while a wrongly accepted record looks like a normal receipt. | OQ-ACL-01 — Verify after-cleaning receipt, prior product provenance and reference uniqueness. |
| URS-ACL-002 | Wrong previous-product provenance or missing technique can drive the wrong residue tests. | 3 | 2 | 3 | 18 | High | Receipt validates the product and technique rules (UV, HPLC, ICP, Other tests) by laboratory, while a plausible item can conceal incorrect lineage. | OQ-ACL-01 — Verify after-cleaning receipt, prior product provenance and reference uniqueness. |
| URS-ACL-003 | A repeated after-cleaning reference can misattribute machine verification evidence. | 3 | 2 | 2 | 12 | High | The unique reference index and retry protect the save, while the collision path requires simultaneous receipts to observe. | OQ-ACL-01 — Verify after-cleaning receipt, prior product provenance and reference uniqueness. |
| URS-ACL-004 | Incorrect part or laboratory selection can leave a machine incompletely verified. | 3 | 2 | 3 | 18 | High | Preparation validates selected configurations and filters by laboratory, while missing order/location links need reconciliation to the selected parts. | OQ-ACL-02 — Verify after-cleaning part preparation and method eligibility. |
| URS-ACL-005 | An unselected technique, an HPLC test without a product method, or an Other test still carrying the UV-scan expected result can produce invalid cleaning evidence. | 3 | 2 | 3 | 18 | High | Preparation filters by the technique or test group, refuses an Other test whose limit still expects 'No peaks' and checks method availability, while an incorrectly accepted order looks usable. | OQ-ACL-02 — Verify after-cleaning part preparation and method eligibility. |
| URS-ACL-006 | Wrong residue arithmetic or the wrong acceptance limit can produce an incorrect conformity decision. | 3 | 2 | 3 | 18 | High | The server calculates from retained inputs, while the applicable limit needs a lab decision when item and test limits differ (CONF-069). | OQ-ACL-03 — Verify the cleaning residue calculation from retained response and preparation data. |
| URS-ACL-007 | A wrong part-specific limit can conceal a microbiological cleaning excursion. | 3 | 2 | 3 | 18 | High | The recorder compares a location with its configured limits, while an incorrect outcome requires reconciliation against each machine part. | OQ-ACL-04 — Verify machine-part count outcomes and review readiness. |
| URS-ACL-008 | Premature review can leave machine locations without recorded results. | 3 | 2 | 2 | 12 | High | Workflow checks active states and location completion, while premature progression requires inspection of the underlying orders. | OQ-ACL-04 — Verify machine-part count outcomes and review readiness. |
| URS-ACL-009 | A limit changed after a failure lets the retest pass only because of the new limit. | 3 | 2 | 3 | 18 | High | The server keeps the judged limit with each result and judges a retest against the first one, while a wrong limit would look like a normal pass. | OQ-ACL-05 — Verify that a retest is judged against the limit of the first result. |
