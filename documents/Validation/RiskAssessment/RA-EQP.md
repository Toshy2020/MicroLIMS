# RA-EQP Equipment Configuration and Calibration Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-EQP |
| Title | Equipment Configuration and Calibration Risk Assessment |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | AI coding agent | Initial risk assessment for URS-EQP. |

## Risk assessment

Scores proposed — pending QA review. Severity (S), probability (P) and detectability (D) are scored from 1 to 3, with D = 3 the hardest to detect. RPN is S × P × D. High is 12 or greater, Medium is 6–11, and Low is below 6.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-EQP-001 | Out-of-section configuration can introduce unapproved equipment into laboratory workflows. | 3 | 2 | 2 | 12 | High | The equipment list and write scope checks cover CRUD, although supplemental summary and program paths can expose cross-section records. | OQ-EQP-01 — Verify equipment configuration access. |
| URS-EQP-002 | Duplicate identifiers, incompatible CDS settings or overwritten edits can misidentify configured equipment. | 2 | 2 | 1 | 4 | Low | The service validates codes and CDS settings and compares a supplied record version at save. | Challenge duplicate code, CDS type rules and a stale save in Equipment. |
| URS-EQP-003 | An untraceable set point change can make an incubator appear eligible at the wrong temperature. | 3 | 2 | 3 | 18 | High | The dedicated set point action writes attributed history in the same save, while an ordinary edit can bypass it. | OQ-EQP-02 — Verify attributed equipment changes and traceable linking. |
| URS-EQP-004 | A duplicate or untraceable autoclave program can lead to selection of incorrect cycle settings. | 3 | 2 | 2 | 12 | High | Program saves validate the equipment type and record changes, while confirming the selected settings requires comparison with the program history. | OQ-EQP-02 — Verify attributed equipment changes and traceable linking. |
| URS-EQP-005 | A wrongly linked asset can carry an incorrect set point or laboratory into workflow selection. | 3 | 2 | 2 | 12 | High | The link service checks for an existing code, while automatic type and laboratory defaults need independent verification. | OQ-EQP-02 — Verify attributed equipment changes and traceable linking. |
| URS-EQP-006 | An incorrect baseline or interval can delay required servicing. | 3 | 2 | 2 | 12 | High | Schedule validation rejects invalid intervals and dates, protects completed calibration baselines and records before and after values. | OQ-EQP-03 — Verify schedule validation, projection and independent plan approval. |
| URS-EQP-007 | A plausible annual plan can omit or misdate necessary calibration tasks. | 3 | 2 | 3 | 18 | High | Calendar projection and exception reporting provide checks, while omissions require reconciliation against eligible assets and baselines. | OQ-EQP-03 — Verify schedule validation, projection and independent plan approval. |
| URS-EQP-008 | A stale or self-approved plan can replace the effective service schedule without independent review. | 3 | 2 | 3 | 18 | High | Approval compares the draft to rebuilt additions and records the signature and task events, while detecting omissions requires reviewing revision history. | OQ-EQP-03 — Verify schedule validation, projection and independent plan approval. |
| URS-EQP-009 | An unsupported calibration can make overdue equipment appear fit for use. | 3 | 2 | 3 | 18 | High | The work service verifies the current certificate, date and password and updates linked due dates, which need reconciliation with the calibration event. | OQ-EQP-04 — Verify signed calibration, overdue register status and incubator selection. |
| URS-EQP-010 | Duplicate or silently voided maintenance can obscure the service history. | 2 | 2 | 2 | 8 | Medium | The service refuses a second active preventive entry for the same day and exact repeat entries of other types, and it retains original content on signed void. | Challenge same-day preventive duplicates, exact repeats, wrong password and reasonless void in Equipment Maintenance Logbook and compare the retained original and signed history. |
| URS-EQP-011 | Overdue equipment may remain available for regulated work. | 3 | 2 | 2 | 12 | High | The overdue scan records an automatic register transition, while the separate workflow configuration can retain different eligibility. | OQ-EQP-04 — Verify signed calibration, overdue register status and incubator selection. |
| URS-EQP-012 | An incubator outside the configured condition or calibration can be selected for test work. | 3 | 2 | 3 | 18 | High | Eligibility filters type, set point and due date, while register state and due-day interpretation require separate verification. | OQ-EQP-04 — Verify signed calibration, overdue register status and incubator selection. |
