## 4. User Roles and Permissions

### 4.1 How Access Is Controlled
MicroLIMS controls access in three ways:
1. **Roles**: a role is a named set of permissions assigned to a user account. Every role has one of the seven base types listed in §4.2. The base type also affects dashboard selection and role-type rules.
2. **Permissions**: each enforced permission controls a kind of access, such as *Sample Technical Review*. The system defines 113 permission codes, listed in §4.3.
3. **Laboratory assignment**: an administrator assigns each user to laboratory sections. The system uses these assignments to determine which laboratory records the user can work on.

> **Administrative role editability:** The permissions described here are the seeded defaults. A user holding *Role & Permission Management* (`Roles.Manage`) can create custom roles, rename roles and edit the permissions of other roles, including built-in roles, subject to the checks in §4.4. Built-in roles cannot be deleted. The permissions in use at a site may differ from the defaults in this guide.

> **Note for reviewers:** The role permissions actually in use on the live system have not been checked against the defaults described here. (GAP-015)

#### Laboratory Assignment
- **Microbiology Laboratory**: gives access to the Microbiology workspace, media preparation, reference cryovials, and microbiology configuration, subject to applicable permissions.
- **Physicochemical Laboratory**: a user can be limited to one area, **FP** (the FP Workspace) or **RM & PM** (the RM & PM Workspace). The assignment dialog offers **FP**, **RM & PM**, or **Both**.
- **No assignment**: users without section assignments need cross-section read permission to see section-scoped records.
- **Cross-section access**: `Sections.ViewAll` gives read access across laboratory sections. `Sections.ConfigureAll` extends section scope for configuration. Write access to GxP laboratory records follows section membership.

#### When Changes Take Effect
- **Permission changes**: changing a role's grants invalidates access tokens issued with the previous grants. Users receive the new permissions when a new access token is issued.
- **Base role type, disabled account, locked account, password change**: these are checked on every request, so an old session stops working at the next action.
- **Own account**: users cannot change their own role, disable their own account, or delete their own account.

---

### 4.2 Default System Roles

#### System Administrator
- **Base type**: System Administrator.
- **Default permissions**: 33.
- **Typical responsibilities**: manage users, laboratory assignments, roles, system settings, integrations and Document Control configuration. Review audit and error logs and manage laboratory master data and workflow profiles alongside the Section Head.
- **Limits**: the default grants omit GxP test execution, sample review and release approval. The same record-level segregation rules apply to this base type. It cannot change a media product code or void a Document Master.

#### Section Head
- **Base type**: Section Head.
- **Default permissions**: 89.
- **Typical responsibilities**: assign analysts, supervise testing, review and approve samples, release media and cryovial batches, manage OOS investigations and laboratory configuration, and act as a Document Controller.
- **Only the Section Head base type can**: change a media product code under electronic signature, void a Document Master, and override the proposed revision number of a document.
- **Limits**: the default grants omit user and role management, Document Control configuration, and Error Monitoring. A Section Head cannot approve a sample they reviewed or tested.

#### Reviewer
- **Base type**: Reviewer.
- **Default permissions**: 30.
- **Typical responsibilities**: perform technical reviews, return count and physicochemical tests to analysts, release prepared solutions, and act as an assigned reviewer or approver in Document Control.
- **Limits**: the default grants omit sample release decisions, media lot release and cryovial batch approval. A Reviewer cannot review a test or sample they performed or prepared.

#### Analyst
- **Base type**: Analyst.
- **Default permissions**: 31.
- **Typical responsibilities**: receive and prepare samples for assigned sections, enter test results, operate HPLC, GC and ICP workstations, prepare solutions, qualify working standards, and update materials and equipment inventory.
- **Limits**: the default grants omit review and release. In the testing workspaces, an analyst sees the tests assigned to them by default. An Analyst cannot review or approve their own work.

#### QC Manager
- **Base type**: QC Manager.
- **Default permissions**: 18.
- **Typical responsibilities**: give final approval to not-applicable test requests, sign or withdraw analyst qualifications, sign laboratory conclusions and reports on quality events, and build and share reports.

#### Quality Assurance
- **Base type**: Quality Assurance (`Qa`, shown as **QA**).
- **Default permissions**: 34.
- **Typical responsibilities**: read records across sections, sign audit trail and user access reviews, perform assigned Document Control reviews and approvals, make quality-event and ERP correction decisions, and approve retained sample disposal authorizations.

#### R&D Manager
- **Base type**: R&D Manager.
- **Default permissions**: 9.
- **Typical responsibilities**: view stability studies across sections, approve stability protocols, amendments and reports, and maintain storage conditions.

There is no separate built-in Reception role. Product, Raw Material and Packaging Material sample receipt requires *Own-Lab Sample Receiving*. *Global Sample Receiving* extends receipt on the main Receiving page to any laboratory. Environmental Monitoring, Water and After Cleaning receipt also requires *Own-Lab Sample Receiving* (see §23–§25).

> **Note for reviewers:** Which roles the laboratory assigns to its reception staff has not been confirmed. (GAP-050)

---

### 4.3 Permission Catalogue

Of the 113 permissions, 110 are **Enforced**. The other three are **Legacy-only**. They remain in the seed for existing grants, are hidden from the Roles screen, and are not checked by any endpoint or service. Default counts include these seeded grants.

Default roles in the table: SA = System Administrator, SH = Section Head, REV = Reviewer, ANA = Analyst, QC = QC Manager, QA = Quality Assurance, RD = R&D Manager. A permission can be required alongside laboratory scope, document assignments, or other permissions.

| # | Permission code | Plain-language name | Default roles | Status | What it allows |
|---|---|---|:---:|:---:|---|
| 1 | `Users.Manage` | User Account Management | SA | Enforced | Create and edit users, manage laboratory assignments, lock or unlock accounts, reset passwords and manage account sessions and MFA. |
| 2 | `Roles.Manage` | Role & Permission Management | SA | Enforced | Create custom roles, rename roles, change permissions of other roles, and delete unassigned custom roles, subject to the rules in §4.4. |
| 3 | `Audit.View` | Audit Trail Viewing | SA, SH, QA | Enforced | View audit events, change differences, record history, traceability and audit trail review records. |
| 4 | `Reporting.Admin` | Administrative Reporting | SA | Enforced | Run the ResultRecord backfill. |
| 5 | `Samples.Review` | Sample Technical Review | SH, REV | Enforced | Record technical review decisions for sample sections, return tests for rework, and review working standard qualifications. |
| 6 | `Samples.Approve` | Sample Release Approval | SH | Enforced | Record release decisions for sample sections, close testing, and approve or reject working standard qualifications at approval. |
| 7 | `Samples.Receive` | Global Sample Receiving | SH | Enforced | Receive item-based samples for any laboratory when you also hold `Samples.ReceiveOwnLab`. Add a laboratory to an existing sample. |
| 8 | `Samples.TrackAll` | Cross-Lab Sample Tracking | SA, SH, QA, RD | Enforced | View the Tracking Board across laboratory sections. |
| 9 | `Signatures.Manage` | Signature Trail Viewing | SA, SH | Enforced | View electronic signature history for a record. |
| 10 | `TestWorkflow.Execute` | Test Workflow Execution | SH, REV, ANA | Enforced | Record test results, execute pathogen session and media evaluation steps, and record isolate and identification workflow data. |
| 11 | `TestWorkflow.BiochemicalDecision` | Biochemical Decision Recording | SH, REV | Enforced | Record a biochemical confirmation decision. The workflow endpoint also requires `TestWorkflow.Execute`. |
| 12 | `Cryovials.Manage` | Cryovial Management | SH, REV, ANA | Enforced | Prepare, thaw and destroy cryovials, view cryovial summaries, and record biological waste destruction. |
| 13 | `Cryovials.Approve` | Cryovial Batch Approval | SH | Enforced | Approve or reject a prepared cryovial batch or change its storage location. These endpoints also require `Cryovials.Manage`. |
| 14 | `Materials.Manage` | Material Stock Management | SH, ANA | Enforced | Receive or update material stock, record consumption, and view and upload material documents. |
| 15 | `Materials.DocumentControl` | Material Document Control | SH | Enforced | Supersede or void material documents. The controller also requires `Materials.Manage`. |
| 16 | `Equipment.Manage` | Equipment Inventory Management | SH, ANA | Enforced | Manage equipment inventory and chromatography columns, and view or upload equipment documents. |
| 17 | `Equipment.DocumentControl` | Equipment Document Control | SH | Enforced | Supersede or void equipment documents. |
| 18 | `Items.Manage` | Items Master Management | SA, SH | Enforced | Create, edit, freeze, unfreeze or delete items and manage their preparation configurations. |
| 19 | `Items.DocumentUpload` | Item Document Upload | SH | Enforced | Upload controlled documents to an item. |
| 20 | `MasterData.Manage` | Master Data Management | SA, SH | Enforced | Manage laboratory configuration, including specifications, test definitions, environmental monitoring, water, after cleaning, equipment configuration, media, organisms and the Master Data Workbook. |
| 21 | `Discussions.View` | Discussions Viewing | SA, SH, REV, ANA, QC, QA, RD | Legacy-only | No endpoint or service checks this code. |
| 22 | `Discussions.Create` | Discussions Creation | SA, SH, REV, ANA | Legacy-only | No endpoint or service checks this code. |
| 23 | `Discussions.EditAny` | Discussions Moderation | SH | Enforced | Moderate discussions by editing or deleting other users’ posts and comments or marking posts important. |
| 24 | `Messages.Use` | Messaging Use | SA, SH, REV, ANA, QA, RD | Legacy-only | No endpoint or service checks this code. |
| 25 | `System.ViewErrorLog` | Error Log Monitoring | SA | Enforced | Access the technical error log, monitoring and database overview endpoints. |
| 26 | `System.ViewSecurityAudit` | Security Audit Viewing | SA, QA | Enforced | View login history and security events through the audit endpoints, which also require `Audit.View`. |
| 27 | `Documents.Register` | Document Master Registration | SH, ANA | Enforced | Register a controlled Document Master. |
| 28 | `Documents.DraftEdit` | Document Draft Editing | SH, ANA | Enforced | Edit a draft’s metadata and files or cancel a draft revision, subject to document ownership, authorship and controller rules. |
| 29 | `Documents.RevisionCreate` | Document Revision Creation | SH, ANA | Enforced | Create a revision when you are the document owner, an assigned author, or the Document Controller. |
| 30 | `Documents.Review` | Document Technical Review | SH, REV, QA | Enforced | Perform technical review when assigned to the revision, subject to the segregation rules in §4.4. |
| 31 | `Documents.Approve` | Document Revision Approval | SH, REV, QA | Enforced | Record an approval decision when designated as the approver, subject to the segregation rules in §4.4. |
| 32 | `Documents.PeriodicReview` | Document Periodic Review | SH, REV, QA | Enforced | Perform a periodic review when assigned to the effective document. |
| 33 | `Documents.TrainingAssign` | Document Training Assignment | SH | Enforced | Assign reading and training and view the full training matrix. |
| 34 | `Documents.TrainingViewMatrix` | Training Matrix Viewing | SA, SH, REV, QA | Enforced | View and export the full training matrix. |
| 35 | `Documents.ConfigManage` | Document Control Configuration | SA | Enforced | Manage Document Control types, departments, sections, numbering and settings. |
| 36 | `Dashboards.LabOverview` | Lab Overview Dashboard | SA, SH, QA, RD | Enforced | View the Section Head dashboard data. |
| 37 | `Dashboards.Review` | Reviewer Dashboard | SA, SH, REV, QA | Enforced | View the Reviewer dashboard data. |
| 38 | `Kpi.View` | KPI Dashboard Viewing | SA, SH, QA, RD | Enforced | View and export laboratory KPIs and access workload and workflow profiles. |
| 39 | `Kpi.ViewTeam` | Team KPI & Workload Viewing | SA, SH, QA | Enforced | See other analysts’ KPI and workload figures when you also hold `Kpi.View`. |
| 40 | `Kpi.ConfigureProfiles` | KPI Profile Configuration | SA, SH | Enforced | Create and sign workflow profile versions and configure workload settings and availability. |
| 41 | `Media.Prepare` | Media Lot Preparation | SH, REV, ANA | Enforced | Prepare media lots, record storage moves and mark lots out of stock. |
| 42 | `Media.Release` | Media Lot Release | SH | Enforced | Sign a decision to release or reject a prepared lot. The media endpoint also requires `Media.Prepare`. |
| 43 | `Oos.Manage` | OOS Tracking Management | SH | Enforced | Manage OOS groups, investigation documents, investigation sign-offs and retest plans. |
| 44 | `TestWorkflow.Supervise` | Test Workflow Supervision | SH | Enforced | Override minimum incubation times and reset pathogen sessions, with `TestWorkflow.Execute` also required by the workflow controllers. |
| 45 | `Samples.ReceiveOwnLab` | Own-Lab Sample Receiving | SH, REV, ANA | Enforced | Receive samples for assigned laboratories. The environmental monitoring, water and after-cleaning receipt and preparation endpoints also check this permission. |
| 46 | `Samples.Correct` | Sample Correction & Voiding | SH, REV | Enforced | Correct or void sample records and change selected tests or the sample customer. |
| 47 | `Samples.AssignAnalyst` | Sample Analyst Assignment | SH | Enforced | Assign analysts to samples and test orders and manage section self-assignment settings. |
| 48 | `Solutions.Prepare` | Solution Preparation | SH, ANA | Enforced | Start, edit, complete, cancel or discard solution preparations and standardize titrants. |
| 49 | `Hplc.Operate` | HPLC/GC/ICP Operation | SH, ANA | Enforced | Start and manage instrument runs, confirm system suitability, enter replicates and submit runs. |
| 50 | `WorkingStandards.Qualify` | Working Standard Qualification | SH, ANA | Enforced | Prepare qualifications, attach documents, assign qualifications to runs and enter or submit qualification replicates. |
| 51 | `Access.Review` | Periodic Access Review | SA, QA | Enforced | List, generate and export periodic access reviews. Findings and signing follow the `Access.Review.Sign` check described below. |
| 52 | `Access.Review.Sign` | Access Review Decision & Signing | QA | Enforced | With `Access.Review`, record findings and sign access reviews. The sign-off check requires this permission when an active, unlocked user on an active role holds it. If nobody meets those conditions, holders of `Access.Review` can record findings and sign. |
| 53 | `Api.Manage` | Public API Management | SA | Enforced | Manage public API service accounts, keys, scopes and webhooks. |
| 54 | `Api.ViewAccessLog` | Public API Access Log Viewing | SA, QA | Enforced | View the public API access log. |
| 55 | `Audit.Review` | Audit Trail Review & Signing | QA | Enforced | Start a review, record or close findings and sign an audit trail review. The endpoints also require `Audit.View`. |
| 56 | `CalendarEvent.Manage` | Calendar Event Management | SH, REV | Enforced | Create, edit or cancel calendar events and manage event attachments. |
| 57 | `Competency.Manage` | Analyst Qualification Management | SH, QC | Enforced | Sign or withdraw analyst qualifications and manage section competency settings. |
| 58 | `Competency.Override` | Test Competency Override | SH | Enforced | Sign a competency override for a test order. |
| 59 | `Competency.View` | Analyst Qualification Viewing | SH, REV, ANA, QC, QA | Enforced | View the competency matrix and personal qualifications, and export the matrix. |
| 60 | `Customers.Manage` | Customer Master Data Management | SA, SH | Enforced | List, create and update customer master records. |
| 61 | `Data.Export` | Data Export | SH, REV, QC | Enforced | Record table CSV export events and export selected results or Builder reports. Builder and saved report export also require `Reports.Build`. |
| 62 | `Documents.Reassign` | Document Responsibility Reassignment | SH | Enforced | Transfer a deactivated user’s document responsibilities to an eligible active member of the same department, subject to department access and assignment rules. |
| 63 | `EmAnalytics.Configure` | Environmental Monitoring Analytics Configuration | SH | Enforced | Configure seasons, trend rules, grades, areas, floor plans and markers. |
| 64 | `EmAnalytics.View` | Environmental Monitoring Analytics Viewing | SH, REV, ANA, QC, QA | Enforced | View environmental monitoring trends, flora and floor plans and export trends and flora. |
| 65 | `EquipmentPlan.Approve` | Equipment Plan Approval | SH | Enforced | Sign an equipment plan revision into force. |
| 66 | `EquipmentPlan.Manage` | Equipment Plan Management | SH | Enforced | Save instrument schedules and generate equipment plan drafts. |
| 67 | `EquipmentWork.Record` | Equipment Work Recording | SH, REV, ANA | Enforced | Record equipment calibrations and add or void maintenance logbook entries. |
| 68 | `Erp.ApproveCorrection` | ERP Correction Approval | QA | Enforced | Approve post-decision corrections on ERP-linked samples, release held messages and close manual correction tasks. |
| 69 | `Erp.Configure` | ERP Integration Configuration | SA | Enforced | Manage integration clients and mappings, and reprocess inbound messages or retry outbound messages. |
| 70 | `Erp.Monitor` | ERP Integration Monitoring | SA, SH, QA | Enforced | View inbound and outbound messages, message payloads and manual correction tasks. |
| 71 | `Identification.Configure` | Identification Configuration | SH | Enforced | Manage identification mappings and confidence thresholds. |
| 72 | `Identification.Confirm` | Identification Decision Confirmation | SH | Enforced | Confirm identification decisions on recorded attempts. |
| 73 | `Instruments.Configure` | Instrument Connectivity Configuration | SA | Enforced | Save and test instrument formats and access the instrument format list. |
| 74 | `Instruments.ManageChecks` | Instrument Check Configuration | SH | Enforced | Manage balance daily check settings, including weights and limits. |
| 75 | `Instruments.Read` | Instrument Data Viewing | SH, REV, ANA, QC, QA | Enforced | View instrument formats, readings, balance check records and pending instrument data. |
| 76 | `Labels.Configure` | Barcode Label Configuration | SH | Enforced | Change label formats, including sizes, layouts and default copy counts. |
| 77 | `Labels.Reprint` | Barcode Label Reprinting | SH | Enforced | Reprint barcode labels with a documented reason, subject to the record’s access rules. |
| 78 | `MaterialCategories.Manage` | Material Category Management | SH | Enforced | Create, change, activate and deactivate material categories. |
| 79 | `Materials.Release` | Material Stock Lot Release | SH | Enforced | Release a received material stock lot for use. |
| 80 | `MonitoringPlan.Approve` | Monitoring Plan Approval | SH | Enforced | Approve monitoring plan revisions, close monitoring deviations and provide the second signature for changes that require it. |
| 81 | `MonitoringPlan.Manage` | Monitoring Plan Management | SH | Enforced | Generate monitoring plan revisions, maintain monitoring settings and calendars, add manual entries, skip occurrences and request window changes. |
| 82 | `MonitoringPlan.View` | Monitoring Plan Viewing | SA, SH, REV, ANA, QC, QA | Enforced | View the annual monitoring plan, its calendar and occurrences, and equipment calendar and history. |
| 83 | `Notifications.Configure` | Notification & Escalation Configuration | SH, QC | Enforced | Set mandatory notification types and configure escalation rules and working hours. |
| 84 | `Oos.Contribute` | OOS Investigation Contribution | SH, ANA | Enforced | Add analyst statements and answer investigation checklists. |
| 85 | `Oos.RequestDeviation` | OOS Deviation Request | QA | Enforced | Request a deviation from an OOS investigation. |
| 86 | `Oos.View` | OOS Investigation Viewing | SH, REV, ANA, QC, QA | Enforced | View OOS investigations, access investigation documents and export investigation PDFs. |
| 87 | `Quality.Approve` | Quality Record Approval | QA | Enforced | Approve quality records, verify completion, check effectiveness, close or cancel records, and decide due-date extensions. |
| 88 | `Quality.Investigate` | Quality Record Investigation | SH | Enforced | Investigate deviations or complaints, write CAPA plans and assess change impacts, subject to the record’s workflow checks. |
| 89 | `Quality.LabConclude` | Quality Laboratory Conclusion | SH, QC | Enforced | Sign laboratory conclusions on deviations and laboratory reports on complaints. |
| 90 | `Quality.Raise` | Quality Record Initiation | SH, REV, ANA, QC, QA | Enforced | Raise deviations, propose change controls, and add links and attachments to quality records when authorized. |
| 91 | `Quality.View` | Quality Record Viewing | SH, REV, ANA, QC, QA | Enforced | View deviations, CAPAs, change controls and complaints within the applicable scope. |
| 92 | `Reports.Build` | Report Building | SA, SH, REV, ANA, QC, QA, RD | Enforced | Discover datasets, preview and save scoped reports, and schedule reports for yourself. Export also requires `Data.Export`. |
| 93 | `Reports.Share` | Report Sharing | SH, QC, QA | Enforced | Share saved reports and schedule them for other recipients. These endpoints also require `Reports.Build`. |
| 94 | `Retention.ApproveDisposal` | Retained Sample Disposal Approval | QA | Enforced | Approve retained sample disposal requests. |
| 95 | `Retention.Manage` | Retained Sample Management | SH | Enforced | Manage retained sample storage locations and retention rules, and correct retained sample records. |
| 96 | `Retention.Move` | Retained Sample Movement | SH, ANA | Enforced | Register samples, put them away, take them out, return them and record withdrawals. |
| 97 | `Retention.View` | Retained Sample Viewing | SH, REV, ANA, QC, QA | Enforced | View retained samples, storage locations and custody records. |
| 98 | `Review.Configure` | Review Settings Configuration | SH | Enforced | Manage a laboratory section’s near-expiry window for review exceptions. |
| 99 | `samples.prepare` | Sample Preparation | SH, REV, ANA | Enforced | Record, confirm or batch-confirm sample preparation. |
| 100 | `Sections.ConfigureAll` | Cross-Section Configuration | SA | Enforced | Extend configuration access to all laboratory sections when the feature uses configuration scope. |
| 101 | `Sections.ViewAll` | Cross-Section Read Access | SA, QA, RD | Enforced | Read records across laboratory sections without section membership, subject to the feature’s other access checks. |
| 102 | `Solutions.Release` | Prepared Solution Release | SH, REV | Enforced | Release a prepared solution for use. |
| 103 | `Stability.Approve` | Stability Approval | RD | Enforced | Approve or return protocols, amendments and reports, discontinue studies and maintain storage conditions. |
| 104 | `Stability.Manage` | Stability Study Management | SH | Enforced | Draft and author protocols and amendments, assign chambers, link time-zero results and prepare stability reports. |
| 105 | `Stability.Pull` | Stability Pull Execution | SH, ANA | Enforced | Place and move stability inventory, execute pulls and record chamber excursions. |
| 106 | `Stability.View` | Stability Study Viewing | SH, REV, ANA, QC, QA, RD | Enforced | View stability protocols, inventory, results, trends and storage conditions within the permitted scope. |
| 107 | `System.ConfigureSettings` | System Settings Configuration | SA | Enforced | Manage operating settings and administrative integrations and access administrative features during maintenance mode. |
| 108 | `System.ManageJobs` | Background Job Management | SA | Enforced | View job status and run history and manually run housekeeping jobs that support manual execution. |
| 109 | `TableViews.Share` | Table View Sharing | SH, QC | Enforced | Share saved table views with laboratory sections you belong to. |
| 110 | `tests.not-applicable.final-approve` | Not-Applicable Test Final Approval | QC | Enforced | Give final approval to a Section Head-approved not-applicable test request as a different signer. |
| 111 | `tests.not-applicable.manage` | Not-Applicable Test Management | SH | Enforced | Create, give the first approval to, or withdraw a not-applicable test request. |
| 112 | `tests.outsource` | Test Outsourcing | SH | Enforced | Outsource a test to an external laboratory. The workflow endpoint also requires `TestWorkflow.Execute`. |
| 113 | `Tests.SelfAssign` | Test Self-Assignment | ANA | Enforced | Take eligible unassigned tests in your own section when self-assignment is enabled and release them while nothing is recorded on them. |

---

### 4.4 Segregation of Duties

#### Role permission changes
The Roles screen rejects a permission set that combines `Users.Manage` or `Roles.Manage` with any code in the system's GxP execution and approval list. The list includes sample receiving, correction, preparation, assignment, review and approval, as well as test execution and supervision, laboratory release and specified document and plan sign-offs. Configuration and master-data permissions sit outside these two lists. As recorded in CONF-040, the System Administrator and Section Head share laboratory configuration and master-data responsibilities. Their exact default grants and section scope are shown in §4.3.

The independence check applies to every QA or R&D Manager base type and to any role holding `Audit.Review`, `Access.Review.Sign`, `Quality.Approve`, `Erp.ApproveCorrection`, `Stability.Approve` or `Retention.ApproveDisposal`. Such a role cannot hold `Users.Manage`, `Roles.Manage` or any code on the GxP execution and approval list, with exceptions for `Documents.Review` and `Documents.Approve`. The check also forbids `Sections.ConfigureAll`, `System.ConfigureSettings`, `MasterData.Manage`, `Items.Manage`, `Documents.ConfigManage`, `Kpi.ConfigureProfiles`, `Signatures.Manage`, `System.ManageJobs` and `Review.Configure`. These checks run before the server signs or saves a permission change. Document assignments and record-level segregation still apply to document review and approval.

#### Work performed on a record
The record checks compare the people who performed, reviewed and approved the work, including users with the System Administrator or Section Head base type. A user is treated as having performed a test if they were the assigned analyst, prepared the sample, or entered or submitted results or observations for it. For environmental monitoring, water, and after-cleaning samples, the user who confirms preparation counts as having performed the tests.

| Action | Rule | Message shown |
|---|---|---|
| Sample technical review | You cannot review a sample section in which you performed or prepared a test. | "You cannot review a sample you tested." |
| Sample release decision | You cannot approve a sample you reviewed. | "You cannot approve a sample you reviewed." |
| Sample release decision | You cannot approve a sample you performed or prepared a test on. | "You cannot approve a sample you tested." |
| Pathogen biochemical decision (no screen; reachable only through the system interface) | You cannot decide on a result you performed. | "A reviewer cannot decide on a result they performed." |
| Media lot release | You cannot release a lot you prepared or evaluated. | "You cannot approve a media lot you prepared or evaluated." |
| Cryovial batch approval | You cannot approve a batch you prepared. | "You cannot approve a cryovial batch you prepared." |
| Working standard sign-off | The analyst who submitted a qualification cannot review or approve it, and the reviewer cannot also approve it. | "The analyst who submitted the qualification cannot review it." / "The analyst who submitted the qualification cannot approve it." / "The reviewer cannot also approve the qualification." |
| Master Data Workbook | The person who loaded a workbook cannot verify it. | "The person who loaded the workbook cannot verify it. Ask a second person." |
| Document Control | The author of a revision cannot review it technically, create reviewer findings, or approve it. A technical reviewer of the revision cannot approve it. | Messages start with "Segregation of Duties Violation:". |

> **Note for reviewers:** No segregation-of-duties check was found between the people who set up, confirm system suitability for, and submit an HPLC or ICP run. Whether this is required by laboratory procedures has not been confirmed. (GAP-026)

---

### 4.5 Role Management Procedures

<!-- WF-ROLES-001 -->
### 4.5.1 Create a Custom Role
#### Purpose
Define a new role with its own set of permissions, based on one of the seven base role types in §4.2.

#### Who can use it
Requires the *Role & Permission Management* permission (by default: System Administrator).

#### Before you start
Decide which base role type listed in §4.2 fits the role. The base type cannot be changed later and it decides the dashboard and the role-type rules described in §4.2 and §4.4.

#### What you see
- **ADMINISTRATION** > **People & Access** > **Roles**: a list with columns **Role**, **Type**, **Status**, and **Users**, a search field "Search by role name...", and the button **Create Role**.
- The Create Role wizard with four steps: **Name**, **Base Type**, **Permissions**, and **Review**.

![SS-041: Roles List](../../Screenshots/ss-041-roles-list.png)

#### How to use it
1. In the sidebar, open **ADMINISTRATION** > **People & Access** > **Roles**.
2. Click **Create Role**.
3. On the **Name** step, enter the **Role Name** (required) and an optional **Description**. Click **Next**.
4. On the **Base Type** step, choose one of the options **System Administrator**, **Section Head**, **Reviewer**, **Analyst**, **QC Manager**, **QA**, or **R&D Manager** (default: Analyst). Click **Next**.
5. On the **Permissions** step, tick the permissions to grant. To start from an existing role, choose it in **Or clone permissions from any existing role:**. Each permission shows an **Enforced** or **Legacy-only** label. Click **Next**.
6. On the **Review** step, check the role details and chosen permissions. Enter the reason, click **Create Role**, and confirm the permission grants with your password.

#### System behavior
The system creates the role and saves the ticked permissions. The new role appears in the Roles list as a **Custom** role with status **Active**.

#### Validation
- A blank name stops the wizard at the first step. The message is: "Role name is required."

#### Errors
- If the role cannot be created, the system shows: "Could not create this role."
- If the permission step fails after the role was created, the role may keep the default permissions of its base type instead of the ticked ones. Open the role and check its permissions.

> **Note for reviewers:** Creating a role is done in two separate saves, so an interruption can leave the base-type defaults in place. (GAP-107)

> **Note for reviewers:** Role permission changes require a reason and electronic signature. The administration continuity check protects the permissions needed to keep the system administrable. (GAP-009)

---

<!-- WF-ROLES-001 -->
### 4.5.2 Edit or Delete a Role
#### Purpose
Change the name, description, or permissions of a role, or delete a custom role.

#### Who can use it
Requires the *Role & Permission Management* permission (by default: System Administrator).

#### What you see
- The role page, with the role name, a **System Role** label for system roles, a **Base Type: ...** label, and the fields **Name** and **Description**.
- A **Permissions** matrix with a tick box for each permission and the labels **Enforced** or **Legacy-only**. Hover over a label to read what it means.
- A list of the users who hold the role, each marked **Active** or **Disabled**.
- The buttons **Save Changes** and, for custom roles only, **Delete Role**.

![SS-042: Role Detail](../../Screenshots/ss-042-role-detail.png)

#### How to use it
1. In the **Roles** list, click the role.
2. Change **Name** or **Description** if needed.
3. In **Permissions**, tick or untick permissions.
4. Enter the reason and click **Save Changes**. Confirm permission changes with your password.

To delete a custom role: click **Delete Role** and confirm the question `Delete role "{name}"? This cannot be undone.`

#### System behavior
The system saves the changes and records in the audit trail which permissions were granted and revoked. Users who hold the role receive the new permissions when a new access token is issued. Changing the permissions does not change the role's base type.

#### Validation
- "Role name is required."

#### Errors
- System roles cannot be deleted. The **Delete Role** button is not shown for them, and the system would answer "System roles cannot be deleted."
- A role that is assigned to users cannot be deleted: "Role '{name}' is currently assigned to {n} user(s) and cannot be deleted."

#### What happens next
Assign the role to users on the Users screen (see Section 39).

<!-- Review log (Sonnet): 24 corrections; invented items removed: role ids (ROLE-...), screen addresses, "server middleware / token claim / database" wording, "audit code ROLE_PERMISSIONS_UPDATED", unsupported "invalid code" validation as normal user path, misplaced role-change audit note (GAP-112 belongs to user role change, Section 39), "Clicking delete on a system role is prevented" (button is hidden); callouts added: GAP-015 (live grants), GAP-026, GAP-050, GAP-107, GAP-009 retained -->
<!-- Phase 13 (agy): applied F-A01, F-A03, F-A10, R-NEW-02 -->
<!-- Phase 13 review (Sonnet): checked against RECONCILIATION section 2 and frontend strings; no invented items -->

<!-- Phase 13 review (Sonnet): F-B08 section 4 part applied (4.2 Reviewer, 4.3 row 5). -->
