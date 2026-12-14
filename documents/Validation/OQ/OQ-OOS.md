# OQ-OOS Out-of-Specification Investigations Operational Qualification

Status **Draft**

Use isolated qualification records, approved electronic fixtures and documented expected outcomes. Retain evidence under the assigned execution record.

## Acceptance criteria on hold

Use approved site checklist and judging-rule fixtures. Hold additional retest policy or cause acceptance outside the recorded decisions. Hold legacy group sizing and paging acceptance under CONF-162.

### OQ-OOS-01

**ID:** OQ-OOS-01

**Requirements:** URS-OOS-002, URS-OOS-010

**Objective:** Verify scoped register, legacy documents, report and trend export.

**Preconditions and test data:** Two laboratories, a scoped analyst, a manager, a signed investigation and legacy groups containing current and voided investigation documents.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In OOS Tracking compare Legacy Groups and investigation lists for both users and attempt to open a known out-of-scope record from the validation client. | Rows obey role and laboratory scope, and the legacy document flag distinguishes current from voided evidence. | | | |
| 2 | Open the investigation, compare its signed timeline with the PDF and audit the download. | The PDF shows signer name, UTC time and meaning, and the export is attributed to the caller. | | | |
| 3 | On OOS Trends filter the fixtures and export CSV under both accounts. | Counts and rows reconcile with each caller's filtered readable dataset and the audit contains the applicable filters. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-OOS-02

**ID:** OQ-OOS-02

**Requirements:** URS-OOS-003, URS-OOS-011

**Objective:** Verify investigation opening and template control.

**Preconditions and test data:** Two laboratory sections, authorized reviewers and Section Heads, a signed-review failure fixture, an eligible manually openable fixture and an approved working-day calendar.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In OOS Templates challenge an out-of-scope save, a stale edit and renaming or deactivating No cause found. Save an approved checklist and due targets in scope. | Prohibited changes are refused. The authorized template appears in its own section. | | | |
| 2 | Complete the section review in Sample Summary for a failing fixture. Open its entry in OOS Tracking, then revise the template. | One investigation records its sequential number and configured working-day due dates and keeps the original checklist text. | | | |
| 3 | Use the sample's manual opening action for a reviewed failure without a case, then repeat the request. | The authorized action opens one case and the repeated request does not create a duplicate case. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-OOS-03

**ID:** OQ-OOS-03

**Requirements:** URS-OOS-004, URS-OOS-005

**Objective:** Verify Phase I and signed retest creation.

**Preconditions and test data:** An open OOS case with approved checklist and cause fixtures, original performers, an independent Section Head, two eligible retest analysts and documented judging rules.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Phase I attempt a statement by a nonperformer and a signature before answering the checklist. Record the performing analyst's statement and required answers and examine the Facts panel. | Unauthorized or incomplete actions are refused. Facts remain read-only and accepted entries are attributable. | | | |
| 2 | Challenge a self-signature and a missing cause on Laboratory Error Confirmed, then sign with complete evidence and independent credentials. | Only the complete and independent signature succeeds. It records the decision and moves the case to Awaiting Retest. | | | |
| 3 | In Retest Plan try invalid counts, an ineligible order or analyst and multiple retests without a reportable number. Save a valid plan and then sign it independently. | Invalid drafts are refused. A valid draft creates no samples until signature. Its linked retests and designated reportable sample match the plan. | | | |
| 4 | Amend the plan with a reason and new signature and compare both revisions. | The prior signed plan stays visible and the amendment's reportable sample is among its own newly linked samples. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-OOS-04

**ID:** OQ-OOS-04

**Requirements:** URS-OOS-006, URS-OOS-007

**Objective:** Verify Phase II, conclusion and reopening history.

**Preconditions and test data:** A case with signed retest plan, completed and pending retest review fixtures, independent signer, and a separate concluded case with a final origin section decision.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Phase II record findings, a hypothesis and its outcome and answer the approved checklist. Attempt conclusion with pending review and with the performing user. | Incomplete and self-signed conclusions are refused. | | | |
| 2 | After completing the retest reviews, sign an authorized Invalidated conclusion with the approved cause. Compare original result IDs and values before and after. | The signature and flags record the disposition, and the original values and rows remain intact. | | | |
| 3 | Reopen the concluded case with an independent signature and reason, then challenge reopening after final origin approval or rejection on the separate fixture. | The first case returns to Phase II and retains the earlier signed conclusion, with the origin flags reversed. The final decision fixture cannot be reopened. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-OOS-05

**ID:** OQ-OOS-05

**Requirements:** URS-OOS-009

**Objective:** Verify separate nonblocking Excursion reviews.

**Preconditions and test data:** Approved alert and action fixtures, a monitoring-linked occurrence, an eligible manual excursion fixture and an independent Section Head.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Complete lab review on the configured fixtures and compare OOS Tracking's Excursions with the approved triggers. In Record Detail use Open excursion review on the eligible order. | Qualifying review and manual cases appear as Excursions. The monitoring-linked fixture does not produce the automatic excursion. | | | |
| 2 | Check ordinary sample disposition with an excursion still open. In the investigation attempt an incomplete or self-signed close, then close independently with completed answers, the approved fixture cause, its description and the action taken. | The excursion does not block disposition or certificate issuance. Closure requires complete answers, a current cause, recorded action and an independent signature. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
