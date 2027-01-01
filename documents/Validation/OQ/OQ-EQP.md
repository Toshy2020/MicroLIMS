# OQ-EQP Equipment Configuration and Calibration Operational Qualification

Status **Draft**

Use isolated qualification records, approved electronic fixtures and documented expected outcomes. Retain evidence under the assigned execution record.

## Acceptance criteria on hold

Hold source-of-truth and service-status precedence, due-day time-zone boundaries, and linking defaults (CONF-125, CONF-126, CONF-128). Hold the qualification of equipment in the separate media workflows under CONF-123. URS-EQP-003 cannot be accepted across both edit paths until the ordinary edit bypass is resolved.

### OQ-EQP-01

**ID:** OQ-EQP-01

**Requirements:** URS-EQP-001

**Objective:** Verify equipment configuration access.

**Preconditions and test data:** Two sections, a read-only user and a master-data manager in one section, with equipment in both sections.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open Equipment as each user and compare the configuration list with the fixtures. | The configuration list contains only equipment in sections the caller can read. | | | |
| 2 | Attempt a create and an edit as the reader and a cross-section edit as the manager using the validation client where the control is hidden. Then create and edit within the manager's section. | Unauthorized attempts make no changes, and the authorized save retains the recorded identity, type and section. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-EQP-02

**ID:** OQ-EQP-02

**Requirements:** URS-EQP-003, URS-EQP-004, URS-EQP-005

**Objective:** Verify attributed equipment changes and traceable linking.

**Preconditions and test data:** A configured incubator, an autoclave and an unlinked inventory asset with approved identity, laboratory and equipment settings.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open the incubator record (`/laboratory-configuration/equipment/{id}`) and click Change set point. Try a blank reason, then advance to step 2 (Check your changes), confirm Before / After, save with a reason and review History. | The blank reason is refused, step 2 displays Before and After with the reason, and the saved event shows previous and new values, actor, time and reason. | | | |
| 2 | Open the autoclave record (`/laboratory-configuration/equipment/{id}`) and use Add program. Repeat its exact code on the same autoclave, then edit and deactivate the original with a typed reason. | The duplicate is refused. Create, update and status events show the actor and time, and the Active tab excludes the deactivated program. | | | |
| 3 | In Equipment settings (`/laboratory-configuration/equipment`) click Configure instrument, select the unlinked asset and choose the matching settings form. Review the prefilled identity, enter the approved settings and save. Reopen the selector. | The saved configuration links the chosen asset and uses the reviewed values. The selector shows it as configured and prevents a second link. Hold acceptance of defaults on the separate legacy link endpoint. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-EQP-03

**ID:** OQ-EQP-03

**Requirements:** URS-EQP-006, URS-EQP-007, URS-EQP-008

**Objective:** Verify schedule validation, projection and independent plan approval.

**Preconditions and test data:** Equipment with documented schedules and completed calibration history, lab calendar including a non-working date, an unplannable asset and separate generator and approver accounts.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Equipment Register edit the schedule. Try a missing reason, an incomplete interval, an out-of-range value, a future baseline and a change to a completed calibration baseline. Save valid values and inspect the audit. | Invalid inputs leave the schedule intact. Valid saves show old and new schedules with attribution and the reason. | | | |
| 2 | Generate a draft in Equipment Calibration & Maintenance Plan and compare tasks and exceptions with the approved fixture dates and equipment list. | Dates follow the configured working days, and excluded assets have an explanation. | | | |
| 3 | Attempt self-approval, a revision without a reason and approval after altering a baseline that changes draft additions. Regenerate and approve with independent credentials and a reason. | The three invalid approvals are refused. The approved revision and affected retirement or reschedule events reference the signature, and the prior revision is superseded. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-EQP-04

**ID:** OQ-EQP-04

**Requirements:** URS-EQP-009, URS-EQP-011, URS-EQP-012

**Objective:** Verify signed calibration, overdue register status and incubator selection.

**Preconditions and test data:** Current, superseded and wrong-asset certificates, a scheduled asset with a prior calibration, an overdue in-service asset, and incubator fixtures clearly inside or outside the approved temperature and date ranges.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open Record Calibration. Challenge a wrong-asset or superseded certificate, a non-increasing or future actual date, a missing next due date on an instrument without an interval, and an invalid password. Try to change the due date in the register and in the configuration item. Then record the valid event. | Invalid attempts leave the register and task unchanged. The valid event retains its certificate and signature, completes the task and updates the next due date on the linked records. | | | |
| 2 | Allow the equipment overdue worker to process the overdue fixture and inspect Equipment Register and history. | The overdue asset becomes out of service with an automatic history event. | | | |
| 3 | Open the test workflow media selection for the approved fixture and compare incubators with future, missing and clearly past due dates and inside or outside set points. | In-range incubators with a future or missing due date are offered. A past due date or out-of-range set point excludes the incubator. Hold date-boundary and register-precedence cases. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
