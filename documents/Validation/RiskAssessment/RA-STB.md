# RA-STB Stability Study Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-STB |
| Title | Stability study risk assessment |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent, draft from D3 design |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-03 | AI coding agent | Added stability study risk rows. |

## Risk assessment

Proposed — pending QA review. Rows are keyed by their URS IDs. Severity (S), probability (P) and detectability (D) use a 1–3 scale. D = 3 is hardest to detect. RPN is S × P × D. Low is below 6, Medium is 6–11 and High is 12 or greater. Severity reflects the potential impact on product quality or data integrity. Probability reflects the opportunity for the failure during study operations. Detectability is highest where the failure can survive normal review.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-STB-001 | Conflicting grants compromise approval independence | 3 | 2 | 2 | 12 | High | Permission catalog and server-side segregation rules | Challenge each forbidden permission and inspect role grants and audit |
| URS-STB-002 | A changed condition misstates the approved exposure | 3 | 2 | 2 | 12 | High | Permission, version and approved-use checks | Challenge unauthorized, stale and in-use edits and verify deactivation audit |
| URS-STB-003 | Duplicate identity or overwritten approved data impairs traceability | 3 | 2 | 3 | 18 | High | Unique number and database triggers | Race two inserts and exercise mutation and amendment guards |
| URS-STB-004 | A result is evaluated against the wrong acceptance criteria | 3 | 2 | 3 | 18 | High | Explicit query isolation and result snapshots | Compare routine and protocol results, persisted snapshots and master-data outputs |
| URS-STB-005 | Unauthorized study changes invalidate decisions | 3 | 2 | 3 | 18 | High | Planned independent signatures and versioned limit sets | Verify author and approver separation, copied limits and scoped cancellation |
| URS-STB-006 | Incorrect exposure, missed timing or insufficient units compromises the study | 3 | 2 | 2 | 12 | High | Planned condition, calibration and quantity checks | Challenge placement and unit movement, including month-end scheduling |
| URS-STB-007 | Wrong or duplicate sample obscures batch stability | 3 | 2 | 2 | 12 | High | Planned atomic receipt and signed release linking | Challenge windows, repeat receipt, rollback and unrelated time-zero samples |
| URS-STB-008 | An uninvestigated gap obscures product quality risk | 3 | 2 | 2 | 12 | High | Planned idempotent deviation processing and notifications | Repeat the worker and verify affected studies and notifications |
| URS-STB-009 | A missing or altered outcome produces a misleading conclusion | 3 | 2 | 3 | 18 | High | Planned snapshot, signature and completion checks | Verify effective results, CSV audit, open-pull refusal and issued report integrity |
| URS-STB-010 | Users act on the wrong study or time point | 3 | 2 | 2 | 12 | High | Planned contextual study and sample display | Walk a two-batch, two-condition study through the workspace |
