# RA-INV Inventory Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-INV |
| Title | Inventory Risk Assessment |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | AI coding agent | Initial risk assessment for URS-INV. |

## Risk assessment

Scores proposed — pending QA review.

S (severity), P (probability) and D (detectability) are scored from 1 to 3, with 3 hardest to detect. RPN = S × P × D. High ≥ 12, Medium 6–11, Low < 6.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-INV-001 | An unauthorized user can read or change stock records outside their assigned laboratory. | 3 | 2 | 2 | 12 | High | Permission and resource scope checks constrain access, while ordinary permitted actions cannot reveal cross-section exposure. | OQ-INV-01 — Verify scoped stock wizard and controlled corrections. |
| URS-INV-002 | Missing or incorrect receipt details can obscure stock identity and quantity. | 2 | 2 | 2 | 8 | Medium | Generated IDs and initial lot fields aid detection by comparison with the receiving record. | Reconcile the saved Materials Stock entry with the receiving fixture and confirm its opening quantity. |
| URS-INV-003 | Missing category-specific links, purity or expiry can make ineligible stock appear usable. | 3 | 2 | 2 | 12 | High | Type and category validation constrain receipt, while a plausible stock entry requires comparison with its applicable master and rules. | OQ-INV-01 — Verify scoped stock wizard and controlled corrections. |
| URS-INV-004 | A stale correction or changed identity can erase consumption history or alter the meaning of dependent records. | 3 | 2 | 3 | 18 | High | Version, consumption and linked-record checks protect corrections, while drift is detected by comparing the lot with its historical usage. | OQ-INV-01 — Verify scoped stock wizard and controlled corrections. |
| URS-INV-005 | Unusable stock can be deducted or stock may change without the corresponding preparation record. | 3 | 2 | 3 | 18 | High | Shared usability checks and transactional callers constrain consumption, while detecting a split save requires comparing both records. | OQ-INV-02 — Verify signed release and eligible stock consumption. |
| URS-INV-006 | An unsigned or self-released stock lot can enter use without independent review. | 3 | 2 | 3 | 18 | High | Release permission, actor separation and electronic signatures constrain approval, while verifying independence requires reviewing the actor history. | OQ-INV-02 — Verify signed release and eligible stock consumption. |
| URS-INV-007 | Not GxP — not assessed | | | | | | | |
| URS-INV-008 | Duplicate or misidentified equipment can misattribute regulated activity to a different asset. | 3 | 2 | 2 | 12 | High | Register uniqueness and serial checks constrain identity, while detecting duplicates requires comparison across register records. | OQ-INV-03 — Verify equipment identity, signed status changes, use of the instrument and stale edits. |
| URS-INV-009 | An unattributed or overwritten status change can misrepresent an asset's service state. | 3 | 2 | 2 | 12 | High | Reason, electronic signature, append-only status history and version validation constrain changes, and an overdue instrument cannot return to service. | OQ-INV-03 — Verify equipment identity, signed status changes, use of the instrument and stale edits. |
| URS-INV-010 | A missed equipment or sample link can obscure location and incubation history. | 2 | 2 | 2 | 8 | Medium | Scoped activity queries expose current and historical links that can be compared with known records. | OQ-INV-03 — Verify equipment identity, signed status changes, use of the instrument and stale edits. |
| URS-INV-011 | A wizard can omit regulated receiving values or save an incorrect unit or date without detection. | 3 | 2 | 2 | 12 | High | Step checks and Review expose the values before saving, while persistence must be reconciled with the payload and stock record. | OQ-INV-01 — Verify scoped stock wizard and controlled corrections. |
