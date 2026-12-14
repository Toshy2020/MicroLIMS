# Analyst Role Guide

**Status** Draft. Complete site decisions and obtain approval before controlled use.

Use the laboratory sections assigned to your account. The default role can receive in its own laboratory, perform assigned testing and prepare media or solutions. It has no sample review, approval or sample correction grant.

### Sign in and find my work
<!-- requirements: URS-SEC-001, URS-NTF-006 -->

**When:** You are starting a session or returning to
assigned work.

**Before you start:** Have your own account and the second
factor if sign-in asks for one.

1. Sign in with your own credentials.

2. Complete the MFA challenge if shown.

3. Open **My Work**.

4. Open the assigned task from the queue and match the
   record ID to the work in front of you.

**The system checks:** The sign-in service checks account
status and credentials. It returns “Invalid username or
password.” for refused credential or account checks. The
queue uses your identity and permissions to select work.

**What happens next:** You can open the underlying record
from My Work. Opening a task does not complete it.

**More detail:** [05. Login session password](../reference/05-login-session-password.md)

See also [45. My Work](../reference/45-my-work.md).

### Receive a sample
<!-- requirements: URS-RCV-001, URS-RCV-004 -->

**When:** A sample has arrived for your laboratory.

**Before you start:** Check its identity and receipt
details against the source record.

1. Open the receiving form inside your laboratory
   workspace.

2. Select the item and enter the batch and receipt details
   shown on the form.

3. Check the requested tests against the receipt.

4. Save the sample.

5. Record the displayed sample number with the source
   material.

**The system checks:** The laboratory route requires
`Samples.ReceiveOwnLab`; the receipt guard limits the
target laboratory to your assignment. Central receiving
requires `Samples.Receive`.

**What happens next:** The sample is registered and
configured orders are available in the laboratory
workflow.

**More detail:** [12. Sample receiving](../reference/12-sample-receiving.md)

### Start and record a count test
<!-- requirements: URS-MIC-001, URS-MIC-002 -->

**When:** You are recording a count test for an assigned
order.

**Before you start:** Have the associated preparation,
plates, and raw count record available.

1. Open the order in the testing workspace.

2. Start the first available workflow step.

3. Enter plate counts against their displayed dilution and
   reading.

4. Review the displayed calculation and save the step.

5. Open the order again to confirm the saved entry and the
   next available step.

**The system checks:** Execution requires
`TestWorkflow.Execute` and access to the section. The
backend calculates the result using the configured rules
and enforces step order.

**What happens next:** The recorded step advances
according to the configured workflow. When all results for
the section are ready, the section moves to review.

**More detail:** [15. Result entry](../reference/15-result-entry.md)

> **Note for reviewers:** Verify the step labels against the deployed count-test profile. The code confirms execution gates and the workflow varies by configuration.

### Record a pathogen step
<!-- requirements: URS-PAT-001, URS-PAT-002 -->

**When:** The previous configured step is complete and a
pathogen step is ready.

**Before you start:** Check the test order, approved
method and traceability records.

1. Open the pathogen test and select the available step.

2. Enter the requested observations and traceability
   identifiers.

3. Save the step.

4. Check the recorded step and its successor in the
   workflow.

**The system checks:** The server enforces execution
permission, section access, predecessors and incubation
readiness. The configured workflow determines the steps.

**What happens next:** The next step becomes available
when its prerequisites are met.

**More detail:** [16. Pathogen testing](../reference/16-pathogen-testing.md)

### Read an incubation
<!-- requirements: URS-MIC-001, URS-PAT-002, URS-NTF-011 -->

**When:** A reading is due for an incubation in your work.

**Before you start:** Match the physical record to the
open order and incubation.

1. Open the order from the workspace or My Work.

2. Check the recorded start and the displayed reading
   window.

3. Open the available reading step.

4. Enter and save the observed reading.

**The system checks:** The backend checks predecessor
completion and the configured window. If the screen blocks
the reading, record the refusal and follow
[SITE TO DEFINE: escalation for an early or late reading]
.

**What happens next:** A saved reading is attributed to
your account and can advance the order.

**More detail:** [14. Testing workspace](../reference/14-testing-workspace.md)

### Enter a physicochemical result
<!-- requirements: URS-PHY-001, URS-PHY-002 -->

**When:** You have the raw readings for an assigned test.

**Before you start:** Confirm the method and the required
instrument and run evidence.

1. Open the assigned order in the physicochemical
   workspace.

2. Select the active analysis entry for the order.

3. Enter the readings and link the requested evidence.

4. Review the calculated result and any pending stage.

5. Submit it for review when the workflow offers that
   action.

**The system checks:** The backend evaluates the
configured method and limits. A required pending stage or
missing suitability evidence can block approval.

**What happens next:** The result is available for
technical review when the section is ready.

**More detail:** [27. Physicochemical testing](../reference/27-physicochemical-testing.md)

> **Note for reviewers:** Check the record and submit labels for the deployed method. Single-entry and instrument-run workflows use different screens.

### Record EM and water readings
<!-- requirements: URS-ENV-001, URS-WAT-001 -->

**When:** The monitoring sample has reached its reading
step.

**Before you start:** Confirm the sample, point,
monitoring date and observation source.

1. Open the sample in **Environmental Monitoring** or
   **Water Monitoring**.

2. Check the point and order against the source record.

3. Open the available test or reading step.

4. Enter the observed value and save.

5. Check the result and any recorded limit outcome.

**The system checks:** The backend uses the limits
associated with the record and checks workflow and scope
before accepting a reading.

**What happens next:** Saved results feed the monitoring
record and associated review workflow.

**More detail:** [23. Environmental monitoring](../reference/23-environmental-monitoring.md)

See also [24. Water monitoring](../reference/24-water-monitoring.md).

> **Note for reviewers:** Verify the available reading action in each configured laboratory workflow.

### Prepare media or a solution
<!-- requirements: URS-MED-001, URS-SOL-001 -->

**When:** You are recording a preparation for laboratory
use.

**Before you start:** Have the approved preparation
instructions and input lot details.

1. Open the preparation area for media or solutions.

2. Select the applicable formula or solution.

3. Record quantities and input lot information requested
   on the form.

4. Save the preparation.

5. Check the resulting lot record before handing it over
   for release.

**The system checks:** Media preparation uses
`Media.Prepare` and solution preparation uses
`Solutions.Prepare`. Release uses separate permissions.

**What happens next:** The lot is available for the
applicable testing or release workflow.

**More detail:** [22. Gpt media](../reference/22-gpt-media.md)

See also [28. Solution and standard preparation](../reference/28-solution-standard-preparation.md).

### Correct an entry
<!-- requirements: URS-REV-004, URS-RCV-009 -->

**When:** You discover a mistake or receive a returned
test.

**Before you start:** Identify the entry, supporting
record, and reason for the correction.

1. Open the record and check whether the original entry
   was saved.

2. Correct an unsaved entry on the open form before
   saving.

3. For a returned test, read the reviewer's reason.

4. Enter the replacement result in the reopened step.

5. Check the replacement before submitting it.

**The system checks:** The default Analyst role lacks
`Samples.Correct` for received sample details. A reviewer
can return eligible tests before review, and the backend
keeps the superseded result.

**What happens next:** The replacement follows review
again. Route locked corrections through
[SITE TO DEFINE: correction or deviation owner] .

**More detail:** [18. Return rework retest](../reference/18-return-rework-retest.md)

### Sign a record
<!-- requirements: URS-SIG-001, URS-SIG-002 -->

**When:** A workflow asks you to sign a record you are
authorised to perform.

**Before you start:** Read the record and verify the
intended action.

1. Open the signature dialog from the action.

2. Read the signature meaning.

3. Enter the reason when requested.

4. Enter your own MicroLIMS password.

5. Confirm and check the recorded outcome.

**The system checks:** The service checks the acting
user's password. The workflow checks permission and any
required independence. A bad password can produce
“Password verification failed. The signature was not
applied.”

**What happens next:** The signature is linked to the
record and records the signer, timestamp and meaning.

**More detail:** [37. Electronic signatures](../reference/37-electronic-signatures.md)
