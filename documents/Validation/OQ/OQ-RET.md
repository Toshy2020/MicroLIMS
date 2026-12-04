# OQ-RET Retained Sample Storage and Disposal Operational Qualification

Status **Draft**

### OQ-RET-01

**ID:** OQ-RET-01

**Requirements:** URS-RET-001

**Objective:** Verify role permissions, laboratory section isolation, QA cross-section approval via `Sections.ViewAll` without section membership, and refusal when QA lacks `Sections.ViewAll`.

**Preconditions and test data:** Analyst, Reviewer, Section Head, and QA accounts (one QA holding `Sections.ViewAll` without section membership, and one QA without `Sections.ViewAll`), with a sample, storage location, and requested disposal in another section.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Attempt to create storage locations, rules, and disposal requests as Analyst and QA. Attempt cross-section placement by a single-section user. | Unauthorized role and cross-section actions are refused before revealing foreign-section details. QA holds only view and disposal approval rights and is refused all laboratory custody and configuration writes. | | | |
| 2 | Attempt disposal approval for a foreign section as QA without `Sections.ViewAll`, then as QA holding `Sections.ViewAll` without section membership. | QA without `Sections.ViewAll` is refused (`NotFoundException`); QA with `Sections.ViewAll` approves cross-section without section membership. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-RET-02

**ID:** OQ-RET-02

**Requirements:** URS-RET-002

**Objective:** Verify the storage location tree hierarchy, unit equipment linkage, box grid position uniqueness, and non-empty deactivation guard.

**Preconditions and test data:** A Section Head account, an InService freezer and an OutOfService freezer in Equipment Inventory, and an empty and an occupied box location.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Create Room -> Unit -> Shelf -> Box (including skipped intermediate levels) and attempt an invalid parent level, duplicate code, equipment link on a Box, and grid on a Room. | Valid hierarchical locations save with unique codes and optional storage conditions. Invalid hierarchy, duplicate codes, and invalid equipment/grid level assignments are refused. | | | |
| 2 | Store a retained sample in a gridded box at A1, attempt to place a second sample at A1, attempt placement into an OutOfService unit, and attempt to deactivate a parent holding a non-disposed sample. | Duplicate position, out-of-service equipment, and non-empty deactivation are refused. Stale or missing `If-Match` updates are refused. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-RET-03

**ID:** OQ-RET-03

**Requirements:** URS-RET-003

**Objective:** Verify retained-sample registration at receipt (including target-section ownership), technical review (physicochemical or first-section fallback), exemptions, quantity adjustments with change reason, and manual registration.

**Preconditions and test data:** Finished Product, Raw Material, Packaging Material, and Water samples; a multi-lab sample without physicochemical orders (and one pending test selection); an OOS retest sample (`OriginSampleId`); and a stability pull sample (`StabilityPullId`).

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Receive one FP sample with a retained quantity, one multi-lab non-FP sample with and without `RetentionSectionId` (including an unauthorized target), and one RM sample without a retained quantity; complete review on all plus an OOS retest, stability pull, and Water sample. | Receipt gives ownership to `FP` when present; otherwise a sole target owns it or the receiver must pick an authorized writable target (`RetentionSectionId`), and pending-selection samples are visible to their owning section. Review does not re-prompt for receipt-registered samples, requires quantity for the unregistered RM sample (and at the first section review when no `FP` order exists), and refuses retention input on OOS retest, stability pull, and Water samples. | | | |
| 2 | On re-review of an applicable section (by a member of the retained sample's owning section, including after receipt registration or transfer), adjust the retained quantity without a comment, then with a comment (`If-Match` version required), then withdraw a portion and repeat the adjustment. Register a portion manually on an approved Water sample. | Adjustment without a change reason (`Sample.RetentionChangeReasonRequired`), by a non-member of the current owning section (`Retention.AccessDenied`), or after withdrawal (`Sample.RetentionAlreadyInUse`) is refused. Adjustment with a reason updates initial/remaining quantity and logs a `Corrected` event and audit entry. Manual registration creates a retained record without altering the source sample. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-RET-04

**ID:** OQ-RET-04

**Requirements:** URS-RET-004

**Objective:** Verify append-only custody history (database trigger protection), barcode scan resolution, OOS-linked withdrawal validation, concurrent withdrawal protection, laboratory transfer, corrections, and out-too-long reporting.

**Preconditions and test data:** Two printed labels (a retained sample and a storage location), a non-retention label, an `Oos`-kind investigation for the sample, a non-`Oos` investigation (`Excursion`) for the sample, an `Oos` investigation for another sample, two concurrent analyst sessions, and `Retention:MaxOutHours` configured.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Scan the non-retention label, then scan the retained sample and location to execute PutAway, TakenOut, Returned, and Transferred across two authorized laboratories. Attempt direct SQL `UPDATE`, `DELETE`, and `TRUNCATE` on `RetainedSampleEvents`. | Non-retention scans return `"This label is not a retained sample / location"`. Each move appends an immutable event and `Transferred` updates owning `SectionId`. PostgreSQL triggers reject `UPDATE`, `DELETE`, and `TRUNCATE` on `RetainedSampleEvents`. | | | |
| 2 | Withdraw portions linked to: (a) a non-`Oos` or missing investigation, (b) an `Oos` investigation for another sample, and (c) an `Oos` investigation for the same sample (without requiring a specific status or retest plan). Submit two concurrent withdrawals at the same version for the remaining quantity, record a quantity correction referencing an event, and inspect the out-too-long list past the configured threshold. | Non-`Oos`/missing investigation is refused (`Retention.OosNotFound`) and another-sample OOS is refused (`Retention.OosSampleMismatch`); matching `Kind == Oos` and `SampleId` succeeds. Only one concurrent withdrawal succeeds and remaining quantity never goes below zero. Corrections append a `Corrected` event with reason. Overdue checked-out samples appear on the out-too-long list. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-RET-05

**ID:** OQ-RET-05

**Requirements:** URS-RET-005

**Objective:** Verify retention rules, item-rule precedence, month-end date clamping, missing expiry handling, and reasoned recalculation.

**Preconditions and test data:** A Section Head account, category and item retention rules, a sample received on 31 January, and a sample without an expiry date under an expiry-based rule.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Register samples under receipt-based (month-end clamping) and expiry-based rules (with and without `ExpDate`), and verify item override wins over category rule. | 31 Jan + 1 month clamps to Feb month-end. Missing expiry leaves retention end unset (`"Retention period not set"`). | | | |
| 2 | Update a rule and verify existing registrations are unchanged, then execute recalculation with a documented reason. | Updating the rule affects new registrations only. Recalculation updates open (`InStorage`/`Out`) samples under that rule and appends one `Corrected` event per sample. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-RET-06

**ID:** OQ-RET-06

**Requirements:** URS-RET-006

**Objective:** Verify disposal due listing, linked-record blocking (at add, request signing, and disposal scan), signed Section Head request and independent QA approval (including SoD, password check, cross-section `Sections.ViewAll`, and removals), database table protection, and disposal completion by scan.

**Preconditions and test data:** Due retained samples including samples linked to an open OOS (directly or via signed retest plan), an open deviation, a matching-lot open complaint (case/whitespace variant), a concluded OOS / closed deviation / different-batch complaint, plus Section Head (creator, item adder, requester), independent QA (with `Sections.ViewAll` and no section membership), and Analyst accounts.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Attempt to add samples blocked by open OOS (direct or via signed retest plan), deviation, or matching-lot complaint; verify closed records and a same-item complaint for another batch do NOT block. Prepare a draft with separate creator, item adder, and requester; attempt signing with a wrong password, then sign with valid password; attempt approval by the creator, item adder, or requester (even if granted QA role) and with a wrong QA password. | Blocked items are refused naming the open record; closed records and other-batch complaints are allowed. Wrong passwords are refused (`Retention.DisposalSignatureRefused`), leave states unchanged, and log `SignatureFailed`. Creator, item adder, and requester are refused approval (`Retention.DisposalSelfApproval`). | | | |
| 2 | Approve as an independent QA user (`Sections.ViewAll`, no section membership) while removing one item with a reason. Attempt direct SQL `DELETE`, `TRUNCATE`, or unauthorized `UPDATE`/`INSERT` on `DisposalRequests` and `DisposalRequestItems`. Link a new blocking record to a remaining approved item, attempt disposal scan on it, then dispose an unblocked item by scan with method. | Removed item returns to its prior status. Database triggers reject tampering/`DELETE`/`TRUNCATE` on `DisposalRequests` and `DisposalRequestItems` while authorized transitions succeed. Newly linked item is refused at disposal scan (link checks run at add, request signing, and disposal scan). Valid scan sets sample to `Disposed` permanently, frees its grid slot, displays full signature manifestations, and auto-closes the request. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
