# OQ-QLT Quality Records and Change Control Operational Qualification

Status **Draft**

Use isolated qualification records, approved electronic fixtures and documented expected outcomes. Retain evidence under the assigned execution record.

## Acceptance criteria on hold

Use site-approved checklist, due rules and classification fixtures. Hold acceptance of restrictions for roles with view-only grants outside the Analyst role until the URS and read predicate agree. Verify site-wide change control for each intended location fixture before accepting deployment settings.

### OQ-QLT-01

**ID:** OQ-QLT-01

**Requirements:** URS-QLT-001, URS-QLT-013

**Objective:** Verify quality record numbering and readability.

**Preconditions and test data:** Two sections, site-wide fixtures, QA, a scoped laboratory manager, and Analyst accounts with and without involvement.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Use the create actions in Quality Events for all four record types, including two concurrent creates of the same type. Check numbers in the register. | Each record has its type prefix and laboratory-year sequence, with unique numbers per type even under concurrent creation. | | | |
| 2 | Use the register and direct record access as each user. Compare section, site-wide and involved Analyst records against the fixture manifest. | Only readable records appear. A restricted Analyst sees only eligible records they raised, own or hold an action in. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-QLT-02

**ID:** OQ-QLT-02

**Requirements:** URS-QLT-002, URS-QLT-006, URS-QLT-007

**Objective:** Verify independent signed deviation decisions.

**Preconditions and test data:** A deviation linked to a laboratory result, separate raiser, investigator, laboratory signer and QA decision-maker, and an approved CAPA fixture.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Raise the deviation and assess it. Attempt to assign the performing analyst or QA as owner. Record an investigation and challenge signing the laboratory conclusion as owner and with the wrong password. | Disallowed ownership and signatures are refused, with no signed step written. | | | |
| 2 | Sign the laboratory conclusion independently. Attempt QA self-approval or closure as raiser and attempt closure without the required approved CAPA or while actions are open. | The prohibited actions are refused. Authorized approval records its meaning and closure becomes possible only once prerequisites are met. | | | |
| 3 | Close under the independent QA account and inspect the signed timeline. Challenge updates to already-signed content using a controlled validation client. | The signed content and snapshot remain intact and each signed step is bound to its original signer and meaning. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-QLT-03

**ID:** OQ-QLT-03

**Requirements:** URS-QLT-003

**Objective:** Verify the CAPA plan and effectiveness path.

**Preconditions and test data:** A CAPA with owner, assigned action owners, independent QA, due dates and approved electronic evidence.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | On the CAPA record save a plan with actions and an effectiveness date. Return it, revise and approve it. Attempt verification before all actions are completed. | The record keeps the signed decisions and refuses premature verification. | | | |
| 2 | Complete actions with evidence as their assigned users and verify as independent QA. Attempt effectiveness signing before the planned date and attempt a not-effective disposition without a follow-up. | The date and follow-up refusals are enforced. A valid effectiveness decision retains its evidence and any required linked CAPA. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-QLT-04

**ID:** OQ-QLT-04

**Requirements:** URS-QLT-004, URS-QLT-008

**Objective:** Verify change control and versioned implementation.

**Preconditions and test data:** A proposed change with affected records and checklist, scoped owner and independent QA, an unchanged affected specification and two form versions.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Change Control propose a change, enter the impact assessment and sign after filling the checklist and tasks. Try to add another affected record afterwards. | The signed snapshot retains the affected records and the later addition is refused. | | | |
| 2 | Approve independently and attempt closure with an unfinished task and then without justification for the unchanged specification. Complete the tasks with evidence and close with a post-change review and justification. | The invalid closures are refused and closure retains the completed implementation evidence and signed review. | | | |
| 3 | Challenge stale and out-of-scope changes on the record and applicable Test Master workflow steps and freeze operations. Inspect the authorized change audit. | Invalid submissions leave records intact. Accepted changes record actor and change evidence. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-QLT-05

**ID:** OQ-QLT-05

**Requirements:** URS-QLT-005, URS-QLT-009, URS-QLT-010

**Objective:** Verify complaint investigation and evidence controls.

**Preconditions and test data:** A complaint fixture, readable and restricted linked records, allowed and invalid file fixtures, separate laboratory owner and QA.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Receive a complaint, request investigation and record findings with linked samples. As an in-scope reader without target access, inspect the restricted link. After the first signature, attempt link removal. | Links identify the actual target, restricted readers see only its number or code, and signed links cannot be removed. | | | |
| 2 | Challenge a disallowed or mismatched attachment and a file over 10 MB. Upload, download and void an allowed file, and add a comment. | Invalid files are refused. Download is audited, void retains reason, actor and time, and the comment remains immutable. | | | |
| 3 | Sign the lab report and try concluding Justified without a qualifying follow-up, then add a non-cancelled deviation or CAPA and conclude and close independently. | Missing follow-up is refused and the final record links the follow-up and preserves both independent signed decisions. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-QLT-06

**ID:** OQ-QLT-06

**Requirements:** URS-QLT-011, URS-QLT-012

**Objective:** Verify checklist, working-day due rules and extensions.

**Preconditions and test data:** QA and laboratory roles in two sections, documented calendars and configured and unconfigured due-rule fixtures.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Quality Configuration configure the approved classifications, due rules and checklist. Challenge stale and unauthorized edits and change a checklist item after it has been answered. | Only scoped current edits succeed and are audited. Earlier answers retain their original checklist text. | | | |
| 2 | Open fixtures with a classification rule, an empty classification rule and no applicable site rule. Compare dates and overdue entries with the calendar. | The classification rule or site fallback applies, non-working dates are excluded and an unconfigured due date stays empty. | | | |
| 3 | Request a record extension as owner and an action extension as responsible user. Challenge self-decision and sign the authorized independent QA decision. | The rejected self-decision makes no date change. The signed decision and prior request stay in history. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-QLT-07

**ID:** OQ-QLT-07

**Requirements:** URS-QLT-014

**Objective:** Verify quality PDF signature and link rendering.

**Preconditions and test data:** A signed quality record with a restricted linked record and more links than the display cap.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open the quality record and download its PDF as a scoped user. Compare against the signed timeline and fixture inventory. | Each signature shows printed full name, UTC time and meaning. The restricted record shows code and restricted marker only, and excess links are disclosed as a count. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-QLT-08

**ID:** OQ-QLT-08

**Requirements:** URS-QLT-017, URS-QLT-018, URS-QLT-019

**Objective:** Verify the laboratory change-control gate and exact affected links.

**Preconditions and test data:** Approved and unapproved change controls, two laboratories, gated and ungated settings, and approved electronic fixtures for specifications, tests, workflows, locations, methods, items and a workbook.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Quality Configuration try toggling the gate with missing reason, bad credentials, stale version or without approval permission. Sign the authorized change and challenge a malformed header against both settings. | Only the authorized current signed setting is retained, with reason and signature meaning. Malformed header values are refused with either gate setting. | | | |
| 2 | In the affected Master Data screens challenge absent, wrong-laboratory, unapproved and unlisted change controls for each write family in URS-QLT-017. Save authorized changes listed by the applicable record. | Invalid writes leave data and links intact. Valid writes record the change time and corresponding audit entry on the matched link. | | | |
| 3 | Use Master Data Workbook to validate gated fixtures, then attempt an invalid signed import and an approved matching import. | Validation reports each affected row, and import enforces the same gate without partial unauthorized changes. | | | |
| 4 | Attempt to delete an item with a specification in a gated laboratory and try adding a specification affected link without an existing specification ID. | Item deletion is blocked and a specification link needs its own ID. A new specification may be planned via the appropriate item or test link. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
