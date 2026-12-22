# RA-PAT Pathogen Testing Workflows Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-PAT |
| Title | Pathogen Testing Workflows Risk Assessment |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | AI coding agent | Initial risk assessment for URS-PAT. |

## Risk assessment

Scores proposed — pending QA review. Severity (S), probability (P) and detectability (D) are scored from 1 to 3, with D = 3 the hardest to detect. RPN is S × P × D. High is 12 or greater, Medium is 6–11, and Low is below 6.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-PAT-001 | Unauthorized or out-of-section session recording can compromise accountability for regulated results. | 3 | 2 | 2 | 12 | High | Endpoint policies and sample section checks run before session writes, while an unauthorized saved action may resemble normal work. | OQ-PAT-01 — Challenge session permission and write scope. |
| URS-PAT-002 | A shared start can attach an unsuitable lot or wrong window to multiple tests and compromise the session. | 3 | 2 | 3 | 18 | High | The service resolves joining orders and validates lot and window constraints, while a wrong link requires reconciliation across orders and acceptance holds remain in CONF-013 and CONF-014. A second shared start, or one that overlaps a test's own start of the same enrichment step, is refused and the first record is kept; the sample's orders are locked first and a unique index on open incubations is the backstop (FS-PAT-002). | OQ-PAT-02 — Challenge mismatched joining orders and whole-start refusal before saving. |
| URS-PAT-003 | Starting before preparation is confirmed can produce invalid results from an unprepared sample. | 3 | 2 | 2 | 12 | High | The preparation gate checks before a shared start and returns a refusal, while detection outside the request requires examining preparation and incubation history. | OQ-PAT-02 — Challenge unconfirmed preparation on a fresh sample. |
| URS-PAT-004 | A matrix save while a test is still locked can introduce a plausible result before prerequisites are met. | 3 | 2 | 3 | 18 | High | The resolver calculates readiness and matrix save checks it per test, while a stored result may not reveal an invalid early entry without its history. | OQ-PAT-03 — Challenge a locked row and verify refusal without writes. |
| URS-PAT-005 | A growth observation attached to the wrong location or confirmation setup can misclassify the test outcome. | 3 | 2 | 3 | 18 | High | Observation keys and configured media counts constrain entry, while a plausible but wrong location link needs comparison with source observations. Two overlapping confirmatory setups of one order cannot both be saved: the order is locked and one open incubation per step is enforced (FS-PAT-010). The locations of a confirmatory start are saved with it, a reading for a location no start covers is refused, and the incubation closes only when all its locations are read on every required medium, so a reading cannot be attached to a location that was never plated (FS-PAT-004, FS-PAT-005). A start also saves its media by position, a reading naming another medium is refused, one plate exists per location and position, and a reading that changes nothing writes nothing, so starting a second group cannot rewrite the first group's records. A reading for a location of an order with no start at all is refused, except a correction of a reading stored earlier. Residual risk: starts made before the list existed keep accepting readings for any location, and a per-test start of a confirmatory step (not made through the session screen) saves no list, so the location check does not apply to it; both rely on the analyst and on review. | OQ-PAT-04 — Reconcile location keys, eligible rows and media count; steps 4 to 6 challenge the saved locations. |
| URS-PAT-006 | A final location result can conceal disagreement among the recorded confirmatory media. | 3 | 2 | 3 | 18 | High | Agreement is evaluated on the server, while a final status that omits disagreement can look conclusive unless reconciled against all observations. | OQ-PAT-04 — Check recorded agreement for an approved disagreement fixture. |
| URS-PAT-007 | Premature completion can submit incomplete session results into review. | 3 | 2 | 3 | 18 | High | The completion service checks readiness and missing cells before submission, while a premature review record may look complete without reconciling all locations. | OQ-PAT-03 — Challenge completion with missing and locked entries. |
| URS-PAT-008 | An unauthorized or undocumented reset can remove regulated evidence from the working session. | 3 | 2 | 3 | 18 | High | The reset has a supervise policy and reason checks and retains invalidated results on the tested path, while reconstructing prior data requires audit and record review. | OQ-PAT-01 — Challenge role, reason and sample status and inspect invalidation evidence. |
| URS-PAT-009 | Bypassing an ordered step or recording too soon undermines result validity with little visible difference in the result. | 3 | 2 | 3 | 18 | High | Server prerequisites and minimum-wait checks protect per-test steps, with time overrides restricted separately and applicable timing decisions held under CONF-010 and CONF-014. | OQ-PAT-03 — Challenge out-of-order submission and clearly premature entry. |
| URS-PAT-010 | A selective-plating outcome can incorrectly conclude the test and suppress further review or confirmation. | 3 | 2 | 3 | 18 | High | The server derives the final result for the configured step, while the differing treatment of growth across paths can be found only by checking source evidence and configuration. | OQ-PAT-04 — Check the settled no-growth path and hold disputed growth branching. |
| URS-PAT-011 | An omitted confirmatory observation or lost appearance snapshot can make incomplete confirmation look valid. | 3 | 2 | 3 | 18 | High | The recorder matches observations to plated media and retains configured evidence, while a wrong final conclusion can be hidden without comparing the raw observations. | OQ-PAT-04 — Challenge missing and duplicate observations and reconcile saved snapshots. |
| URS-PAT-012 | Bypassed biochemical review or self-review can finalize an unsupported detected result. | 3 | 2 | 3 | 18 | High | The server derives the result from coded decisions and enforces independent reviewer actions, while a displayed result alone need not reveal the missing step. | OQ-PAT-05 — Challenge an independent return, missing reason and self-decision. |
