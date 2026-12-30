# OQ-CRY Cryovials and Reference Organisms Operational Qualification

Status **Draft**

Use isolated qualification records and retain evidence under the assigned execution record. Use approved site configuration and documented fixture outcomes.

## Acceptance criteria on hold

Hold incubator eligibility for identity records (CONF-123), thaw-use and reminder periods (CONF-124), and concurrent last-vial disposition pending a site decision and evidence. Use only preloaded electronic fixtures for the qualification scripts.

### OQ-CRY-01

**ID:** OQ-CRY-01

**Requirements:** URS-CRY-001, URS-CRY-002

**Objective:** Verify scoped batch creation and retained source links.

**Preconditions and test data:** Isolated electronic stock, media and identity-confirmation records covering valid and rejected or foreign-section inputs. Use distinct manage and approve roles in separate sections.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open Cryovials with the fixture users and compare the register and available actions. Challenge prohibited changes using the validation client when the UI hides them. | Read scope limits the list, and only the required permission and section allow the relevant action. | | | |
| 2 | On the Cryovials page use Prepare vial batch and challenge missing physical check or identity evidence, wrong stock type, missing organism and ineligible confirmation media. Then submit the valid electronic fixture. | Invalid attempts create neither a batch nor a deduction. The valid batch has a unique code and retains the source and confirmation links, with discs deducted once. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-CRY-02

**ID:** OQ-CRY-02

**Requirements:** URS-CRY-003, URS-CRY-004, URS-CRY-005, URS-CRY-006

**Objective:** Verify signed batch disposition and electronic withdrawal.

**Preconditions and test data:** Pending, approved, expired and withdrawn batch records and independent reviewers. Include a synthetic thaw event for the withdrawn batch.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Cryovials challenge a pending batch in the thaw action and in Media Evaluation source selection. Attempt self-approval and invalid signing, then sign approval and a separate rejection with the eligible reviewer. | Pending batches remain unusable. Invalid sign-offs create no decision. Successful decisions are attributable and archived, and the rejected batch is withdrawn. | | | |
| 2 | Use Thaw vial on the eligible electronic fixture and compare before and after counts and event attribution. Challenge expired and depleted fixtures. | Only the eligible fixture records an event, with actor, time and notes, and exactly one vial removed from the remaining count. | | | |
| 3 | Use Destroy (decommission batch) on the isolated electronic batch and inspect the Approved Cryovial List and Media Evaluation source options. Before confirming, check the sentence "I withdraw this cryovial batch from use." and challenge a missing and a short reason, a missing password and a wrong password; challenge a pending and an already destroyed batch using the validation client. Challenge a further thaw and selection of an already-thawed record from the withdrawn batch. | Confirm is not available without a reason of at least 5 characters and a password. A wrong password changes nothing, signs nothing, keeps the reason and empties the password. The withdrawn batch and its thawed record are ineligible and no further thaw event is written. The acting user and the reason are on the audit trail, and the batch report on screen, its browser print, the PDF and the Word export show the destruction with its reason and the signature (name, user name, role, time, meaning, reason). The report of a rejected batch and of a batch still in use show no withdrawal. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-CRY-03

**ID:** OQ-CRY-03

**Requirements:** URS-CRY-008, URS-CRY-009, URS-CRY-010

**Objective:** Verify reference organism master controls.

**Preconditions and test data:** Master records with unique identifiers, an existing dependent stock lot and batch, authorized owner account and unauthorized or non-owner accounts.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Master Testing Materials open the Organisms tab and follow Open reference strains (Organisms page, Reference strains tab). Verify signed-in read access and challenge duplicate code and non-owner changes. | The list is readable and invalid writes do not create or modify a master record. | | | |
| 2 | On a linked record challenge edits to organism, collection and strain number. Challenge Change code with missing reason or wrong password, then sign a valid code change. | Linked identity fields are protected and only a signed, reasoned code change succeeds. | | | |
| 3 | Deactivate the strain as the owner and try to link it from Add Material to Stock. Reactivate it as the authorized owner and repeat with an eligible fixture. | Inactive strains cannot be linked to new stock. Authorized reactivation restores eligibility. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
