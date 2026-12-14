# RA-ADM System and Laboratory Administration Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-ADM |
| Title | System and Laboratory Administration Risk Assessment |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | AI coding agent | Initial risk assessment for URS-ADM. |

## Risk assessment

Scores proposed — pending QA review. Severity (S), probability (P) and detectability (D) are scored from 1 to 3, with D = 3 the hardest to detect. RPN is S × P × D. High is 12 or greater, Medium is 6–11, and Low is below 6.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-ADM-001 | An account created without authorization, a unique identity or an initial password change can undermine attribution. | 3 | 2 | 2 | 12 | High | The Users policy and service enforce account inputs and a first-use password flag, while defects require checking the saved account and its first session. | OQ-ADM-01 — Challenge create permission, duplicate names and first use. |
| URS-ADM-002 | A stale profile save can overwrite a current identity or contact detail and confuse attribution. | 2 | 2 | 2 | 8 | Medium | The profile service checks the supplied version and records the reason, while a lost update needs comparison against both submitted values. | Challenge stale changes and compare the resulting audit history. |
| URS-ADM-003 | An unsigned or self-directed role change can confer unauthorized privileges or remove administrative continuity. | 3 | 2 | 3 | 18 | High | Signed role changes, self-change refusal and continuity checks gate the mutation, while improper grants can remain hidden until the target uses them. | OQ-ADM-01 — Challenge signature, self-change and final administrator controls. |
| URS-ADM-004 | A disabled user remaining active or removal of the last administrator can compromise access and site operation. | 3 | 2 | 3 | 18 | High | The service refuses self-disable and loss of continuity and revokes affected refresh sessions, while existing sessions require a separate challenge. | OQ-ADM-01 — Challenge disable, re-enable and active-session invalidation. |
| URS-ADM-005 | Unauthorized or undocumented unlock, reset or forced change can remove an account protection or disrupt regulated work. | 3 | 2 | 2 | 12 | High | User-management permission and required reasons constrain these actions, while an incorrect outcome requires inspecting status, reset history and audit. | OQ-ADM-01 — Exercise each action with an authorized and unauthorized account. |
| URS-ADM-006 | Deleting an assigned or built-in role can remove necessary access controls and disrupt account operation. | 3 | 2 | 2 | 12 | High | The service checks role type and assignment and requires password verification for deletion, while side effects require comparing users and grants after refusal. | OQ-ADM-02 — Challenge protected roles and verify authorized deletion signatures. |
| URS-ADM-007 | An unsigned or incompatible permission set can enable self-administration or unapproved execution with stale tokens. | 3 | 2 | 3 | 18 | High | Role updates check signature, segregation and continuity and bump permission version, while hidden misuse can persist until access is challenged. | OQ-ADM-02 — Challenge incompatible grants, self-edit and stale access. |
| URS-ADM-008 | An invalid or untraceable setting change can silently alter regulated behavior across the installation. | 3 | 2 | 3 | 18 | High | The settings registry validates values and requires signed reasons for GxP settings with retained versions, while a bad effective value can remain hidden until exercised. | OQ-ADM-02 — Challenge invalid values, wrong password and history reconciliation. |
| URS-ADM-009 | Not GxP — not assessed | | | | | | | |
| URS-ADM-010 | Missing administration audit values make role and system changes difficult to reconstruct. | 3 | 2 | 3 | 18 | High | User and role changes use automatic or explicit audit capture and settings retain old/new versions, while omissions require comparing evidence with independently recorded inputs. | OQ-ADM-01 — Reconcile old/new values, actor, time and reason for each action family. |
| URS-ADM-011 | Not GxP — not assessed | | | | | | | |
| URS-ADM-012 | A controlled document can become effective without required independent QA approval. | 3 | 2 | 3 | 18 | High | Document routing and effective-date checks enforce the configured QA approver policy, while an improper effective status may appear legitimate without reviewing the approval trail. | OQ-ADM-03 — Challenge the QA requirement and author approval refusal. |
| URS-ADM-013 | Not GxP — not assessed | | | | | | | |
| URS-ADM-014 | An incorrect version display can lead validation evidence to identify the wrong running build. | 2 | 1 | 1 | 2 | Low | About reads the server version and shows the application version, so the mismatch is directly observable against release evidence. | Compare About with the deployed package versions. |
| URS-ADM-015 | A language change can obscure a regulated identifier or alter exported evidence and signing text. | 2 | 2 | 2 | 8 | Medium | Per-user settings, directional formatting and English controlled outputs limit ambiguity, while checking displayed and exported records is needed to detect a regression. | Compare saved preference, fixed record fields and English controlled output. |
| URS-ADM-016 | An unsigned or misdated qualification or gate change can permit ineligible regulated work. | 3 | 2 | 3 | 18 | High | Signed qualification services, expiry rules and scoped gate settings retain evidence, while errors can be invisible in assignment unless the matrix and audit are reconciled. | OQ-ADM-04 — Challenge qualification, withdrawal, gate settings and impact preview. |
| URS-ADM-017 | A broadly applied or surviving competency override can permit unauthorized work or self-review. | 3 | 2 | 3 | 18 | High | The override service binds the grant to an analyst and order and checks lifecycle and reviewer independence, while improper eligibility requires challenge across orders and over time. | OQ-ADM-04 — Challenge scope, lifecycle end and subsequent review by the grantor. |
