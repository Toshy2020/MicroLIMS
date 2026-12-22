## 7. Navigation

### 7.1 Sidebar Menu
The sidebar has nine groups. Some groups hold folders, and a folder holds pages. You only see the items you are allowed to use. What you see depends on your permissions, your laboratory assignment, and (for the Physicochemical Laboratory) your assigned area. Permission names are explained in Section 4.

Click a folder to open or close it. A folder with one visible page is not shown. The sidebar shows that page directly.

| Group | Folder | Menu item | What you need to see it |
|---|---|---|---|
| **HOME** | | My Work | Any signed-in user |
| | | Dashboard | Any signed-in user |
| | | Notifications | Any signed-in user |
| **SAMPLES** | | Receive Sample | *Global Sample Receiving* or *Own-Lab Sample Receiving* |
| | | Tracking Board | *Cross-Lab Sample Tracking* |
| | Retention | Retained samples, Storage locations, Disposal | *Retained Sample Viewing* |
| | Stability | Stability studies, Storage conditions | *Stability Study Viewing* |
| | Stability | Stability dashboard | *Stability Study Viewing* and *Stability Approval* |
| **LABORATORY** | | Microbiology Laboratory | Assignment to the Microbiology Laboratory |
| | | Physicochemical Laboratory | Assignment to the Physicochemical Laboratory |
| | Workspaces | Microbiology Workspace | Assignment to the Microbiology Laboratory |
| | Workspaces | FP Workspace | Assignment to the Physicochemical Laboratory and area **FP** (or no area restriction) |
| | Workspaces | RM & PM Workspace | Assignment to the Physicochemical Laboratory and area **RM & PM** (or no area restriction) |
| | Instrument Runs | HPLC Workspace, GC Workspace, ICP Workspace | Assignment to the Physicochemical Laboratory |
| | Preparation | Media Preparation & Evaluation | Assignment to the Microbiology Laboratory and *Media Lot Preparation* |
| | Preparation | Media Evaluation | Assignment to the Microbiology Laboratory and *Test Workflow Execution* |
| | Preparation | Solution Preparation | Assignment to either laboratory and *Solution Preparation* |
| | Preparation | Working Standards | Assignment to the Physicochemical Laboratory |
| | Preparation | Reference Cryovials, Biological Waste Destruction | Assignment to the Microbiology Laboratory and *Cryovial Management* |
| | Identification | Open identifications | *Test Workflow Execution* |
| | Identification | Identification queues | *Identification Configuration* or *Identification Decision Confirmation* |
| | | EM Analytics | *Environmental Monitoring Analytics Viewing* |
| **REVIEW & QUALITY** | | OOS Tracking, OOS Trends | *OOS Investigation Viewing* |
| | | Quality Events, Quality Trends | *Quality Record Viewing* |
| | | Audit Trail Reviews | *Audit Trail Viewing* |
| | | Monitoring Plan | *Monitoring Plan Viewing* |
| | | Qualification Matrix, My Qualifications | *Analyst Qualification Viewing* |
| **DOCUMENTS** | | Document Control Dashboard, Document Library, My Reading List, Training Matrix, Compliance Dashboard | Any signed-in user |
| | | Needs Reassignment | *Document Control Configuration* or *Document Responsibility Reassignment* |
| | | Document Audit Trail | Base role type Reviewer or Section Head, or *Audit Trail Viewing* |
| **INVENTORY** | | Materials Stock | Assignment to a laboratory and *Material Stock Management* |
| | | Equipment Inventory | Assignment to a laboratory and *Equipment Inventory Management* |
| **REPORTS & ANALYTICS** | | Reports | Any signed-in user (the KPI / Performance tab needs *KPI Dashboard Viewing*) |
| | | ERP Messages | *ERP Integration Monitoring* |
| **LABORATORY CONFIGURATION** | Master Data | Items | *Items Master Management* |
| | Master Data | Test Master | Assignment to the Microbiology Laboratory and *Master Data Management* |
| | Master Data | FP Test Master, RM & PM Test Master | Assignment to the Physicochemical Laboratory and *Master Data Management* |
| | Master Data | Organisms, Master Testing Materials, Master Data Workbook | *Master Data Management* |
| | Methods | HPLC Methods, Equation Types | Assignment to the Physicochemical Laboratory and *Master Data Management* |
| | Methods | Solutions | Assignment to either laboratory and *Master Data Management* |
| | Laboratory Setup | Equipment, Environmental Monitoring | Assignment to the Microbiology Laboratory and *Master Data Management* |
| | Laboratory Setup | Physicochemical Instruments, Chromatography Columns | Assignment to the Physicochemical Laboratory and *Master Data Management* |
| | Laboratory Setup | Label Formats | Assignment to either laboratory and *Barcode Label Configuration* |
| | Laboratory Setup | Receiving Configuration, Water, After Cleaning | *Master Data Management* |
| | Rules | Working Hours, Escalation Rules | *Notification & Escalation Configuration* |
| | Rules | OOS Templates | *OOS Tracking Management* |
| | Rules | Quality Configuration | *Quality Record Approval* or *Quality Record Investigation* |
| | Rules | Retention rules | *Retained Sample Management* |
| **ADMINISTRATION** | People & Access | Users | *User Account Management* |
| | People & Access | Roles | *Role & Permission Management* |
| | People & Access | Access Review | *Periodic Access Review* |
| | People & Access | Company sign-in | *User Account Management* |
| | System | Settings | *System Settings Configuration* |
| | System | Organization, Document Control Configuration | *Document Control Configuration* |
| | System | Jobs | *Background Job Management* |
| | System | Error Log, Database overview | *Error Log Monitoring* |
| | Integrations | Integrations settings | *System Settings Configuration* |
| | Integrations | Service Accounts, Webhooks | *Public API Management* |
| | Integrations | API Access Log | *Public API Access Log Viewing* |
| | Integrations | ERP Mappings | *ERP Integration Configuration* |
| | | Customers | *Customer Master Data Management* |
| | | System Audit Trail | *Audit Trail Viewing* |

The names on screen are the names in this table. Two audit pages exist: **System Audit Trail** (in **ADMINISTRATION**) searches the audit trail of every record, and **Document Audit Trail** (in **DOCUMENTS**) shows the audit trail of controlled documents. **Document Control Dashboard** and **Document Control Configuration** are the old Dashboard and Configuration pages of Document Control. **Microbiology Workspace** is the old Workspace page of the Microbiology Laboratory.

![SS-071: Main Navigation Sidebar](../../Screenshots/ss-071-sidebar-navigation.png)

> **Note for reviewers:** Whether the Training Matrix and Compliance Dashboard pages should be restricted is not established; they are offered to every signed-in user in the menu. (GAP-025)

> **Note for reviewers:** The screenshot SS-071 still shows the menu from before the nine groups. It has to be retaken.

> **Note for reviewers:** The stand-alone Specifications page has no menu link. If you open its old address, MicroLIMS sends you to **Items**. Media evaluations are reached from **Media Evaluation** and from the media lot screen. (GAP-034)

> **Note for reviewers:** The built menu has no entry for ICP Methods. See the note in Section 27.

#### Group pages
Each group has its own page of cards, one card for each page in the group that you may open. A folder inside the group appears as a heading above its cards. To open it, click the group name in the breadcrumb above a page. The breadcrumb shows the group as a link when the group has more than one page. The address is `/groups/` followed by the group name, for example `/groups/review-quality`.

The page of **DOCUMENTS** and the page of **LABORATORY CONFIGURATION** also have a heading **Overview pages**. It links to the overview pages for **Document Control**, **Microbiology Configuration** and **Physicochemical Configuration**. These overview pages are not in the sidebar.

In **LABORATORY**, **Microbiology Laboratory** and **Physicochemical Laboratory** open the laboratory's own page of cards.

#### Choosing a laboratory
**Materials Stock**, **Equipment Inventory**, **Solution Preparation** and **Solutions** are one menu item each. They serve both laboratories.
- If you belong to one laboratory, the page shows that laboratory.
- If you belong to two or more laboratories, **Materials Stock** and **Equipment Inventory** show a field **Laboratory**. Choose **All assigned laboratories** or one laboratory. Users who may read every section see **All laboratories** instead. **Materials Stock** shows a **Laboratory** column when you have not chosen one laboratory.
- If a page has unsaved entries, MicroLIMS asks you to confirm before it changes the laboratory.

#### Favourites
Use the star in the page heading to add a page to **Favourites** in the sidebar. **Manage** opens the list, where you can reorder or remove favourites. You can keep up to 15.
- For **Materials Stock**, **Equipment Inventory**, **Solution Preparation** and **Solutions**, a favourite remembers the laboratory you had chosen. It shows the laboratory code after the name, for example **Materials Stock (MICRO)**. A favourite without a laboratory opens the page for all your laboratories.
- A favourite saved before the nine groups still works. It opens the same page.
- If you no longer belong to the laboratory of a favourite, it shows as no longer available. Users who may read every section can still open it.

#### The narrow sidebar
**Collapse sidebar** (at the foot of the sidebar) narrows it to a slim rail of icons. **Expand sidebar** widens it again.
- In the rail, a folder shows its pages in a panel next to the rail. Hover over the icon or click it to open the panel. With the keyboard, move to the icon and press the right arrow key. In a right-to-left language, press the left arrow key.
- Press Escape to close the panel.
- Group headings are not shown in the rail. Hover over an icon to see its name.

---

### 7.2 What Decides What You See
- The system hides every menu item whose permission you lack, and hides a group when none of its items is left.
- **Laboratory assignment**: Microbiology items need assignment to the Microbiology Laboratory, and Physicochemical items need assignment to the Physicochemical Laboratory. Users assigned to area **FP** see the **FP Workspace**, users assigned to area **RM & PM** see the **RM & PM Workspace**, and users with no area restriction see both.
- **System Administrators** are treated as assigned to both laboratories and both areas, so they see every group they have a permission for.
- **Hidden items are also protected**: if you open the address of a page you may not use, for example from a bookmark, the system takes you to your dashboard without showing a message. The system also checks your permission each time you save or open data.
- Some pages, for example Messages, Discussions, and the Document Control Dashboard, have no permission check when you open them. The data they show is still checked by the system.

---

### 7.3 Pages Without a Menu Item
Some pages are reached from other places:
- **My Profile**, **Change Password**, **Messages**, and **Discussions**: from the account menu in the header.
- **Group pages and overview pages**: from the group name in the breadcrumb, and from the cards on the group page (see Section 7.1 and Section 6).
- **Sample report and Certificate of Analysis**: from the sample summary dialog.
- **Media lot report and cryovial report**: from links in the media and cryovial lists.
- **Create Role and role pages**: from the Roles screen.
- **Solution preparation pages**: from the Solution Preparation list.
- **Document pages**: from the Document Library and the Document Control Dashboard.

---

### 7.4 Older Links
Old bookmarks still work:
- The home address opens your dashboard.
- The old combined receiving-and-testing page opens the first laboratory workspace available to you (Microbiology first, then the Physicochemical areas).
- The old Cause of Testing page opens **Receiving Configuration**.
- The old approved media and approved cryovial links open the media and cryovial screens on their **approved** tab.
- Older "group" page links open the page of the group that now holds that content. For example, the old Receiving group opens **SAMPLES**, the old Laboratories group opens **LABORATORY**, and the old Quality & Compliance group opens **REVIEW & QUALITY**.
- Old bookmarks and favourites for **Materials Stock**, **Equipment Inventory**, **Solution Preparation** and **Solutions** of one laboratory still open that laboratory.
- The pages of **Retention** and **Stability** are now in **SAMPLES**. **Retention rules** is in **LABORATORY CONFIGURATION** > **Rules**.

<!-- Review log (Sonnet): 12 corrections; invented items removed: route/path column, laboratory codes (MICRO/FP), permission codes outside Section 4, "token claims" wording; callouts added: GAP-025, GAP-034 -->
