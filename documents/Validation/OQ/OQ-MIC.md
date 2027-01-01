# OQ-MIC Microbiology Enumeration and Incubation Operational Qualification

Status **Draft**

Use isolated qualification records and retain evidence under the assigned execution record.

## Acceptance criteria on hold

Hold the disputed wait boundaries and refusal rollback evidence (CONF-010, CONF-026), countable range and below-limit reporting, equality and historical unit storage (CONF-011, CONF-012, CONF-027, CONF-029), and unresolved lot expiry/status coverage and Stage 2 equipment eligibility (CONF-013 and FS-MIC-004). Use approved fixture data for the other steps.

### OQ-MIC-01

**ID:** OQ-MIC-01

**Requirements:** URS-MIC-001

**Objective:** Verify execution permission and write scope.

**Preconditions and test data:** Two laboratories, an order in one section, and test users with execution permission in and out of that section plus a same-section user without the permission.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Microbiology Workspace, open the order's Workflow as each user and attempt Start Incubation. Use the corresponding authenticated action for a refused user if the control is hidden. | Only the same-section executor starts the order. The other attempts leave its records unchanged. | | | |
| 2 | Repeat the access challenges on Record Result using fresh, ready fixture orders. | Only the same-section executor records a result. The refused attempts add no readings. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-MIC-02

**ID:** OQ-MIC-02

**Requirements:** URS-MIC-002, URS-MIC-003, URS-MIC-004, URS-MIC-005

**Objective:** Verify incubation start prerequisites and retained configuration.

**Preconditions and test data:** Prepared and unprepared fixture orders with configured consecutive steps, released and unsuitable test lots, eligible and ineligible incubators, and a fixture medium missing its window.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | From the order's Workflow, try Start Incubation with preparation outstanding and on a later step whose predecessor remains unfinished. | Both starts are refused and no new incubations appear. | | | |
| 2 | On prepared orders, challenge a wrong-section or wrong-medium lot and an unreleased lot. Compare the incubator choices with the calibration and temperature fixtures. | Invalid lots cannot start the step, and the selector excludes overdue and out-of-range incubators. | | | |
| 3 | Try the medium without a window, then start a fresh eligible order with a valid lot and incubator. | Missing configuration prevents a start. The valid record identifies the selected lot and equipment, start actor and server start time, and the selected medium window. | | | |
| 4 | On a prepared order at a later step, press Start Incubation twice in quick succession, then from a second session of the same user (or another executor) submit the same start again. | Only one request is sent from the first session. The second session is refused with "Media has already been selected for step ..." (a start that truly overlapped the first waits for it and shows the same message; "Another request has just started an incubation for this step." (HTTP 409) appears only if the database backstop caught a write the checks missed), and exactly one open incubation exists for the step. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-MIC-03

**ID:** OQ-MIC-03

**Requirements:** URS-MIC-006, URS-MIC-012

**Objective:** Verify stage transfer evidence and permission-controlled wait override.

**Preconditions and test data:** A configured transfer order with open stage 1 before its minimum, an executor and a supervisor with section access.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In the Workflow, inspect the start and window, then challenge an early Stage 2 transfer and challenge the minimum-duration override as the executor. | The transfer cannot proceed early and the executor cannot override the wait. | | | |
| 2 | Apply the override as the supervisor using Skip Wait, then select Transfer to Stage 2 Incubation. | The override records the supervisor and time while preserving the configured window. Stage 1 closes and remains readable, and Stage 2 links to it and retains the lot. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-MIC-04

**ID:** OQ-MIC-04

**Requirements:** URS-MIC-007, URS-MIC-008, URS-MIC-009, URS-MIC-010

**Objective:** Verify plate-count provenance and reporting using approved acceptance data.

**Preconditions and test data:** Prepared, ready test orders with a site-approved specification, unit, dilution and count fixtures clearly away from exact limit boundaries.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In the Workflow, enter the numeric fixture and try a dilution different from the configured factor with a blank reason. | Recording with the changed factor is refused and there is no saved result. | | | |
| 2 | Repeat with a documented reason and compare Record Result output and the saved reading with the fixture calculation. Repeat on separate orders for clear limit exceedances and a fixture with no limits. | The saved readings, entered and configured factors, reason and applicable limits reconcile with the numeric result and unit. The most severe configured exceedance is reported, and the fixture without limits reports limits not configured. | | | |
| 3 | On separate ready orders enter TNTC and Uncountable and record each result. | The original nonnumeric outcomes are retained and require review. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-MIC-05

**ID:** OQ-MIC-05

**Requirements:** URS-MIC-011, URS-MIC-014

**Objective:** Verify location attribution and deliberate lot selection.

**Preconditions and test data:** An eligible batch order with distinct location fixture values and limits, plus two analysts with different previously used eligible lots and enabled last-choice defaults.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open the Workflow as each analyst and inspect the suggested lot. Attempt Start Incubation without confirming the suggested lot, then confirm or replace it. | The suggested lot comes from the acting user's eligible history. A prefilled lot needs explicit confirmation or replacement before saving. | | | |
| 2 | From the eligible batch's Results dialog, leave a required location blank, then provide all fixture readings and select Submit Results. | The incomplete batch is blocked. Each stored location result matches its own input and configured limits, and the order summary reconciles with the location results. | | | |
| 3 | Repeat with a previously used lot that is currently ineligible and compare the stored lot with the confirmed choice. | The ineligible choice is not suggested, and the saved record identifies the explicitly confirmed lot. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-MIC-06

**ID:** OQ-MIC-06

**Requirements:** URS-MIC-016

**Objective:** Verify the competency gate at assignment and recording.

**Preconditions and test data:** Site-approved qualification fixture with the gate on, a current qualified analyst and another analyst with no current qualification, active override or SOP grace.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Microbiology Workspace, attempt assignment to the ineligible analyst using the existing assignment control, then assign an eligible analyst. | The ineligible assignment is refused. The eligible analyst can be assigned. | | | |
| 2 | Open matched ready orders in Workflow and attempt the same regulated recording action as each analyst. | The ineligible save is refused without a reading or state change. The eligible recording is attributed to its actor. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-MIC-07

**ID:** OQ-MIC-07

**Requirements:** URS-MIC-017

**Objective:** Verify that a retest is judged against the limit of the first result.

**Preconditions and test data:** A sample with a result out of specification against a limit of "not more than 5", a user who may change that limit, and the roles needed to reject the result and order a retest.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Enter the result 7 and have a retest ordered. Change the limit of the item specification. Open the result window of the retest. | The window of the retest shows the limit of the first result with the line "Limit of the first result". | | | |
| 2 | Enter the result 7 for the retest, order a further retest, change the limit again and enter the result 8. | Both retests are out of specification against "not more than 5". The first result and its recorded limit are unchanged, and the audit trail shows the limit kept with each result. | | | |
| 3 | Enter a result for a new first test. | It is judged against the limit in force. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
