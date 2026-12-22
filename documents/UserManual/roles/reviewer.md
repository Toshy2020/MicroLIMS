# Reviewer Role Guide

**Status** Draft. Complete site decisions and obtain approval before controlled use.

Use your assigned sections and check the original data before signing. The default role has Samples.Review and does not have Samples.Approve or Audit.View.

### Find what waits for me
<!-- requirements: URS-REV-003 -->

**When:** You are checking for sections ready for
technical review.

**Before you start:** Sign in and select the laboratory
section you are reviewing.

1. Open the review queue.

2. Filter to the relevant section.

3. Open a sample that shows **Under Review**.

4. Confirm the section and sample identifier before
   opening its test results.

**The system checks:** The review endpoint requires
`Samples.Review`. Review readiness is calculated from the
section's current tests.

**What happens next:** You can inspect the section.
Viewing the queue leaves the status unchanged.

**More detail:** [17. Review](../reference/17-review.md)

#### Check the section before you begin

The queue groups work by the laboratory section that signs
it. A sample may have separate microbiology and
physicochemical sign-offs.

Check the section badge against the tests you intend to
review. If a different section is ready, leave that
section to its own reviewer.

Open the work from the queue again when you have been away
from the screen. The backend checks the current sign-off
state when you submit.

If a sample is absent, compare its current status with the
queue filter and verify your section assignment with the
Section Head.

A notification helps you find the work. The signed section
review records that you actually performed it.

#### Review a section with work in two laboratories

Find the sample by its reference and open the ready
section. If the other section is still in testing,
check only the tests that belong to your ready
section. Keep the scope of the signed review visible
when you return to the queue.

The sample as a whole can still have outstanding work
after your section passes review. Use the section
status to check your action, and use the sample status
to understand the broader workflow.

If a section has a test that is not ready, check the
order and supporting evidence with the performing
analyst. Record the exact server message if the issue
has to be reported through the site process.

### Review a sample
<!-- requirements: URS-REV-001, URS-REV-011 -->

**When:** A section is Under Review and you are
independent of the work.

**Before you start:** Have the raw observations,
applicable limits, and any exception evidence.

1. Open the section's review page.

2. Check each test against its raw record and configured
   limits.

3. Open any unseen exceptions and verify the supporting
   evidence.

4. Enter the retention quantity and unit for a
   physicochemical raw-material review.

5. Sign the review using your own password.

**The system checks:** The service checks section scope,
readiness, independence and unseen exceptions. One refusal
is “Cannot complete review: one or more tests are not in
Ready step.”

**What happens next:** The section moves to Under Approval
and its reviewed test orders are marked Reviewed.

**More detail:** [17. Review](../reference/17-review.md)

#### Before you submit the decision

Use the current test results and raw evidence. A
superseded reading can remain visible as history alongside
the current result.

Check the evidence behind any exception before marking it
as seen. The service tracks exceptions you have seen and
refuses completion if some are still unseen.

For physicochemical raw material review, check the
retained quantity against its source and use one of the
supported units. The service refuses a retention quantity
for other reviews.

If the section changed since you opened it, reload and
check the results again before signing.

Verify the next stage on the section you just signed.
Different sections on the same sample may still be in
testing or review.

### Return to the analyst
<!-- requirements: URS-REV-004 -->

**When:** An eligible count or analysis result needs
rework before review is completed.

**Before you start:** Identify the test and describe what
the analyst needs to address.

1. Open the test in the review workspace.

2. Choose **Return to Analyst** when available.

3. Enter the reason.

4. Confirm the return.

5. Verify the test is back in the testing workflow.

**The system checks:** The system checks scope, test type,
status and independence. It can refuse with “Cannot return
a test to the analyst after the sample has been reviewed.
Use Reject or Retest at approval instead.”

**What happens next:** The applicable test is reopened and
the original result history remains available.

**More detail:** [18. Return rework retest](../reference/18-return-rework-retest.md)

#### Check the test and its dependencies

A count or result-entry test must be in Result Entered
status. The available rework action depends on the test
definition.

If an assay depends on a result that is being returned,
check the downstream test. A completed review of the
dependent assay can block the return.

Describe which saved value or evidence needs attention
when writing the return reason.

After the analyst records the replacement, compare it with
the return reason and the retained history.

Once the section has been reviewed, refer it to the
approval process to consider the supported rejection or
retest decision.

#### Check a returned result before reviewing again

Use the test reference and the return reason to locate
the replacement. Confirm that the order belongs to the
same sample and section, then compare the new result
with its new supporting observations.

Check the history when the original reading or
calculation matters. A replacement can resolve the
reason for the return while still requiring a fresh
review of affected downstream entries.

If the new record leaves the original issue
unresolved, follow the site's return or deviation
procedure. A repeated refusal needs attention from the
responsible laboratory role.

### Why I cannot review my own work
<!-- requirements: URS-REV-002, URS-ADM-017 -->

**When:** You were assigned the test, prepared the sample,
recorded data or granted a competency override.

**Before you start:** Check the test history for your
involvement before a review attempt.

1. Open the sample's review details.

2. Check the assignment and execution records.

3. Leave the section for an independent reviewer if you
   were involved.

**The system checks:** Examples are “You cannot review a
sample you tested.” and “You overrode competency for a
test on this sample, so you cannot review it.”

**What happens next:** A refusal leaves the section
awaiting an eligible reviewer. Use
[SITE TO DEFINE: independent reviewer routing] .

**More detail:** [17. Review](../reference/17-review.md)

#### Check independence across the sample

Compare your identity with the assigned analyst and with
the people who recorded results or prepared the sample.

If you granted a competency override for any test on the
sample, leave all review of that sample to another
eligible user.

An expired or ended competency override still counts when
the service checks review independence.

The section stays available for an independent reviewer.
Report the reassignment need with the section and sample
identity.

The approver is subject to a separate check that excludes
the person who signed the review and the people who
performed the work.

### Read the audit trail of a record
<!-- requirements: URS-AUD-005, URS-AUD-007 -->

**When:** You need the change history to support a
technical review.

**Before you start:** Identify the record and relevant
time window. Check whether you have `Audit.View`.

1. Review the evidence visible on the record's review
   page.

2. If granted Audit.View, open **System Audit Trail** (in **ADMINISTRATION**) and filter
   by record.

3. Otherwise, request the record history from
   [SITE TO DEFINE: authorised audit reader] .

4. Compare the actor, date, changes and reason with the
   supporting record.

**The system checks:** Audit search requires `Audit.View`
, which the default Reviewer role does not receive.

**What happens next:** Reading the audit trail does not
complete or sign the technical review.

**More detail:** [35. Audit trail](../reference/35-audit-trail.md)

#### Provide a record-specific request

Give the auditor the actual record identifier and the
scope of the requested history. Provide the sample and
test order identifiers if both are involved.

State the time window and any relevant correlation
identifier you have.

Use the displayed old and new values, actor, timestamp and
reason to trace the change.

When you receive an exported record, keep its search
criteria with the review evidence under the site's
procedure.

Formal audit review is a distinct action. A technical
review signature does not sign an audit-trail review.

#### Request the minimum useful audit evidence

For an evidence request about a late change, give the
authorised reader the item changed, the approximate
interval and the actor if known. Ask for the old
value, new value and change reason when the source
event has those fields.

For a cross-section sample, include the test order
identifier so the reviewer can identify changes to the
intended test. When receiving a CSV extract, keep the
evidence reference with the review.

A missing permission and an empty result set have
different causes. An authorised auditor can confirm
whether the search was allowed and whether its filter
matched any entries.
