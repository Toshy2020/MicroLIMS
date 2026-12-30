# RA-CRY Cryovials and Reference Organisms Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-CRY |
| Title | Cryovials and Reference Organisms Risk Assessment |
| Version | 0.3 |
| Status | Draft |
| Author | AI coding agent |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | AI coding agent | Initial risk assessment for URS-CRY. |
| 0.2 | 2026-12-30 | AI coding agent | URS-CRY-006 controls updated: reason and state refusals on withdrawal. Scores unchanged. |
| 0.3 | 2026-12-30 | AI coding agent | URS-CRY-006 controls updated: electronic signature on withdrawal, shown on the printed record. Scores unchanged. |

## Risk assessment

Scores proposed — pending QA review.

S (severity), P (probability) and D (detectability) are scored from 1 to 3, with 3 hardest to detect. RPN = S × P × D. High ≥ 12, Medium 6–11, Low < 6.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-CRY-001 | An unauthorized user may read or alter controlled cryovial batch records across laboratories. | 3 | 2 | 2 | 12 | High | Permissions and section checks constrain actions, while a cross-laboratory bypass requires a separate scoped user to detect. | OQ-CRY-01 — Verify scoped batch creation and retained source links. |
| URS-CRY-002 | A batch can be linked to the wrong stock, confirmation evidence or code and compromise identity traceability. | 3 | 2 | 3 | 18 | High | Preparation gates and generated codes constrain creation, while detecting substituted inputs requires reconciling stock and confirmation links. | OQ-CRY-01 — Verify scoped batch creation and retained source links. |
| URS-CRY-003 | A pending batch can be used before identity review. | 3 | 2 | 3 | 18 | High | Pending-review state and the thaw and selection checks constrain use, while early use requires reconciling the batch history. | OQ-CRY-02 — Verify signed batch disposition and electronic withdrawal. |
| URS-CRY-004 | Self-approval or unsigned disposition can admit unverified stock or omit rejection evidence. | 3 | 2 | 3 | 18 | High | Signature, actor checks and the archived decision constrain release, while the signed history requires review to detect an invalid actor. | OQ-CRY-02 — Verify signed batch disposition and electronic withdrawal. |
| URS-CRY-005 | A thaw can lack attributable evidence or leave an incorrect remaining count. | 3 | 2 | 2 | 12 | High | The common thaw transition records event and quantity, while a discrepancy requires comparison with the stock count and event. | OQ-CRY-02 — Verify signed batch disposition and electronic withdrawal. |
| URS-CRY-006 | A withdrawn batch or its previously thawed records can remain selectable for further work. | 3 | 2 | 3 | 18 | High | Withdrawal state and batch eligibility checks constrain use, withdrawal needs a recorded reason and the electronic signature of the user, shown on the printed record, and is refused for a waiting or already destroyed batch, while an already-thawed record can appear valid without checking its parent. | OQ-CRY-02 — Verify signed batch disposition and electronic withdrawal. |
| URS-CRY-007 | An unlogged or unsuitable location change can obscure batch custody. | 2 | 2 | 2 | 8 | Medium | Equipment checks and reason-required move history provide traceable evidence for reconciliation. | Verify the Cryovials move action and history against the fixture location, actor and reason. |
| URS-CRY-008 | A duplicate or unauthorized reference strain entry can break ownership or identity traceability. | 3 | 2 | 2 | 12 | High | Owner scope and unique codes constrain changes, while an incorrect master link can look normal in a dependent record. | OQ-CRY-03 — Verify reference organism master controls. |
| URS-CRY-009 | Changes to identity or code can sever historical interpretation of strain records. | 3 | 2 | 3 | 18 | High | Dependent-stock checks and signed code changes limit exposure, while identifying a silent change requires comparing current and historical records. | OQ-CRY-03 — Verify reference organism master controls. |
| URS-CRY-010 | An inactive strain can be selected on a new stock record without an authorized reactivation. | 3 | 2 | 2 | 12 | High | Owner-scoped activation and stock lot link checks constrain selection, while detecting bypass requires reconciling the lot and master state. | OQ-CRY-03 — Verify reference organism master controls. |
