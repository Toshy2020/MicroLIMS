# RA-INS Instrument Runs Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-INS |
| Title | Instrument Runs Risk Assessment |
| Version | 0.3 |
| Status | Draft |
| Author | AI coding agent |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | AI coding agent | Initial risk assessment for URS-INS. |
| 0.2 | 2026-12-30 | AI coding agent | Added URS-INS-022 (limit of a retest). Scores pending QA review. |
| 0.3 | 2026-12-30 | AI coding agent | URS-INS-022: risk widened to acceptance settings and method limits. Scores pending QA review. |

## Risk assessment

Scores proposed — pending QA review.

S (severity), P (probability) and D (detectability) are scored from 1 to 3, with 3 hardest to detect. RPN = S × P × D. High ≥ 12, Medium 6–11, Low < 6.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-INS-001 | An out-of-scope user may disclose or alter regulated run records. | 3 | 2 | 2 | 12 | High | Controller permissions and service section checks constrain access, while ordinary authorized use will not reveal a scope bypass. | OQ-INS-01 — Verify instrument access and run setup. |
| URS-INS-002 | A run can start on an unavailable or already occupied instrument and generate unreliable evidence. | 3 | 2 | 2 | 12 | High | Start gates check open runs, calibration and inventory status, while an accepted run can look normal. | OQ-INS-01 — Verify instrument access and run setup. |
| URS-INS-003 | A run can use unsuitable inputs or changing method criteria and misstate analytical results. | 3 | 2 | 3 | 18 | High | Start checks and a method snapshot limit exposure, while detecting drift requires comparing the saved method with its original configuration. | OQ-INS-01 — Verify instrument access and run setup. |
| URS-INS-004 | An unsigned or failed suitability record can admit samples to an invalid run. | 3 | 2 | 3 | 18 | High | Server evaluation, signing and the assignment gate constrain the transition, while a false pass needs comparison to the retained criteria. | OQ-INS-02 — Verify signed suitability and standard stock use. |
| URS-INS-005 | An unsuitable standard or incorrect stock deduction can invalidate the suitability result or distort lot history. | 3 | 2 | 3 | 18 | High | Lot checks and deduction planning constrain confirmation, while detecting a wrong deduction requires lot reconciliation. | OQ-INS-02 — Verify signed suitability and standard stock use. |
| URS-INS-006 | An ineligible or doubly assigned test order can create competing results or break attribution. | 3 | 2 | 2 | 12 | High | Eligibility filters and removal guards constrain changes, while duplicate assignment requires comparing records across runs. | OQ-INS-03 — Verify sample eligibility, replicate checks and closure. |
| URS-INS-007 | An invalid replicate set can bias the result under the wrong stage or method inputs. | 3 | 2 | 2 | 12 | High | Server validation constrains replicate data, while a plausible incorrect result may require reviewing the replicate set. | OQ-INS-03 — Verify sample eligibility, replicate checks and closure. |
| URS-INS-008 | A wrong assay or basis conversion can misstate potency and conformity. | 3 | 2 | 3 | 18 | High | The calculation uses the saved method and confirmed standard, while a plausible result requires independent recalculation. | OQ-INS-04 — Verify HPLC and GC calculations and signed result submission. |
| URS-INS-009 | Incorrect solvent or impurity calculations can misstate conformance or conceal a signal. | 3 | 2 | 3 | 18 | High | Server evaluators use method inputs and distinguish no signal, while calculation errors require comparison to expected results. | OQ-INS-04 — Verify HPLC and GC calculations and signed result submission. |
| URS-INS-010 | An incomplete, unsigned or unlinked submission can become the result of record. | 3 | 2 | 3 | 18 | High | Submission guards and signed persistence constrain the transition, while verifying linkage requires reconciliation across records. | OQ-INS-04 — Verify HPLC and GC calculations and signed result submission. |
| URS-INS-011 | Missing, replaced or misattributed evidence can prevent reliable review. | 3 | 2 | 2 | 12 | High | File validation and supersession retain traceability, while a reviewer seeing only the current file needs the version history to detect a lost original. | OQ-INS-05 — Verify instrument evidence retention and reviewer access. |
| URS-INS-012 | An unsuitable standard or invalid ICP calibration can support incorrect element results. | 3 | 2 | 3 | 18 | High | Lot and per-element checks and a signed confirmation constrain calibration, while false eligibility requires comparing calibration evidence. | OQ-INS-06 — Verify ICP calibration and signed assignment. |
| URS-INS-013 | A failed, missing or expired element can be accepted into ICP assignment or reporting. | 3 | 2 | 3 | 18 | High | Signed assignment and element availability checks constrain execution, while the affected result can look plausible. | OQ-INS-06 — Verify ICP calibration and signed assignment. |
| URS-INS-014 | An incorrect ICP concentration conversion or comparison can misclassify an assay or impurity. | 3 | 2 | 3 | 18 | High | Backend calculation uses test configuration and actual input, while an incorrect value requires independent recalculation. | OQ-INS-07 — Verify ICP calculations and report proposals. |
| URS-INS-015 | An unchecked report value can overwrite an analyst's entry or lose its OCR attribution. | 3 | 2 | 2 | 12 | High | Report extraction returns proposals for review, while reconciliation against the source image and saved entry is needed to detect substitution. | OQ-INS-07 — Verify ICP calculations and report proposals. |
| URS-INS-016 | Premature or repeated closure can strand assigned work or obscure the abandonment decision. | 3 | 2 | 2 | 12 | High | Server run state, completion checks and abandonment reason constrain closure, while missing work needs comparison with the assignment list. | OQ-INS-03 — Verify sample eligibility, replicate checks and closure. |
| URS-INS-017 | An unvalidated format or unusable agent credential can corrupt data attribution or admit unauthorized records. | 3 | 2 | 3 | 18 | High | Versioning, parser validation and agent key controls limit exposure, while failures require checking historical versions and agent evidence. | OQ-INS-08 — Verify versioned formats and agent lifecycle. |
| URS-INS-018 | A reused or unstable measurement can appear to be a valid independent instrument result. | 3 | 2 | 3 | 18 | High | Raw capture, reading eligibility and a unique use record constrain adoption, while reconciliation by reading ID is required to detect reuse. | OQ-INS-09 — Verify reading integrity, balance checks and value provenance. |
| URS-INS-019 | Weights taken without a passing current verification or below the minimum can bias regulated measurements. | 3 | 2 | 3 | 18 | High | Signed daily checks and minimum-weight validation constrain entry, while affected results can appear plausible without reviewing equipment evidence. | OQ-INS-09 — Verify reading integrity, balance checks and value provenance. |
| URS-INS-020 | A typed or OCR-derived result can lose its source and appear to be a direct reading. | 3 | 2 | 3 | 18 | High | Captured value validation and source attribution constrain and expose provenance, while checking across entry, review and reporting is needed to detect loss. | OQ-INS-09 — Verify reading integrity, balance checks and value provenance. |
| URS-INS-021 | An invalid or ambiguous export can be associated with the wrong sample or lose its original evidence. | 3 | 2 | 3 | 18 | High | Quarantine, server matching and signed adoption constrain import, while detection requires comparing original payloads and adopted records. | OQ-INS-10 — Verify export quarantine, signed adoption and agent health. |
| URS-INS-022 | A limit, including the residue limit of the HPLC method, changed after a failure lets the retest pass only because of the new limit, or a retest passes because the failed substance was not tested again. | 3 | 2 | 3 | 18 | High | The server keeps the judged limit with the first result and judges a retest against it, while a wrong limit would look like a normal pass. | OQ-INS-11 — Verify that a retest is judged against the limit of the first result. |
