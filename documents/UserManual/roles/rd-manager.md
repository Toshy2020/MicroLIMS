# R&D Manager Role Guide

**Status** Draft. Complete site decisions and obtain approval before controlled use.

The default grants allow cross-section read and stability decisions. The laboratory records the execution of tests. The same `Stability.Approve` grant also maintains the storage-condition catalogue.

### Find stability studies
<!-- requirements: URS-STB-001, URS-STB-010 -->

**When:** You need to review the stability portfolio or an
individual study.

**Before you start:** Have the protocol number, product or
status.

1. Open **Stability Studies** or the **Stability
   Dashboard**.

2. Filter the list by the relevant search criteria.

3. Open the protocol and check batches, conditions and due
   pulls. The study page has the tabs **Pulls**, **Results and
   trends**, **Study design** and **Amendments and
   signatures**. Choose the batch and condition on the first
   two; problems in any batch or condition are listed above
   the tabs.

**The system checks:** The register uses `Stability.View`
. The default role also has `Sections.ViewAll` for
cross-section reading.

**What happens next:** Viewing a study leaves the protocol
and pulls unchanged.

**More detail:** [47. Stability studies](../reference/47-stability-studies.md)

#### Follow a study to its source records

Use the protocol identifier to distinguish revisions and
similarly named studies.

Check the batch rows and conditions before interpreting
study-wide totals.

Use pull details to distinguish scheduled work from missed
and completed work.

A pull whose sample was voided shows "Sample voided". The
study report cannot be approved until the laboratory has
replaced the voided sample with a new pull, or closed the
time point as missed with a linked deviation. The report
then shows the replacement, its real pull date and any
late replacement, or shows the gap, and never uses the
voided results. The same applies when the retest sample whose
result the report would use was voided; the pull then shows
which retest sample was voided.

Follow the linked sample to its stored results and
laboratory decision where the record is available to your
account.

Record the protocol and pull identifiers when asking the
laboratory to investigate a discrepancy.

#### Keep the approval and the laboratory decision traceable

Use the linked sample identifier when reviewing a
stability pull that has been collected. Compare the
schedule, collection data and the sample decision
before interpreting the study outcome.

Stability approval changes the study or report.
Laboratory review and approval remain on the linked
laboratory record, with the laboratory signers and
their section scope.

If a study needs follow-up, give the laboratory the
protocol, pull and sample references. Keep the
investigation or deviation reference with the
applicable study evidence.

### Approve or return a protocol
<!-- requirements: URS-STB-001, URS-STB-003 -->

**When:** A Section Head has signed a protocol as
authored.

**Before you start:** Have the protocol, specifications
and prior signature.

1. Open the authored protocol.

2. Check batches, storage conditions, time points and
   limits.

3. Choose **Approve protocol** or **Return for changes**
   as the evidence warrants.

4. Sign approval or enter the return reason in the
   corresponding action.

5. Verify the recorded status.

**The system checks:** `Stability.Approve` is required.
The service refuses self-approval with “A stability record
requires approval by a different signer from its author.”

**What happens next:** Approval changes Authored to
Approved. A return changes it to Draft.

**More detail:** [47. Stability studies](../reference/47-stability-studies.md)

#### Inspect what will become effective

Confirm that the status is Authored and check the signer
who submitted it.

Check the intended time-zero reference, scheduled time
points and testing scope against the proposal.

Read the proposed limit set in the context of this study.
Routine samples use their own configuration.

If evidence is missing, give the author a specific reason
for return and verify the protocol opens as Draft.

After approval, reopen the approved study and inspect the
schedule and signed decision.

### Approve or return an amendment
<!-- requirements: URS-STB-001, URS-STB-003, URS-STB-004 -->

**When:** An amendment to an approved protocol is
Authored.

**Before you start:** Have the current protocol and
proposed schedule or limit changes.

1. Open the amendment under the **Amendments and
   signatures** tab of the study.

2. Compare it with approved limits and executed pulls.

3. Approve and sign if independent, or return it with the
   reason.

4. Verify the amendment state and changed future schedule.

**The system checks:** `Stability.Approve` applies. A
scheduled change that removes executed work can be refused
with “A time point with an executed pull cannot be
removed.”

**What happens next:** Approval records the amendment.
Completed pulls keep their original context.

**More detail:** [47. Stability studies](../reference/47-stability-studies.md)

#### Compare the change with executed work

Check the approved study context and proposed changes side
by side.

Inspect the pull status of any time point that will be
removed. A pull already executed or linked at time zero
protects its time point.

Inspect changed limits and test parameters against the
approved justification.

Check which planned pulls will be cancelled or changed
before signing.

After approval, verify future pulls reflect the approved
change while recorded results remain associated with their
original limit context.

### Discontinue stability work
<!-- requirements: URS-STB-001, URS-STB-005 -->

**When:** An approved protocol, batch or condition needs a
discontinuation decision.

**Before you start:** Have the agreed scope and reason.

1. Open the approved study.

2. Choose **Discontinue**.

3. Select the applicable protocol, batch or condition.

4. Enter the reason and sign.

5. Verify the affected pulls and protocol status.

**The system checks:** `Stability.Approve` gates
discontinuation and the service checks the protocol state
and selected scope.

**What happens next:** Affected scheduled pulls are
cancelled. Whole-protocol discontinuation sets the
protocol to Discontinued.

**More detail:** [47. Stability studies](../reference/47-stability-studies.md)

#### Confirm the requested scope

Identify each batch and condition that the proposal
affects.

Use the smallest approved scope stated in the decision
record. Check the selected object before entering your
password.

Review the outstanding scheduled pulls for that scope
before confirming.

Verify cancellations against the affected rows. Unaffected
parts of the protocol require their own decision.

Keep the reason and signed decision together with any
quality record required by the site.

### Approve a stability report
<!-- requirements: URS-STB-001, URS-STB-009 -->

**When:** A stability summary report is ready for
independent approval.

**Before you start:** Have the signed conclusion and the
records used to build the report.

1. Open **Summary report**.

2. Review the draft and check the disposition of pulls.

3. Choose **Approve report** and sign.

4. Open the issued report and verify its decision and
   signature.

**The system checks:** `Stability.Approve` is required.
The service blocks issue while it finds outstanding pulls,
unlinked time-zero or unresolved missed pulls.

**What happens next:** Issue captures the report snapshot
and completes an Approved protocol.

**More detail:** [47. Stability studies](../reference/47-stability-studies.md)

#### Check open pulls before approval

A scheduled pull blocks issue. A missed pull needs a
linked deviation.

A pulled sample needs a completed laboratory decision, and
a linked time-zero pull needs its sample reference.

Check the signed conclusion and independent signer before
requesting approval.

Compare the issued report with the referenced test and
deviation records before using it outside the system.

Use
[SITE TO DEFINE: issued stability report distribution and retention]
for handing over the report.

#### Check the report after issue

Open the issued report from the study and verify that
you selected the intended protocol. Check that the
approval is recorded against the report you reviewed.

Inspect the signature information on the issued output
and verify the recorded conclusion. Use the stored
report for later reference under the site procedure.

### Find controlled storage conditions
<!-- requirements: URS-STB-002 -->

**When:** You need to verify a study's storage condition.

**Before you start:** Have the study and the current
authorised condition details.

1. Open the study's conditions.

2. Compare each condition with the protocol.

3. To add, change or deactivate a condition, open
   **Storage conditions** and make the change.

**The system checks:** Maintaining storage conditions
requires `Stability.Approve`, which the default R&D Manager
holds.

**What happens next:** The approved protocol retains its
captured condition context.

**More detail:** [47. Stability studies](../reference/47-stability-studies.md)

#### Verify the condition in context

Check the condition stored with the approved protocol
before interpreting a result.

Keep a note of the protocol and condition when requesting
a catalogue change.

Use the condition visible on the specific study when
checking which pulls belong to it.

Route material changes to an approved protocol through the
applicable amendment workflow.

Review and approve a proposed amendment only under the
separate stability approval procedure.
