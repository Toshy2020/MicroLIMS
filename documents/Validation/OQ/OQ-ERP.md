# OQ-ERP SAP QM Integration Operational Qualification

Status **Draft**

Use isolated qualification records, approved electronic fixtures and documented expected outcomes. Retain evidence under the assigned execution record.

## Acceptance criteria on hold

Hold site file relay and wire-format acceptance (CONF-244), receipt and envelope metadata approval (CONF-245), and disposition or release of potentially stale correction-held payloads (CONF-246). Use an isolated validation transport and approved electronic records for these scripts.

### OQ-ERP-01

**ID:** OQ-ERP-01

**Requirements:** URS-ERP-001

**Objective:** Verify key access, rotation overlap and revocation.

**Preconditions and test data:** ERP Integration Clients access for an administrator, separate SAP inbound and outbound-agent fixtures, and staged key expiry.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open ERP Integration Clients and provision the isolated clients, then use the inbound validation client with missing, expired and wrong-kind credentials. | Each prohibited request is refused and creates no inbound record. | | | |
| 2 | Rotate the inbound client key, submit distinct fixtures with both keys during overlap, then revoke the old key and repeat. | Both keys work during overlap. The revoked key is refused and the current key continues to process messages. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-ERP-02

**ID:** OQ-ERP-02

**Requirements:** URS-ERP-002

**Objective:** Verify idempotent inbox receipts and stale work recovery.

**Preconditions and test data:** An isolated SAP client and handler fixtures for an accepted message and an abandoned processing row.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Submit a message and repeat the same external ID for the same client including a concurrent replay. Inspect ERP Messages. | The persisted inbox identity is reused, completed replays return the stored receipt and the business effect occurs once. | | | |
| 2 | Replay the staged stale processing case and inspect its final receipt and target records. | Only one claimant completes the stale row and one business effect remains. Hold the SAP site's receipt and metadata acceptance. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-ERP-03

**ID:** OQ-ERP-03

**Requirements:** URS-ERP-003

**Objective:** Verify ERP-controlled sample receiving and cancellations.

**Preconditions and test data:** Active and inactive mapped materials, unmapped plant, matched lot fixtures and separate receiving and cancellation cases.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Send a material and inspection lot for an unknown or inactive material, an unmapped plant and a valid mapped pair. Repeat the valid lot under a different message ID. | Unknown material is onboarded inactive. Ineligible lots do not create receivable entries and the valid lot yields a single expected sample. | | | |
| 2 | From Expected Samples try to receive one lot with a blank quantity (refused, still waiting), then receive one valid sample and cancel another before receipt. Send cancellation for the received lot and inspect its linked sample and notifications. | The received sample retains its ERP lot. Pre-receipt cancellation removes eligibility to receive and late cancellation generates a notification while retaining the sample link. | | | |
| 3 | Receive an expected sample whose SAP expiry date equals the manufacturing date. Try without changing the date, then enter the right expiry date without and with a reason. | Receiving is refused until a right date and a reason are entered. The sample has the corrected date, the expected sample keeps SAP's dates, and the audit trail shows old value, new value, reason, user and time. | | | |
| 4 | Receive an expected sample with a cause of testing that was switched off after the window opened. | The receipt is refused and the expected sample stays waiting. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-ERP-04

**ID:** OQ-ERP-04

**Requirements:** URS-ERP-004

**Objective:** Verify final-decision payload and archived certificate integrity.

**Preconditions and test data:** An ERP-linked sample with a signed final decision, mapped effective results and an archived certificate, and separate missing or ambiguous mapping and archive fixtures.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Complete the sample decision and view the outbound records in ERP Messages. Compare messages in the validation transport against signed source, approved mappings and the archive digest. | One usage decision, results and CoA message are associated to the lot. Values come from effective results and certificate bytes match the archive. | | | |
| 2 | Repeat with missing decision mapping, absent or ambiguous result mapping and a missing or mismatched archive. | Affected messages are held and the incomplete or inconsistent payload is not delivered. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-ERP-05

**ID:** OQ-ERP-05

**Requirements:** URS-ERP-005

**Objective:** Verify ordering, retries and agent confirmation.

**Preconditions and test data:** Two outbox messages sharing a lot, another lot, a validation REST transport and two isolated outbound agents.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Cause a non-2xx response for the first message of one lot, then permit retry. Compare delivery order, attempt history and idempotency key in ERP Messages and transport evidence. | Failure and backoff are visible, another lot can progress, and the retried message keeps its key and precedes later messages for its lot. | | | |
| 2 | Pick up an agent message and challenge confirmation from the other agent, then confirm as the claiming agent. Replay the confirmation. | The other agent cannot confirm the message. The claiming agent records delivery once and repeated confirmation does not create another delivery record. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-ERP-06

**ID:** OQ-ERP-06

**Requirements:** URS-ERP-006, URS-ERP-007

**Objective:** Verify post-decision correction custody and signed mapping-hold release.

**Preconditions and test data:** ERP-linked decided sample, separate Section Head and QA signers in separate sessions, open correction work and approved mapping or archive fixtures.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | As the Section Head, submit a post-decision reopening (add a laboratory) and check the sample and ERP Messages. Try to sign the request as the Section Head, then sign it as QA on QA's own screen and inspect SAP manual correction tasks and ERP Messages. | Nothing on the sample changes while the request waits and undelivered messages are held. The requester cannot sign. After QA signs, the change is applied, both signatures are retained, a task is open and the messages stay held. | | | |
| 2 | Re-decide the sample and challenge release while the correction task is open. Close the manual task with a documented comment. | Re-decision does not create a duplicate usage-decision set, the open task blocks release and commented closure remains attributable. | | | |
| 3 | On separate mapping-held fixtures, use the release action in ERP Messages. Challenge an unresolved mapping or missing archive and a bad signature, then fix the fixture and sign with a reason. | Invalid releases remain held. The authorized valid release has attributed signature and reason and rebuilt mapped content. Keep correction-held stale payload disposition on hold. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
