# RA-SIG Electronic Signatures Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-SIG |
| Title | Electronic Signatures Risk Assessment |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | AI coding agent | Initial risk assessment for URS-SIG. |

## Risk assessment

Scores proposed — pending QA review. Severity (S), probability (P) and detectability (D) are scored from 1 to 3, with D = 3 the hardest to detect. RPN is S × P × D. High is 12 or greater, Medium is 6–11, and Low is below 6.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-SIG-001 | A signature accepted without the signer's current password misattributes a regulated decision. | 3 | 2 | 3 | 18 | High | The server verifies the password at signing, while an improperly accepted decision can look the same as a valid signature in the resulting record. | OQ-SIG-01 — Challenge invalid and valid password on a signed action. |
| URS-SIG-002 | A changed name, role or record reference can misrepresent who signed or what decision was made. | 3 | 2 | 3 | 18 | High | The signature stores identity snapshots, meaning and record identifiers, while the displayed trail must be reconciled after identity changes and exact version binding remains under CONF-030. | OQ-SIG-01 — Check manifestation and historical identity after a profile and role change. |
| URS-SIG-003 | Unthrottled failures or a missing refusal trail weaken signer authentication and investigation. | 3 | 2 | 2 | 12 | High | Independent signature thresholds and refusal auditing limit repeated attempts, while detection of missing events requires comparing attempt history with audit evidence. | OQ-SIG-02 — Challenge the configured threshold and verify log persistence and login availability. |
| URS-SIG-004 | A modified or missing signature trail undermines the evidence for the signed decision. | 3 | 2 | 3 | 18 | High | The trail is permission-gated and ordered by signing time and storage is append-only, while unauthorized changes may escape detection without a retained comparison. | OQ-SIG-02 — Check trail order, permission and immutability evidence. |
