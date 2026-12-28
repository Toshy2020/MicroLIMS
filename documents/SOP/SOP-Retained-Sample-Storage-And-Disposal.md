# SOP Template: Retained sample storage and disposal

> **Draft template — not approved.** Generated from the coded retained-sample storage and disposal workflow (`FS-RET-001` to `FS-RET-006`; `BusinessRules` section 17) for completion by the laboratory and approval by Quality Assurance. Text in square brackets `[SITE: …]` must be set by the site. Do not use this document as a procedure until it is approved.

| Field | Value |
|---|---|
| Document number | [SITE: document number] |
| Title | Retained sample storage and disposal (template) |
| Version | 0.1 |
| Status | Draft — pending approval |
| Author | AI coding agent, draft from code |
| Reviewer | [SITE: reviewer] |
| Approver | [SITE: QA approver] |
| Effective date | Set when approved |

## 1. Purpose and scope

- Governs physical storage locations, retained-sample registration, chain-of-custody moves, withdrawals, retention period rules, and QA-approved disposal of retained samples in MicroLIMS (`RS-{yyyy}-{seq:D5}` and `DR-{yyyy}-{seq:D4}`).
- Out of scope: routine test samples in work, stability chamber inventory, cryovials, and media lots.

## 2. Responsibilities

- **Analysts and Technicians (`Retention.Move`):** Register manual retained portions, print retained-sample labels, scan retained samples and storage locations for put-away, check-out, return, and authorized transfers, record withdrawals, and execute scan-confirmed disposal after QA approval.
- **Section Heads (`Retention.Manage`):** Maintain storage location hierarchies, print location labels, configure retention rules, trigger reasoned recalculations, review the out-too-long list (`Retention:MaxOutHours`), correct custody quantities with reasons, and prepare and sign disposal requests (`DisposalRequested`).
- **Quality Assurance (`Retention.ApproveDisposal`):** Independently review disposal requests, remove held items with documented reasons where required, and sign disposal approvals (`DisposalApproved`). QA cannot prepare, add items to, or request disposal.

## 3. Storage locations and registration

1. Section Heads configure active locations (`Room` → `Unit` → `Shelf` → `Box`, skipping unused levels), linking `Unit` freezers/refrigerators to Equipment Inventory and defining optional `Box` position grids (`[SITE: standard storage conditions and grid sizes]`). Placing samples into a unit whose equipment is not `InService` is refused.
2. Retained quantities (`g`, `mg`, `kg`, `mL`, `L`) for Finished Product, Raw Material, and Packaging Material may be entered at receipt or are required at the physicochemical review (or first section review when no physicochemical order exists). Other categories and OOS/stability samples may be registered manually from the sample summary via **Register retained portion**.

## 4. Custody moves, withdrawals, and out-too-long monitoring

1. Scan the retained-sample label and destination location label (or use the list fallback) to record **Put away**, **Take out**, **Return**, or **Transfer to another laboratory**. Custody events are append-only; quantity mistakes are corrected by appending a **Correct** event with a reason, never edited.
2. Record material taken for retesting or inspection via **Withdraw** with quantity, purpose, and optional linked OOS investigation.
3. `[SITE: state Retention:MaxOutHours threshold (hours) and escalation steps when a sample appears on the Section Head's out-too-long list.]`

## 5. Retention rules and QA-approved disposal

1. MicroLIMS ships with no retention rules. Section Heads configure active category rules and item overrides (`[SITE: approved retention months after receipt or expiry per product/material category]`). Samples without an applicable rule or missing an expiry date show `"Retention period not set"` and do not appear on the due list.
2. Section Heads select due samples into a draft disposal request (`DR-{yyyy}-{seq:D4}`) and sign **"I request the disposal of the listed samples."** MicroLIMS refuses items covered by an open OOS investigation, linked to an open deviation or complaint, or matching an open complaint's item and batch.
3. An independent QA approver reviews the request, removes any items to hold with a reason, and signs **"I approve the disposal of the listed samples."**
4. After approval, an operator scans each approved sample (or selects from the list fallback) and records the disposal method (`[SITE: approved destruction methods and witness/reconciliation rules]`). MicroLIMS re-checks blocking links at scan time, marks disposed samples `Disposed` permanently, releases gridded box slots, and closes the request once all items are disposed or removed.

## 6. Review and approval

| Role | Name | Signature | Date |
|---|---|---|---|
| Author | | | |
| Reviewer (Laboratory) | | | |
| Approver (Quality Assurance) | | | |
