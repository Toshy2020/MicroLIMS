# Quality Assurance (QA) Role Guide

**Status** Draft. Complete site decisions and obtain approval before controlled use.

The default QA role has cross-section read access, audit review, access review signing, quality decisions and controlled-document approvals. The seed keeps laboratory execution and routine sample approval with laboratory roles.

### Find work for QA
<!-- requirements: URS-QLT-001 -->

**When:** You are starting a review of open quality work.

**Before you start:** Have the record ID or scope and
period.

1. Open **Quality Events**.

2. Filter by record type, status or owner.

3. Open the record and check the owner and current step.

4. Read the evidence and earlier signatures before
   selecting an action.

**The system checks:** The register uses `Quality.View`.
The action uses its own permission and workflow and
independence checks.

**What happens next:** Opening the record leaves the
status unchanged.

**More detail:** [46. Quality events](../reference/46-quality-events.md)

### Sign or refuse a change request
<!-- requirements: URS-SIG-005 -->

**When:** A change to a decided SAP-linked sample is waiting
for QA.

**Before you start:** Use your own account. Check the sample
and any SAP message already sent.

1. Open **My Work** and, under **Signature requests**, open
   the request.

2. Check what will change, who asked and the reason.

3. Select **Sign and apply**, enter your reason and password
   and sign. To decline, select **Refuse** and enter a
   reason.

**The system checks:** You cannot sign your own request or a
change to a sample you approved. If the record changed after
the request was made, nothing is applied.

**What happens next:** The change is applied only after your
signature. A SAP manual correction task then stays open for
you to close.

**More detail:** [45. My Work](../reference/45-my-work.md)

### Review and sign an audit trail
<!-- requirements: URS-AUD-009, URS-AUD-010 -->

**When:** A record or period needs formal audit review.

**Before you start:** Have the approved scope and an
independent reviewer.

1. Open **Audit Trail Reviews**.

2. Start a review for the record or period.

3. Select an entry number to see its old and new values.
   Use **Mark as finding** there or in the table.

4. Select **Sign review**. Check the review details and
   the notice about findings that are still open.

5. Write the conclusion and sign from the same account
   that started the review.

**The system checks:** `Audit.View` controls reading and
`Audit.Review` controls review actions. The service can
refuse with “Only the user who started the audit trail
review may sign it.”

**What happens next:** The signed review preserves the
conclusion and findings.

**More detail:** [35. Audit trail](../reference/35-audit-trail.md)

#### Check the audit review scope

Start with the exact record identifier and period you
plan to review. Check the filters and inspect an
example entry before committing to that scope.

Confirm the actor and timestamp on each event
reviewed. Compare before and after values when
present, and check the reason and underlying record
where the workflow requires one.

If the technical audit leads to a separate quality
record, link the finding to the record through the
site's procedure and preserve the signed review.

Only the user who started the review can sign it. Plan
this before starting a review another user will need
to complete.

### Decide and sign an access review
<!-- requirements: URS-SEC-014 -->

**When:** A draft access snapshot is ready for independent
review.

**Before you start:** Obtain the snapshot ID and approved
access requirements.

1. Open **Access Review** and select the draft.

2. Compare users, grants and sections with approved
   access.

3. Record findings and a conclusion.

4. Sign with your own password.

5. Verify the Signed status.

**The system checks:** The service checks
`Access.Review.Sign` when an active, unlocked holder
exists, plus checksum, draft status and independence from
access under review.

**What happens next:** The snapshot is signed. Route
changes to the responsible administrator.

**More detail:** [39. Users roles administration](../reference/39-users-roles-administration.md)

#### Reconcile access review findings

Check the snapshot against approved access requests
and approved laboratory assignments. Compare built-in
defaults with the actual grants in the report.

Record which account and permission require attention.
Keep the reason with a requested change so the
administrator can match the approved decision to the
update.

Check the conclusion text and the snapshot identity
before signing. Once signed, use a subsequent review
or quality process for new evidence.

If the site has an access-review signer available, the
grant is checked when findings are recorded and when
the review is signed.

### Approve a controlled document
<!-- requirements: URS-ADM-012, URS-SIG-001 -->

**When:** A controlled revision has been assigned to you
for approval.

**Before you start:** Confirm the revision, assignment and
author.

1. Open the approval task.

2. Read the revision and resolved findings.

3. Choose the available decision.

4. Enter your password to sign.

5. Check the recorded decision and revision status.

**The system checks:** `Documents.Approve` and the
approval assignment are checked. The author cannot approve
their own revision.

**What happens next:** The decision is recorded on the
revision workflow. Effective activation follows its
configured conditions.

**More detail:** [38. Document control](../reference/38-document-control.md)

#### Verify the document revision and assignment

Check the exact document number and draft revision
before reading the approval evidence. If earlier
revisions are visible, use the revision named on the
approval task.

Check the findings raised during technical review and
the current approval assignment. The site may require
a QA approver for the document type.

Read the signature meaning before making the decision.
The electronic signature belongs to the revision you
opened.

After signing, confirm the decision state. Use the
current effective revision for operational work under
the site's document-control process.

### Decide a quality event
<!-- requirements: URS-QLT-001 -->

**When:** A deviation, CAPA, complaint or change control
reaches a QA decision.

**Before you start:** Review the evidence, ownership and
open tasks.

1. Open the record at the QA step.

2. Read the impact and supporting decisions.

3. Choose the applicable QA action.

4. Supply the required conclusion, reason and signature.

5. Verify the resulting state.

**The system checks:** `Quality.Approve` gates the
decision. The workflow checks the record type, stage and
independence.

**What happens next:** The signed decision becomes part of
the quality record and may open the next step.

**More detail:** [46. Quality events](../reference/46-quality-events.md)

### Approve a retained-sample disposal
<!-- requirements: URS-RET-001, URS-RET-006 -->

**When:** A signed disposal request awaits QA decision.

**Before you start:** Check the request, samples and
independent approver eligibility.

1. In **Disposal**, open the **Requests** tab and select the
   request number.

2. Check item, batch, quantity, retention end and location
   of every sample, and linked quality work.

3. To keep a sample, select **Remove** in its row and enter
   the removal reason.

4. Enter the approval reason and select **Approve disposal**.
   The number on the button is the number of samples that
   will be disposed of.

5. Check the request, the numbers and all reasons in the
   signature window, then sign.

6. Check the request status before handing it back for
   physical disposal.

**The system checks:** `Retention.ApproveDisposal` is
seeded. The service checks independence and open blocking
records.

**What happens next:** The approved request is ready for
the separate scan-confirmed disposal step.

**More detail:** [48. Retained samples](../reference/48-retained-samples.md)

#### Verify an independent disposal approval

Match each selected retained sample with the request,
including the original sample reference and custody
history.

Check open investigations, deviations or matching-lot
complaints. Resolve blocking records through their
approved workflow before the disposal proceeds.

Use a different QA signer from the creator, item adder
and requester. Verify the signed approval before
handing the request back to the physical operator.

The operator records the scan-confirmed disposal and
method separately. Check that both the approval and
execution evidence are available for later
reconciliation.

## Additional quality event reference

> **Note for reviewers:** These earlier package instructions are retained
> for context. Reconfirm their button labels and decisions during site review.

#### 6.1 Find and open a record

[Reference chapter](../reference/46-quality-events.md).
1. Open **Quality Events** from the **REVIEW & QUALITY** group in the sidebar.
2. Choose a tab (**All**, **Deviations**, **CAPAs**, **Change controls**, **Complaints**) and set filters if needed. Click **Open** on a row.
3. The record page shows the path, the current step, the signed timeline and the other panels.

#### 6.2 Receive a complaint

[Reference chapter](../reference/46-quality-events.md).
1. On **Quality Events**, click **Receive complaint**.
2. Enter **Title**, **Source**, **Date received** (not in the future), **Complaint text** and the laboratory section (or **Whole site**). Optionally enter the external reference, the product and the lot. Click **Receive**.
3. On the complaint page, choose **Classification**, **Owner**, an optional **Due date** and **What to test**, then click **Request investigation** (not signed).
4. After the owner's findings are signed by the laboratory, choose **Outcome** (**Justified**, **Not justified** or **Inconclusive**), choose a **Follow-up deviation or CAPA** (required when **Justified**), write the **Summary of the conclusion** and click **Conclude and sign**. Then click **Close and sign**.

#### 6.3 Assess and approve a deviation

[Reference chapter](../reference/46-quality-events.md).
1. When a deviation is **Raised**, open the **Assess the deviation** step. Choose **Classification** and **Owner**, optionally a **Due date**, then click **Accept and sign**. To reject it as not a deviation, click **Reject as not a deviation**, give a reason and sign.
2. When the laboratory conclusion is signed, open the **QA approval** step. Click **Approve and sign** (tick **A CAPA is required** if one is needed) or **Return to investigation** with a comment.
3. When the deviation is **Approved**, click **Close and sign**. If a CAPA is required, the closure waits until its plan is approved; use **Create CAPA** from the step to raise it.

#### 6.4 Approve, verify and check a CAPA

[Reference chapter](../reference/46-quality-events.md).
1. In the **CAPA plan** step, read the plan. Click **Approve plan and sign**, or **Return plan to owner** with a comment.
2. While responsible people complete the actions, watch the **Actions** panel. When every action is complete, click **Verify completion and sign** in the **Completion verification** step.
3. On or after the planned date, open the **Effectiveness check** step. Choose **Effective** or **Not effective**, write the **Findings** and click **Sign effectiveness check**. For **Not effective**, first click **Create successor CAPA**; the signature then names it.

#### 6.5 Approve, reject and close a change control

[Reference chapter](../reference/46-quality-events.md).
1. In the **Approval** step (after the Section Head has signed the impact assessment), click **Approve and sign** to approve the change for implementation, or **Reject** with a reason.
2. When every task is complete, write the **Post-change review** in the **Closure** step. If a listed specification or test was not changed, give the reason in **Why affected specifications or tests were not changed**. Click **Close and sign**.

#### 6.6 Decide a due-date extension

[Reference chapter](../reference/46-quality-events.md).
1. On the record page, the **Due-date extensions** panel lists requests. Click **Decide** on a pending request.
2. Choose **Approve the extension** or **Refuse the extension**, add an optional comment, and click **Sign and decide**. Approval replaces the due date.

#### 6.7 Cancel a record

[Reference chapter](../reference/46-quality-events.md).
1. In the step panel of an open record, click **Cancel record**.
2. Confirm, then enter the reason and your password. The record stays visible as cancelled.

#### 6.8 Change control gate and quality configuration

[Reference chapter](../reference/46-quality-events.md).
1. Open **Quality Configuration** (sidebar, **LABORATORY CONFIGURATION** > **Rules**).
2. To switch the change-control gate for a laboratory, open **Section settings**, choose the **Laboratory section**, switch **Require an approved change control for master-data changes (change-control gate)**, enter a **Reason for change**, click **Save gate setting** and sign.
3. **Classifications** and **Due rules** are also changed here by QA only.

#### 6.9 What QA cannot do

[Reference chapter](../reference/46-quality-events.md).
- Investigate a deviation or complaint, or sign the laboratory conclusion or the laboratory report.
- Own a CAPA, or be the responsible person for one of its actions.
- Approve, verify, close or cancel a record that you raised or own.
- Decide an extension that you requested, or an extension on a record you raised or own.
