# OQ-INS Instrument Runs Operational Qualification

Status **Draft**

Use isolated qualification records and retain evidence under the assigned execution record. Use approved site configuration and documented fixture outcomes.

## Acceptance criteria on hold

Hold HPLC, GC and ICP precision and limit boundaries (CONF-095), column qualification and rechecks after run start (CONF-096), ICP correlation threshold, validity period and report reconciliation criteria (CONF-097), and direct use of pending or rejected mobile phases (CONF-101).

### OQ-INS-01

**ID:** OQ-INS-01

**Requirements:** URS-INS-001, URS-INS-002, URS-INS-003

**Objective:** Verify instrument access and run setup.

**Preconditions and test data:** Two laboratory sections, separate read-only and operating users, and isolated instrument fixtures covering open, overdue, out-of-service and retired states. Use compatible and incompatible method, column and mobile phase fixtures.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Compare visible instruments and run history in HPLC Workspace, GC Workspace and ICP-OES Workspace as the scoped users. Challenge start and a run update using the validation client where the screen hides the action. | Read scope controls visibility, and no out-of-scope or non-operator change succeeds. | | | |
| 2 | Challenge unavailable instruments using Start HPLC Run, Start GC Run and Start ICP Run. For HPLC and GC also challenge mismatched or inactive setup inputs. Where channels are configured, include a missing, wrong or expired preparation. | Invalid setups create neither an open run nor its suitability or calibration record. | | | |
| 3 | Start eligible runs and then amend the fixture method through authorized configuration. Compare the run method and suitability criteria to the pre-edit copy. | The run retains its original method and criteria. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-INS-02

**ID:** OQ-INS-02

**Requirements:** URS-INS-004, URS-INS-005

**Objective:** Verify signed suitability and standard stock use.

**Preconditions and test data:** Separate configured passing and failing SST fixtures, approved reference outcomes, eligible and ineligible standard lots, and instrument reports.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In System Suitability Record challenge the lot checks with wrong-standard, wrong-section, unreleased, rejected, expired and insufficient-stock fixtures. | Ineligible lots cannot support confirmation and their stock is unchanged. | | | |
| 2 | Record a failing and a passing fixture. Challenge Confirm System Suitability with an incorrect password before signing on each eligible fixture. | The server records the expected outcome and reasons. Failed credentials create no confirmation or deduction. Each valid confirmation links the analyst's signature and deducts the weighed amount once. | | | |
| 3 | Open Assign Eligible Samples to Run on each run. | Only the passed run is eligible for assignment. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-INS-03

**ID:** OQ-INS-03

**Requirements:** URS-INS-006, URS-INS-007, URS-INS-016

**Objective:** Verify sample eligibility, replicate checks and closure.

**Preconditions and test data:** Open HPLC or GC runs with passed suitability, eligible and ineligible orders, stage-specific replicate fixtures and a closed run.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Use Assign Eligible Samples to Run. Challenge finished, wrong-method, wrong-section and already-assigned orders using the validation client if needed. | Only eligible orders are linked. | | | |
| 2 | On the sample entry page save valid replicates and challenge incorrect counts, invalid weights or responses and applicable internal-standard or peak data. | Valid entries are available after reloading. Invalid entries leave the retained replicate set unchanged. | | | |
| 3 | Challenge Complete Run with unresolved samples and Abandon Run without a reason. Remove an unsubmitted assignment with a reason, challenge removal after submission, then complete an eligible run and abandon a separate open run with a reason. | Unresolved work prevents completion, submitted work cannot be removed and abandonment requires a reason. Both closed states reject a repeated transition. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-INS-04

**ID:** OQ-INS-04

**Requirements:** URS-INS-008, URS-INS-009, URS-INS-010

**Objective:** Verify HPLC and GC calculations and signed result submission.

**Preconditions and test data:** Approved assay fixtures including amount per unit and moisture basis, GC residual solvent and HPLC related substance fixtures including no signal, with expected values away from disputed boundaries.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open the assigned samples in HPLC Workspace or GC Workspace and enter the approved replicates. Reconcile the server calculation and specification outcome for each fixture. | Results match the approved reference including the units, basis and Not detected where applicable. | | | |
| 2 | Use Send for Review with missing evidence or incomplete entry on separate fixtures and challenge submission without passed suitability or with a wrong password. | Invalid attempts create no official result. | | | |
| 3 | Upload the sample report and sign Send for Review on the complete fixtures. Inspect the recorded results and linked evidence. | The recorded values and statuses match the server preview and link to the originating test order, run and suitability record. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-INS-05

**ID:** OQ-INS-05

**Requirements:** URS-INS-011

**Objective:** Verify instrument evidence retention and reviewer access.

**Preconditions and test data:** Open HPLC and ICP runs with assigned orders, test files for the supported types and size boundary, and an authorized reviewer.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Run Chromatograms & Evidence Files and Run Evidence & Instrument Reports upload supported evidence, then challenge unsupported, oversized and closed-run uploads. | Valid files are linked to the intended record and invalid attempts add no evidence. | | | |
| 2 | Use Supersede Evidence File with a blank reason and then a valid reason. Open the order's review evidence and reconcile both versions with the run history. | A reason is required. The reviewer sees the current evidence and the original remains in the history with its replacement relationship. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-INS-06

**ID:** OQ-INS-06

**Requirements:** URS-INS-012, URS-INS-013

**Objective:** Verify ICP calibration and signed assignment.

**Preconditions and test data:** Calibration reports, usable and unusable lot fixtures and eligible orders requiring passing, failing or absent elements. Hold numerical correlation and validity acceptance under CONF-097.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In ICP-OES Workspace open Calibration. Challenge the standard lot and report prerequisites and invalid signing credentials, then confirm the eligible fixture. | Only an eligible, signed calibration can be confirmed and the confirmation is attributable to the analyst. | | | |
| 2 | In Assign Eligible Samples to Run challenge assignment before confirmation and with a wrong password, then sign one eligible assignment. | Assignment is blocked until confirmation and valid signature, and the assignment is linked to the run. | | | |
| 3 | With QA-supplied calibration state fixtures challenge results for missing, failed or expired elements from the sample entry page. | Invalid elements cannot produce an official result. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-INS-07

**ID:** OQ-INS-07

**Requirements:** URS-INS-010, URS-INS-014, URS-INS-015

**Objective:** Verify ICP calculations and report proposals.

**Preconditions and test data:** Approved sample forms, specifications and expected values away from rounding boundaries, with one text report and one OCR report.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | On the ICP sample entry page request report suggestions and inspect OCR attribution. Review the suggestions, then reload before explicitly saving them. | Suggestions are offered for analyst review. OCR values are labelled and unsaved suggestions do not persist. | | | |
| 2 | Save the checked values and compare the calculated assay or impurity and specification judgment against the approved fixture. Challenge Send for Review without a report on a separate fixture, then upload the report and sign on the eligible fixture. | The missing report blocks submission. The signed result matches the expected inputs, units and decision and references the run and calibration. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-INS-08

**ID:** OQ-INS-08

**Requirements:** URS-INS-017

**Objective:** Verify versioned formats and agent lifecycle.

**Preconditions and test data:** Isolated format and agent fixtures, parser test samples, separately scoped test clients and site-approved rate-limit expectations. Use the validation client for format operations.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Test and save valid Frame, ExportCsv and ExportXml configurations, then save a changed configuration. Challenge invalid parser keys and configuration and compare the retained versions. | Invalid configurations create no version. The revised valid format has its own version and the earlier configuration is retained. | | | |
| 2 | In Integrations inspect the agent's linked equipment, rotate its test key, and revoke it with a reason after challenging a blank reason. Verify credential handling using the approved validation fixture. | The configured equipment is attributable to the same agent, only the current key works before revocation, the revoked key is rejected, and the reason and hashed key storage are evident without recording secrets. | | | |
| 3 | Collect qualification evidence for the configured pre-authentication and authenticated agent rate limits using the approved harness. | Both rate policies apply in their intended scope. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-INS-09

**ID:** OQ-INS-09

**Requirements:** URS-INS-018, URS-INS-019, URS-INS-020

**Objective:** Verify reading integrity, balance checks and value provenance.

**Preconditions and test data:** Simulated browser and agent readings, configured daily check and minimum weight, valid and invalid reading fixtures, and connected testing and preparation fixtures.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In a connected measurement field use Reading for both capture routes. Reconcile the exact recorded value, unit, raw content and hash. Challenge invalid statuses and attempt a second consumption on another regulated field. | Only usable readings populate and each is consumable once. Stored raw evidence, exact decimal and route match the inputs. | | | |
| 2 | Use Daily Balance Check with configured absolute and percent checks. Challenge missing and failing daily checks, wrong password, and below-minimum manual and captured weights. Sign a passing check and repeat with an eligible weight. | Only a current passing signed check unlocks weighing when enabled. Below-minimum inputs remain blocked or flagged as specified. | | | |
| 3 | Use Type with reason with a missing or out-of-range reason and then with an allowed reason. Save manual, captured and applicable OCR fixtures and compare the Source labels in entry, review and Sample Summary. | Invalid override reasons are refused. Saved attribution and the applicable reason or reading link persist and reconcile across views. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-INS-10

**ID:** OQ-INS-10

**Requirements:** URS-INS-021

**Objective:** Verify export quarantine, signed adoption and agent health.

**Preconditions and test data:** Synthetic CSV/XML export fixtures, invalid receipt fixtures, matching and ambiguous sample references, and controlled agent heartbeat states.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Deliver the valid and invalid exports through the qualification agent and inspect the receipt evidence using the validation client. | Valid rows parse. Invalid receipts are quarantined with their original bytes and hash retained. | | | |
| 2 | Open Instrument data on the HPLC and ICP run screens. Compare unique and ambiguous proposals, then challenge adoption without a valid signature before signing a selected match. | Ambiguity stays for analyst selection. Only explicitly selected and signed rows are adopted onto an open run. | | | |
| 3 | Compare the agent states and last-seen times in Integrations with the synthetic heartbeat and revocation fixtures. | Online, Late, Offline, Never seen and Revoked match the corresponding fixtures. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-INS-11

**ID:** OQ-INS-11

**Requirements:** URS-INS-022

**Objective:** Verify that a retest is judged against the limit of the first result.

**Preconditions and test data:** A sample with a result out of specification against a limit of "not more than 5", a user who may change that limit, and the roles needed to reject the result and order a retest.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Enter the result 7 and have a retest ordered. Change the limit. Open the result window of the retest. | The window of the retest shows the limit of the first result with the line "Limit of the first result". | | | |
| 2 | Enter the result 7 for the retest, order a further retest, change the limit again and enter the result 8. | Both retests are out of specification against "not more than 5". The first result and its recorded limit are unchanged, and the audit trail shows the limit kept with each result. | | | |
| 3 | Enter a result for a new first test. | It is judged against the limit in force. | | | |
| 4 | Record an after-cleaning HPLC result, then change the acceptable residue limit of the method and order a retest. Start a new run and enter the same response. | The retest is judged against the first residue limit, and the entry page says that the limit of the first result is used. | | | |
| 5 | Record an after-cleaning HPLC result with one analyte out of specification and one within. Order a retest and start a run of a method version without the failed analyte. Open the sample and try to send it for review. | The entry page names the failed analyte before anything is typed. Sending for review is refused and no result is saved. | | | |
| 6 | Remove that run sample and use a method version without the analyte that passed. | The retest is recorded. The entry page names the analyte that is not tested. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
