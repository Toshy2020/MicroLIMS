# RA-AUD Audit Trail Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-AUD |
| Title | Audit Trail Risk Assessment |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | AI coding agent | Initial risk assessment for URS-AUD. |

## Risk assessment

Scores proposed — pending QA review. Severity (S), probability (P) and detectability (D) are scored from 1 to 3, with D = 3 the hardest to detect. RPN is S × P × D. High is 12 or greater, Medium is 6–11, and Low is below 6.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-AUD-001 | Missing, misattributed or non-atomic audit capture makes regulated changes impossible to reconstruct. | 3 | 2 | 3 | 18 | High | Change tracking captures prior and new values and saves audit rows within the transaction, while absent rows can go unnoticed without controlled record reconciliation. | OQ-AUD-01 — Reconcile create, update and delete and challenge failure atomicity. |
| URS-AUD-002 | Secret material in audit values can compromise credentials and expose regulated data. | 3 | 2 | 3 | 18 | High | Central redaction attributes mask sensitive properties, while an unmasked value can remain hidden in a large audit payload. | OQ-AUD-01 — Inspect changes containing a disposable credential marker. |
| URS-AUD-003 | A named event can lose its action, actor context or field-level changes and weaken investigation. | 2 | 2 | 2 | 8 | Medium | The audit-event service writes structured records and detail rows, while omitted fields require comparison with the originating action. | Compare user and system event fixtures to the stored fields. |
| URS-AUD-004 | Editing or deleting audit history can remove evidence of changes and make a record appear trustworthy. | 3 | 2 | 3 | 18 | High | The application exposes history reads and the database uses append-only guards, while silent loss is hard to detect without independently retained evidence. | OQ-AUD-01 — Inspect audit access and append-only qualification evidence. |
| URS-AUD-005 | Wrong audit filtering or paging can hide a relevant record from a reviewer. | 2 | 2 | 2 | 8 | Medium | Server filters and cursor paging constrain results, while missing records can be detected by reconciling a known set of audit IDs. | Page through known filters and compare expected IDs. |
| URS-AUD-006 | An incorrect CSV or unrecorded export weakens accountability for extracted audit data. | 2 | 2 | 2 | 8 | Medium | The export uses the search filters and records an event before streaming, while a missing or incomplete export requires checking both the file and audit event. | Reconcile CSV rows and the export event. |
| URS-AUD-007 | Wrong traceability links can lead an investigator to rely on unrelated materials or results. | 3 | 2 | 2 | 12 | High | Server traceability builds links from the audited record, while correctness requires comparison with source records. | OQ-AUD-02 — Trace a known sample and equipment fixture. |
| URS-AUD-008 | Unauthorized security-history access or missing sign-in evidence compromises oversight and confidentiality. | 3 | 2 | 3 | 18 | High | A separate audit permission gates security events and login history, while missing events are hard to detect unless attempts are reconciled. | OQ-AUD-02 — Challenge both tabs and endpoints with distinct permissions. |
| URS-AUD-009 | An unfixed review scope or a signature from the wrong user can invalidate periodic oversight. | 3 | 2 | 3 | 18 | High | The service fixes the audit cut-off and records findings and a starter signature, while an omitted entry may be difficult to spot after export. | OQ-AUD-03 — Challenge later entries, findings and the starter signature. |
| URS-AUD-010 | A later edit to a signed review or a second change to a finding can erase completed review evidence. | 3 | 2 | 3 | 18 | High | Application transitions and database triggers constrain signed reviews and finding closure, while tampering may only be detectable against earlier review evidence. | OQ-AUD-03 — Compare retained review and approved immutability evidence. |
| URS-AUD-011 | An unlogged or miscounted data export obscures which regulated rows were disclosed. | 3 | 2 | 2 | 12 | High | The export log records metadata and validates identifier counts, while file contents must be matched to the log to reveal omissions. | OQ-AUD-04 — Reconcile a known table export and challenge a count mismatch. |
| URS-AUD-012 | A device clock mistaken for server time can misstate when a draft was entered or saved. | 2 | 2 | 2 | 8 | Medium | Draft metadata is labeled and stored separately from the server audit timestamp, while comparison of both clocks exposes mislabeling. | Inspect source context and UTC audit time on old and recent drafts. |
| URS-AUD-013 | Not GxP — not assessed | | | | | | | |
