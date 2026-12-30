# OQ-MED Media Preparation and Evaluation Operational Qualification

Status **Draft**

Use isolated qualification records and retain evidence under the assigned execution record. Use approved site configuration and documented fixture outcomes.

## Acceptance criteria on hold

Hold the sterility, GPT and expiry release criteria (CONF-120 and CONF-013), incomplete recovery bands and rounding boundaries (CONF-121 and CONF-122), preparation and evaluation equipment eligibility (CONF-123), and thaw-use timing (CONF-124).

### OQ-MED-01

**ID:** OQ-MED-01

**Requirements:** URS-MED-001, URS-MED-002, URS-MED-003

**Objective:** Verify preparation attribution and inventory deductions.

**Preconditions and test data:** Isolated electronic media and additive lot fixtures with approved preparation data, an ineligible additive set and accounts with different section and prepare access.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open Media lots (`/laboratory-configuration/media`). Compare lot, evaluation and release listing scope for each user and challenge unauthorized preparation or storage edits with the validation client. | Listings remain scoped and unauthorized operations create no record changes. | | | |
| 2 | Use Prepare media lot to open Prepare New Media Lot. Submit valid electronic data and separately challenge wrong-type, out-of-section, expired, held and rejected additives, including a lot missing its required CoA. | Invalid attempts leave stock and preparation unchanged. | | | |
| 3 | Reopen the valid lot record page (`/laboratory-configuration/media/{id}`) and compare the lot number, processing fields, user and time, source lot and additive quantities with the fixture and stock records. | The saved lot has a unique number and matches the attributable preparation data. Inventory changes reconcile to the recorded usage. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-MED-02

**ID:** OQ-MED-02

**Requirements:** URS-MED-004, URS-MED-005, URS-MED-006, URS-MED-007, URS-MED-008

**Objective:** Verify electronic evaluation gates and quarantine.

**Preconditions and test data:** Preconfigured electronic media evaluation records with synthetic challenge inputs and reference outcomes. Use complete recovery bands and values away from disputed boundaries. No physical lab work is required.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open the evaluation record page (`/laboratory-configuration/media-evaluation/{id}`) for a newly prepared fixture. Compare the assigned challenge and incubation fields with the authorized configuration. Challenge selection with wrong-section, wrong-organism, expired, unapproved or withdrawn source records. | The assigned configuration matches the fixture and ineligible sources are refused. | | | |
| 2 | Open an electronic incubation fixture before its minimum time and attempt to save an outcome. Repeat on a fixture whose minimum time has elapsed, using the precomputed conforming and nonconforming data. | Early results are refused. The server records the configured decisions and the aggregate conforms only when all challenges conform. | | | |
| 3 | Compare incomplete, conforming and failed fixtures in Media Evaluation and Approved Media List. Challenge approval of incomplete or failed fixtures. | Incomplete and failed fixtures cannot be approved. The failed fixture is quarantined and unavailable for use. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-MED-03

**ID:** OQ-MED-03

**Requirements:** URS-MED-009, URS-MED-010

**Objective:** Verify independent signed release and depletion.

**Preconditions and test data:** Electronic fixtures with completed conforming evaluations, preparer, evaluator and independent releaser accounts, plus a released active lot.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open the lot record page (`/laboratory-configuration/media/{id}`) release actions (Release lot / Reject lot). Challenge the preparer, evaluator and wrong password, then sign the valid approval. Sign a rejection on a separate fixture with a required comment. | Only the independent authorized signer can record a decision. Both Release and Reject respect the server availability gate and `If-Match` version check. The archived record and status reflect the signer and decision. | | | |
| 2 | On the eligible released lot record page mark the lot out of stock. Check its saved status and try to select it for use. | The lot shows Out of stock and is no longer available for use. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
