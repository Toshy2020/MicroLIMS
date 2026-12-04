# URS-RET User Requirements Specification

| Field | Value |
|---|---|
| Document number | URS-RET |
| Title | Retained sample storage and chain of custody user requirements |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent, draft from F3 design |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-04 | AI coding agent | First draft from the approved F3 design and user decisions. |

## Requirements

### URS-RET-001
**Requirement:** The system shall restrict retained-sample storage, custody, rule and disposal operations to authorized roles and preserve QA disposal approval independence.
**GxP:** Yes
**Status:** Active

### URS-RET-002
**Requirement:** The system shall maintain a hierarchical storage location tree (room, unit, shelf, box) with optional equipment links and box position grids, and prevent deactivation while holding retained samples.
**GxP:** Yes
**Status:** Active

### URS-RET-003
**Requirement:** The system shall maintain a unique retained-sample register created optionally at receipt, automatically at technical review for applicable sample categories, or manually for any sample.
**GxP:** Yes
**Status:** Active

### URS-RET-004
**Requirement:** The system shall record an immutable chain-of-custody event history for moves, withdrawals, retest-linked withdrawals and corrections, support barcode label scanning, and report samples held out beyond the configured limit.
**GxP:** Yes
**Status:** Active

### URS-RET-005
**Requirement:** The system shall determine retained-sample retention end dates from configurable category or item rules and support recalculation with a documented reason.
**GxP:** Yes
**Status:** Active

### URS-RET-006
**Requirement:** The system shall identify retained samples due for disposal, block adding or disposing of samples covered by open OOS investigations, linked to open deviations or complaints, or matching an open complaint's item and batch regardless of batch case and whitespace, require independent signed QA approval, and retain disposed records permanently.
**GxP:** Yes
**Status:** Active
