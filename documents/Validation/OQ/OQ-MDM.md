# OQ-MDM Master Data Operational Qualification

Status **Draft**

Use isolated qualification records, approved electronic fixtures and documented expected outcomes. Retain evidence under the assigned execution record.

## Acceptance criteria on hold

Hold cross-workflow grade matching, complete historical snapshot coverage and the disposition of in-use Test Master code or method changes (CONF-005, CONF-150, CONF-151, CONF-207). Hold scanning rate limits, unreleased stock eligibility and physical printer acceptance pending site decisions (CONF-183 to CONF-185).

### OQ-MDM-01

**ID:** OQ-MDM-01

**Requirements:** URS-MDM-001, URS-MDM-002, URS-MDM-003, URS-MDM-008, URS-MDM-009, URS-MDM-010

**Objective:** Verify scoped and attributable master-data writes.

**Preconditions and test data:** Two laboratories, reader and scoped manager accounts, referenced items and workflow data, and two current forms for the same record.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Test Master and Item Specifications attempt an edit as a signed-in reader and attempt cross-section edits of a test, step, replicate and specification as the scoped manager. | Reads remain available as permitted. Prohibited writes do not change any record. | | | |
| 2 | Save an authorized edit, then submit the original version from the second form. Attempt to remove a referenced fixture and freeze an eligible item in Item Master. | The stale edit and deletion are refused, and the item can be retired by freezing while retaining references. | | | |
| 3 | Create, update and delete an unused authorized fixture and compare the audit trail with the three operations. | Audit evidence identifies actor and time and records the appropriate previous and new values. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-MDM-02

**ID:** OQ-MDM-02

**Requirements:** URS-MDM-004, URS-MDM-005, URS-MDM-006, URS-MDM-007, URS-MDM-026, URS-MDM-028, URS-MDM-029, URS-MDM-030

**Objective:** Verify controlled authoring, copy and historical limits.

**Preconditions and test data:** Approved electronic method and limit datasets, an open order and a recorded result with a referenced specification, clean destination items and scoped configurators.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Item Specifications and Test Master challenge invalid limit fields, an unassigned test, duplicate limits, incompatible method choices and a step list with gaps or multiple final steps. | Each invalid save leaves the existing approved records intact. | | | |
| 2 | Use the wizard in Test Master, Item Specifications, Equipment and the stock lot workflow. Pause after entering values, restore the draft and compare review against the saved record. | Restored values are reviewed before save, and approved fields and changes match the final record and ordinary server validations. | | | |
| 3 | Try changing titration or moisture settings and changing a record with open use with missing or short reasons. Save again with a valid fixture reason and compare audit history. | Required reasons are enforced at save and the accepted reason is present in the attributable audit entry. | | | |
| 4 | Retire and reinstate the referenced specification in Item Specifications with reasons. While retired, challenge new assignment and recording against the affected limit and compare the historical result. | Historical results retain their original data. Retired limits do not govern new work, affected entry is refused with an explanation, and reinstatement is attributable. | | | |
| 5 | Use Copy Specifications and the new-from-existing actions in Item Master, Test Master and Equipment. Compare the preview and inspect the confirmed copies. | No copy is saved before confirmation, and source identities, SOP, serial, calibration date and documents are omitted where applicable. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-MDM-03

**ID:** OQ-MDM-03

**Requirements:** URS-MDM-012, URS-MDM-013, URS-MDM-025

**Objective:** Verify atomic configuration loading and independent activation.

**Preconditions and test data:** A valid approved electronic workbook, one with a later invalid row, a loader and independent verifier, and supported spreadsheet-paste fixtures.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Master Data Workbook validate the invalid workbook, then attempt its signed load. Load the valid workbook with correct credentials after an incorrect-password attempt. | Validation writes no records. Failed loads create no partial data. The accepted load retains the source file and matching checksum. | | | |
| 2 | Check new items, materials and reference organisms before verification. Attempt verification by the loader, then sign as the independent verifier. | Created records remain inactive until independently verified and the verifier is attributed. | | | |
| 3 | Use spreadsheet paste in Water Sampling Points, EM Rooms, the room test configuration, Item Specifications, Master Testing Materials and Equipment. Try an invalid batch and then review and save a valid batch. | Preview blocks invalid submissions, no partial change survives a rejected batch and the accepted batch saves only after review. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-MDM-04

**ID:** OQ-MDM-04

**Requirements:** URS-MDM-015, URS-MDM-016

**Objective:** Verify site-configured monitoring limits and media evaluation settings.

**Preconditions and test data:** Approved electronic site fixtures for locations, limits, media conditions and challenge organisms.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Save and reopen approved fixtures in Water Sampling Points, the Environmental Monitoring and after-cleaning configuration screens. Compare the linked test, location and applicable limit records with the controlled fixture. | Read-back matches the approved configuration for each workflow and shows the correct location and test linkage. | | | |
| 2 | Open Media Configuration, save a fixture evaluation configuration and reopen it for the same media product. | The saved configuration retains only the approved incubation condition and challenge records. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-MDM-05

**ID:** OQ-MDM-05

**Requirements:** URS-MDM-017, URS-MDM-018, URS-MDM-019, URS-MDM-020, URS-MDM-021, URS-MDM-022, URS-MDM-023

**Objective:** Verify label identity, signed-in scope and scan-to-select controls.

**Preconditions and test data:** Six electronic record types with assigned codes, an uncoded record, allowed and denied print and reprint accounts, usable and ineligible picker fixtures, and an approved PDF layout for qualification.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Use Print Label on each supported record. Challenge an uncoded record, an unauthorized first print, excessive copies or batch size, and an oversmall layout configured in Label Formats. | Valid PDFs decode to the expected prefixes and symbologies and show the record code and date. Invalid attempts produce neither usable PDF nor print history. | | | |
| 2 | Reprint using a permitted user, challenge a missing reason and attempt another print with an unpermitted user. Inspect print logs and audit entries against the PDFs. | The accepted reprint has its sequential mark and reason. Logs retain the actor, UTC time, record, batch, copies and format version and failed attempts produce no print log. | | | |
| 3 | Change a label format with a stale version and challenge altering a printed asset's code or linking one asset to multiple instruments. | Stale save, unsafe code change and duplicate link are rejected. | | | |
| 4 | Use global search to scan known, unknown and ambiguous visible codes and a code belonging solely to an unreadable record. In the applicable workflow scan into the inline picker. | Global results stay within readable records and respect the prefix. The picker accepts only the offered usable record of the expected type with the instrument link where applicable. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-MDM-06

**ID:** OQ-MDM-06

**Requirements:** URS-MDM-034

**Objective:** Verify first-recorded SOP revision and later notices.

**Preconditions and test data:** An item-linked test with an effective SOP, a later effective revision fixture and an order predating capture.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open the test workflow dialog and record its first configured step. Make the later SOP revision effective and reopen the ongoing order and review screen. | Both screens preserve the captured revision and show the newer effective revision notice where applicable. | | | |
| 2 | Record a subsequent step and compare the capture with the original. Inspect the pre-capture order. | The captured revision is unchanged and the pre-capture order explains that the SOP was not recorded. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
