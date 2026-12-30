# OQ-ENV Environmental Monitoring Operational Qualification

Status **Draft**

Use isolated qualification records and retain evidence under the assigned execution record. Use approved site configuration and documented fixture outcomes.

## Acceptance criteria on hold

Hold out-of-trend detection (CONF-067) and acceptance criteria for exact count boundaries, rounding and incubation timing (CONF-006, CONF-010 to CONF-012).

### OQ-ENV-01

**ID:** OQ-ENV-01

**Requirements:** URS-ENV-001, URS-ENV-002

**Objective:** Verify environmental receipt gates and references.

**Preconditions and test data:** Active and inactive department fixtures, a receiver with own-lab permission, an unauthorized session and two valid independent receipt datasets.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Microbiology Workspace use New Sample and select Environmental Monitoring. Challenge missing permission, inactive department and sampling after receipt. | No invalid sample is saved. | | | |
| 2 | Submit valid receipts in separate sessions, attempting overlapping submissions, and reconcile the receipt responses and saved records. | Successful receipts have different EM references. Any failed collision reports failure and leaves no extra record. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-ENV-02

**ID:** OQ-ENV-02

**Requirements:** URS-ENV-003

**Objective:** Verify the room configuration and order mapping at preparation.

**Preconditions and test data:** A received environmental sample and active room/test configurations in its own department, with an inactive and a foreign configuration for comparison.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open Prepare Sample and compare the choices against the fixture. Select two eligible configurations for one test and a configuration for a different test, then save. | The inactive and foreign choices are unavailable. The saved record has one order per distinct test and a location per selected configuration. | | | |
| 2 | Reopen the sample and challenge repeat preparation. | The original orders and locations are retained without duplicates. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-ENV-03

**ID:** OQ-ENV-03

**Requirements:** URS-ENV-004, URS-ENV-005

**Objective:** Verify location-specific limits and completeness before review.

**Preconditions and test data:** Two room positions with distinct limits for each count order, fixtures away from equality and configured incubation and predecessor conditions.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open Workflow before the configured steps are complete, then open the eligible order Results dialog with a room position still blank. | The order stays out of review while work is outstanding. The incomplete location submission is blocked. | | | |
| 2 | Enter all readings and select Submit Results. Inspect each location and complete the other eligible orders before inspecting review state. | Saved results use the configured limits for their own positions and show the most severe exceedance. The sample can reach review after every needed order and location is complete. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-ENV-04

**ID:** OQ-ENV-04

**Requirements:** URS-ENV-006

**Objective:** Verify that a retest is judged against the limit of the first result.

**Preconditions and test data:** A sample with a result out of specification against a limit of "not more than 5", a user who may change that limit, and the roles needed to reject the result and order a retest.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Enter the result 7 and have a retest ordered. Change the limit of the room. Open the result window of the retest. | The window of the retest shows the limit of the first result with the line "Limit of the first result". | | | |
| 2 | Enter the result 7 for the retest, order a further retest, change the limit again and enter the result 8. | Both retests are out of specification against "not more than 5". The first result and its recorded limit are unchanged, and the audit trail shows the limit kept with each result. | | | |
| 3 | Enter a result for a new first test. | It is judged against the limit in force. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
