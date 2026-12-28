# RA-MON Monitoring Plan and Deviations Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-MON |
| Title | Monitoring Plan and Deviations Risk Assessment |
| Version | 0.2 |
| Status | Draft |
| Author | AI coding agent |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | AI coding agent | Initial risk assessment for URS-MON. |
| 0.2 | 2026-12-26 | AI coding agent | URS-MON-011 controls updated: the second person signs on their own screen. Scores unchanged, pending QA review. |

## Risk assessment

Scores proposed — pending QA review. Severity (S), probability (P) and detectability (D) are scored from 1 to 3, with D = 3 the hardest to detect. RPN is S × P × D. High is 12 or greater, Medium is 6–11, and Low is below 6.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-MON-001 | An unauthorized user can alter the plan or disposition deviations without appropriate authority. | 3 | 2 | 2 | 12 | High | View, manage and approve policies guard different actions, while an unauthorized successful action can look normal in the record. | OQ-MON-01 — Verify plan generation, revision safety and signed approval. |
| URS-MON-002 | An omitted target can leave an annual sampling gap without an obvious missed task. | 3 | 2 | 3 | 18 | High | Draft generation resolves active targets and reports exclusions, while completeness requires reconciliation with the frequency configuration. | OQ-MON-01 — Verify plan generation, revision safety and signed approval. |
| URS-MON-003 | An incorrect window can make late sampling look compliant or skip intended occurrences. | 3 | 2 | 3 | 18 | High | Window calculation uses frequency, working calendar and tolerances, while plausible dates require comparison against approved inputs. | OQ-MON-01 — Verify plan generation, revision safety and signed approval. |
| URS-MON-004 | A revision can change already started or manually adjusted commitments and obscure their history. | 3 | 2 | 3 | 18 | High | Generation identifies eligible changes and approval applies them, while inspection must compare the original and revised occurrence sets. | OQ-MON-01 — Verify plan generation, revision safety and signed approval. |
| URS-MON-005 | An unsigned or stale plan can put invalid monitoring obligations into effect. | 3 | 2 | 3 | 18 | High | Approval checks permission, signature, change reason and proposed occurrence keys, while a stale active plan may look current. | OQ-MON-01 — Verify plan generation, revision safety and signed approval. |
| URS-MON-006 | A prepared sample can be linked to the wrong occurrence or leave sampling unaccounted for. | 3 | 2 | 3 | 18 | High | The checklist scopes eligible occurrences and the service records selected links, while an erroneous link can look fulfilled. | OQ-MON-02 — Verify monitoring checklist scope, links and current status. |
| URS-MON-007 | A retired, skipped, draft, foreign or fulfilled occurrence can acquire misleading completion evidence. | 3 | 2 | 3 | 18 | High | The link service validates revision, state, group and fulfilled items, while an incorrect link requires inspecting related records. | OQ-MON-02 — Verify monitoring checklist scope, links and current status. |
| URS-MON-008 | A wrong derived status can conceal a late or incomplete sampling task. | 3 | 2 | 2 | 12 | High | Status is calculated from time, exceptions and linked test progress, while underlying dates and tests must be reconciled to catch misclassification. | OQ-MON-02 — Verify monitoring checklist scope, links and current status. |
| URS-MON-009 | A missed occurrence can go uninvestigated when its deviation is not opened. | 3 | 2 | 3 | 18 | High | Detection checks the window and grace period, while a missing deviation is visible only when compared with the occurrence population. | OQ-MON-03 — Verify missed and excursion deviation detection, follow-up and repeatability. |
| URS-MON-010 | An approved excursion can go uninvestigated and unsampled if deviation or follow-up creation fails. | 3 | 2 | 3 | 18 | High | Detection qualifies approved results and links the follow-up to the original target, while missing records require independent reconciliation. | OQ-MON-03 — Verify missed and excursion deviation detection, follow-up and repeatability. |
| URS-MON-011 | Improper closure can remove an unresolved deviation from oversight. | 3 | 2 | 3 | 18 | High | Closure checks reason and kind; the requester signs a request and a second approver signs it in their own session before anything closes, with both signatures bound to the request that lists every deviation. | OQ-MON-04 — Verify dual signature and reason for a single deviation closure. |
| URS-MON-012 | A stopped or duplicate scan can leave uninvestigated sampling gaps or conflicting deviation records. | 3 | 2 | 3 | 18 | High | Scheduled and manual paths use the same detector and deduplication, while incomplete processing needs comparison with source occurrences. | OQ-MON-03 — Verify missed and excursion deviation detection, follow-up and repeatability. |
| URS-MON-013 | Not GxP — not assessed | | | | | | | |
