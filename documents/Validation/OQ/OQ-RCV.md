# OQ-RCV Sample Receiving and Assignment Operational Qualification

Status **Draft**

Use isolated qualification records and retain evidence under the assigned execution record. Use approved site configuration and documented fixture outcomes.

## Acceptance criteria on hold

Confirm scope of Add Laboratory and the approval needed for a void after review or approval (CONF-062, CONF-063). Cross-process grade matching and the complete list of allowed order creation paths remain on hold (CONF-005, CONF-061).

### OQ-RCV-01

**ID:** OQ-RCV-01

**Requirements:** URS-RCV-001, URS-RCV-002, URS-RCV-003, URS-RCV-005

**Objective:** Verify receipt scope, reference and configured order derivation.

**Preconditions and test data:** Receive Sample users with own-lab and any-lab permission, active laboratory fixtures, an unconfigured item and an item with two grades and distinct configured tests. Use unique batch/control pairs.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Receive Sample, press Receive (the New samples page) as a user without receiving permission and as an own-lab receiver with a foreign laboratory target. | The first user cannot receive and the own-lab receiver cannot register for the foreign laboratory. No sample is created. | | | |
| 2 | As a permitted receiver, try the unconfigured item and the graded item with a missing or unknown grade. Receive the graded item with a valid grade for a laboratory with eligible tests. | The invalid receipts are refused. The valid receipt creates exactly the configured applicable orders for the selected laboratory and stores the grade. | | | |
| 3 | Switch off a cause of testing, then try to receive an item-based sample with it (single and in a batch of two). | The receipt is refused, the message names the cause and, in a batch, the sample row. No sample is created. | | | |
| 4 | Receive another eligible sample in the same category and laboratory month. Compare the two saved references and the receipt dates. | Both references are unique, with the expected category code and laboratory receipt month and year. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-RCV-02

**ID:** OQ-RCV-02

**Requirements:** URS-RCV-007, URS-RCV-008

**Objective:** Verify signed test selection and laboratory addition.

**Preconditions and test data:** A periodic retest fixture with pending selections for two laboratories, a separate eligible item-based receipt, Section Head or Reviewer accounts and an any-lab receiver.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open Select Tests for the retest. Challenge a foreign or ineligible test and a wrong password, then sign eligible choices from one pending laboratory. | Invalid attempts create no orders. The signed selection creates only the chosen orders, records the actor and reason, and leaves the other laboratory pending. | | | |
| 2 | On the separate receipt use Add Laboratory. Try a blank reason and wrong password, then sign with a reason for an eligible additional laboratory. | Only the signed attempt adds the eligible orders and retains the original sample reference. The decision and reason can be traced to the record. | | | |
| 3 | On a decided SAP-linked sample, add a laboratory with a reason and own password. Then, in a separate session, sign the request as independent QA. | The sample is unchanged until QA signs, no window asks for a QA user name or password, and the change is then applied with both signatures. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-RCV-03

**ID:** OQ-RCV-03

**Requirements:** URS-RCV-009, URS-RCV-010

**Objective:** Verify controlled correction and void of received records.

**Preconditions and test data:** Two editable receipts and a separate receipt submitted for review, plus a permitted signer and a user without correction permission.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Edit Sample Details, challenge missing reason and wrong password on an editable record and try editing the submitted record. Then sign a valid correction on the editable record. | Invalid attempts leave the records unchanged. The valid correction records old and new values, actor, reason and signature. | | | |
| 2 | Correct an editable record so that the expiry date equals the manufacturing date. | The correction is refused and the record keeps its values. | | | |
| 2a | Correct an editable record to a cause of testing that is switched off. Then switch off the cause the record already has and correct another field. | The first correction is refused. The second is accepted and the cause stays. | | | |
| 3 | Use Void Sample on the second editable receipt. Try an unauthorized actor or invalid password, then sign as a permitted actor with a reason. | Invalid attempts leave the receipt active. The signed operation produces a Voided record with its original reference and separate void evidence. | | | |
| 4 | On a decided SAP-linked sample, void a sample with a reason and own password. Then, in a separate session, sign the request as independent QA. | The sample is unchanged until QA signs, no window asks for a QA user name or password, and the change is then applied with both signatures. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-RCV-04

**ID:** OQ-RCV-04

**Requirements:** URS-RCV-011, URS-RCV-012, URS-RCV-015

**Objective:** Verify assignment gates, mixed bulk results and assignment history.

**Preconditions and test data:** Accessible tests before and after result submission and samples with eligible and refused assignments, with an eligible analyst, an inactive or foreign-section user and a permitted assigner.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Use Assign Analyst to challenge an ineligible assignee and a submitted test, then assign and reassign an eligible open test with reasons. | The invalid assignments are refused. The open test records each change with previous and new analyst, acting user, time and reason. | | | |
| 2 | In the eligible workspace, use Bulk Assign Analyst with one assignable and one blocked sample. Reopen both records after viewing Bulk Assignment Results. | The assignable tests change and have per-order audit history. The blocked sample retains its former assignment and the results identify the refusal reason. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-RCV-05

**ID:** OQ-RCV-05

**Requirements:** URS-RCV-004, URS-RCV-006, URS-RCV-013

**Objective:** Verify atomic batch receipt and useful validation errors.

**Preconditions and test data:** An eligible item-based fixture, an existing active batch/control pair, and a mixed set of valid and invalid Product rows.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | On the New samples page, enter multiple samples including a missing required field, an in-batch duplicate and a pair already on the active record. Submit and inspect the register. | The submission identifies affected rows and fields and creates no receipt or orders for any row. | | | |
| 2 | Remove the duplicates, complete required fields, and submit the valid rows together, one with a quantity below the item minimum. | All rows are saved once with distinct references and their configured eligible orders, and the minimum-quantity warning names its sample. | | | |
| 3 | Enter an expiry date equal to the manufacturing date, then a water sample without cause of testing or sampled by (screen, and the same request sent to the server). Receive an expected SAP sample with a blank quantity. | Each is refused with a message and nothing is saved; the expected sample stays waiting. | | | |
| 4 | As a receiver who is not a member of Microbiology, record an environmental monitoring sample. | The receipt is refused on its row and nothing is created. | | | |
| 5 | Disconnect the network and save a completed sample. Reconnect and save again. | The page says that it is not known whether the sample was recorded and keeps the values. A second save needs the confirmation that the register was checked. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-RCV-06

**ID:** OQ-RCV-06

**Requirements:** URS-RCV-016, URS-WAT-005

**Objective:** Verify locations chosen at receipt.

**Preconditions and test data:** A receiver, a water department with active points and tests, a machine with configured parts and an open monitoring plan entry.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | On the New samples page receive two water samples: choose points on the first, tick "Choose later" on the second. Save. | The first is ready for testing with one order per test and no analyst; the second is shown as still to prepare and Prepare works as before. | | | |
| 2 | Enter negative storage hours for a refrigerated sample, then send the same request to the server. | Both are refused and nothing is saved. | | | |
| 3 | Choose a point, switch it off in another session, then save a batch of two. | The save is refused on that sample and neither sample is created. | | | |
| 4 | Tick a monitoring plan entry on one sample and open the second sample of the same department. | The entry is disabled and says for which sample it is ticked. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-RCV-07

**ID:** OQ-RCV-07

**Requirements:** URS-RCV-017

**Objective:** Verify assignment of the first recorder.

**Preconditions and test data:** An unassigned test order, two competent analysts and one user who may not be assigned.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | As the first analyst record a step on the unassigned test. | The analyst becomes the assigned analyst and the audit trail shows the assignment. | | | |
| 2 | As the second analyst record a later step. | The assigned analyst does not change. | | | |
| 3 | Try to record as an analyst without competency on another unassigned test. | The recording is refused and the test stays unassigned. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

---

### OQ-RCV-08

**ID:** OQ-RCV-08

**Requirements:** URS-RCV-018

**Objective:** Verify the search, filters, counts and laboratory scope of the receiving sample register.

**Preconditions and test data:** More received product, raw material and packaging material samples than one page holds, in two laboratories, with at least one sample in each status, one retest, one voided sample, one user of each laboratory only and one user who may export.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open Receive Sample as the user of the first laboratory and compare the tab counts with the known records. | The counts cover every page and only that laboratory's samples. | | | |
| 2 | Open each status tab. | Every row shows the status of the tab, and the number of samples equals the count. | | | |
| 3 | Search in turn for a sample on a later page by reference, batch, control, item name and laboratory name, and for a retest by its original's reference. | The expected samples are found. | | | |
| 4 | Filter by Type and by Laboratory, then search for text that matches nothing and choose Clear filters. | Only matching samples are listed and counted; the empty result says so; Clear filters restores the list. | | | |
| 5 | As the user of the first laboratory, choose the second laboratory and search for a reference of one of its own samples. | Nothing is listed or counted. | | | |
| 6 | Open the retest count of an original, then open the details arrow of a row. | The retest is listed under its original; the other fields of the row are shown. | | | |
| 7 | Find the voided sample and open its actions. | It can be read; it cannot be edited, voided again, given a laboratory or prepared. | | | |
| 8 | As the user who may export, select all matching samples and export. | The file holds every matching sample and the export is recorded in the audit trail. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
