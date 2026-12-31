# RA-ENV Environmental Monitoring Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-ENV |
| Title | Environmental Monitoring Risk Assessment |
| Version | 0.2 |
| Status | Draft |
| Author | AI coding agent |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | AI coding agent | Initial risk assessment for URS-ENV. |
| 0.2 | 2026-12-30 | AI coding agent | Added URS-ENV-006 (limit of a retest). Scores pending QA review. |

## Risk assessment

Scores proposed — pending QA review. Severity (S), probability (P) and detectability (D) are scored from 1 to 3, with D = 3 the hardest to detect. RPN is S × P × D. High is 12 or greater, Medium is 6–11, and Low is below 6.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-ENV-001 | Unauthorized receipt, wrong department or a future collection time can compromise the monitoring record. | 3 | 2 | 2 | 12 | High | Receipt checks permission, active department and chronology, while an accepted invalid record must be reconciled to the intake evidence. | OQ-ENV-01 — Verify environmental receipt gates and references. |
| URS-ENV-002 | A repeated environmental reference can misassociate readings and room monitoring history. | 3 | 2 | 2 | 12 | High | Category-based generation, unique storage and retry protect receipts, with the collision path observable during concurrent entry. | OQ-ENV-01 — Verify environmental receipt gates and references. |
| URS-ENV-003 | Omitted or foreign room configurations can conceal incomplete monitoring coverage. | 3 | 2 | 3 | 18 | High | Preparation validates department and active choices and creates orders and locations, while plausible omissions require comparison with selected configurations. | OQ-ENV-02 — Verify the room configuration and order mapping at preparation. |
| URS-ENV-004 | The wrong room-position limit or precedence can conceal an environmental excursion. | 3 | 2 | 3 | 18 | High | Batch result recording compares with room test limits, while incorrect classification can look plausible unless reconciled with each configuration. | OQ-ENV-03 — Verify location-specific limits and completeness before review. |
| URS-ENV-005 | An order can reach review with missing location evidence or unfinished steps. | 3 | 2 | 2 | 12 | High | The workflow checks active test states and location completion, while a premature review state requires checking individual orders and locations. | OQ-ENV-03 — Verify location-specific limits and completeness before review. |
| URS-ENV-006 | A limit changed after a failure lets the retest pass only because of the new limit. | 3 | 2 | 3 | 18 | High | The server keeps the judged limit with the first result and judges a retest against it, while a wrong limit would look like a normal pass. | OQ-ENV-04 — Verify that a retest is judged against the limit of the first result. |
