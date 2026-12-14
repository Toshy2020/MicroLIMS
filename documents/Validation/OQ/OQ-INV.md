# OQ-INV Inventory Operational Qualification

Status **Draft**

Use isolated qualification records and retain evidence under the assigned execution record. Use approved site configuration and documented fixture outcomes.

## Acceptance criteria on hold

Hold calibration-date and service-status precedence across the equipment master and register (CONF-126) and equipment activity type/category classification (CONF-127).

### OQ-INV-01

**ID:** OQ-INV-01

**Requirements:** URS-INV-001, URS-INV-003, URS-INV-004, URS-INV-011

**Objective:** Verify scoped stock wizard and controlled corrections.

**Preconditions and test data:** Material types with mandatory links and values, inactive master fixture, stock with existing consumption and linked media or cryovial records, and two users editing the same test record.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open Materials Stock and Add to Stock. Compare each user's permitted list and challenge a receipt and correction without the required scope or permission. | Only readable stock is listed and unauthorized changes leave no saved lot changes. | | | |
| 2 | Use the material, batch and storage, and dates steps. Challenge missing required links, an inactive master and missing type-specific purity or expiry, then compare Review with the valid input and save. | Invalid data cannot save. Review shows quantity with unit and dates, and the resulting stock ID, fields and quantities match the accepted input. | | | |
| 3 | Edit the received quantity on the consumed fixture, challenge a stale edit and try changing the media product or reference organism on the applicable linked fixture. | The valid correction preserves consumption. Stale and prohibited identity corrections leave the current record unchanged. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-INV-02

**ID:** OQ-INV-02

**Requirements:** URS-INV-005, URS-INV-006

**Objective:** Verify signed release and eligible stock consumption.

**Preconditions and test data:** Lots covering required review, expired, rejected, wrong-type, insufficient and missing-CoA states, separate receiver and releaser, and isolated electronic preparation fixtures.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Materials Stock locate the pending lot. Challenge the receiver, unpermitted releaser and incorrect password. Challenge rejection without a comment, then sign valid approval and rejection separately. | Only independent authorized signatures decide the lot. A rejection requires its comment and unusable lots remain unavailable. | | | |
| 2 | In Prepare Media Lot or Prepare Cryovial Batch challenge the ineligible lot fixtures with electronic data. Save one eligible preparation and reconcile stock and the linked preparation. | Refusals create neither a deduction nor a preparation. Valid use saves the linked record and one matching deduction. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-INV-03

**ID:** OQ-INV-03

**Requirements:** URS-INV-008, URS-INV-009

**Objective:** Verify equipment identity, status history and stale edits.

**Preconditions and test data:** Equipment register fixture with code, serial, manufacturer, location, calibration date and section, plus active and retired items and concurrent edit sessions.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Equipment register the fixture and challenge a duplicate code and a duplicate manufacturer and serial on a non-retired item. Inspect the saved equipment details. | Duplicate entries are refused and the valid record retains its supplied identity and section fields. | | | |
| 2 | Edit operational status without a comment and with a stale form, then submit a valid current edit with a comment. | Invalid edits preserve the record. The valid status change appears in history with previous and new states, comment, user and time. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
