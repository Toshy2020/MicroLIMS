# RA-NTF Dashboards, Notifications and My Work Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-NTF |
| Title | Dashboards, Notifications and My Work Risk Assessment |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | AI coding agent | Initial risk assessment for URS-NTF. |

## Risk assessment

Scores proposed — pending QA review. Severity (S), probability (P) and detectability (D) are scored from 1 to 3, with D = 3 the hardest to detect. RPN is S × P × D. High is 12 or greater, Medium is 6–11, and Low is below 6.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-NTF-001 | A dashboard can expose another laboratory's work or misstate the source of a release queue. | 3 | 2 | 2 | 12 | High | Dashboard scope resolves the chosen laboratory and filters queries, while detection requires a two-laboratory comparison. | OQ-NTF-01 — Verify dashboard laboratory scope. |
| URS-NTF-002 | Not GxP — not assessed | | | | | | | |
| URS-NTF-003 | Not GxP — not assessed | | | | | | | |
| URS-NTF-004 | Not GxP — not assessed | | | | | | | |
| URS-NTF-005 | Not GxP — not assessed | | | | | | | |
| URS-NTF-006 | Not GxP — not assessed | | | | | | | |
| URS-NTF-007 | A wrong clock or due rule can hide an overdue read or make it appear due prematurely. | 3 | 2 | 3 | 18 | High | My Work computes urgency and lab-day boundaries on the server, while conflicting times may look reasonable without clock fixtures. | OQ-NTF-02 — Verify My Work timing, task ownership and independent review. |
| URS-NTF-008 | Another user's task can appear actionable or an analyst can be offered their own approval. | 3 | 2 | 3 | 18 | High | Source filters and segregation locks control tasks and counts, while a plausible cross-user entry needs fixture reconciliation. | OQ-NTF-02 — Verify My Work timing, task ownership and independent review. |
| URS-NTF-009 | A conflicting take or improper release can misattribute regulated test work. | 3 | 2 | 2 | 12 | High | Eligibility, version, assignment audit and work guards constrain ownership changes, while competing saves require a deliberate challenge. | OQ-NTF-03 — Verify controlled test self-assignment. |
| URS-NTF-010 | Not GxP — not assessed | | | | | | | |
| URS-NTF-011 | Not GxP — not assessed | | | | | | | |
| URS-NTF-012 | Not GxP — not assessed | | | | | | | |
| URS-NTF-013 | Not GxP — not assessed | | | | | | | |
| URS-NTF-014 | Not GxP — not assessed | | | | | | | |
| URS-NTF-015 | Not GxP — not assessed | | | | | | | |
| URS-NTF-016 | Incorrect working-hour escalation can leave delayed lab decisions unnoticed or repeatedly notify the wrong role. | 3 | 2 | 3 | 18 | High | Calendar-aware elapsed time, scoped rule changes and dedupe protect notifications, while a wrong elapsed duration needs independent calculation. | OQ-NTF-04 — Verify working-hours escalation and audit. |
| URS-NTF-017 | Not GxP — not assessed | | | | | | | |
| URS-NTF-018 | Not GxP — not assessed | | | | | | | |
| URS-NTF-019 | Not GxP — not assessed | | | | | | | |
| URS-NTF-020 | Not GxP — not assessed | | | | | | | |
| URS-NTF-021 | Not GxP — not assessed | | | | | | | |
| URS-NTF-022 | Not GxP — not assessed | | | | | | | |
| URS-NTF-023 | A wrong availability answer can expose hidden records or present an unauthorized regulated action as ready. | 3 | 2 | 2 | 12 | High | Scoped read-only rules use server refusal reasons, while UI and action parity must be challenged together. | OQ-NTF-05 — Verify consistency of gated action advice. |
| URS-NTF-024 | Not GxP — not assessed | | | | | | | |
| URS-NTF-025 | Restored unsaved values or secrets can be silently persisted or exposed on a shared device. | 3 | 2 | 3 | 18 | High | The local draft store limits fields and requires explicit restore and save, while residual credentials require inspecting device storage. | OQ-NTF-06 — Verify bench draft handling across interruption, user switch and stale save. |
| URS-NTF-026 | A shared bench device can expose one user's unsubmitted regulated entries to another user. | 3 | 2 | 3 | 18 | High | Draft ownership, switch warnings and retention protect entries, while exposure may only appear when accounts switch. | OQ-NTF-06 — Verify bench draft handling across interruption, user switch and stale save. |
| URS-NTF-027 | An automatic retry can overwrite a newer regulated record with stale bench values. | 3 | 2 | 3 | 18 | High | The stale conflict keeps the draft and requires user action, while validating no resubmission requires observing the request sequence. | OQ-NTF-06 — Verify bench draft handling across interruption, user switch and stale save. |
| URS-NTF-028 | Not GxP — not assessed | | | | | | | |
| URS-NTF-029 | Not GxP — not assessed | | | | | | | |
| URS-NTF-030 | Not GxP — not assessed | | | | | | | |
| URS-NTF-031 | Not GxP — not assessed | | | | | | | |
| URS-NTF-032 | Not GxP — not assessed | | | | | | | |
| URS-NTF-033 | Not GxP — not assessed | | | | | | | |
| URS-NTF-034 | Not GxP — not assessed | | | | | | | |
| URS-NTF-035 | Not GxP — not assessed | | | | | | | |
| URS-NTF-036 | Not GxP — not assessed | | | | | | | |
