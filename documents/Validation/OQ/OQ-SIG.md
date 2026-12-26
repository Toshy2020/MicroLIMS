# OQ-SIG Electronic Signatures Operational Qualification

Status **Draft**

Use isolated qualification records and retain evidence under the assigned execution record.

## Acceptance criteria on hold

Hold exact record-version binding and signing clock policy (CONF-030, CONF-031) and section-level audit and signature reads (CONF-035).

### OQ-SIG-01

**ID:** OQ-SIG-01

**Requirements:** URS-SIG-001, URS-SIG-002

**Objective:** Verify re-authentication and retained signature identity.

**Preconditions and test data:** A user permitted to make a signed change in Settings, a second administrator to update the signing user's profile and role, and a controlled qualification setting.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Settings, start a signed change and enter an invalid password in the Electronic Signature dialog, then retry with the correct password and a reason. | The first attempt leaves no signed change. The successful attempt creates one linked signature and one change. | | | |
| 2 | Inspect the change and its signature in System Audit Trail. Change the signer profile or role through Users and inspect the prior signature again. | The saved identity, role and meaning remain those at signing. The signature identifies the signed record and carries the UTC time and captured comment. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-SIG-02

**ID:** OQ-SIG-02

**Requirements:** URS-SIG-003, URS-SIG-004

**Objective:** Verify throttling, persisted refusal and signature trail protection.

**Preconditions and test data:** A disposable signer, configured signature threshold and window, records with known signature order, and users with and without Signatures.Manage.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Through Settings and its Electronic Signature dialog make the configured number of wrong-password attempts and retry with the correct password inside the window. Check sign-in separately. | Signing is refused after the threshold. Separate sign-in remains available, and the failed and refused signing attempts are retained in System Audit Trail. | | | |
| 2 | Inspect the same record through System Audit Trail and use the documented signature trail read for both permission fixtures. Attach approved append-only qualification evidence for the linked signature. | The permitted read returns that record's signatures oldest first. The permission-negative read is refused, and the qualification evidence demonstrates that stored signatures cannot be changed or deleted. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-SIG-03

**ID:** OQ-SIG-03

**Requirements:** URS-SIG-005

**Objective:** Verify that a change needing a second person takes effect only when that person signs on their own screen.

**Preconditions and test data:** Two separate sessions. A requester, an independent QA user, an original approver who also has QA correction approval and a user without it; two users with the monitoring plan approve permission; decided SAP-linked samples with undelivered ERP messages; a monitoring occurrence and open deviations. Start each step without a waiting request on the record.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | As the requester, void a decided SAP-linked sample with a reason and own password. Open the sample, the register, ERP Messages and My Work. Look for any field for a second person's name or password. | The window says the request was sent and nothing has changed. The sample keeps its status, the register row shows "Waiting for QA", the undelivered messages are held, My Work shows the request to the requester and to an eligible QA user, and no window asks for a second person's credentials. | | | |
| 2 | Try to sign the request as the requester, the original approver and the user without permission. Then sign it as the independent QA user with a wrong and then a correct password and a reason. | The ineligible attempts change nothing. The correct signature applies the void once; both signatures show name, UTC time and their own statement on the sample record. | | | |
| 3 | On other records, refuse one request (reason only), withdraw another (reason only), and change a third record before signing it. | Nothing is changed by any of the three. Each request keeps its reason and history, the third is outdated, and held messages that were not already being sent return to their earlier state. My Work shows the refused and outdated requests to the requester for 14 days; signed and withdrawn requests leave at once. | | | |
| 4 | Change a monitoring window and close several deviations in one request. Try to sign as the requester, then sign each as the second approver. | Nothing changes before the second signature. After it the window is changed, and all listed deviations are closed together under the same two signatures, dated at the second signature. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
