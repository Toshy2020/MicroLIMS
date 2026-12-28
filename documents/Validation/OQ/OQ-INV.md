# OQ-INV Inventory Operational Qualification

Status **Draft**

Use isolated qualification records and retain evidence under the assigned execution record. Use approved site configuration and documented fixture outcomes.

## Acceptance criteria on hold

Hold calibration-date and service-status precedence across the equipment master and register (CONF-126).

### OQ-INV-01

**ID:** OQ-INV-01

**Requirements:** URS-INV-001, URS-INV-003, URS-INV-004, URS-INV-011

**Objective:** Verify scoped stock wizard and controlled corrections.

**Preconditions and test data:** Material types with mandatory links and values, inactive master fixture, stock with existing consumption and linked media or cryovial records, and two users editing the same test record.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open Materials Stock and Add to Stock. Compare each user's permitted list and challenge a receipt and correction without the required scope or permission. | Only readable stock is listed and unauthorized changes leave no saved lot changes. | | | |
| 2 | Use the material, batch and storage, and dates steps. Challenge missing required links, an inactive master and missing type-specific purity or expiry, then compare Review with the valid input and save. | Invalid data cannot save. Review shows quantity with unit and dates, and the resulting stock ID, fields and quantities match the accepted input. | | | |
| 3 | Edit the received quantity on the consumed fixture with a valid change reason, challenge missing and whitespace-only reasons (including a no-op edit), challenge a stale edit with a missing reason, edit a released lot with a reason, and try changing the media product or reference organism on the applicable linked fixture. Before changing anything, and again after one change, open the edit review step. | Missing or blank reasons are refused with field error `reason` (`Material.ChangeReasonRequired`) and leave no changes or audit rows; stale version fails before reason; the valid correction preserves consumption, writes the trimmed reason to `AuditLog.Reason` with user and old/new values, and leaves a released lot's approval state, approver and approval time unchanged. With nothing changed the review shows no changes and "Save changes" is off; after a change it lists that field with its value before and after, and the unchanged fields can be shown. | | | |
| 4 | Call `GET api/inventory/materials/{id}` in scope, out of scope and for a missing ID. Print the stock list with `includeHeld=false` (default) and `includeHeld=true` using fixtures for all `MaterialUseStatus` values. | GET returns 200 in scope, 403 out of scope and 404 when missing. Default print returns only `ReadyToUse` and `Low`; `includeHeld=true` adds `WaitingForRelease`, `Rejected` and `CertificateMissing` with `UseStatus` on every row; `Expired` and `UsedUp` are excluded in both modes. On screen, the print window starts with held lots excluded; the printed subtitle says whether they are left out or included and marked in the Status column. The print window names the laboratory or laboratories to be printed. | | | |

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
| 1 | In Materials Stock locate the pending lot. Challenge the receiver, unpermitted releaser and incorrect password. Challenge rejection without a comment, then sign valid approval and rejection separately. Change a pending lot while its release window is open and try to sign. Before choosing, check the release window; repeat for a lot with and without a certificate, then open the decided lot. | Only independent authorized signatures decide the lot. A rejection requires its comment and unusable lots remain unavailable. A signature on a lot changed since its window was opened is refused with nothing written; decision and comment are kept, and after reading the lot again the signature is accepted. No decision is chosen beforehand; a missing certificate is warned in the release and signature windows and does not block the decision, and the lot stays unusable. The decided lot's page shows who decided, when in UTC and that lot's own signed comment. | | | |
| 2 | In Prepare Media Lot or Prepare Cryovial Batch challenge the ineligible lot fixtures with electronic data. Save one eligible preparation and reconcile stock and the linked preparation. | Refusals create neither a deduction nor a preparation. Valid use saves the linked record and one matching deduction. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-INV-03

**ID:** OQ-INV-03

**Requirements:** URS-INV-008, URS-INV-009, URS-INV-010

**Objective:** Verify equipment identity, signed status changes, use of the instrument and stale edits.

**Preconditions and test data:** Equipment register fixture with code, serial, manufacturer, location, calibration date and section, plus active and retired items and concurrent edit sessions.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Equipment register the fixture and challenge a duplicate code and a duplicate manufacturer and serial on a non-retired item. Inspect the saved equipment details. | Duplicate entries are refused and the valid record retains its supplied identity and section fields. | | | |
| 2 | Change the service status without a reason, with a wrong password and from a stale form. Try to return an instrument with an overdue calibration to service. Then submit a valid change with a reason and the correct password. | The invalid changes preserve the record. The valid change appears in the history with previous and new states, reason, user, time with time zone and the meaning of the signature. | | | |
| 3 | Open an instrument that holds running incubations, one incubation past its planned end, a stored media lot and a vial batch, and a second instrument of the same type that holds nothing. Search for the media lot. | The first shows only its own contents and states that the removal of the late incubation is not recorded. The second shows nothing in use. The search shows every place of the lot now and earlier. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
