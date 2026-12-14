# RA-QLT Quality Records and Change Control Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-QLT |
| Title | Quality Records and Change Control Risk Assessment |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | AI coding agent | Initial risk assessment for URS-QLT. |

## Risk assessment

Scores proposed — pending QA review. Severity (S), probability (P) and detectability (D) are scored from 1 to 3, with D = 3 the hardest to detect. RPN is S × P × D. High is 12 or greater, Medium is 6–11, and Low is below 6.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-QLT-001 | A duplicate quality number can bind evidence to the wrong investigation. | 3 | 2 | 2 | 12 | High | Number allocation locks by record type and persists a unique number, while numbering requires comparison across types and concurrent creation. | OQ-QLT-01 — Verify quality record numbering and readability. |
| URS-QLT-002 | Closing an incomplete deviation can hide an unresolved product-quality event. | 3 | 2 | 3 | 18 | High | Typed workflow transitions and linked CAPA checks protect closure, while incomplete evidence can be missed without comparing the timeline. | OQ-QLT-02 — Verify independent signed deviation decisions. |
| URS-QLT-003 | An incomplete CAPA can appear effective and allow recurrence. | 3 | 2 | 3 | 18 | High | Signed workflow guards require approved actions, verification and scheduled effectiveness, while true completion needs evidence reconciliation. | OQ-QLT-03 — Verify the CAPA plan and effectiveness path. |
| URS-QLT-004 | A materially different change can be implemented from the approved impact assessment. | 3 | 2 | 3 | 18 | High | Signed assessment freezes links and closure checks task completion and justifications, while hidden scope drift requires record-by-record comparison. | OQ-QLT-04 — Verify change control and versioned implementation. |
| URS-QLT-005 | A justified complaint can close without documenting investigation or follow-up. | 3 | 2 | 3 | 18 | High | The typed path checks scope, state and linked follow-up, while source and disposition evidence need reconciliation. | OQ-QLT-05 — Verify complaint investigation and evidence controls. |
| URS-QLT-006 | Self-approval or assignment to a test performer can undermine independent disposition. | 3 | 2 | 3 | 18 | High | Service segregation and permission grants protect applicable steps, while misassigned actors may look authorized in the timeline. | OQ-QLT-02 — Verify independent signed deviation decisions. |
| URS-QLT-007 | A decision can be replayed or altered after signature without detection. | 3 | 2 | 3 | 18 | High | The service snapshots signed content and append-only controls protect stored evidence, while verifying immutability needs a comparison after attempted changes. | OQ-QLT-02 — Verify independent signed deviation decisions. |
| URS-QLT-008 | A stale edit or unauthorized master-data write can silently alter the quality record. | 3 | 2 | 2 | 12 | High | Version and scope checks and audit capture protect writes, while confirming rejection requires concurrent and cross-section fixtures. | OQ-QLT-04 — Verify change control and versioned implementation. |
| URS-QLT-009 | A wrong or revealing evidence link can weaken investigation traceability or expose restricted data. | 3 | 2 | 2 | 12 | High | Typed links enforce target access and signed-state restrictions, while masked detail must be compared under different accounts. | OQ-QLT-05 — Verify complaint investigation and evidence controls. |
| URS-QLT-010 | Untracked evidence or altered comments can make the investigation impossible to reconstruct. | 3 | 2 | 2 | 12 | High | Content checks, void history and download audit preserve evidence, while a missing audit or addendum needs a targeted check. | OQ-QLT-05 — Verify complaint investigation and evidence controls. |
| URS-QLT-011 | An incorrect deadline or unapproved extension can conceal overdue quality work. | 3 | 2 | 3 | 18 | High | Calendar due rules and independent signed extension history preserve decisions, while wrong business dates require independent comparison. | OQ-QLT-06 — Verify checklist, working-day due rules and extensions. |
| URS-QLT-012 | An unauthorized or stale template edit can replace the checklist used during investigation. | 3 | 2 | 2 | 12 | High | QA settings and laboratory template scope constrain saves, with version and audit checks providing evidence. | OQ-QLT-06 — Verify checklist, working-day due rules and extensions. |
| URS-QLT-013 | An unscoped reader can see sensitive quality records or misunderstand their actionable work. | 3 | 2 | 2 | 12 | High | The read predicate checks permissions, laboratory scope and limited Analyst involvement, while comparisons need role-specific fixtures. | OQ-QLT-01 — Verify quality record numbering and readability. |
| URS-QLT-014 | A PDF can omit signature evidence or reveal restricted links outside the system. | 3 | 2 | 2 | 12 | High | The report builder renders signed metadata and masks or caps links, while detecting missing elements requires checking the issued PDF. | OQ-QLT-07 — Verify quality PDF signature and link rendering. |
| URS-QLT-015 | A misleading trend or dashboard can hide repeated causes and delay follow-up. | 2 | 2 | 2 | 8 | Medium | Scoped counts, capped lists and export audit permit reconciliation to fixtures, though a misleading grouping can look plausible. | Reconcile Quality Trends and CSV by scoped fixtures, and compare Quality Dashboard counts including cancelled and rejected cases. |
| URS-QLT-016 | An overdue item can remain unattended or produce repeat notifications that obscure new work. | 2 | 2 | 2 | 8 | Medium | Post-commit publishing and daily dedupe limit failures and duplicates, while an omitted notification requires separate queue observation. | Observe committed workflow notifications with fixture delivery failure and run the overdue worker twice for the same lab day. |
| URS-QLT-017 | An ungated change can alter a controlled laboratory method before approval. | 3 | 2 | 3 | 18 | High | The gate checks approval and matching links in the write transaction and stamps audit references, while bypasses need endpoint-by-endpoint challenges. | OQ-QLT-08 — Verify the laboratory change-control gate and exact affected links. |
| URS-QLT-018 | An unsigned or stale switch can disable laboratory change control without authorized intent. | 3 | 2 | 3 | 18 | High | The configuration service requires a reason, signature and version, and middleware validates supplied numbers before writes. | OQ-QLT-08 — Verify the laboratory change-control gate and exact affected links. |
| URS-QLT-019 | Cascade deletion or an unbound affected link can bypass approval for existing specifications. | 3 | 2 | 3 | 18 | High | Item deletion guards and ID-based specification links protect existing rows, while omissions require verification against dependent specifications. | OQ-QLT-08 — Verify the laboratory change-control gate and exact affected links. |
