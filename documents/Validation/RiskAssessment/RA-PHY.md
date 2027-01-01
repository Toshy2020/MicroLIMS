# RA-PHY Physicochemical Testing Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-PHY |
| Title | Physicochemical Testing Risk Assessment |
| Version | 0.3 |
| Status | Draft |
| Author | AI coding agent |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | AI coding agent | Initial risk assessment for URS-PHY. |
| 0.2 | 2026-12-30 | AI coding agent | Added URS-PHY-017 (limit of a retest). Scores pending QA review. |
| 0.3 | 2026-12-30 | AI coding agent | URS-PHY-017: risk widened to acceptance settings and method limits. Scores pending QA review. |

## Risk assessment

Scores proposed — pending QA review. Severity (S), probability (P) and detectability (D) are scored from 1 to 3, with D = 3 the hardest to detect. RPN is S × P × D. High is 12 or greater, Medium is 6–11, and Low is below 6.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-PHY-001 | An unauthorized result can be accepted as legitimate analytical evidence. | 3 | 2 | 3 | 18 | High | Permission and section checks run at recording, while an unauthorized saved result may appear valid. | OQ-PHY-01 — Verify shared recording checks and attributed result persistence. |
| URS-PHY-002 | A missing or misbound signature can leave an analytical result without attributable evidence. | 3 | 2 | 3 | 18 | High | The recorder verifies the password and stores result-recorded signature data, while correct linkage needs comparison with the test order. | OQ-PHY-01 — Verify shared recording checks and attributed result persistence. |
| URS-PHY-003 | Incorrect calculation, spread or comparison can produce a plausible but wrong measurement or gravimetric disposition. | 3 | 2 | 3 | 18 | High | Server calculators use configured readings and criteria, while mistakes require independent reconciliation. | OQ-PHY-02 — Verify single-entry analytical results against configured specifications. |
| URS-PHY-004 | An unexplained nonconforming qualitative observation can lose evidence needed for review. | 3 | 2 | 2 | 12 | High | The recorder checks qualitative specification and observations, while inspection is needed to detect missing context in saved results. | OQ-PHY-02 — Verify single-entry analytical results against configured specifications. |
| URS-PHY-005 | Wrong dissolution standards or offsets can produce an incorrect outcome or prematurely end a staged test. | 3 | 2 | 3 | 18 | High | The order-linked passed suitability run and configured stage checks constrain calculation, while a wrong standard or offset can yield plausible results. | OQ-PHY-03 — Verify staged analytical decisions and retained criteria. |
| URS-PHY-006 | A wrong staged disintegration decision can misstate conformity after a master-data change. | 3 | 2 | 3 | 18 | High | The backend evaluates against the stage-one criteria saved with the analysis, while reconciliation across stages is needed to detect drift. | OQ-PHY-03 — Verify staged analytical decisions and retained criteria. |
| URS-PHY-007 | Incorrect tablet or capsule weight criteria can release a nonconforming result. | 3 | 2 | 3 | 18 | High | The evaluator checks configured counts and bands and retains capsule stage criteria, while an incorrect outcome requires comparing every unit. | OQ-PHY-03 — Verify staged analytical decisions and retained criteria. |
| URS-PHY-008 | An unusable titrant or incorrect assay calculation can misstate potency. | 3 | 2 | 3 | 18 | High | The recorder checks method-specific preparations and due acknowledgements and retains calculation inputs, while the result alone cannot reveal wrong inputs. | OQ-PHY-04 — Verify titration and UV calculation, input eligibility and moisture provenance. |
| URS-PHY-009 | Incorrect UV calculations or standard lot inputs can yield a plausible assay value. | 3 | 2 | 3 | 18 | High | The UV recorder validates configuration, readings and standard lot attributes, while independent recalculation is needed to detect bias. | OQ-PHY-04 — Verify titration and UV calculation, input eligibility and moisture provenance. |
| URS-PHY-010 | Unsigned outsourcing or a wrong external report can misattribute the recorded result. | 3 | 2 | 3 | 18 | High | The service signs the outsourcing decision and verifies the current report against sample and order, while report provenance requires reconciliation. | OQ-PHY-05 — Verify signed outsourcing and external report binding. |
| URS-PHY-011 | Ineligible equipment can undermine the reliability of a recorded result. | 3 | 2 | 2 | 12 | High | The server checks service state, section and allowed type, while unsuitable assets require comparing the saved equipment with the fixture. | OQ-PHY-01 — Verify shared recording checks and attributed result persistence. |
| URS-PHY-012 | A typed or unrelated moisture value can bias a dried or anhydrous result without clear visual signs. | 3 | 2 | 3 | 18 | High | The recorder resolves and locks the active same-sample result, while the source and basis must be reconciled to detect a substituted value. | OQ-PHY-04 — Verify titration and UV calculation, input eligibility and moisture provenance. |
| URS-PHY-013 | A duplicate or obsolete result can leave competing evidence for one test order. | 3 | 2 | 2 | 12 | High | The shared checks reject active duplicate and finalized or superseded orders, while reconciliation must confirm that the original is preserved. | OQ-PHY-01 — Verify shared recording checks and attributed result persistence. |
| URS-PHY-014 | A workspace can expose regulated samples or omit work through incorrect section or area filtering. | 3 | 2 | 2 | 12 | High | Listing and detail intersect readable scope with the selected area, while mixed-lab sample rows require inspection of included orders. | OQ-PHY-06 — Verify workspace and result read scope. |
| URS-PHY-015 | Direct result access outside the owning section can disclose controlled analytical data. | 3 | 2 | 2 | 12 | High | The results endpoint checks the order read scope, while a successful unauthorized read leaves the legitimate record looking normal. | OQ-PHY-06 — Verify workspace and result read scope. |
| URS-PHY-016 | Unqualified assignment or recording can produce results from an analyst lacking required training evidence. | 3 | 2 | 3 | 18 | High | The enabled guard checks qualifications, exceptions and SOP status at regulated entry points, while a bypass can look like routine work. | OQ-PHY-07 — Verify competency checks for physicochemical assignment and recording. |
| URS-PHY-017 | A limit or an acceptance setting of the test (stage rules, bands, evaluation basis) changed after a failure lets the retest pass only because of the new value. | 3 | 2 | 3 | 18 | High | The server keeps the judged limit with the first result and judges a retest against it, while a wrong limit would look like a normal pass. | OQ-PHY-08 — Verify that a retest is judged against the limit of the first result. |
