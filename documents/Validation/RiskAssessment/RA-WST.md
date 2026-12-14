# RA-WST Working Standards Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-WST |
| Title | Working Standards Risk Assessment |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | AI coding agent | Initial risk assessment for URS-WST. |

## Risk assessment

Scores proposed — pending QA review.

S (severity), P (probability) and D (detectability) are scored from 1 to 3, with 3 hardest to detect. RPN = S × P × D. High ≥ 12, Medium 6–11, Low < 6.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-WST-001 | Out-of-scope access can disclose or change qualification records. | 3 | 2 | 2 | 12 | High | Permissions and section checks constrain reads and edits, while a scope bypass is invisible during routine permitted work. | OQ-WST-01 — Verify qualification access and source evidence. |
| URS-WST-002 | An invalid or untraceable source can become the basis of a working standard. | 3 | 2 | 3 | 18 | High | Source validation, report attachment and open-qualification checks constrain eligibility, while the resulting lot may otherwise appear valid. | OQ-WST-01 — Verify qualification access and source evidence. |
| URS-WST-003 | An invalid suitability reference or biased potency can affect every test using the standard. | 3 | 2 | 3 | 18 | High | Run eligibility and server calculations constrain the assay, while systematic bias requires independent calculation and source reconciliation. | OQ-WST-02 — Verify qualification assay eligibility and signing. |
| URS-WST-004 | Unsigned qualification, review or approval can undermine attributable release. | 3 | 2 | 2 | 12 | High | Server signature checks protect transitions, while the saved sign-off history must be inspected to detect a missing signature. | OQ-WST-02 — Verify qualification assay eligibility and signing. |
| URS-WST-005 | Self-review or self-approval can bypass independent assessment. | 3 | 2 | 2 | 12 | High | Actor checks constrain sign-off, while an improper transition can resemble an ordinary approved record. | OQ-WST-03 — Verify independent sign-off and initial lot creation. |
| URS-WST-006 | A failed qualification can create usable stock or an inconsistent requalification can obscure historical potency. | 3 | 2 | 3 | 18 | High | Approval checks and lot writes bind inventory to the qualification, while detecting changed historical inputs requires record reconciliation. | OQ-WST-03 — Verify independent sign-off and initial lot creation. |
| URS-WST-007 | An incorrect status display can delay requalification or stock replacement. | 2 | 2 | 2 | 8 | Medium | Expiry, quantity and open-qualification indicators support detection by checking the lot and its dates. | Compare Working Standards lot status and open qualification against stock and expiry records once CONF-099 is resolved. |
| URS-WST-008 | A returned or rejected qualification can lose the rationale for its disposition. | 2 | 2 | 2 | 8 | Medium | Sign-off records store required reasons, which can be checked against the qualification history. | Inspect the recorded return and rejection reasons in Qualifications. |
