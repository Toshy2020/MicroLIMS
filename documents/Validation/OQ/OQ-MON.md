# OQ-MON Monitoring Plan and Deviations Operational Qualification

Status **Draft**

Use isolated qualification records and retain evidence under the assigned execution record. Use approved site configuration and documented fixture outcomes.

## Acceptance criteria on hold

Hold cross-laboratory authority (CONF-072, CONF-073), disposition of rejected or alert-only occurrences (CONF-070), and batch closure under shared signatures (CONF-071).

### OQ-MON-01

**ID:** OQ-MON-01

**Requirements:** URS-MON-001, URS-MON-002, URS-MON-003, URS-MON-004, URS-MON-005

**Objective:** Verify plan generation, revision safety and signed approval.

**Preconditions and test data:** Users with view, manage and approve permissions held separately, documented frequency and calendar fixtures, an unplannable target and an approved year with unstarted, started and manually adjusted occurrences.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Monitoring Plan > Plan, compare view-only, manage and approve access. Use Generate draft with the approved frequency, calendar and go-live fixtures. Inspect the draft. | Access follows each permission. The draft lists unplannable targets with reasons and the proposed windows reconcile to the working calendar, tolerances and go-live date. | | | |
| 2 | For a year with an approved plan, inspect preview changes for added, removed and moved targets, including started and manually adjusted occurrences. Attempt approval without a reason, with invalid credentials and after changing master data that changes which occurrences must be added. | Started and manually adjusted occurrences are preserved. Missing reason, invalid credentials and a stale draft cannot put the revision into effect. | | | |
| 3 | Generate a fresh draft and approve it as an eligible signer with a reason. Compare the active revision and occurrence history to the preview. | The signed revision takes effect, applies only eligible changes and retains the approval evidence. | | | |
| 4 | As the user who generated the current draft, who also holds the approve permission, attempt to approve it with valid credentials and a reason. Then, as a different user with the approve permission, approve the same draft. | The generator is refused with "The plan must be approved by someone other than the person who generated it." (`Monitoring.PlanApprovalRequiresDifferentUser`) and the draft stays unapproved with no signature. The different approver succeeds and the signed revision takes effect. (CONF-253) | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-MON-02

**ID:** OQ-MON-02

**Requirements:** URS-MON-006, URS-MON-007, URS-MON-008

**Objective:** Verify monitoring checklist scope, links and current status.

**Preconditions and test data:** Approved open occurrences for prepared water, environmental and after-cleaning fixtures. Include foreign, retired, skipped, draft and already fulfilled comparison records and documented status transition times.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | From Prepare Sample inspect the monitoring checklist for each fixture, compare its choices with Monitoring Plan > Calendar and tick an eligible occurrence. Save preparation. | The checklist excludes ineligible occurrences and the selected eligible occurrence links to the correct sample location and expected test. | | | |
| 2 | Where a stale checklist is available, save after the selected occurrence becomes fulfilled or ineligible in another session. Refresh Calendar at the fixture milestones and after linked test progress changes. | An invalid stale link is refused. Displayed status follows the current clock, exception state and linked test progress. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-MON-03

**ID:** OQ-MON-03

**Requirements:** URS-MON-009, URS-MON-010, URS-MON-012

**Objective:** Verify missed and excursion deviation detection, follow-up and repeatability.

**Preconditions and test data:** A missed fixture beyond its grace days, one still inside grace, and linked approved action/OOS/detection fixtures with an alert-only control. Use the documented background scan settings and timing.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open Monitoring Plan > Deviations after one configured scan interval. Compare the new records and their related occurrences. | Missed and qualifying approved excursions appear. In-grace and alert-only control cases do not open deviations. The qualifying excursions have follow-up sampling for the same target and tests. | | | |
| 2 | Use Scan now as a permitted manager twice and check the related entries again. Challenge the action with an account lacking manage permission. | The repeated scan creates no duplicate deviation or follow-up, and the unauthorized user cannot trigger it. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-MON-04

**ID:** OQ-MON-04

**Requirements:** URS-MON-011

**Objective:** Verify dual signature and reason for a single deviation closure.

**Preconditions and test data:** One open missed deviation and one open excursion deviation, two distinct eligible approvers in separate sessions and a comparison account without approve permission.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Monitoring Plan > Deviations select one deviation and open Close selected. Challenge a blank reason and an invalid closure choice. Submit a valid request, then try to sign it as the requester and as the account without approve permission. | The invalid attempts do not close the deviation. The offered closure choices match the deviation kind. | | | |
| 2 | With the request waiting, check the deviation is still open. As the second approver, open the request from My Work and sign it with a reason and own password. Reopen the deviation and its history. | The deviation stays open while waiting. It then closes once and retains the selected closure, reason, the time of the second signature and two distinct attributable signatures. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
