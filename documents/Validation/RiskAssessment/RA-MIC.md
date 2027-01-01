# RA-MIC Microbiology Enumeration and Incubation Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-MIC |
| Title | Microbiology Enumeration and Incubation Risk Assessment |
| Version | 0.2 |
| Status | Draft |
| Author | AI coding agent |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | AI coding agent | Initial risk assessment for URS-MIC. |
| 0.2 | 2026-12-30 | AI coding agent | Added URS-MIC-017 (limit of a retest). Scores pending QA review. |

## Risk assessment

Scores proposed — pending QA review. Severity (S), probability (P) and detectability (D) are scored from 1 to 3, with D = 3 the hardest to detect. RPN is S × P × D. High is 12 or greater, Medium is 6–11, and Low is below 6.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-MIC-001 | An analyst outside the assigned section can start or record a test and compromise attribution of the laboratory result. | 3 | 2 | 2 | 12 | High | Workflow execution policy and write scope check each protected request, while a successful unauthorized save would resemble legitimate work. | OQ-MIC-01 — Challenge both permission and section boundaries. |
| URS-MIC-002 | An unsuitable or wrong-section media lot can produce a misleading test result whose cause is difficult to reconstruct. | 3 | 2 | 3 | 18 | High | Media selection checks release, section and configured medium, while differences in expiry and status checks leave residual exposure (CONF-013). | OQ-MIC-02 — Challenge rejected, wrong-section and wrong-medium lots and record the expiry hold. |
| URS-MIC-003 | An out-of-range or overdue incubator can compromise the test outcome. | 3 | 2 | 2 | 12 | High | The initial selector filters equipment type, set point and calibration, while verification requires comparing the recorded asset to its qualification data. | OQ-MIC-02 — Check selection against configured bounds and calibration. |
| URS-MIC-004 | An incorrect or missing configured incubation window can yield unreliable results with plausible timestamps. | 3 | 2 | 3 | 18 | High | The start path resolves the chosen medium's window and writes server time and actor, while a wrong window can remain hidden until the record is compared with configuration. | OQ-MIC-02 — Compare saved start, actor and window to the fixture and challenge missing settings. |
| URS-MIC-005 | Out-of-order execution or unconfirmed preparation can invalidate a sequence of recorded results. | 3 | 2 | 2 | 12 | High | The server checks preparation and predecessor completion on start, with refusals visible to the operator and rollback evidence subject to CONF-026. Concurrent starts of one step are serialised on the test order row and a unique index allows one open incubation per order and step, so a double start cannot create two open incubations. | OQ-MIC-02 — Challenge unprepared and incomplete-predecessor orders. |
| URS-MIC-006 | A stage transfer that loses or fails to close stage 1 breaks evidence of the complete exposure history. | 3 | 2 | 2 | 12 | High | The transfer closes the first record and links the second to it, while loss of history requires inspection beyond the current stage. | OQ-MIC-03 — Compare both records and their link after transfer. |
| URS-MIC-007 | Wrong arithmetic, unit or stored input can lead to a plausible but incorrect reported result. | 3 | 2 | 3 | 18 | High | Server calculation and stored readings support reconciliation, while an arithmetic or unit error may be invisible in the reported value alone. | OQ-MIC-04 — Reconcile input, calculation, reporting and saved limit values. |
| URS-MIC-008 | An unexplained dilution change can materially misstate a count and obscure why it changed. | 3 | 2 | 2 | 12 | High | The item specification supplies the configured factor and the server requires a reason for an override, while a recorded override requires review to detect misuse. | OQ-MIC-04 — Compare configured and entered factors and challenge a blank reason. |
| URS-MIC-009 | Converting an unreadable plate into a number can hide the need to review the test. | 3 | 2 | 2 | 12 | High | Explicit nonnumeric outcomes and review status make correctly identified cases visible, while an erroneous numeric result can look plausible. | OQ-MIC-04 — Exercise TNTC and Uncountable on separate records. |
| URS-MIC-010 | An incorrect comparison or severity order can conceal a result requiring escalation. | 3 | 2 | 3 | 18 | High | Server comparison uses configured limits, while varying comparison paths and undecided equality semantics complicate detection (CONF-012). | OQ-MIC-04 — Challenge clear exceedances, precedence and missing limits. |
| URS-MIC-011 | Transposed location readings or a wrong location limit can hide a local excursion in the summary. | 3 | 2 | 3 | 18 | High | Batch recorders validate location coverage and calculate from location configuration, while a swapped valid value can be found only by reconciliation. | OQ-MIC-05 — Reconcile saved location rows, limits and order outcome. |
| URS-MIC-012 | An unjustified or unattributable wait override can permit early recording and leave misleading evidence of readiness. | 3 | 2 | 3 | 18 | High | The endpoint requires supervise permission and records the actor and time, while detecting misuse requires comparing the override with the recorded window. | OQ-MIC-03 — Challenge authorization and inspect actor, time and window. |
| URS-MIC-013 | A preview that differs from save or creates a record can mislead the analyst and corrupt the sequence of evidence. | 2 | 2 | 2 | 8 | Medium | Preview and save share server calculation and the dialog labels preview state, while detecting unintended writes requires comparing record counts and order state. | Exercise parity and absence of writes before submission. |
| URS-MIC-014 | A stale or another user's suggested lot can misattribute the material used. | 3 | 2 | 2 | 12 | High | Defaults are scoped to the user and current eligibility and require explicit lot confirmation, while a wrong lot can appear usable on screen. | OQ-MIC-05 — Challenge user isolation, stale choices and confirmation. |
| URS-MIC-015 | Keyboard or paste errors can put data on the wrong row before submission. | 2 | 2 | 2 | 8 | Medium | Name matching and a paste preview allow checks before save, while subtle swaps can escape visual review. | Challenge unmatched names, navigation and copy-down boundaries. |
| URS-MIC-016 | A missed competency gate can let an unqualified analyst record or receive regulated work. | 3 | 2 | 3 | 18 | High | Assignment and recording services evaluate qualification, SOP status and overrides when the gate is on, while a missed entry point may be visible only in persisted outcomes. | OQ-MIC-06 — Challenge assignment and recording with known eligibility fixtures. |
| URS-MIC-017 | A limit changed after a failure lets the retest pass only because of the new limit. | 3 | 2 | 3 | 18 | High | The server keeps the judged limit with the first result and judges a retest against it, while a wrong limit would look like a normal pass. | OQ-MIC-07 — Verify that a retest is judged against the limit of the first result. |
