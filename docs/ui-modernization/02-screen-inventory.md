# 02 — Existing screen inventory

**Audit date:** 2026-12-09 · **Code baseline:** `origin/main` `030ffa7a` · Paths relative to `frontend/src/`.

Counts come from `grep`/`wc` over non-test `.tsx` files. Two independent counts were made by different searches; where they differ (e.g. raw `<Table>`: 113 vs 146 files, depending on whether `TableHead`/`TableBody`-only files are counted), the range is given. Primary roles are inferred from routes and permissions; the per-role runtime view is in the screenshot set (`screenshots/`).

**Totals:** ~112 distinct routed pages (116 lazy imports, 189 non-redirect routes, 12+ redirects; the 22 HPLC/GC routes share 3 components) · 5 role dashboards behind `/dashboard` · 3 workspace views (table / card / kanban) · ~8 wizards · ~130 dialog files + 7 drawers · 37 tab strips with ~146 tabs (8 strips inside dialogs) · at least 20 dialogs that open another dialog.

Abbreviations — shared primitives used (number of files): LP LabPage · PH PageHeader · ST SectionTitle · RT RegisterTable · PT PrintableTable · SB StatusBadge · ES EmptyState · TS TableSkeleton · LE LoadErrorAlert · CD ConfirmationDialog · SD SignatureDialog · FD FloatingDialog · FB FilterBar · FmD FormDialog.

## 1. Inventory by module

| Module | Screens (tabs) | Key dialogs | Primary role | Workflow | .tsx / lines | Shared used | Ad-hoc patterns |
|---|---|---|---|---|---|---|---|
| **receiving** | ReceivingPage (register, expected), TrackingBoard | NewSample, MultiSampleEntryGrid (1,378 lines), EditSampleDetails, AssignAnalyst, BulkAssign, ChangeCustomer, VoidSample, SelectRetestTests, SampleDocuments | Receiver, Section Head | Register, assign, void, track samples | 20 / 7,729 | PH2 RT2 SB1 TS1 CD2 SD4 FD9 | 25 inline `style`, 41 fixed px widths |
| **receivingTesting** | Lab workspace (table / card / kanban) via `LabWorkspaceRoute` for MICRO, FP, RM&PM | reuses receiving + testing dialogs | Analyst, Reviewer | Pick sample → run tests → submit/review | 2 / 1,762 | PH1 RT1 TS1 CD1 FD1 | raw compact table (`ReceivingTestingWorkspacePage.tsx:1067-1094`) with own empty row |
| **testingWorkspace** | SampleReport, SampleCoa (print pages); otherwise panels | TestWorkflowDialog (1,553), SampleSummaryDialog (996), pathogen session dialogs, location/water/pathogen grid dialogs, CloseTesting | Analyst, Reviewer | Result entry per test type (count, qualitative, pathogen steps, dissolution, UV, titration, weight variation, gravimetric…), sign, review | 65 / 27,267 | ST1 RT3 SB16 TS3 CD4 SD11 FD8 | 27 hex (print), 85 inline `style`, 55 raw error Alerts, 60 Paper, 17 raw tables; modal stacks |
| **testPreparation** | — | PreparationDialog | Analyst | Pre-test preparation inside workspace | 9 / 1,388 | SD3 FD1 | clean |
| **myWork** | MyWorkPage (`/` redirects here) | — | All | Task inbox by urgency | 4 / 770 | LP1 ES1 CD1 KpiStrip1 | clean |
| **dashboard** | DashboardPage → Analyst / Reviewer / Section Head / Admin / QA variant (`DashboardPage.tsx:46-56`); lab tabs | — | All | Role overview | 15 / 2,782 | LP1 PH4 ST3 ES1 | 21 Paper, own tiles |
| **hplcWorkspace** | Overview (4 filter tabs), InstrumentWorkspace (5 tabs; serves 11 HPLC + 11 GC routes), StartHplcRunWizard, SampleEntry, QualificationEntry | SendForReview, SupersedeEvidence, wizard steps | Analyst, Reviewer | Run start → SST → sample entry → evidence → review | 35 / 8,903 | LP1 PH1 RT4 SB15 ES1 LE1 SD2 | 16 raw-table files, own run header (`h5`) |
| **icpWorkspace** | Overview (4 tabs), IcpRunWorkspace (4 tabs), SampleEntry | StartIcpRun, EligibleSample, SendForReview, SupersedeEvidence | Analyst, Reviewer | Same flow as HPLC | 22 / 4,279 | LP1 RT1 SB6 ES1 SD3 | copy of HPLC patterns, 7 raw tables |
| **workingStandards** | WorkingStandardsPage (lots, qualifications) | NewQualification, SignOff, detail drawer | Analyst, QA | Working-standard qualification | 12 / 1,994 | LP1 SB3 FD2 KpiStrip1 | Card + Paper mix |
| **solutionPreparation** | List, Wizard (3 steps), Record | ReleasePreparation, TitrantStandardization | Analyst, Reviewer | Prepare and release solutions | 18 / 4,322 | LP1 PH2 RT1 SB1 SD3 FD2 FB1 | 18 spinners, own `h5` card |
| **identification** | OpenIdentifications, SectionHeadQueues | IdentificationDialog, ChoiceDialog | Micro analyst, Section Head | Isolate identification | 10 / 881 | LP2 ST1 RT4 CD2 SD1 FD3 FmD4 | **clean — reference example** |
| **emAnalytics** | EmAnalyticsPage (floor plans, trends, flora, rules & seasons, grades) | GradeMappingDialog | Micro Section Head, QA | EM trending, adverse-trend rules | 10 / 3,562 | LP1 ES5 CD3 | 7 raw tables, 6 raw Dialogs, own marker badge |
| **monitoringPlan** | MonitoringPlanPage (calendar, coverage, spacing, deviations, plan, settings) | AddEvent, Event, ManualEntry, Occurrence | Micro Section Head, QA | EM sampling calendar | 17 / 3,873 | PH1 SD4 FD3 | own StatusPill / OccurrenceStatusChip |
| **inventory** | MaterialsPage, MaterialRecordPage (`/inventory/materials/:materialId`, replaces the lot details dialog, W5-3.7a; redesigned: status strip, grouped facts, one problem box, release with no preselected decision), EquipmentInventoryPage (register and Find an item tabs), EquipmentRecordPage (`/inventory/equipment/:equipmentId`, replaces the details dialog and the Active Equipment tab, W5-3.7b; tabs overview, calibration, in use, logbook, history; signed status change) | 12 dialogs + MaterialWizard; equipment: RecordCalibration, AddLogEntry, ChangeStatus, Plan, Register/Edit, UploadDocument (opened from the instrument page) | Store, equipment owner, QA | Receive/release materials; calibration, logbook | 34 / 8,644 | LP2 PH2 ST2 RT5 PT4 SB6 TS1 LE2 SD4 FD13 FB2 | The 3-level equipment nesting (tab → dialog with tabs → dialog) is gone (W5-3.7b); line and dialog counts are from the original audit |
| **laboratoryConfiguration** | ~27 pages: Items (6-tab ItemWorkspace), Media (lot workspace 4 tabs), Master Testing Materials (5 tabs), Organisms, Equipment, Cryovials, Test Master (×3), HPLC Methods, Solution Master, Water, EM, After Cleaning, Escalation, Working Hours, Label Formats, OOS Templates, Specifications, Workbook… | 26 dialog files, 5 wizards | Section Head, master-data owner | Master data and test definitions | 150 / 40,157 | LP14 PH10 ST8 RT16 SB14 LE8 CD15 SD9 FD27 FB11 FmD8 | 60 raw error Alerts, 102 fixed px widths, 45 rgba, only `window.confirm` in the app (`SupplierAttributesSection.tsx:138`) |
| **documentControl** | Dashboard, Library, My Reading List, Training Matrix, Compliance Dashboard, Audit, Configuration (4 tabs), Reassignments, DocumentDetail (4 tabs, 1,482 lines) | 16 dialogs, TechnicalReviewDrawer, ApprovalWorkspace (3 tabs), PeriodicReviewWorkspace (3 tabs) | Owner, reviewer, approver, QA, every trainee | Draft → review → approve → effective → read & understand → periodic review | 30 / 12,146 | PH8 RT1 SB7 CD2 SD2 | **most divergent**: 11 raw-table files, 23 raw Dialogs, 32 `palette.mode` ternaries, own h3/h4 KPI figures, 70 spinners |
| **oosTracking** | OosTracking (5 tabs), Trends, Investigation, Templates (2 tabs) | inline sections | QA, Section Head | OOS phase 1 → retest → phase 2 → conclusion | 14 / 5,469 | PH4 ST7 RT1 SB7 SD3 FD1 | 16 Paper, 20 raw error Alerts |
| **quality** | QualityRegister (5 type tabs), Trends, Record (stepper), Config (4 tabs) | CreateCapa, ProposeChangeControl, ReceiveComplaint, Extension | QA, investigator, approver | Deviation, CAPA, change control, complaint | 43 / 6,663 | PH4 ST2 RT1 SB2 ES1 CD1 SD3 FD1 FmD6 | mostly clean |
| **auditReview** | AuditTrailReviews, Detail | Finding, StartReview | QA | Periodic audit-trail review, signed | 4 / 1,284 | LP2 ST1 RT2 SB2 ES1 TS1 LE2 SD1 FmD3 | **clean** |
| **auditSearch** | AuditSearchPage (audit, security events, login history) | AuditEventDrawer | Admin, QA | Search audit events | 8 / 1,649 | PH1 ST1 TS1 | default tabs, mode ternary |
| **stability** | Studies, Protocol, ProtocolEditor, Conditions, Report, Dashboard | Amendment, Excursion, Placement, Pull | R&D Manager, QA | Protocols and pulls | 18 / 1,654 | LP5 ST5 RT6 ES4 CD1 SD4 | **clean** |
| **retention** | RetainedSamples, Locations, Disposal, Rules | Register, ScanMove, Withdraw, CorrectEvent | Store keeper, QA | Custody and disposal | 11 / 3,572 | LP4 ST2 RT4 CD2 SD1 FmD5 | **clean** |
| **competency** | QualificationMatrix, MyQualifications | Qualify, Override, Withdraw | Section Head, QA, Analyst | Analyst qualification per test | 6 / 1,471 | LP2 ST2 SB3 ES2 SD4 | Paper + Card mix |
| **reports** (+ `pages/Reports.tsx`) | 6 tabs: overview, record search, media GPT, reference strains, control charts, performance | Compare (2 tabs), RecordDetail, ApplyLimits, ReportBuilderDrawer | QA, Section Head | Record search, SPC, KPIs | 22 / 5,648 | RT3 SB2 LE3 CD1 SD1 FD5 | 31 Paper, 10 raw tables, hex in charts |
| **kpi** | (no route — inside Reports and dashboards) | AddProfileVersion, WorkflowProfiles, 3 drawers | Section Head, QA | Workload KPIs | 11 / 1,513 | SD1 FD2 | own KpiTile, 8 raw tables |
| **notifications** | NotificationsPage (all, unread, read, done) | — | All | Inbox | 3 / 942 | LP1 ST1 RT1 ES1 FB1 | — |
| **messages** / **discussions** | Messages; Discussions feed + detail | NewConversation; New/Edit/History discussion | All | Chat, forum | 4 / 912 · 7 / 1,697 | PH1 · PH1 LE1 CD2 | fixed viewport height; raw Dialogs; own widths |
| **help** | HelpPage, HelpPanel, Tour | About, What's New | All | Guide | 9 / 1,302 | — | own `h4` title |
| **erp** | ErpMessages (inbox/outbox), ErpMapping | QaApproval | Admin, QA | ERP monitoring, correction approval | 6 / 681 | PH2 RT5 SB3 FD5 | clean |
| **publicApi** / **customers** | ServiceAccounts, Webhooks, AccessLog; Customers | Keys, ActionDialog | Admin | API keys, webhooks, customers | 6 / 609 · 1 / 62 | LP3 ST1 ES1 FD2 · LP1 | **private mini-kit** `publicApi/AdminControls.tsx` (own table, dialog, status) |
| **admin** | AdminLayout tab shell (Users, Company sign-in, Roles, Organization, Audit, Error Log, Settings, Integrations, Jobs, Access Review, Overview) | ImportDirectoryLinks, TestAction | System Admin | Org, SSO, jobs, access recertification | 13 / 2,651 | PH7 ST1 ES1 TS1 SD4 FD6 | 18 raw tables, 0 RegisterTable, 0 StatusBadge |
| **users** / **roles** | UsersPage (2 tabs, inline create form); Roles, CreateRole, RoleDetail | UserSections, Sessions, HardwareToken, ResetMfa, RelinkDirectory | System Admin | User lifecycle, RBAC | 7 / 2,161 · 4 / 866 | PH1 ST1 ES1 LE1 CD1 SD1 FD3 · PH3 ST1 SB1 LE3 SD2 FD1 | create form inline above table; toolbar in Paper |
| **errorMonitoring** | ErrorMonitoringPage | — | System Admin | Error log | 4 / 517 | PH1 TS1 | raw table |
| **navigation** / **authentication** | (Favourites, Recents; MFA, recovery codes, password policy components) | ManageFavourites | All | — | 6 / 493 · 5 / 988 | CD1 · ST1 ES1 CD1 FD1 | rgba; hex in RecoveryCodesPanel |
| **pages/** | Login, SsoComplete, MfaEnrolment, AdminPasswordRecovery, ChangePassword, SetSigningPassword, Profile, Section, NotFound | — | All | Auth and account | 11 / 1,774 | PH6 ST1 ES1 | own `h5` on auth pages; hard-coded English in `Section.tsx:49,54` |

## 2. Size hot-spots (files that a redesign will touch hardest)

| Lines | File |
|---|---|
| 1,622–1,762 | `modules/receivingTesting/ReceivingTestingWorkspacePage.tsx` |
| 1,553 | `modules/testingWorkspace/TestWorkflowDialog.tsx` |
| 1,482 | `modules/documentControl/pages/DocumentDetailPage.tsx` |
| 1,426 | `modules/laboratoryConfiguration/masterDataSimple/EquipmentPage.tsx` |
| 1,378 | `modules/receiving/dialogs/MultiSampleEntryGrid.tsx` |
| 1,332 | `modules/laboratoryConfiguration/items/components/ItemSpecificationsSection.tsx` |
| 1,168 | `modules/testingWorkspace/pathogenSession/PrimaryObservationMatrixPanel.tsx` |
| 1,161 | `modules/laboratoryConfiguration/masterDataSimple/MaterialMasterPage.tsx` |
| 1,119 | `modules/receiving/components/SampleRegisterTable.tsx` |
| 1,116 | `modules/laboratoryConfiguration/masterDataSimple/testMaster/WorkflowStepsSection.tsx` |

32 non-test `.tsx` files exceed 800 lines (~90k lines in 799 non-test `.tsx` files overall).

## 3. Reference-quality modules

`identification`, `stability`, `retention`, `auditReview`, `erp` and `myWork` already follow the shared kit (LabPage/PageHeader → RegisterTable → StatusBadge → EmptyState/LoadErrorAlert → FormDialog/SignatureDialog). They are the template for migrating the others.

## 4. Most divergent modules (migration order candidates)

1. `documentControl` — own heading scale, raw tables and dialogs, mode ternaries.
2. `laboratoryConfiguration` — size (40k lines) and fixed widths; nested tabs-in-dialogs.
3. `testingWorkspace` / `receivingTesting` — highest GMP weight; long modal stacks; **migrate last, behind the strongest tests** (see `04-gmp-workflow-protection-matrix.md`).
4. `admin` / `publicApi` — private mini-kit, no RegisterTable.
5. `hplcWorkspace` / `icpWorkspace` — duplicated architecture.
