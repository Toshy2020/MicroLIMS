# OQ-WST Working Standards Operational Qualification

Status **Draft**

Use isolated qualification records and retain evidence under the assigned execution record. Use approved site configuration and documented fixture outcomes.

## Acceptance criteria on hold

Hold replicate count, RSD precision and threshold, potency acceptance, validity and due-soon boundaries (CONF-099). Hold the lot/version disposition for requalification (CONF-100).

### OQ-WST-01

**ID:** OQ-WST-01

**Requirements:** URS-WST-001, URS-WST-002

**Objective:** Verify qualification access and source evidence.

**Preconditions and test data:** Separate laboratory sections and users, an active and inactive master, an approved assay source sample, a manual source report and an existing open qualification.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open Working Standards and compare the Lots and Qualifications tabs for each user. Challenge out-of-scope detail and attachment access and unpermitted changes with the validation client. | Only readable records and documents are visible and unauthorized changes leave no qualification edits. | | | |
| 2 | Use New Working Standard Qualification for valid sample and manual sources. Challenge inactive master or ineligible sample, and attempt assignment of the manual source without its report. | Only eligible source records proceed and the manual source cannot be assigned until the first report is retained. | | | |
| 3 | Use Requalify Working Standard on an existing lot with and without an open qualification. | A second open qualification cannot be created. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-WST-02

**ID:** OQ-WST-02

**Requirements:** URS-WST-003, URS-WST-004

**Objective:** Verify qualification assay eligibility and signing.

**Preconditions and test data:** A qualification, HPLC runs with passed primary-reference SST and ineligible SST states, signed review users, and approved calculation inputs. Hold numerical qualification decisions under CONF-099.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In HPLC Workspace use Assign Working Standard Qualifications to Run. Challenge a run with the wrong standard type or without passed suitability. | Only the eligible passed primary-standard run can take the qualification. | | | |
| 2 | Record complete replicates in the qualification entry and reconcile the calculated mean and dried-basis potency to the approved reference. | The values use the entered replicates and the retained SST and method data. | | | |
| 3 | Use Submit Qualification for Review, then sign review and approval in Qualifications with separate actors. Challenge each with an incorrect password before using the valid credentials. | Invalid attempts leave the stage unchanged. Each successful stage shows the attributed signature. | | | |
| 4 | As the analyst who submitted a qualification and who also holds the review permission, attempt Return with a reason. Then, as a different user with the review permission, return the same qualification. | The submitter is refused with "The analyst who submitted the qualification cannot return it." (`Standard.SubmitterCannotReturn`), the entered reason remains in the form and the qualification stays Assayed. The different user returns it to Draft with the reason recorded. | | | |
| 5 | Using the validation client on a qualification fixture whose assay has no recorded submitter, attempt Review, Return and Reject at review. | Each is refused with "The qualification has no recorded assay submitter." (`Standard.SubmitterNotRecorded`) before any signature is taken, and the qualification is unchanged. A qualification in this state cannot arise through the application; if found, it is raised as a deviation and corrected under a controlled data correction. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-WST-03

**ID:** OQ-WST-03

**Requirements:** URS-WST-005, URS-WST-006

**Objective:** Verify independent sign-off and initial lot creation.

**Preconditions and test data:** Passed and failed qualification fixtures, analyst, reviewer and approver accounts, and an initial qualification with approved expected lot attributes. Hold validity duration and requalification version disposition.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Working Standards open Qualifications. Attempt self-review and self-approval by the submitting analyst and approval by the reviewer. | Each prohibited action is refused and preserves the qualification and lot state. | | | |
| 2 | Attempt approval of a failed qualification, then approve a passed initial qualification with the independent approver. Compare the resulting lot in Lots with its qualification. | Failed qualification produces no approved lot. Initial approval creates one linked working standard lot with the documented potency, moisture and received quantity. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
