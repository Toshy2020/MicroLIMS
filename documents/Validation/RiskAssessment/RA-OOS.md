# RA-OOS Out-of-Specification Investigations Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-OOS |
| Title | Out-of-Specification Investigations Risk Assessment |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | AI coding agent | Initial risk assessment for URS-OOS. |

## Risk assessment

Scores proposed — pending QA review. Severity (S), probability (P) and detectability (D) are scored from 1 to 3, with D = 3 the hardest to detect. RPN is S × P × D. High is 12 or greater, Medium is 6–11, and Low is below 6.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-OOS-001 | A misleading group can make the reviewer follow an unrelated retest or overlook the origin. | 2 | 2 | 2 | 8 | Medium | The legacy grouping uses a shared code and relationships, while an independent comparison is needed when the root is outside read scope. | Inspect the Legacy Groups view against known root and retest references and statuses. |
| URS-OOS-002 | An unscoped legacy list or incorrect document flag can expose records or conceal missing investigation evidence. | 3 | 2 | 2 | 12 | High | Read scope filters retest groups and a non-voided document lookup supplies the flag, which needs reconciliation with the underlying records. | OQ-OOS-01 — Verify scoped register, legacy documents, report and trend export. |
| URS-OOS-003 | A reviewed failure can go uninvestigated or acquire a duplicate investigation and incorrect deadlines. | 3 | 2 | 3 | 18 | High | The review transaction opens or joins the investigation under a numbering lock and snapshots checklist and working days, while an omission can survive without reconciliation. | OQ-OOS-02 — Verify investigation opening and template control. |
| URS-OOS-004 | An unsupported Phase I disposition can invalidate valid laboratory evidence. | 3 | 2 | 3 | 18 | High | The service requires statements, checklist, applicable cause and independent credentials, while detecting incomplete evidence requires inspecting the signed timeline. | OQ-OOS-03 — Verify Phase I and signed retest creation. |
| URS-OOS-005 | An unsigned or mislinked retest can replace the reportable outcome. | 3 | 2 | 3 | 18 | High | The plan validates orders, assignments and reportable selection and creates samples only at signing, while an incorrect link can appear plausible. | OQ-OOS-03 — Verify Phase I and signed retest creation. |
| URS-OOS-006 | Premature disposition can hide an original failed result or authorize the wrong retest outcome. | 3 | 2 | 3 | 18 | High | Conclusion checks independent signature, reviewed retests and required evidence and updates flags, while preservation needs comparison with the original result rows. | OQ-OOS-04 — Verify Phase II, conclusion and reopening history. |
| URS-OOS-007 | Reopening after final approval or losing the old decision can rewrite the disposition history. | 3 | 2 | 3 | 18 | High | The service locks the sample decision and archives the prior signed conclusion, which must be inspected after reopening. | OQ-OOS-04 — Verify Phase II, conclusion and reopening history. |
| URS-OOS-008 | An unrecorded QA request can leave necessary follow-up without an accountable owner. | 2 | 2 | 2 | 8 | Medium | Role checks protect request and response and the row records its state, while a missing request requires cross-checking the timeline. | Submit and address a QA deviation request on Investigation and confirm it does not block conclusion. |
| URS-OOS-009 | Treating an excursion as a release blocker or missing a required review can misdirect disposition. | 3 | 2 | 2 | 12 | High | Separate kinds and opening rules determine eligibility and the approval gate ignores excursions, while detecting an omitted review requires comparing triggered fixtures. | OQ-OOS-05 — Verify separate nonblocking Excursion reviews. |
| URS-OOS-010 | A scoped report can leak data or misstate signed conclusions and trend evidence. | 3 | 2 | 3 | 18 | High | Read queries and export policies constrain inclusion and retain export audit, while signature and aggregation discrepancies require independent comparison. | OQ-OOS-01 — Verify scoped register, legacy documents, report and trend export. |
| URS-OOS-011 | A wrong checklist or changed reserved cause can misroute investigative work. | 3 | 2 | 2 | 12 | High | Configuration checks section scope, supplied version and reserved cause rules, while an incorrect template can look valid until used. | OQ-OOS-02 — Verify investigation opening and template control. |
