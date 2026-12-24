# OQ-STB Stability Study Operational Qualification

Status **Draft**

### OQ-STB-01

**ID:** OQ-STB-01

**Requirements:** URS-STB-001

**Objective:** Preserve R&D approval independence.

**Preconditions and test data:** An R&D Manager account without section membership, a Section Head, and a System Administrator.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Try granting each forbidden laboratory execution, review, approval and user-administration permission to the R&D Manager role. Open studies as that manager. | Forbidden grants are refused and existing permissions and audit records remain consistent. Stability studies are readable across sections. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-STB-02

**ID:** OQ-STB-02

**Requirements:** URS-STB-002

**Objective:** Protect conditions used by studies.

**Preconditions and test data:** An unused condition, an in-use condition, a manager and an Analyst.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Edit the unused condition as manager, retry with its stale version, and attempt to edit the in-use condition. Repeat as Analyst. Deactivate the in-use condition as manager. | The fresh permitted edit succeeds. Stale, unauthorized and in-use edits are refused. Deactivation is audited and the approved study keeps its condition. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-STB-03

**ID:** OQ-STB-03

**Requirements:** URS-STB-003

**Objective:** Preserve protocol identity and approved records.

**Preconditions and test data:** Two Section Heads with appropriate access and an approved study.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Create two drafts concurrently. Challenge edits of approved records and exercise an approved amendment. | Protocol numbers are distinct. Approved records are protected. The amendment appends versioned history. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-STB-04

**ID:** OQ-STB-04

**Requirements:** URS-STB-004

**Objective:** Apply the correct acceptance criteria.

**Preconditions and test data:** A routine sample and a stability sample for the same product with different limits.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Change the routine specification, record both results and inspect their saved limits and the master-data workbook. | Routine results use routine rows, stability uses the protocol snapshot, and workbook rows exclude protocol-specific limits. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-STB-05

**ID:** OQ-STB-05

**Requirements:** URS-STB-005

**Objective:** Require independent signed decisions.

**Preconditions and test data:** An author and an independent R&D Manager, an approved study, and an open pull in each of two conditions.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Sign as author. Attempt self-approval, approve independently, amend a limit, and discontinue one condition with a signed reason. | Self-approval is refused. Both signatures and versions are retained, later pulls use the amended limit and cancellation affects only the selected scope. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-STB-06

**ID:** OQ-STB-06

**Requirements:** URS-STB-006

**Objective:** Control exposure, dates and stock.

**Preconditions and test data:** An approved protocol with end-of-month and month-zero points, two valid chambers, a mismatched chamber and an expired chamber.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Attempt placements with the wrong chamber, expired calibration and insufficient units. Place in the correct chamber and move some units to the second chamber. Inspect dates and inventory. | Invalid placements are refused. The chamber ledger reconciles. Month zero uses placement date. Calendar-month targets can move to the previous working day within the fixed window. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-STB-07

**ID:** OQ-STB-07

**Requirements:** URS-STB-007

**Objective:** Create one traceable sample per pull.

**Preconditions and test data:** An in-window pull, a future pull, a closed window and approved release samples for the correct and an unrelated batch. Prepare a placed batch whose chamber calibration expires before its pull. Provide Analyst and Section Head accounts. Provide a pulled time point whose sample can be voided and a month-zero link to a release sample that can be voided. Set up an OOS case with a study limit that differs from the current routine specification.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Attempt the future and late pulls. Record and repeat the valid pull. Exercise a failed receipt, a valid time-zero link and an unrelated release sample. | Only the valid pull creates its one sample with the specified tests and study context. A failed receipt leaves stock and pull unchanged. Only a valid time-zero link succeeds with a signature. | | | |
| 2 | As Analyst, attempt the in-window pull from the expired chamber. As Section Head, submit the required justification with an electronic signature. Open the resulting sample. | The Analyst cannot execute the pull. The signed Section Head justification is retained and the resulting sample shows the expired-calibration warning. | | | |
| 3 | Void the sample of a pulled time point. As Analyst, replace it inside the window. Repeat after the window as Analyst (refused) and as Section Head with a reason and password. Void a time-zero release sample and link another approved release sample. | The voided pull row is unchanged and read only. The replacement is a new row with a new sample and units; a late replacement keeps the real pull date, is marked late and has a linked deviation. The new time-zero link is signed. | | | |
| 4 | Create and execute an authorized OOS retest of a stability pull sample. Inspect the retest's study context, applied specification and recorded result. | The retest inherits the original pull and its protocol limit set. The saved result is judged against those limits and its study context identifies the original pull. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-STB-08

**ID:** OQ-STB-08

**Requirements:** URS-STB-008

**Objective:** Record missed pulls and environmental excursions.

**Preconditions and test data:** Two studies sharing a chamber, a closed pull window and notification recipients.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Run the missed-pull worker twice and record a chamber excursion across both studies. | The missed pull retains its stock and generates one linked deviation. The excursion opens one deviation referencing both affected studies. Notifications go to the responsible roles. | | | |
| 2 | For a voided stability sample with no units left, close the time point as missed as Section Head with a reason and password. Attempt it as Analyst and with a wrong password. | The time point is closed with a new Missed row, a signature and a linked deviation, no sample and no units. The Analyst and the wrong password are refused and change nothing. A reason longer than 3000 characters is refused with its own message and nothing is saved. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-STB-09

**ID:** OQ-STB-09

**Requirements:** URS-STB-009

**Objective:** Protect reportable results and the issued report.

**Preconditions and test data:** An open investigation, a confirmed OOS, an invalidation with a reportable retest, a pending retest and an open pull.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Inspect the grid and CSV audit, attempt report approval with an unresolved pull, resolve it, sign the conclusion and approve. Try to change the issued report. | The grid and export follow reportable results. Approval is first refused, then creates a fixed report. Printed name, UTC time and meaning appear for each signer. | | | |
| 2 | Void the sample of a pull and attempt report approval. Replace the voided sample (or close the time point as missed), decide the new sample, and approve. | Approval is refused while the voided pull is open, for a voided pull and for a voided time-zero link. After the replacement is decided or the time point is closed as missed, the report is approved, shows the replacement or the gap and never uses the voided results. Repeat with the reportable retest sample of an investigated pull voided: approval is refused naming the retest sample until the pull is replaced or closed as missed, the report then lists the investigation of the voided sample without its values. Once the report is issued, replacing or closing as missed is refused. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-STB-10

**ID:** OQ-STB-10

**Requirements:** URS-STB-010

**Objective:** Identify studies, pulls and samples throughout the workspace.

**Preconditions and test data:** A study with two batches, two conditions, three pulls, an amendment and one OOS investigation.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Run the study from the register through placement, the three pulls, amendment, investigation and summary report. Check a stability sample, its retest and a routine sample. | The study, batch, condition and time point remain visible for the stability sample and retest. The routine sample has no stability context. My Work opens the corresponding pull. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
