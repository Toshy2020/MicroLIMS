# OQ-ADM System and Laboratory Administration Operational Qualification

Status **Draft**

Use isolated qualification records and retain evidence under the assigned execution record.

## Acceptance criteria on hold

Hold the periodic QA dashboard scheduling decision (CONF-187). Qualification and SOP fixtures require site-approved configuration. The existing qualification rules and recorded decisions under CONF-210 and CONF-211 supply the acceptance basis for the other checks.

### OQ-ADM-01

**ID:** OQ-ADM-01

**Requirements:** URS-ADM-001, URS-ADM-003, URS-ADM-004, URS-ADM-005, URS-ADM-010

**Objective:** Verify controlled user administration and attributable audit history.

**Preconditions and test data:** A Users administrator, a user without management rights, a disposable active account, a locked account, continuity fixtures and permission to view System Audit Trail.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Users attempt a duplicate username and a policy-rejected password, then create a valid account with a reason. Begin the new user's first sign-in and challenge create using the unauthorized account. | Only the valid authorized creation succeeds and the new account is required to change its password at first use. | | | |
| 2 | From Users challenge Change Role with an incorrect signer password, on the acting account and on the last active holder of an administration permission. Then complete a valid signed role change. | Invalid actions leave the role unchanged. The valid change has a signature bound to the user action. | | | |
| 3 | Challenge disabling the acting account and the last active holder, then disable and re-enable a separate account with reasons. Unlock a locked fixture, force a password change, and initiate a password reset. | Protected disables are refused and valid disabling ends affected sessions. The other permitted actions update the fixture state or initiate the requested reset. | | | |
| 4 | In System Audit Trail reconcile the authorized actions and representative Roles and Settings changes with the original inputs. | The audit evidence identifies the administrator, timestamp, reason and applicable previous and new values. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-ADM-02

**ID:** OQ-ADM-02

**Requirements:** URS-ADM-006, URS-ADM-007, URS-ADM-008

**Objective:** Verify role and setting change controls.

**Preconditions and test data:** Roles and Settings administrators, protected and unused roles, a custom fixture role with a live user session and a GxP setting with documented valid values.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Roles create and rename a role with reasons. Attempt deleting an assigned role or a built-in role, and attempt deleting an unused role with an invalid password before signing correctly. | The authorized create and rename succeed. Protected deletion and invalid signing are refused. The eligible deletion is signed. | | | |
| 2 | In the role detail try an incompatible grant set, a self-role change and a change removing the last administrative grant. Perform an eligible signed change and exercise an old session. | The three invalid changes are refused. The signed permitted set persists, and an issued token cannot retain obsolete grants. | | | |
| 3 | In Settings challenge an out-of-range value and invalid password for the GxP fixture, then sign a valid change with a reason and inspect its history. | The invalid requests leave the setting unchanged. History preserves the previous and new values, signer, timestamp and reason. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-ADM-03

**ID:** OQ-ADM-03

**Requirements:** URS-ADM-012

**Objective:** Verify configured QA participation and approval independence.

**Preconditions and test data:** A document type and revision fixtures with the same type, an author and an independent QA approver holding Documents.Approve.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Document Control → Configuration enable the per-type QA requirement. Route a fixture with no QA approver, then assign the independent QA approver and retry. | The first route is refused and the valid QA assignment permits routing. | | | |
| 2 | In Document Control attempt an author approval. Sign as the independent QA approver and check effective activation and the approval record. | The author cannot approve their own revision. The valid QA signature is recorded and satisfies the configured QA requirement for activation. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-ADM-04

**ID:** OQ-ADM-04

**Requirements:** URS-ADM-016, URS-ADM-017

**Objective:** Verify signed competency records, scoped exception and independent review.

**Preconditions and test data:** Section Head, eligible and ineligible analysts, configured requalification interval, controlled SOP fixture, and two open orders on the same sample.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Qualification Matrix record a signed qualification with evidence, compare it with My Qualifications, then withdraw it with a valid signature. | The qualification, expiry, evidence and withdrawal are attributed and traceable. The matrix and analyst view reflect the resulting state. | | | |
| 2 | Use the gate settings in Qualification Matrix to preview impact, then attempt a reasonless or wrong-password change and a valid signed change. | The preview identifies affected open orders. Invalid changes leave the gate unchanged. The valid signed change records the new state. | | | |
| 3 | From the affected order in Microbiology Workspace grant a signed competency override to the eligible target for that order only. Reassign that order or move a matched fixture through review, then challenge review or approval by the grantor. | Scope is limited to the selected analyst and order. The applicable transition ends the override, and the grantor is refused review or approval on the sample after it ends. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
