# RA-RCV Sample Receiving and Assignment Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-RCV |
| Title | Sample Receiving and Assignment Risk Assessment |
| Version | 0.4 |
| Status | Draft |
| Author | AI coding agent |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | AI coding agent | Initial risk assessment for URS-RCV. |
| 0.2 | 2026-12-26 | AI coding agent | URS-RCV-008 and URS-RCV-010 controls updated for the QA signature request. Scores unchanged, pending QA review. |
| 0.3 | 2026-12-31 | AI coding agent | Added URS-RCV-016 and URS-RCV-017. |
| 0.4 | 2026-12-31 | AI coding agent | Added URS-RCV-018. |

## Risk assessment

Scores proposed — pending QA review. Severity (S), probability (P) and detectability (D) are scored from 1 to 3, with D = 3 the hardest to detect. RPN is S × P × D. High is 12 or greater, Medium is 6–11, and Low is below 6.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-RCV-001 | An out-of-scope receipt can put regulated work into the wrong laboratory. | 3 | 2 | 2 | 12 | High | The receipt policy and laboratory target guard check each request, but an accepted cross-lab receipt resembles normal work. | OQ-RCV-01 — Verify receipt scope, reference and configured order derivation. |
| URS-RCV-002 | A duplicate or misleading reference can break traceability from receipt to result. | 3 | 2 | 2 | 12 | High | Category and laboratory receipt month drive the generator and a unique index blocks duplicate saves, although collision handling is visible only on concurrent receipt. | OQ-RCV-01 — Verify receipt scope, reference and configured order derivation. |
| URS-RCV-003 | Missing or extraneous orders can leave a sample incompletely tested without an obvious error. | 3 | 2 | 3 | 18 | High | The engine derives orders from eligible item tests and rejects an empty set, while verifying completeness requires a comparison with the item configuration. | OQ-RCV-01 — Verify receipt scope, reference and configured order derivation. |
| URS-RCV-004 | Missing or invalid receipt identifiers or dates can leave a sample without a reliable batch, control, stage or shelf-life identity. | 3 | 2 | 1 | 6 | Medium | Required inputs and the server stage lookup refuse incomplete submissions at entry. | Challenge the required fields and production-stage validation during receipt. |
| URS-RCV-005 | The wrong grade can silently exclude the tests required to release a sample. | 3 | 2 | 3 | 18 | High | Grade validation and approved applicability rules filter orders, while a plausible order list can conceal an omission. | OQ-RCV-01 — Verify receipt scope, reference and configured order derivation. |
| URS-RCV-006 | An omitted minimum quantity warning can leave too little material for testing. | 2 | 2 | 2 | 8 | Medium | The engine compares compatible units against configured minima and exposes a warning, whose absence requires comparison with the master data. | Check warnings against configured regular and retest minima, including compatible unit conversion. |
| URS-RCV-007 | Unsigned or wrong-laboratory retest selection can omit required tests under a plausible order list. | 3 | 2 | 3 | 18 | High | Selection checks role, pending section, eligible codes and password, while omissions require reconciliation to the configuration and signed selection. | OQ-RCV-02 — Verify signed test selection and laboratory addition. |
| URS-RCV-008 | An unsigned or misdirected laboratory addition can change the tests under an existing reference. | 3 | 2 | 3 | 18 | High | The service checks reason, credentials and eligible section tests and, for a decided SAP-linked sample, waits for QA to sign on their own screen, while the scope and added orders need comparison with the original receipt. | OQ-RCV-02 — Verify signed test selection and laboratory addition. |
| URS-RCV-009 | An unsigned or untraceable correction can overwrite batch or sample facts relied on later. | 3 | 2 | 3 | 18 | High | Status and version gates, signature and old/new audit values provide evidence, while a changed field may look valid until the audit is inspected. | OQ-RCV-03 — Verify controlled correction and void of received records. |
| URS-RCV-010 | An unauthorized void can remove a regulated record from active processing under a legitimate-looking status. | 3 | 2 | 3 | 18 | High | The service requires a reason and signature (and QA's own signature for a decided SAP-linked sample) and maintains a distinct Voided status, while responsibility and the prior state need audit reconciliation. | OQ-RCV-03 — Verify controlled correction and void of received records. |
| URS-RCV-011 | An ineligible analyst or a post-submission reassignment can compromise accountability for a test. | 3 | 2 | 2 | 12 | High | Assignment checks order state, user eligibility and section, but an invalid saved assignment appears ordinary in the worklist. | OQ-RCV-04 — Verify assignment gates, mixed bulk results and assignment history. |
| URS-RCV-012 | An incomplete assignment history can prevent reconstruction of who changed responsibility and why. | 3 | 2 | 3 | 18 | High | The service records per-order assignment changes, while missing history is detectable only against the action and original assignment. | OQ-RCV-04 — Verify assignment gates, mixed bulk results and assignment history. |
| URS-RCV-013 | A partial batch save or duplicate batch/control pair can produce misleading or incomplete receipt records. | 3 | 2 | 3 | 18 | High | Batch validation and transactional processing protect the submission, while verification requires reconciling all rows and existing records. | OQ-RCV-05 — Verify atomic batch receipt and useful validation errors. |
| URS-RCV-014 | Not GxP — not assessed | | | | | | | |
| URS-RCV-015 | A bulk assignment can silently assign ineligible samples or obscure which orders changed. | 3 | 2 | 3 | 18 | High | The service rechecks individual samples, reports refusals and audits changed orders, while errors can hide among many successful rows. | OQ-RCV-04 — Verify assignment gates, mixed bulk results and assignment history. |
| URS-RCV-016 | A wrong or unchecked location choice at receipt can create tests for the wrong points, or a partial batch. | 3 | 2 | 2 | 12 | High | The preparation rules are the same code as Prepare, every row is checked before and inside one transaction, and refusals name the sample. | OQ-RCV-06 — Verify locations chosen at receipt. |
| URS-RCV-017 | A test performed without a recorded analyst, or with the wrong one, weakens accountability and segregation of duties. | 3 | 2 | 2 | 12 | High | The analyst is set with the recording in one transaction and audited; an existing analyst is never replaced. | OQ-RCV-07 — Verify assignment of the first recorder. |
| URS-RCV-018 | A register that hides or miscounts samples can leave work undone, and one that ignores the laboratory scope discloses another laboratory's records. | 3 | 2 | 2 | 12 | High | Scope, filters and counts are applied by the server to every matching sample and are covered by database tests; the register changes no record. | OQ-RCV-08 — Verify the receiving register. |
