## 17. Review

### 17.1 Automatic Submission for Review
#### Purpose
Move a laboratory section from testing to review automatically as soon as all of its current tests have reached the **Ready** step.

#### Who can use it
This is an automatic system step. No user action, password or electronic signature is involved.

#### Before you start
All current (non-superseded) tests of the laboratory section must reach the **Ready** step. The sample must be in **Received** or **In Testing** status, and the section must be in **In testing** status with at least one current test.

#### System behavior
- When the last test of a laboratory section reaches the **Ready** step, the section moves from **In testing** to **Under review**.
- The system records an event in the sample Workflow History with the text "All tests completed - automatically submitted for review". No electronic signature is recorded for this automatic step.
- The dashboard counts the sample for users whose role is, or is based on, Reviewer, Section Head or System Administrator (the count follows the role type, not the permission): "{n} sample(s) awaiting review".

> **Note for reviewers:** Dashboard review notifications count samples awaiting review rather than individual test orders as described in earlier specifications. (GAP-309)

#### Status
- The laboratory section changes from **In testing** to **Under review**.
- The sample status is recomputed from all sections: if no other section is still in testing, the sample shows the **Under Review** lifecycle badge (the sample register shows these as Pending Review / Pending Approval; see §11.1).

#### Important rules
- Automatic submission happens separately for each laboratory section of a sample tested by more than one laboratory. One section can enter review while another continues testing.


### 17.2 Technical Review of a Laboratory Section
<!-- WF-REVIEW-001 -->
#### Purpose
Check the recorded test results of a laboratory section and apply an electronic signature confirming that the technical review is complete.

#### Who can use it
Requires the *Sample Technical Review* permission (by default: Reviewer, Section Head). You must be assigned to the laboratory section being reviewed (users with unrestricted access are not limited to assigned sections).

#### Before you start
- The laboratory section must be in **Under review** status. Otherwise the system shows: "Sample must be under review before it can be reviewed."
- Every current test in the section must be at the **Ready** step. Otherwise the system shows: "Cannot complete review: one or more tests are not in Ready step."
- Segregation of duties: you must not have performed any current test of the section. This applies if you are the assigned analyst, the person who prepared the sample, or you entered any result, count reading, analysis, pathogen observation, workflow step result or confirmatory plate observation on a current test of that section. The system then shows: "You cannot review a sample you tested." No role is exempt, including System Administrator.

> **Note for reviewers:** Review and approval are decided per laboratory section, not per test order; Quick Table review and per-test-order review described in the design specifications are not available. (GAP-017, GAP-018)

> **Note for reviewers:** Reviewer separation of duties is checked per laboratory section only; a reviewer who tested a different laboratory section of the same sample is not blocked. (GAP-312)

#### What you see
- On the testing workspace, the sample shows the **Under Review** lifecycle badge. It is clickable only for users holding the *Sample Technical Review* permission. The **Sample Summary** button opens the same dialog.
- **Sample Summary** dialog:
  - Title **Sample Summary**.
  - **Sections:** followed by one chip per laboratory section (for example "Section A: Under review", "Section B: In testing").
  - Header buttons: **Open Pathogen Workflow** (only if a test uses a shared TSB), **Printable Report**, **View COA** (only when certificate results exist and a certificate is available), **Export PDF**.
  - The **Workflow History** strip (empty text: "No lifecycle events yet.").
  - The test results of the sample. Expanding a test order shows its captured SOP method and revision (or `SOP not recorded: {reason}` / `Not recorded (before {date})` for pre-capture records), together with any notice that a newer SOP revision became effective while the test was running. *(Draft — pending approval)*
  - Card **Approval & Electronic Signatures**, showing "Awaiting technical review by authorized reviewer." and the form **Submit Technical Review**:
    - **Laboratory Section** (shown only when more than one section is reviewable).
    - The review statement supplied by the server.
    - **Comment (optional)**. This internal comment is never printed on the Certificate of Analysis.
    - Button **Submit Review** (disabled while more than one section is reviewable and none is chosen).
  - Footer: "Sample Reference: {ref} · Record Status: {status} · MicroLIMS Operational View".
- **Electronic Signature** dialog: your full name (or username) and role, the laboratory section followed by the exact review statement the server records, the field **Password** (Enter submits), and the buttons **Cancel** and **Sign** (shows "Signing..." while working; disabled while the password is empty).

![SS-171: Sample Summary (dialog)](../../Screenshots/ss-171-sample-summary-review.png)

[SCREENSHOT SS-172]

#### How to use it
1. On the testing workspace, click the **Under Review** badge (or **Sample Summary**) of the sample.
2. In the **Sample Summary** dialog, read the results of all tests in the section.
3. Check the **Workflow History** strip.
4. Go to the **Approval & Electronic Signatures** card.
5. If more than one section is waiting, select your section in **Laboratory Section**.
6. Optionally, type an internal note in **Comment (optional)**.
7. Click **Submit Review**. The **Electronic Signature** dialog opens.
8. Check your name, role and the confirmation sentence.
9. Type your account password in **Password**.
10. Click **Sign**. When the signature is accepted, the dialogs close and the section moves on.

#### System behavior
- The system checks, in this order: the sample exists; the laboratory section and your access to it; segregation of duties for every current test in the section; every current test is at the **Ready** step; your password.
- When all checks pass, everything is saved together:
  - An electronic signature with the meaning *Reviewed*, recording your name, username, role, time and any comment.
  - A Workflow History event for the completed review, with the section and your comment.
  - The laboratory section moves from **Under review** to **Under approval**, recording the reviewer and the time.
  - The sample records who reviewed it and when.
  - Every current test in the section is marked **Reviewed**, with the history entry "Sample review completed by {name}".
- If the signature or any check fails, nothing is saved, the password field is cleared, the message is shown in the dialog and the dialog stays open.

#### Validation
- "Sample {id} not found."
- "Sample must be under review before it can be reviewed."
- "You cannot review a sample you tested."
- "Cannot complete review: one or more tests are not in Ready step."
- "This sample has no tests in the selected laboratory section."
- "This test belongs to a laboratory section you are not assigned to."
- "Choose a laboratory section - more than one section of this sample is waiting."
- "Password verification failed. The signature was not applied."
- "Too many failed signature attempts. Wait 15 minutes, then try again. The signature was not applied." (after 5 failed attempts within 15 minutes)
- "Signature failed." (general fallback)

#### Status
- Laboratory section: **Under review** to **Under approval**.
- Tests: each current test in the section becomes **Reviewed**.
- Sample: recomputed from all sections. If no section is still in testing or under review, the sample becomes **Under approval** (badge **Under Approval**). If another section is still open, the sample shows the least advanced open status.

#### Errors
- "Failed to load sample summary."
- "Export failed."

#### What happens next
The section waits for the Section Head's release decision (see §19 Approval). If a count test needs a recount or re-entry, return it to the analyst before you sign the review (see §18 Return to Analyst, Rework and Retest).

### 17.3 Review by Exception *(Draft — pending approval)*

#### Purpose
Show the reviewer, before signing, the items in a laboratory section that need attention, and require the reviewer to mark each one as seen.

#### Who can use it
Users who may complete the review of the laboratory section (see 17.2). A user who performed a test of the section cannot mark its items.

#### Before you start
The laboratory section must be under review (see 17.2).

#### What you see
- A **Review exceptions** panel above the tests in the **Sample Summary** dialog. It appears when the section is under review and you may complete its review.
- The items are grouped under **Values**, **Incubation**, **Materials and equipment**, and **Results and history**.
- Each item has a **Seen** checkbox, a **Comment (optional)** box of up to 1,000 characters, the time it was marked with its time zone, and an evidence reference. Evidence links open the specific material lot, media lot report, solution preparation or OOS investigation. Photo evidence opens the image. Other references show the record type and ID.
- A counter above the list reads **Seen n of m**.
- Tests with no exception are shown collapsed, with a one-line summary. Select the test's button to expand it.
- **Submit Review** is disabled while any item is unmarked. The reason is shown next to it: **Mark every exception as seen: n left**.
- In the **Approval & Electronic Signatures** card, tested results with no specification limits are listed under **Tests with no specification**, with the flag **No specification**. Check them before approving.

#### How to use it
1. Open the **Sample Summary** dialog of the sample under review.
2. Read each item in the **Review exceptions** panel. Open the evidence link where one is given.
3. Select **Seen** for each item. The item shows as marked only after the system has saved the mark. To remove a mark, clear the checkbox.
4. Optionally, type a comment in **Comment (optional)** and select **Save comment**.
5. When the counter shows that every item is seen, select **Submit Review** and continue as in 17.2.

#### System behavior
- Marks are saved as you work, so leaving the dialog and returning keeps them. Marks belong to you; another reviewer starts with no marks.
- The system refuses to complete the review while any item has no mark from you. This check is made before your password is checked, and a refusal saves nothing.
- If a new item appears after you marked the others (for example a photo added later), the signature is refused. The list reloads, unmarked items show **Not yet seen**, and the focus moves to the first of them.
- When the review is signed, the list of items with their marks and comments is stored with the review signature. The stored list cannot be changed or deleted.
- Marking an item does not create a new item.

#### Errors
- "The exception list could not be loaded." The review cannot be completed until the list loads. Select **Retry**.
- "The mark could not be saved. Reload the list and try again."
- "The review was not completed. Exceptions not yet marked as seen: n. Mark each highlighted item, then complete the review again."

> **Note for reviewers:** The button that completes the review is labelled **Submit Review** in the application. The F6 design uses the words "Complete review".

### 17.4 Exception Counts in the Reviewer Queue
#### Purpose
The Reviewer and Section Head queues show how many exceptions each sample has in its section and which groups they belong to.

#### System behavior
- The **Exceptions** column shows the count for each row. Hover over or focus a positive count to see the group names.
- In the Reviewer queue, select the column header to sort the rows on the current page by count. The server's order is kept until you choose a sort.
- The Reviewer queue shows 25 rows per page. When the queue has more than one page, paging controls are shown. A row with no exceptions shows 0.

### 17.5 Near-Expiry Setting
#### Purpose
Set how many days before expiry a medium lot, lot or solution counts as near expiry when a test uses it.

#### Who can use it
Users with the permission `Review.Configure`. The Section Head role holds it for its own sections; the System Administrator does not.

#### How to use it
1. Open the Section Head dashboard.
2. In the **Review exception settings** card, select **Edit** for the section.
3. Enter the number of days, from 1 to 365, in **Near-expiry window (days)**, or select **Off (no near-expiry exception)**.
4. Select **Save**.

#### System behavior
- A lot used within this many days of its expiry is listed as **Near expiry when used** in the review exceptions of the section. The setting does not apply to equipment.
- The change is audited with its old and new values.
- If another user changed the setting after you opened the form, the system refuses the save with a message to reload the settings. Reload them and try again.

The card lists the sections you may configure, in name order. With both `Review.Configure` and `Sections.ConfigureAll`, you can select any section.

<!-- Review log (Sonnet): 14 corrections; invented items removed: "active membership" wording, SysAdmin-only unrestricted access, raw readings/incubation/analyst-comment detail in the summary, enum/record/database/transaction wording, test order status code; callouts added: none missing (GAP-017/018, GAP-312, GAP-309 present) -->
<!-- Phase 13 (agy): applied F-B05, F-B11 -->

<!-- Phase 13 review (Sonnet): F-B05, F-B11 verified; no invented items. -->
