# OQ-SOL Solution Preparation Operational Qualification

Status **Draft**

Use isolated qualification records and retain evidence under the assigned execution record. Use approved site configuration and documented fixture outcomes.

## Acceptance criteria on hold

Hold direct consumer acceptance of preparations pending release or rejected in the HPLC/GC or titration paths (CONF-101). Use approved recipe and analytical values for all fixtures.

### OQ-SOL-01

**ID:** OQ-SOL-01

**Requirements:** URS-SOL-001, URS-SOL-002

**Objective:** Verify preparation scope and retained recipe.

**Preconditions and test data:** Two laboratories and users with distinct read and prepare permissions. Active and inactive solutions, matching and mismatched mobile-phase methods, and an authorized recipe editor.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open Solution Preparation as each user and challenge a write outside the authorized section or without the prepare permission. | Only readable preparations are listed, and unauthorized changes create no records. | | | |
| 2 | Open New Solution Preparation from Solution Preparation and select an active recipe. Challenge an inactive or foreign recipe and mobile-phase setup without a matching active method. | Only eligible inputs produce a preparation. | | | |
| 3 | Amend the test recipe in authorized configuration and reopen the draft. | The draft retains the original recipe and quantities. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-SOL-02

**ID:** OQ-SOL-02

**Requirements:** URS-SOL-003, URS-SOL-004

**Objective:** Verify ingredient eligibility and signed completion.

**Preconditions and test data:** Drafts with released and ineligible ingredient lots and prepared sources, plus approved pH, volume, sterilization and shelf-life fixtures.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In the preparation wizard select the components. Challenge incorrect, expired, held, rejected and insufficient stock lots, and wrong, expired or unreleased prepared sources where release is required. | Invalid components cannot support preparation. Stock remains unchanged on refusal. | | | |
| 2 | Challenge completion with a missing component, volume, unacceptable pH where configured, incomplete required sterilization and incorrect password. | Each attempt leaves the preparation uncompleted and creates no stock deduction. | | | |
| 3 | Review and sign the valid preparation. Reopen its record and reconcile code, expiry, lot links and quantities consumed. | The signed preparation has a code and recipe-based expiry. Its deductions match the saved components. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-SOL-03

**ID:** OQ-SOL-03

**Requirements:** URS-SOL-005, URS-SOL-006

**Objective:** Verify independent release and preparation disposition.

**Preconditions and test data:** Preparations needing release, a qualified reviewer and preparer, expired and approved bottles, and separate cancellation and discard fixtures.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open the record in Solution Preparation. Compare the pending preparation with the prepared-source picker, then challenge release as the preparer and with the wrong reviewer password. | The pending preparation is excluded and neither invalid decision releases it. | | | |
| 2 | Sign the release as the independent reviewer and verify the eligible source appears. Challenge Cancel or Discard without a reason, then record each on the applicable fixture with a reason. | Approval is attributed to the reviewer. Cancelled, discarded and expired records are unavailable in the applicable preparation queries, and disposition reasons remain visible. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-SOL-04

**ID:** OQ-SOL-04

**Requirements:** URS-SOL-007, URS-SOL-008

**Objective:** Verify signed standardization and current factor.

**Preconditions and test data:** Prepared titrant fixtures for primary-standard and volumetric reference modes with approved replicate calculations and valid, failing, due and every-use cases.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open Standardize on each preparation and enter the reference and replicate fixture. Challenge the wrong password before signing with the authorized analyst. | Invalid credentials save no standardization. Signed results retain replicate factors, mean, RSD and the outcome against retained settings. | | | |
| 2 | In Standardization History compare the current factor after signing pass and fail fixtures. Check due and every-use states and reconcile primary-standard stock before and after recording. | A failed result does not replace the latest passed factor. The validity states reflect the configured rule and deductions match the signed primary-standard usage. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
