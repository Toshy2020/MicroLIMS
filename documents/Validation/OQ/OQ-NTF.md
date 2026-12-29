# OQ-NTF Dashboards, Notifications and My Work Operational Qualification

Status **Draft**

Use isolated qualification records, approved electronic fixtures and documented expected outcomes. Retain evidence under the assigned execution record.

## Acceptance criteria on hold

Hold notification routing for review and approval under CONF-161, the open equipment-task scope decision (CONF-199), and the site-approved overdue and escalation thresholds (CONF-198). CONF-002, CONF-165 and CONF-200 describe earlier behavior. Reconcile each conflict with the current implementation before closure.

### OQ-NTF-01

**ID:** OQ-NTF-01

**Requirements:** URS-NTF-001

**Objective:** Verify dashboard laboratory scope.

**Preconditions and test data:** Two readable fixture laboratories for a cross-section reader, one section-only user and distinct known sample and equipment queue totals.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Compare the dashboard figures as the section-only user and challenge a forbidden lab selection using the validation client. | Totals use the caller's readable laboratory and the forbidden selection is refused. | | | |
| 2 | On the Section Head Dashboard choose each available lab in turn and compare counts against the fixtures. | Each selection reports just that laboratory's counts and queues. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-NTF-02

**ID:** OQ-NTF-02

**Requirements:** URS-NTF-007, URS-NTF-008

**Objective:** Verify My Work timing, task ownership and independent review.

**Preconditions and test data:** An approved lab clock and time zone fixture near local midnight, readings on either side of the configured boundaries, two users in different sections and cases where the caller performed the work.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Compare My Work, My Tasks and the applicable workspace for the same test and evaluate readiness before and after the configured time. Inspect tasks near local midnight and aged statuses. | The surfaces agree on readiness and My Work follows the configured time zone, look-ahead and status age for the approved fixture. Site default reading-overdue threshold remains held. | | | |
| 2 | Use My Work under both users including a cross-section reader. Compare assigned work, performer's review and approval tasks, and media prepared or evaluated by the caller. | The caller does not inherit another user's assigned work. Own-work review, approval and release rows show a lock reason, cannot be opened and do not contribute to actionable counts. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-NTF-03

**ID:** OQ-NTF-03

**Requirements:** URS-NTF-009

**Objective:** Verify controlled test self-assignment.

**Preconditions and test data:** An enabled section, eligible and ineligible actors, an unassigned eligible test and one with recorded work, and concurrent sessions.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In My Work attempt to take as an ineligible actor, then make two concurrent eligible takes from the same version. | The ineligible actor is refused and only one eligible assignment succeeds. | | | |
| 2 | Have the successful user release the untouched fixture and attempt release on the recorded-work fixture or after another assignment. Compare the audit history. | The valid release returns the test to unassigned. Invalid releases preserve the assignment, and successful actions are attributed in the audit. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-NTF-04

**ID:** OQ-NTF-04

**Requirements:** URS-NTF-016

**Objective:** Verify working-hours escalation and audit.

**Preconditions and test data:** An approved site test calendar and threshold, a non-working date, recipient role and work spanning closed hours and non-working days.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open Working Hours and Escalation Rules. Save authorized fixture values and attempt an out-of-scope rule change. On Escalation Rules, verify the **All** / **Active** / **Retired** status tabs. On both pages, verify stale-version (`409`) **Reload latest** handling. | Only authorized settings are retained, stale updates are refused without losing typed entries, and attributed audit history is available: from the **History** row action for an escalation rule, and from Audit Search for working hours (both need `Audit.View`). | | | |
| 2 | Evaluate escalation before and after the configured working-hour threshold and repeat the overdue run. | Closed hours and non-working days add no working time, and one qualifying notification is sent per rule and record. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-NTF-05

**ID:** OQ-NTF-05

**Requirements:** URS-NTF-023

**Objective:** Verify consistency of gated action advice.

**Preconditions and test data:** Readable and unreadable sample, test order, media lot and document revision fixtures with permitted and refused actions.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open the action in the corresponding Sample Summary, test workflow, media lot or controlled document view and compare the availability answer to the equivalent refused action using the validation client. | The response gives the same reason as the refused action, does not mutate the record, and discloses no information about unreadable fixtures. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-NTF-06

**ID:** OQ-NTF-06

**Requirements:** URS-NTF-025, URS-NTF-026, URS-NTF-027

**Objective:** Verify bench draft handling across interruption, user switch and stale save.

**Preconditions and test data:** A shared test device, two accounts and an eligible bench form. Use dummy credentials for storage inspection.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Turn on bench mode, enter data without saving and interrupt the form. Reopen as the same user and inspect the restore notice, device storage and request evidence. | Restore requires a choice and sends no record before explicit Save. No password, token or signature comment appears in draft storage. | | | |
| 2 | Switch users with unsaved work and inspect Drafts. Advance the fixture beyond the configured retention and reopen it as the original user. | A switch warning is visible. The other user sees only the count and cannot open the draft. The expired draft is removed. | | | |
| 3 | Open a versioned record in two sessions and save a competing edit. Submit the stale bench form and observe the draft and requests. | The conflict retains typed values locally, and no request retries them with a newer version until the user explicitly acts. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
