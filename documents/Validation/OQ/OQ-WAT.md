# OQ-WAT Water Sampling Operational Qualification

Status **Draft**

Use isolated qualification records and retain evidence under the assigned execution record. Use approved site configuration and documented fixture outcomes.

## Acceptance criteria on hold

Hold the legacy single-point calculation and daily batch-result reporting disposition (CONF-064, CONF-065), storage rules beyond the named refrigerated fixture (CONF-066), and count equality, rounding and incubation timing policy (CONF-006, CONF-010 to CONF-012).

### OQ-WAT-01

**ID:** OQ-WAT-01

**Requirements:** URS-WAT-001, URS-WAT-003

**Objective:** Verify water receipt authority and reference uniqueness.

**Preconditions and test data:** Own-lab water receivers, an out-of-scope user, active and inactive water departments, and two authorized Microbiology Workspace or RM & PM Workspace sessions with valid distinct receipt data.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | From the eligible workspace use New Sample with Water selected. Challenge a receiver without relevant access and an inactive department, then receive with an authorized user and active department. | Invalid receipts do not save. The authorized receipt is saved in its target laboratory with a WT reference. | | | |
| 2 | Submit two distinct eligible water receipts concurrently from separate sessions, then reconcile the displayed responses and saved references. | No duplicate reference is persisted. Each successful response has a distinct record, and a failed collision, if any, leaves no extra receipt and reports the failure. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-WAT-02

**ID:** OQ-WAT-02

**Requirements:** URS-WAT-004, URS-WAT-005

**Objective:** Verify water point preparation and refrigeration evidence.

**Preconditions and test data:** A received water session, active points with overlapping configured tests, an out-of-department point and a refrigerated fixture with documented hours.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open Prepare Sample. Check eligible sampling points and attempt refrigerated preparation without the storage time. | The preparation choices are limited to the sample department and the incomplete refrigerated preparation cannot be saved. | | | |
| 2 | Select the eligible points, enter the documented storage duration and save. Reopen the sample and inspect orders, point links and preparation controls. | There is one order per distinct configured test and one location per applicable point/test, with the storage condition and hours retained and repeat preparation blocked. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-WAT-03

**ID:** OQ-WAT-03

**Requirements:** URS-WAT-006

**Objective:** Verify result calculation and limit attribution at each water point.

**Preconditions and test data:** An eligible batched count order with distinct configured limits and readings for different points, including clearly separated action and specification exceedances.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In the order Results dialog, leave one required point blank and try Submit Results. Enter the full fixture and submit. | The incomplete batch cannot be submitted. The saved readings and calculated count are attributable to each point. | | | |
| 2 | Compare the saved outcomes with the point/test fixture limits and inspect the order outcome. | Each point uses its own limits and shows its most severe exceeded limit. The order outcome reconciles with the most severe location outcome. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-WAT-04

**ID:** OQ-WAT-04

**Requirements:** URS-WAT-009

**Objective:** Verify that a retest is judged against the limit of the first result.

**Preconditions and test data:** A water sampling point with a chemistry test limit of "not more than 5", a user who may change that limit, and the roles needed to reject the result and order a retest.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Enter the result 7 for the location and have a retest ordered. Change the limit of the sampling point to "not more than 10". Open the result window of the retest. | The first result is out of specification. The window of the retest shows "not more than 5" with the line "Limit of the first result". | | | |
| 2 | Enter the result 7 for the retest, order a further retest, change the limit again and enter the result 8. | Both retests are out of specification against "not more than 5". The first result and its recorded limit are unchanged, and the audit trail shows the limit kept with each result. | | | |
| 3 | Enter a result for a new first test of the same sampling point. | It is judged against the limit in force. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
