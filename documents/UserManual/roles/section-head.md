# Section Head Role Guide

> **Draft — not approved.** Written from code and the quality record screens (no screenshots yet). Sections on quality events are marked *(Draft — pending approval)*.

| Field | Value |
|---|---|
| Title | Section Head Role Guide |
| Version | 0.2 |
| Status | Draft — pending approval |
| Author | AI coding agent, draft from code |
| Reviewer | |
| Approver | |
| Effective date | |

## 1. What a Section Head can see and do

- **Dashboard (`Section Head Command Center`):** *(Draft — pending approval)* With `Quality.View`, the dashboard also shows **Lab open records & actions** (open quality records and actions in your laboratory sections), **My open records & actions** and **Overdue quality items**. **Lab open records & actions** opens the **Quality Events** register without a filter; **My open records & actions** opens it filtered to records you own (`owner=me`), and **Overdue quality items** to overdue records (`overdue=true`).
- **Laboratory work:** Your laboratory's samples, tests, results, reviews and approvals, as described in the other chapters of the user guide.
- **Quality events (`Quality.Raise`, `Quality.Investigate`, `Quality.LabConclude`):** *(Draft — pending approval)* Raise deviations and propose change controls, investigate, sign laboratory conclusions and laboratory reports, plan and carry out CAPAs, and enter the impact assessment of a change control. See section 3.

## 2. What a Section Head cannot do

- **No QA approval or closure:** A Section Head cannot approve, reject, close or cancel a deviation, CAPA, change control or complaint, cannot approve a CAPA plan or check effectiveness, and cannot decide due-date extensions. These are QA steps (`Quality.Approve`).
- **No change-control gate switch and no classifications or due rules:** Only QA changes these (**Quality Configuration**).
- **No signing of your own work:** You cannot sign a laboratory conclusion or laboratory report for a record you own. You cannot approve or close a record you raised or own. The server refuses these requests.

## Core laboratory tasks

### Assign work
<!-- requirements: URS-RCV-011, URS-RCV-012, URS-ADM-016 -->

**When:** A section has an order that needs an analyst.

**Before you start:** Check the order, section and
qualifications required for the test.

1. Open the sample's test orders.

2. Select the order and open the assignment action.

3. Select an eligible analyst.

4. Save and check the assigned user.

**The system checks:** The endpoint requires
`Samples.AssignAnalyst`. The service limits assignment to
the laboratory context and can enforce qualification when
the competency gate is enabled.

**What happens next:** The assignment is visible on the
order and in the assigned analyst's work.

**More detail:** [13. Test orders assignment](../reference/13-test-orders-assignment.md)

### Approve or reject a section
<!-- requirements: URS-REV-005, URS-REV-006, URS-REV-007, URS-REV-013 -->

**When:** A reviewed section is waiting for an approval
decision.

**Before you start:** Check that you did not perform or
review the section and review its OOS and suitability
evidence.

1. Open the section in the approval queue.

2. Read the reviewed results and any outstanding
   investigation.

3. Select the supported decision.

4. Enter the required reason and sign.

5. Check both the section and sample status.

**The system checks:** The endpoint requires
`Samples.Approve`; the service checks section, status,
independence and OOS gates. One refusal is “You cannot
approve a sample you reviewed.”

**What happens next:** The section records the signed
decision. The sample's status is derived from its section
decisions.

**More detail:** [19. Approval](../reference/19-approval.md)

### Set up an item, specification and test
<!-- requirements: URS-MDM-001, URS-MDM-002 -->

**When:** An approved change calls for a new or updated
laboratory configuration.

**Before you start:** Have the approved method, limits,
effective-use decision and change record.

1. Open **Test Master** and verify the workflow and
   requested fields.

2. Open **Items** and select the affected item.

3. Open its specifications and enter the approved values.

4. Save each record with the required reason.

5. Check affected open work using the available where-used
   information.

**The system checks:** Configuration uses
`MasterData.Manage` and `Items.Manage` as applicable. A
specification used by recorded results is retired rather
than deleted.

**What happens next:** New work uses the eligible
configuration. Review the impact on open work before
changing it.

**More detail:** [31. Items test master specifications](../reference/31-items-test-master-specifications.md)

### Manage equipment and media release
<!-- requirements: URS-EQP-001, URS-MED-001 -->

**When:** You are reviewing equipment readiness or
deciding a media lot release.

**Before you start:** Have the equipment status or the
batch's preparation and quality evidence.

1. Open **Equipment Inventory** and click the instrument's
   code. Its page shows its status, its next calibration
   and what is in it now.

2. When a calibration is done, click **Record calibration**,
   choose the certificate and sign. This is the only way to
   move the calibration due date.

3. To take an instrument out of service, put it back or
   retire it, click **Change status**, give the reason and
   sign. An instrument with an overdue calibration cannot go
   back in service.

4. Open the media lot and inspect its traceability and
   test records.

5. Use the release action when the lot meets the approved
   criteria.

6. Verify the resulting lot status.

**The system checks:** The seed grants `Equipment.Manage`
, `Media.Prepare` and `Media.Release`. The backend checks
the lot's eligibility and the relevant permissions.

**What happens next:** The equipment record and media lot
carry their saved status for later selection.

**More detail:** [30. Equipment](../reference/30-equipment.md)

See also [22. GPT and media](../reference/22-gpt-media.md).

### Manage a monitoring plan
<!-- requirements: URS-MON-001, URS-MON-002 -->

**When:** An approved change calls for new monitoring
points or a revised plan.

**Before you start:** Have the approved scope, schedule
and any required independent approver.

1. Check the approved frequencies on active rooms and
   water sampling points.

2. Open **Monitoring Plan** and select the year.

3. Generate the draft revision from the configured targets.

4. Preview the occurrences and targets the system could
   not plan.

5. Use the approval action and supply a reason if that
   year already has an approved plan.

**The system checks:** The seed includes
`MonitoringPlan.View`, `MonitoringPlan.Manage` and
`MonitoringPlan.Approve`. Separate permissions govern
generation and approval. One refusal is “The master data
has changed since this draft was generated. Generate the
draft again before approving it.”

**What happens next:** The approved plan is available to
the monitoring workflow.

**More detail:** [23. Environmental monitoring](../reference/23-environmental-monitoring.md)

See also [24. Water monitoring](../reference/24-water-monitoring.md).

### Handle an out-of-limit result
<!-- requirements: URS-OOS-001, URS-OOS-004, URS-REV-013 -->

**When:** A reviewed result has triggered an OOS
investigation.

**Before you start:** Gather the result, specification and
supporting raw data.

1. Open the OOS record from the affected sample or OOS
   register.

2. Check the failing order and scope.

3. Review the analyst statement and Phase I checklist.

4. Record and sign the assessment when independent and
   authorised.

5. Follow the next available investigation action.

**The system checks:** The seed grants `Oos.Manage` and
`Oos.Contribute`. A covering open investigation blocks
sample approval and rejection.

**What happens next:** The investigation retains its own
signed decisions. Follow
[SITE TO DEFINE: investigation escalation and disposition responsibilities]
.

**More detail:** [20. OOS tracking](../reference/20-oos-tracking.md)

### Find reports and certificates
<!-- requirements: URS-REV-010, URS-RPT-001 -->

**When:** A sample decision is complete or you need to
inspect its report.

**Before you start:** Confirm the record ID, section and
decision.

1. Open the sample details.

2. Open the available sample report or certificate.

3. Check the record identity, tests, outcome and printed
   signature information.

4. Use the output permitted by the site's distribution
   procedure.

**The system checks:** Access to the underlying record and
decision controls which report is available. The report is
archived when the sample is approved or rejected.

**What happens next:** Use
[SITE TO DEFINE: approved report issue and distribution process]
.

**More detail:** [21. Sample report and CoA](../reference/21-sample-report-coa.md)

## 3. Quality event reference *(Draft — pending approval)*

> **Note for reviewers:** These earlier package instructions are retained
> for context. Reconfirm their button labels and decisions during site review.

#### 3.1 Raise a deviation from a sample, test or equipment screen

[Reference chapter](../reference/46-quality-events.md).
1. Open the sample in the **Analyst Testing Workspace**, the assigned test card, or the instrument's page (**More**).
2. Click **Raise deviation**.
3. Enter **Title**, **Description** (required for these screens), **Immediate action**, **Occurred at (UTC)** and optionally a **Location**. Click **Raise deviation**.
4. The new deviation is listed under **Quality records** on the same screen. QA then assesses it.

#### 3.2 Propose a change control

[Reference chapter](../reference/46-quality-events.md).
1. On **Quality Events**, click **Propose change control**.
2. Enter **Title**, **What changes**, **Why** and the **Laboratory section** (or **Whole site**). The owner must be an active Section Head or QC Manager of the section; leave **Owner** empty to own it yourself. Click **Propose**.

#### 3.3 Record the impact assessment of a change control

[Reference chapter](../reference/46-quality-events.md).
1. While the change is **Proposed**, use the **Affected records** panel to add the items, equipment, controlled documents or test definitions the change affects, or a record that does not exist yet by its planned record code. A new specification is not added by code: list the item or test it belongs to. Existing specifications are chosen from the system's records.
2. In the **Impact assessment** step, write the **Impact summary**, answer every checklist item (**Yes**, **No** or **Not applicable**, with an optional comment), and add the implementation tasks (description, responsible person, due date).
3. Click **Save assessment**. Then click **Sign impact assessment**. The list of affected records is fixed once you sign.
4. If you are the named owner of the change control, you can save and sign the assessment without the *Quality Investigate* permission (CONF-236). QA still approves or rejects it.

#### 3.4 Investigate a deviation

[Reference chapter](../reference/46-quality-events.md).
1. When the deviation is at the **Investigation** step, the owner or a Section Head with *Quality Investigate* fills in **Impact assessment**, **Root cause category**, **Root cause** and **Proposed actions**.
2. Click **Save investigation**. All four fields are required to save.
3. A Section Head who is not the owner clicks **Sign laboratory conclusion** once the investigation is saved.

#### 3.5 Findings and laboratory report for a complaint

[Reference chapter](../reference/46-quality-events.md).
1. When the complaint is at the **Investigation** step, record the **Findings** and, if needed, link the complaint samples with the sample search.
2. Click **Save investigation**, then have a Section Head who is not the owner click **Sign laboratory report**.

#### 3.6 CAPAs

[Reference chapter](../reference/46-quality-events.md).
1. Create a CAPA from a deviation's closure step, or as a successor of a CAPA that was not effective. Enter **Title**, **Description** and **Owner**. This needs *Quality Investigate*.
2. As the CAPA owner, write the **CAPA plan**: actions (**Corrective** or **Preventive**, responsible person, due date), **What will be checked**, **How it will be checked** and **Planned date of the effectiveness check**. Click **Save plan** until QA approves it.
3. Complete the actions you are responsible for in the **Actions** panel. Describe the evidence (required) and, optionally, choose an evidence link.

#### 3.7 Implementing master-data changes under an approved change control

[Reference chapter](../reference/46-quality-events.md).
1. When your laboratory requires a change control, the **Change control needed** dialog opens before you save a specification, test definition, test workflow step or stage replicate change.
2. In **Approved change control**, search for the change control or type its number. Only a change control that QA has approved for implementation, for your laboratory, that lists the record you are changing, is accepted.
3. Click **Save with this change control**. If it is refused, correct the number and click **Retry with this change control**. Click **Cancel** to stop; nothing is saved.
4. On the **Master Data Workbook** page, enter the same number in **Change control number (optional)** before you load the file.

#### 3.8 Tasks, extensions, attachments and comments

[Reference chapter](../reference/46-quality-events.md).
- **Tasks:** Complete change-control tasks you are responsible for in the **Actions** panel, with evidence.
- **Extensions:** You can request a later due date for a record you own, for an action you are responsible for, or for an action of a record you own (CONF-237). QA decides the request.
- **Attachments, links and comments:** Add links (while the record is open), upload attachments and post comments on any record you can read, if you hold *Quality Raise*. On a closed, rejected or cancelled record, links are blocked while comments and attachments remain allowed as a dated addendum (**Added after closure**). You can remove a link (before the first signed step) or void an attachment only on a record you own, or with *Quality Investigate*, which a Section Head holds by default.

#### 3.9 Out-of-specification investigations *(Draft — pending approval)*

[Reference chapter](../reference/20-oos-tracking.md).
Your permissions for OOS work come from the seeded Section Head grants: `Oos.View`, `Oos.Contribute` and `Oos.Manage`. You do not hold `Oos.RequestDeviation`; QA requests deviations on an investigation.
1. Open **OOS Tracking** from the **REVIEW & QUALITY** group in the sidebar (`/oos-tracking`). You see investigations in the laboratory sections you can read.
2. Phase I: record statements and checklist answers (`Oos.Contribute`), then sign Phase I (`Oos.Manage`).
3. Retest plans are drafted and signed with `Oos.Manage`.
4. Address a deviation request that QA has raised on an investigation (`Oos.Manage`).
5. Conclude an investigation, or reopen it (`Oos.Manage`).
6. Excursion reviews: open one with `Oos.Contribute` or `Oos.Manage`; close one with `Oos.Manage`.
7. Section OOS checklist templates are edited with `Oos.Manage` for the sections you configure. Shared cause categories need `Oos.Manage` and `MasterData.Manage` plus a reason (CONF-213).

#### 3.10 Analyst competency *(Draft — pending approval)*

[Reference chapter](../reference/39-users-roles-administration.md).
1. **Qualification Matrix:** view the qualifications of analysts in your laboratory (`Competency.View`). Qualify an analyst for a test, or withdraw a qualification (`Competency.Manage`).
2. **Competency Gate:** switch the gate on or off for your laboratory (`Competency.Manage`). While the gate is on, recording and assignment are refused for an analyst who is not qualified for the test or who has not acknowledged the current SOP, unless a valid override exists.
3. **Requalification interval:** set on the test in the Test Master (`MasterData.Manage`), not in the competency screens (CONF-210).
4. **Competency override:** grant a signed override for one test order to one analyst (`Competency.Override`). Only one active override can exist for a test order. If you grant an override, you cannot review or approve that sample (whole-sample separation). The override ends when the test order is reviewed, cancelled, voided, superseded, or reassigned to another analyst.

## 4. Quality Configuration *(Draft — pending approval)*

- With *Quality Investigate*, you can edit **Checklist templates** for the laboratory sections you configure. Site-wide templates, classifications, due rules and the change-control gate are changed by QA.
- The checklist items of a change control are answered in its impact assessment (section 3.3).

## 5. Who to ask

- For a QA decision on a deviation, CAPA, change control or complaint, the request is with QA; the register shows the record's current step.
- For a change to a QA-only setting (classifications, due rules, change-control gate), ask QA.
