# OQ-ACL After-Cleaning Verification Operational Qualification

Status **Draft**

Use isolated qualification records and retain evidence under the assigned execution record. Use approved site configuration and documented fixture outcomes.

## Acceptance criteria on hold

Hold conflicting item and method limits for residue conformity (CONF-069) and the disputed prescribed part or collective-pathogen order patterns (CONF-068). Hold exact count boundaries, rounding and incubation timing (CONF-006, CONF-010 to CONF-012).

### OQ-ACL-01

**ID:** OQ-ACL-01

**Requirements:** URS-ACL-001, URS-ACL-002, URS-ACL-003

**Objective:** Verify after-cleaning receipt, prior product provenance and reference uniqueness.

**Preconditions and test data:** Active and inactive machines, permitted microbiology and physicochemical receivers, an out-of-scope user, and an active finished-product item for physicochemical receipt.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | From Microbiology Workspace or FP Workspace use New Sample and choose After Cleaning. Challenge missing access, an inactive machine, a missing previous batch number, and physicochemical receipt without a product item or technique (UV, HPLC, ICP, Other tests). | The invalid receipts cannot be saved. | | | |
| 2 | Receive a microbiology fixture with previous product as text and a physicochemical fixture with the previous product item and configured technique. Inspect saved records and reconcile overlapping valid submissions from separate sessions. | Each saved receipt retains the previous product and batch under a distinct AC reference. Failed receipts leave no extra record. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-ACL-02

**ID:** OQ-ACL-02

**Requirements:** URS-ACL-004, URS-ACL-005

**Objective:** Verify after-cleaning part preparation and method eligibility.

**Preconditions and test data:** Physicochemical tests in both after-cleaning groups (UV scan and Other test), one Other test part limit still set to 'No peaks', a received physicochemical sample with HPLC selected at receipt and one with Other tests selected, active part configurations for its machine, foreign machine or lab configurations, and matched fixtures with and without the cleaning HPLC method.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open Prepare Sample and inspect eligible part choices against the configuration. Challenge a test using an unselected technique and HPLC without the previous product cleaning method. | Foreign or inactive configurations are excluded. An unselected technique or a missing cleaning method cannot create an eligible HPLC order. | | | |
| 2 | Prepare the eligible fixture with the configured method, then reopen the record and challenge repeat preparation. | Orders belong to the sample laboratory and selected technique. Each chosen part is linked to its recorded location and the preparation does not duplicate work. | | | |
| 3 | In Test masters create a physicochemical test without a group, then choose one. For the Other tests sample open Prepare Sample: inspect a UV scan test, then try the part whose Other test limit still expects 'No peaks'. Correct that limit in After Cleaning and prepare again. | The test without a group is refused. The UV scan test is shown as not ticked at receipt. The part waits with the test named; after correction it is prepared, and earlier orders are unchanged. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-ACL-03

**ID:** OQ-ACL-03

**Requirements:** URS-ACL-006

**Objective:** Verify the cleaning residue calculation from retained response and preparation data.

**Preconditions and test data:** A site-approved cleaning HPLC fixture with sample responses, mean standard response, concentration, extraction volume and area if applicable. Use concordant item and method limits. Hold divergent limits under CONF-069.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In HPLC Workspace select the assigned cleaning run, enter the documented fixture data and record the result. Reconcile the saved analysis per analyte against the independently approved calculation. | The input values and reported mean reconcile with the fixture for the configured basis and the result records the expected conformity outcome. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-ACL-04

**ID:** OQ-ACL-04

**Requirements:** URS-ACL-007, URS-ACL-008

**Objective:** Verify machine-part count outcomes and review readiness.

**Preconditions and test data:** A microbiology after-cleaning sample with two configured part locations and distinct unambiguous limits, with approved workflow readiness fixtures.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open Workflow before incubation or another required step is complete. When the order is eligible, leave one part blank in Results and try Submit Results. | Outstanding work keeps the order out of review. An incomplete location batch cannot be submitted. | | | |
| 2 | Enter all part readings and submit. Reconcile each result against its part limits and inspect review readiness. | Each part is attributed correctly and displays the most severe configured exceedance. Review can proceed only after all required work and location results are present. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-ACL-05

**ID:** OQ-ACL-05

**Requirements:** URS-ACL-009

**Objective:** Verify that a retest is judged against the limit of the first result.

**Preconditions and test data:** A machine part with a chemistry test limit of "not more than 5", a user who may change that limit, and the roles needed to reject the result and order a retest.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Enter the result 7 for the location and have a retest ordered. Change the limit of the machine part to "not more than 10". Open the result window of the retest. | The first result is out of specification. The window of the retest shows "not more than 5" with the line "Limit of the first result". | | | |
| 2 | Enter the result 7 for the retest, order a further retest, change the limit again and enter the result 8. | Both retests are out of specification against "not more than 5". The first result and its recorded limit are unchanged, and the audit trail shows the limit kept with each result. | | | |
| 3 | Enter a result for a new first test of the same machine part. | It is judged against the limit in force. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
