# OQ-PHY Physicochemical Testing Operational Qualification

Status **Draft**

Use isolated qualification records and retain evidence under the assigned execution record. Use approved site configuration and documented fixture outcomes.

## Acceptance criteria on hold

Hold calibration and area-specific write rules (CONF-090, CONF-094), rounding boundaries, stage signature retention and unspecified defaults (CONF-091 to CONF-093), UV standard-comparison volume substitution (CONF-098), titrant release eligibility (CONF-101), and competency-script execution pending URS-PHY-016 approval and clarification of ambiguous SOP disposition.

### OQ-PHY-01

**ID:** OQ-PHY-01

**Requirements:** URS-PHY-001, URS-PHY-002, URS-PHY-011, URS-PHY-013

**Objective:** Verify shared recording checks and attributed result persistence.

**Preconditions and test data:** Separate ready-to-record measurement fixtures with appropriate, out-of-service, wrong-laboratory and wrong-type equipment, eligible and ineligible users, a completed order and a superseded order. Hold calibration scenarios under CONF-090.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In the applicable FP Workspace or RM & PM Workspace open the test Workflow. Challenge recording with a user lacking execution permission or section membership, a wrong password, and each invalid equipment fixture. | Each invalid case is refused and creates no active result or result signature. | | | |
| 2 | As an eligible analyst record with valid equipment, your password and a comment. Inspect the saved analysis and signature through the order and Sample Summary evidence. | The result is attributed to its analyst and order with the result-recorded meaning, time and comment. | | | |
| 3 | Challenge a second entry on the completed fixture and entry on the superseded fixture. | The protected orders acquire no new active result and the original evidence is retained. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-PHY-02

**ID:** OQ-PHY-02

**Requirements:** URS-PHY-003, URS-PHY-004

**Objective:** Verify single-entry analytical results against configured specifications.

**Preconditions and test data:** Site-approved measurement, gravimetric and qualitative fixtures with replicate settings, expected calculation and spread, and clear specification results away from rounding boundaries.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In each test Workflow enter the measurement or gravimetric replicates, sign the result and reconcile the saved readings, value, spread and comparison with the fixture. | Both result types use the configured replicate count, evaluation basis and specification. The saved calculation reconciles with the independently established result. | | | |
| 2 | In Workflow try a qualitative noncompliance without an observation and challenge a nonqualitative specification on a separate fixture. Then record a valid qualitative noncompliance with its observation. | Invalid submissions save no result. The valid submission preserves the outcome and observation. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-PHY-03

**ID:** OQ-PHY-03

**Requirements:** URS-PHY-005, URS-PHY-006, URS-PHY-007

**Objective:** Verify staged analytical decisions and retained criteria.

**Preconditions and test data:** Site-approved dissolution, disintegration and tablet/capsule weight variation fixtures with explicit configured acceptance rules. Include a passed assigned HPLC suitability run, an ineligible run, and stage-continuation datasets.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In the dissolution Workflow inspect the HPLC Run Standard. Challenge the order missing an eligible passed assigned run, then record stage one on the eligible order using a continuation dataset. | The ineligible order cannot record against that standard. The eligible order stores the standard and readings and stays open for a further stage with no final result. | | | |
| 2 | Record the next dissolution stage, and on separate orders record a disintegration stage and capsule weight stage that require continuation. Compare final stage outcomes after an authorized fixture master-data change. | Continuation uses prior readings and the saved initial conditions and acceptance criteria. The final outcomes reconcile with those retained criteria. | | | |
| 3 | Record the configured tablet weight variation fixture in Workflow and compare the unit outcomes against the approved fixture. | The saved classification reconciles to the configured bands and counts. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-PHY-04

**ID:** OQ-PHY-04

**Requirements:** URS-PHY-008, URS-PHY-009, URS-PHY-012

**Objective:** Verify titration and UV calculation, input eligibility and moisture provenance.

**Preconditions and test data:** Site-approved titration and UV fixtures with approved calculation references, distinct conforming and expired preparations/lots, a due titrant, and paired assays with valid and missing same-sample moisture results. Hold disputed UV volume substitution and rounding scenarios.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In the titration Workflow challenge an expired preparation and a due preparation without acknowledgement. Record the allowable relative-method due fixture with its written justification and compare with the approved calculation. | Invalid attempts save no result. The signed due acknowledgement and assay reconcile with the fixture. | | | |
| 2 | In the UV Workflow challenge the expired standard lot on an applicable method and record a valid UV fixture. Reconcile the saved absorbance, configuration, applicable lot attributes and reported result. | The unusable standard is refused. The saved result uses the retained inputs and matches the approved reference calculation. | | | |
| 3 | For a dried or anhydrous basis fixture inspect the order with missing moisture, then record the matching fixture with the same-sample moisture result present. | The missing source prevents recording. The valid result references the existing same-sample result and its reported moisture value. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-PHY-05

**ID:** OQ-PHY-05

**Requirements:** URS-PHY-010

**Objective:** Verify signed outsourcing and external report binding.

**Preconditions and test data:** An eligible unstarted order and another order with a current external laboratory report, a permitted outsourcer and an eligible result recorder.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Workflow use Outsource test. Challenge an unauthorized actor, blank reason or wrong password, then sign the valid request with laboratory and reason. | Only the valid request records outsourcing, including the laboratory and signed reason. Ordinary result recording is unavailable afterwards. | | | |
| 2 | Use the outsourced result panel to challenge a report belonging to another order and then enter the result from this order’s current report. | The unrelated report cannot support recording. The valid result retains the matching document identifier, report number and external laboratory. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-PHY-06

**ID:** OQ-PHY-06

**Requirements:** URS-PHY-014, URS-PHY-015

**Objective:** Verify workspace and result read scope.

**Preconditions and test data:** Mixed-laboratory sample fixtures with results and separate user accounts with FP, RM & PM or unrelated section access.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open FP Workspace and RM & PM Workspace with each authorized account and compare visible samples and nested orders with the section and area assignments. | Each workspace lists only the authorized sample categories and laboratory orders for that user. | | | |
| 2 | Open an allowed order and inspect Test Results in Sample Summary. In a session lacking access to the order’s section, challenge the same result retrieval with the site validation client. | The authorized session can read the stored results. The out-of-scope request cannot retrieve them. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-PHY-07

**ID:** OQ-PHY-07

**Requirements:** URS-PHY-016

**Objective:** Verify competency checks for physicochemical assignment and recording.

**Preconditions and test data:** Execute after QA approves URS-PHY-016. Use a gate-enabled fixture with a qualified analyst, an ineligible analyst without a current qualification or override and separate effective-SOP acknowledgement and grace cases.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Use Assign Analyst and Bulk Assign Analyst in the applicable workspace with the ineligible analyst and then the qualified analyst. For a self-assignment fixture use Take in My Work. | Ineligible assignments are refused without assigning the order. Eligible assignments can proceed under the configured gate. | | | |
| 2 | In Workflow attempt to record as an analyst missing the required qualification or effective-SOP acknowledgement, then as an eligible analyst with acknowledgement or valid grace. | Ineligible recording leaves no result. Eligible recording is attributed to its actor. Hold ambiguous SOP disposition for QA review. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-PHY-08

**ID:** OQ-PHY-08

**Requirements:** URS-PHY-017

**Objective:** Verify that a retest is judged against the limit of the first result.

**Preconditions and test data:** A sample with a result out of specification against a limit of "not more than 5", a user who may change that limit, and the roles needed to reject the result and order a retest.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Enter the result 7 and have a retest ordered. Change the limit of the item specification. Open the result window of the retest. | The window of the retest shows the limit of the first result with the line "Limit of the first result". | | | |
| 2 | Enter the result 7 for the retest, order a further retest, change the limit again and enter the result 8. | Both retests are out of specification against "not more than 5". The first result and its recorded limit are unchanged, and the audit trail shows the limit kept with each result. | | | |
| 3 | Enter a result for a new first test. | It is judged against the limit in force. | | | |
| 4 | Record a disintegration test with all units passing, then change the maximum stage 1 failures of the test to 0 and order a retest. Enter one failed unit. | The window shows the stage rules of the first result, and the retest asks for stage 2. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
