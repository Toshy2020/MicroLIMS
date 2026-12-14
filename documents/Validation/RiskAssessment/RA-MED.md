# RA-MED Media Preparation and Evaluation Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-MED |
| Title | Media Preparation and Evaluation Risk Assessment |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | AI coding agent | Initial risk assessment for URS-MED. |

## Risk assessment

Scores proposed — pending QA review.

S (severity), P (probability) and D (detectability) are scored from 1 to 3, with 3 hardest to detect. RPN = S × P × D. High ≥ 12, Medium 6–11, Low < 6.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-MED-001 | An unauthorized user can alter media records or obtain another laboratory's evaluation or queue data. | 3 | 2 | 2 | 12 | High | Permission and section scope checks constrain access, while authorized use can leave a cross-section bypass undetected. | OQ-MED-01 — Verify preparation attribution and inventory deductions. |
| URS-MED-002 | A wrong prepared lot number or incomplete preparation record can break traceability to stock and processing evidence. | 3 | 2 | 2 | 12 | High | Generated numbering and attributed preparation capture support reconciliation, while a wrong link is detectable only against the input records. | OQ-MED-01 — Verify preparation attribution and inventory deductions. |
| URS-MED-003 | An unusable additive or a separate stock write can compromise a lot or leave stock history inconsistent. | 3 | 2 | 3 | 18 | High | Lot checks and transactional preparation constrain consumption, while errors may require comparison of inventory with the saved preparation. | OQ-MED-01 — Verify preparation attribution and inventory deductions. |
| URS-MED-004 | A lot with missing or nonconforming evaluation can be released for regulated use. | 3 | 2 | 3 | 18 | High | Configured evaluation creation and the release gate constrain approval, while the released lot can appear legitimate without reviewing its evaluation. | OQ-MED-02 — Verify electronic evaluation gates and quarantine. |
| URS-MED-005 | An ineligible source record can invalidate an evaluation challenge. | 3 | 2 | 3 | 18 | High | Source eligibility and laboratory checks constrain linkage, while detection requires inspection of the selected source and its status. | OQ-MED-02 — Verify electronic evaluation gates and quarantine. |
| URS-MED-006 | An early outcome or incorrect configured conditions can invalidate the evaluation basis. | 3 | 2 | 3 | 18 | High | Stored configuration and a minimum-time gate constrain result entry, while the defect can be missed without reviewing timestamps against the fixture. | OQ-MED-02 — Verify electronic evaluation gates and quarantine. |
| URS-MED-007 | A false conforming challenge or aggregate decision can support inappropriate media release. | 3 | 2 | 3 | 18 | High | Server outcome calculation and all-challenge aggregation constrain release, while plausible outcomes require independent comparison. | OQ-MED-02 — Verify electronic evaluation gates and quarantine. |
| URS-MED-008 | A nonconforming lot can remain selectable for routine use. | 3 | 2 | 3 | 18 | High | Failed evaluations set quarantine status, while detecting residual usability requires checking the downstream lot lists. | OQ-MED-02 — Verify electronic evaluation gates and quarantine. |
| URS-MED-009 | An unsigned decision or self-release can make unsuitable stock appear approved. | 3 | 2 | 3 | 18 | High | Signature and segregation checks constrain release, while the actor and archived record must be reconciled to detect a bypass. | OQ-MED-03 — Verify independent signed release and depletion. |
| URS-MED-010 | A lot marked physically depleted can remain usable in the system and be attributed to later work. | 3 | 2 | 2 | 12 | High | The out-of-stock transition removes eligibility, while a stale selection may be visible only in the use list. | OQ-MED-03 — Verify independent signed release and depletion. |
| URS-MED-011 | Wrong storage location or quantity can cause a lot mix-up or make its custody unclear. | 2 | 2 | 2 | 8 | Medium | Storage records and reason-required moves provide evidence that can be compared with the selected lot. | Reconcile storage locations, quantities and move reason for a released lot. |
| URS-MED-012 | Not GxP — not assessed | | | | | | | |
