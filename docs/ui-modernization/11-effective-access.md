# 11 — Effective access characterization (routes vs. menu)

**Batch:** W5-0.1 · **Date:** 2026-12-16 · **Base:** `main` `65fd2ce3`
**Sources:** `frontend/src/routes/AppRoutes.tsx`, `frontend/src/routes/menuConfig.ts`, `frontend/src/routes/PermissionRoute.tsx`, `frontend/src/routes/legacyAdminRedirects.tsx`, `frontend/src/layouts/MainLayout.tsx`, `frontend/src/modules/receivingTesting/LabWorkspaceRoute.tsx`, `frontend/src/pages/MfaEnrolment.tsx`, `frontend/src/pages/Login.tsx`.

This document records today's effective access rules for every route declared in `AppRoutes.tsx` (166 entries, including `retentionRoutes()`, nested `/admin/*` relative routes and index route, `LEGACY_ADMIN_REDIRECTS`, and `*`) alongside its sidebar predicate in `menuConfig.ts`. It pins current behaviour without modifying any production code.

## Summary counts

| Metric | Count | Notes |
|---|---|---|
| Total routes in table | 167 | Matches `AppRoutes.tsx` two ways (`effectiveAccess.characterisation.test.tsx`) |
| `same` | 65 | Route guard and menu predicate match (includes `/stability/dashboard`, `/notifications`, `/laboratory-configuration/media-evaluation`, `/laboratory-configuration/organisms`, `/oos-tracking/trends`, `/quality/trends`, `/erp/mappings`, `/admin/company-sign-in`, `/admin/integrations`, `/admin/overview` after W5-1.5) |
| `no menu entry` | 81 | Public, print, detail/sub-routes, redirects, `*` |
| `menu stricter` | 17 | All 17 are **NEW FINDING** (route checks `PermissionRoute(...)`, menu adds `lab=MICRO` or `lab=FP` or `lab in {MICRO, FP}`) |
| `menu looser` | 0 | Resolved in W5-1.5 (`/stability/dashboard` now uses `allPermissions: [Stability.View, Stability.Approve]`) |
| `route unguarded` | 4 | 4 **NEW FINDING** (`/hplc-workspace`, `/gc-workspace`, `/icp-workspace`, `/working-standards` — intentionally auth-only because server filters reads by readable section) |

---

## Effective-access table

| Route path | Kind | Effective route guard | Menu entry & predicate | Parity | Notes |
|---|---|---|---|---|---|
| `/login` | page | PublicRoutes (!token) | — | no menu entry | Signed-in users redirect to /my-work. |
| `/sso-complete` | page | PublicRoutes (!token) | — | no menu entry | Signed-in users redirect to /my-work. |
| `/admin-recovery` | page | PublicRoutes (!token) | — | no menu entry | Signed-in users redirect to /my-work. |
| `/mfa-enrol` | page | token OR state.mfaToken | — | no menu entry | Reachable with location.state.mfaToken before sign-in or when signed in; otherwise redirects to /login. |
| `/samples/:id/report` | page | Auth (outside MainLayout) | — | no menu entry | Standalone printable report outside MainLayout. |
| `/samples/:id/coa` | page | Auth (outside MainLayout) | — | no menu entry | Standalone printable CoA outside MainLayout. |
| `/media/:id/report` | page | Auth (outside MainLayout) | — | no menu entry | Standalone printable media report outside MainLayout. |
| `/cryovials/:id/report` | page | Auth (outside MainLayout) | — | no menu entry | Standalone printable cryovial report outside MainLayout. |
| `/` | redirect | Auth (MainLayout) | — | no menu entry | Target: `/my-work`. Root redirects to /my-work. |
| `/dashboard` | page | Auth (MainLayout) | Dashboard (`/dashboard`) | same | RdManager redirects to /stability/dashboard; FinalApprove-only without dashboard read redirects to /laboratory-configuration/items. |
| `/my-work` | page | Auth (MainLayout) | My Work (`/my-work`) | same | Empty first load with dashboard permission redirects once per session to /dashboard. |
| `/notifications` | page | Auth (MainLayout) | Notifications (`/notifications`) | same | Also reached via header bell (added to HOME in W5-1.5). |
| `/help` | page | Auth (MainLayout) | — | no menu entry | Reached via header help. |
| `/help/:chapterId` | page | Auth (MainLayout) | — | no menu entry | Help chapter route. |
| `/profile` | page | Auth (MainLayout) | — | no menu entry | Reached via profile menu. |
| `/change-password` | page | Auth (MainLayout) | — | no menu entry | Forced redirect target when mustChangePassword=true. |
| `/set-signing-password` | page | Auth (MainLayout) | — | no menu entry | Forced redirect target when signingPasswordRequired=true. |
| `/discussions` | page | Auth (MainLayout) | — | no menu entry | Account trail page. |
| `/discussions/:id` | page | Auth (MainLayout) | — | no menu entry | Discussion detail page. |
| `/messages` | page | Auth (MainLayout) | — | no menu entry | Header messages. |
| `/reports` | page | Auth (MainLayout) | Reports (`/reports`) | same | Internal tabs check Kpi.View and Reports.Build. |
| `/reports/snapshots/:id` | page | Auth (MainLayout) | — | no menu entry | Report snapshot route. |
| `/reports/saved/:id` | page | Auth (MainLayout); Reports.Build | — | no menu entry | Saved report builder route. |
| `/sections/:slug` | page | Auth (MainLayout); SectionPage (useLandingSections) | Microbiology Laboratory (`/sections/microbiology-laboratory`) [lab=MICRO]<br>Physicochemical Laboratory (`/sections/physicochemical-laboratory`) [lab=FP] | same | Detached landing pages (`/sections/document-control`, `/sections/microbiology-configuration`, `/sections/physicochemical-configuration`) stay live via `useLandingSections()` in W5-1.5. |
| `/groups/:slug` | page | Auth (MainLayout); SectionPage (useMenuGroups) | — | no menu entry | Group landing page. |
| `/microbiology/workspace` | page | Auth (MainLayout); Lab: MICRO (in-place) | Microbiology Workspace (`/microbiology/workspace`) [lab=MICRO] | same | Renamed from "Workspace" in W5-1.5. Non-members see generic Access not available page at the requested URL; Sections.ViewAll grants membership. |
| `/physicochemical/workspace` | page | Auth (MainLayout); Lab: FP/fp (in-place) | FP Workspace (`/physicochemical/workspace`) [lab=FP/fp] | same | Non-members or missing fp area see generic Access not available page at the requested URL. |
| `/physicochemical/rm-pm-workspace` | page | Auth (MainLayout); Lab: FP/rmpm (in-place) | RM & PM Workspace (`/physicochemical/rm-pm-workspace`) [lab=FP/rmpm] | same | Non-members or missing rmpm area see generic Access not available page at the requested URL. |
| `/receiving-testing` | redirect | Auth (MainLayout); Lab: first-lab or in-place | — | no menu entry | Target: `first-lab`. Redirects to first lab workspace (MICRO first, else FP); renders generic Access not available page if user has no lab. |
| `/receiving` | page | Auth (MainLayout); (Samples.Receive OR Samples.ReceiveOwnLab) | Receive Sample (`/receiving`) [Samples.Receive OR Samples.ReceiveOwnLab] | same | Any-of permission guard. |
| `/receiving/tracking` | page | Auth (MainLayout); Samples.TrackAll | Tracking Board (`/receiving/tracking`) [Samples.TrackAll] | same | — |
| `/testing-workspace` | redirect | Auth (MainLayout) | — | no menu entry | Target: `/receiving-testing`. Preserves query string across chain through FirstLabWorkspaceRedirect. |
| `/laboratory-configuration/media` | page | Auth (MainLayout); Media.Prepare | Media Preparation & Evaluation (`/laboratory-configuration/media`) [Media.Prepare AND lab=MICRO] | menu stricter **NEW FINDING** | Menu requires MICRO lab membership + Media.Prepare; route only checks Media.Prepare. |
| `/laboratory-configuration/media-evaluation` | page | Auth (MainLayout); TestWorkflow.Execute | Media Evaluation (`/laboratory-configuration/media-evaluation`) [TestWorkflow.Execute] | same | Added under LABORATORY > Preparation in W5-1.5. |
| `/laboratory-configuration/cryovials` | page | Auth (MainLayout); Cryovials.Manage | Reference Cryovials (`/laboratory-configuration/cryovials`) [Cryovials.Manage AND lab=MICRO] | menu stricter **NEW FINDING** | Menu requires MICRO lab membership + Cryovials.Manage; route only checks Cryovials.Manage. |
| `/laboratory-configuration/biological-waste` | page | Auth (MainLayout); Cryovials.Manage | Biological Waste Destruction (`/laboratory-configuration/biological-waste`) [Cryovials.Manage AND lab=MICRO] | menu stricter **NEW FINDING** | Menu requires MICRO lab membership + Cryovials.Manage; route only checks Cryovials.Manage. |
| `/preparation` | page | Auth (MainLayout); Solutions.Prepare | Solution Preparation (`/preparation`) [Solutions.Prepare AND lab in {MICRO, FP}] | menu stricter **NEW FINDING** | Consolidated to one bare entry in W5-1.5; menu requires MICRO or FP lab membership + Solutions.Prepare. |
| `/preparation/new` | page | Auth (MainLayout); Solutions.Prepare | — | no menu entry | — |
| `/preparation/:id/edit` | page | Auth (MainLayout); Solutions.Prepare | — | no menu entry | — |
| `/preparation/:id` | page | Auth (MainLayout); Solutions.Prepare | — | no menu entry | — |
| `/hplc-workspace` | page | Auth (MainLayout) | HPLC Workspace (`/hplc-workspace`) [lab=FP] | route unguarded **NEW FINDING** | Intentionally authenticated-only: `GET /hplc-workspace/instruments` filters by readable section IDs (`Sections.ViewAll` reads all, else membership). `Hplc.Operate` gates writes; `+ WorkingStandards.Qualify` gates qualification writes. Menu FP gate tracked for W5-1.5. |
| `/hplc-workspace/:instrumentId` | page | Auth (MainLayout) | — | no menu entry | — |
| `/hplc-workspace/:instrumentId/new-run` | page | Auth (MainLayout) | — | no menu entry | — |
| `/hplc-workspace/:instrumentId/run/:runId` | page | Auth (MainLayout) | — | no menu entry | — |
| `/hplc-workspace/:instrumentId/run/:runId/sst` | page | Auth (MainLayout) | — | no menu entry | — |
| `/hplc-workspace/:instrumentId/run/:runId/samples` | page | Auth (MainLayout) | — | no menu entry | — |
| `/hplc-workspace/:instrumentId/run/:runId/evidence` | page | Auth (MainLayout) | — | no menu entry | — |
| `/hplc-workspace/:instrumentId/run/:runId/history` | page | Auth (MainLayout) | — | no menu entry | — |
| `/hplc-workspace/:instrumentId/run/:runId/sample/:runSampleId` | page | Auth (MainLayout) | — | no menu entry | — |
| `/hplc-workspace/:instrumentId/run/:runId/qualification/:runSampleId` | page | Auth (MainLayout) | — | no menu entry | — |
| `/hplc-workspace/:instrumentId/history` | page | Auth (MainLayout) | — | no menu entry | — |
| `/gc-workspace` | page | Auth (MainLayout) | GC Workspace (`/gc-workspace`) [lab=FP] | route unguarded **NEW FINDING** | Intentionally authenticated-only: `GET /hplc-workspace/instruments?technique=Gc` filters by readable section IDs (`Sections.ViewAll` reads all, else membership). `Hplc.Operate` gates writes; `+ WorkingStandards.Qualify` gates qualification writes. Menu FP gate tracked for W5-1.5. |
| `/gc-workspace/:instrumentId` | page | Auth (MainLayout) | — | no menu entry | — |
| `/gc-workspace/:instrumentId/new-run` | page | Auth (MainLayout) | — | no menu entry | — |
| `/gc-workspace/:instrumentId/run/:runId` | page | Auth (MainLayout) | — | no menu entry | — |
| `/gc-workspace/:instrumentId/run/:runId/sst` | page | Auth (MainLayout) | — | no menu entry | — |
| `/gc-workspace/:instrumentId/run/:runId/samples` | page | Auth (MainLayout) | — | no menu entry | — |
| `/gc-workspace/:instrumentId/run/:runId/evidence` | page | Auth (MainLayout) | — | no menu entry | — |
| `/gc-workspace/:instrumentId/run/:runId/history` | page | Auth (MainLayout) | — | no menu entry | — |
| `/gc-workspace/:instrumentId/run/:runId/sample/:runSampleId` | page | Auth (MainLayout) | — | no menu entry | — |
| `/gc-workspace/:instrumentId/run/:runId/qualification/:runSampleId` | page | Auth (MainLayout) | — | no menu entry | — |
| `/gc-workspace/:instrumentId/history` | page | Auth (MainLayout) | — | no menu entry | — |
| `/icp-workspace` | page | Auth (MainLayout) | ICP Workspace (`/icp-workspace`) [lab=FP] | route unguarded **NEW FINDING** | Intentionally authenticated-only: `GET /icp-workspace/instruments` filters by readable section IDs (`Sections.ViewAll` reads all, else membership). `Hplc.Operate` gates writes. Menu FP gate tracked for W5-1.5. |
| `/icp-workspace/:instrumentId` | page | Auth (MainLayout) | — | no menu entry | — |
| `/icp-workspace/:instrumentId/run/:runId` | page | Auth (MainLayout) | — | no menu entry | — |
| `/icp-workspace/:instrumentId/run/:runId/calibration` | page | Auth (MainLayout) | — | no menu entry | — |
| `/icp-workspace/:instrumentId/run/:runId/samples` | page | Auth (MainLayout) | — | no menu entry | — |
| `/icp-workspace/:instrumentId/run/:runId/evidence` | page | Auth (MainLayout) | — | no menu entry | — |
| `/icp-workspace/:instrumentId/run/:runId/history` | page | Auth (MainLayout) | — | no menu entry | — |
| `/icp-workspace/:instrumentId/run/:runId/sample/:runSampleId` | page | Auth (MainLayout) | — | no menu entry | — |
| `/icp-workspace/:instrumentId/history` | page | Auth (MainLayout) | — | no menu entry | — |
| `/working-standards` | page | Auth (MainLayout) | Working Standards (`/working-standards`) [lab=FP] | route unguarded **NEW FINDING** | Intentionally authenticated-only: `GET /working-standards/lots` and `/qualifications` filter by readable section IDs. `WorkingStandards.Qualify`, `Samples.Review` and `Samples.Approve` govern separate actions. Menu FP gate tracked for W5-1.5. |
| `/public-api/accounts` | page | Auth (MainLayout); Api.Manage | Service Accounts (`/public-api/accounts`) [Api.Manage] | same | Relative path in AppRoutes. |
| `/public-api/webhooks` | page | Auth (MainLayout); Api.Manage | Webhooks (`/public-api/webhooks`) [Api.Manage] | same | Relative path in AppRoutes. |
| `/public-api/access-log` | page | Auth (MainLayout); Api.ViewAccessLog | API Access Log (`/public-api/access-log`) [Api.ViewAccessLog] | same | Relative path in AppRoutes. |
| `/customers` | page | Auth (MainLayout); Customers.Manage | Customers (`/customers`) [Customers.Manage] | same | Relative path in AppRoutes. |
| `/erp/messages` | page | Auth (MainLayout); Erp.Monitor | ERP Messages (`/erp/messages`) [Erp.Monitor] | same | Relative path in AppRoutes. |
| `/erp/mappings` | page | Auth (MainLayout); Erp.Configure | ERP Mappings (`/erp/mappings`) [Erp.Configure] | same | Added under ADMINISTRATION > Integrations in W5-1.5. |
| `/oos-tracking` | page | Auth (MainLayout); Oos.View | OOS Tracking (`/oos-tracking`) [Oos.View] | same | — |
| `/oos-tracking/trends` | page | Auth (MainLayout); Oos.View | OOS Trends (`/oos-tracking/trends`) [Oos.View] | same | Added under REVIEW & QUALITY in W5-1.5. |
| `/oos-tracking/:id` | page | Auth (MainLayout); Oos.View | — | no menu entry | — |
| `/stability` | redirect | Auth (MainLayout); Stability.View | — | no menu entry | Target: `/stability/studies` |
| `/stability/studies` | page | Auth (MainLayout); Stability.View | Stability studies (`/stability/studies`) [Stability.View] | same | — |
| `/stability/studies/:id` | page | Auth (MainLayout); Stability.View | — | no menu entry | — |
| `/stability/studies/:id/report` | page | Auth (MainLayout); Stability.View | — | no menu entry | — |
| `/stability/conditions` | page | Auth (MainLayout); Stability.View | Storage conditions (`/stability/conditions`) [Stability.View] | same | — |
| `/stability/studies/new` | page | Auth (MainLayout); Stability.View AND Stability.Manage | — | no menu entry | Requires Stability.View AND Stability.Manage. |
| `/stability/studies/:id/edit` | page | Auth (MainLayout); Stability.View AND Stability.Manage | — | no menu entry | Requires Stability.View AND Stability.Manage. |
| `/stability/dashboard` | page | Auth (MainLayout); Stability.View AND Stability.Approve | Stability dashboard (`/stability/dashboard`) [Stability.View AND Stability.Approve] | same | Fixed in W5-1.5 via `allPermissions`: menu and route both require Stability.View AND Stability.Approve. |
| `/retention` | redirect | Auth (MainLayout); Retention.View | — | no menu entry | Target: `/retention/samples` |
| `/retention/samples` | page | Auth (MainLayout); Retention.View | Retained samples (`/retention/samples`) [Retention.View] | same | — |
| `/retention/locations` | page | Auth (MainLayout); Retention.View | Storage locations (`/retention/locations`) [Retention.View] | same | — |
| `/retention/disposal` | page | Auth (MainLayout); Retention.View | Disposal (`/retention/disposal`) [Retention.View] | same | — |
| `/retention/rules` | page | Auth (MainLayout); Retention.Manage | Retention rules (`/retention/rules`) [Retention.Manage] | same | — |
| `/identification/queues` | page | Auth (MainLayout); (Identification.Configure OR Identification.Confirm) | Identification queues (`/identification/queues`) [Identification.Configure OR Identification.Confirm] | same | Any-of permission guard. |
| `/identification/open` | page | Auth (MainLayout); TestWorkflow.Execute | Open identifications (`/identification/open`) [TestWorkflow.Execute] | same | — |
| `/em-analytics` | page | Auth (MainLayout); EmAnalytics.View | EM Analytics (`/em-analytics`) [EmAnalytics.View] | same | — |
| `/quality` | page | Auth (MainLayout); Quality.View | Quality Events (`/quality`) [Quality.View] | same | — |
| `/quality/trends` | page | Auth (MainLayout); Quality.View | Quality Trends (`/quality/trends`) [Quality.View] | same | Added under REVIEW & QUALITY in W5-1.5. |
| `/quality/:id` | page | Auth (MainLayout); Quality.View | — | no menu entry | — |
| `/quality/config` | page | Auth (MainLayout); (Quality.Approve OR Quality.Investigate) | Quality Configuration (`/quality/config`) [Quality.Approve OR Quality.Investigate] | same | Any-of permission guard. |
| `/audit-trail-reviews` | page | Auth (MainLayout); Audit.View | Audit Trail Reviews (`/audit-trail-reviews`) [Audit.View] | same | — |
| `/audit-trail-reviews/:id` | page | Auth (MainLayout); Audit.View | — | no menu entry | — |
| `/laboratory-configuration/items` | page | Auth (MainLayout); (Items.Manage OR tests.not-applicable.final-approve) | Items (`/laboratory-configuration/items`) [Items.Manage OR tests.not-applicable.final-approve] | same | Any-of permission guard. |
| `/laboratory-configuration/test-master` | page | Auth (MainLayout); MasterData.Manage | Test Master (`/laboratory-configuration/test-master`) [MasterData.Manage AND lab=MICRO] | menu stricter **NEW FINDING** | Menu requires MICRO lab membership + MasterData.Manage; route only checks MasterData.Manage. |
| `/laboratory-configuration/fp-test-master` | page | Auth (MainLayout); MasterData.Manage | FP Test Master (`/laboratory-configuration/fp-test-master`) [MasterData.Manage AND lab=FP] | menu stricter **NEW FINDING** | Menu requires FP lab membership + MasterData.Manage; route only checks MasterData.Manage. |
| `/laboratory-configuration/rm-pm-test-master` | page | Auth (MainLayout); MasterData.Manage | RM & PM Test Master (`/laboratory-configuration/rm-pm-test-master`) [MasterData.Manage AND lab=FP] | menu stricter **NEW FINDING** | Menu requires FP lab membership + MasterData.Manage; route only checks MasterData.Manage. |
| `/laboratory-configuration/equation-types` | page | Auth (MainLayout); MasterData.Manage | Equation Types (`/laboratory-configuration/equation-types`) [MasterData.Manage AND lab=FP] | menu stricter **NEW FINDING** | Menu requires FP lab membership + MasterData.Manage; route only checks MasterData.Manage. |
| `/laboratory-configuration/organisms` | page | Auth (MainLayout); MasterData.Manage | Organisms (`/laboratory-configuration/organisms`) [MasterData.Manage] | same | Added under LABORATORY CONFIGURATION > Master Data in W5-1.5. |
| `/laboratory-configuration/master-data-workbook` | page | Auth (MainLayout); MasterData.Manage | Master Data Workbook (`/laboratory-configuration/master-data-workbook`) [MasterData.Manage] | same | — |
| `/laboratory-configuration/specifications` | redirect | Auth (MainLayout); MasterData.Manage; target: (Items.Manage OR tests.not-applicable.final-approve) | — | no menu entry | Target: `/laboratory-configuration/items`. SpecificationsPage unconditionally redirects to /laboratory-configuration/items. |
| `/laboratory-configuration/master-testing-materials` | page | Auth (MainLayout); MasterData.Manage | Master Testing Materials (`/laboratory-configuration/master-testing-materials`) [MasterData.Manage] | same | — |
| `/laboratory-configuration/media-configurations` | redirect | Auth (MainLayout); MasterData.Manage | — | no menu entry | Target: `/laboratory-configuration/master-testing-materials?tab=media` |
| `/laboratory-configuration/water` | page | Auth (MainLayout); MasterData.Manage | Water (`/laboratory-configuration/water`) [MasterData.Manage] | same | — |
| `/laboratory-configuration/environmental-monitoring` | page | Auth (MainLayout); MasterData.Manage | Environmental Monitoring (`/laboratory-configuration/environmental-monitoring`) [MasterData.Manage AND lab=MICRO] | menu stricter **NEW FINDING** | Menu requires MICRO lab membership + MasterData.Manage; route only checks MasterData.Manage. |
| `/laboratory-configuration/after-cleaning` | page | Auth (MainLayout); MasterData.Manage | After Cleaning (`/laboratory-configuration/after-cleaning`) [MasterData.Manage] | same | — |
| `/laboratory-configuration/receiving-configuration` | page | Auth (MainLayout); MasterData.Manage | Receiving Configuration (`/laboratory-configuration/receiving-configuration`) [MasterData.Manage] | same | — |
| `/laboratory-configuration/cause-of-testing` | redirect | Auth (MainLayout); MasterData.Manage | — | no menu entry | Target: `/laboratory-configuration/receiving-configuration`. Query-preserving redirect. |
| `/laboratory-configuration/equipment` | page | Auth (MainLayout); MasterData.Manage | Equipment (`/laboratory-configuration/equipment`) [MasterData.Manage AND lab=MICRO] | menu stricter **NEW FINDING** | Menu requires MICRO lab membership + MasterData.Manage; route only checks MasterData.Manage. |
| `/laboratory-configuration/fp-instruments` | page | Auth (MainLayout); MasterData.Manage | Physicochemical Instruments (`/laboratory-configuration/fp-instruments`) [MasterData.Manage AND lab=FP] | menu stricter **NEW FINDING** | Menu requires FP lab membership + MasterData.Manage; route only checks MasterData.Manage. |
| `/laboratory-configuration/columns` | page | Auth (MainLayout); MasterData.Manage | Chromatography Columns (`/laboratory-configuration/columns`) [MasterData.Manage AND lab=FP] | menu stricter **NEW FINDING** | Menu requires FP lab membership + MasterData.Manage; route only checks MasterData.Manage. |
| `/laboratory-configuration/material-master` | redirect | Auth (MainLayout); MasterData.Manage | — | no menu entry | Target: `/laboratory-configuration/master-testing-materials?tab=reagents` |
| `/laboratory-configuration/solution-master` | page | Auth (MainLayout); MasterData.Manage | Solutions (`/laboratory-configuration/solution-master`) [MasterData.Manage AND lab in {MICRO, FP}] | menu stricter **NEW FINDING** | Consolidated to one bare entry in W5-1.5. |
| `/laboratory-configuration/hplc-methods` | page | Auth (MainLayout); MasterData.Manage | HPLC Methods (`/laboratory-configuration/hplc-methods`) [MasterData.Manage AND lab=FP] | menu stricter **NEW FINDING** | Menu requires FP lab membership + MasterData.Manage; route only checks MasterData.Manage. |
| `/laboratory-configuration/label-formats` | page | Auth (MainLayout); Labels.Configure | Label Formats (`/laboratory-configuration/label-formats`) [Labels.Configure AND lab in {MICRO, FP}] | menu stricter **NEW FINDING** | Consolidated to one entry in W5-1.5. |
| `/laboratory-configuration/working-hours` | page | Auth (MainLayout); Notifications.Configure | Working Hours (`/laboratory-configuration/working-hours`) [Notifications.Configure] | same | — |
| `/laboratory-configuration/escalation-rules` | page | Auth (MainLayout); Notifications.Configure | Escalation Rules (`/laboratory-configuration/escalation-rules`) [Notifications.Configure] | same | — |
| `/laboratory-configuration/oos-templates` | page | Auth (MainLayout); Oos.Manage | OOS Templates (`/laboratory-configuration/oos-templates`) [Oos.Manage] | same | — |
| `/document-control` | page | Auth (MainLayout) | Document Control Dashboard (`/document-control`) | same | Renamed from "Dashboard" in W5-1.5. |
| `/document-control/my-reading-list` | page | Auth (MainLayout) | My Reading List (`/document-control/my-reading-list`) | same | — |
| `/document-control/training-matrix` | page | Auth (MainLayout) | Training Matrix (`/document-control/training-matrix`) | same | — |
| `/document-control/compliance-dashboard` | page | Auth (MainLayout) | Compliance Dashboard (`/document-control/compliance-dashboard`) | same | — |
| `/document-control/library` | page | Auth (MainLayout) | Document Library (`/document-control/library`) | same | — |
| `/document-control/documents/:id` | page | Auth (MainLayout) | — | no menu entry | — |
| `/document-control/audit` | page | Auth (MainLayout); DocumentAuditRoute (Reviewer OR SectionHead OR Audit.View) | Document Audit Trail (`/document-control/audit`) [role in {Reviewer, SectionHead} OR Audit.View] | same | Renamed from "Audit Trail" in W5-1.5. W5-1.3: Guarded in-place by `DocumentAuditRoute` matching `DocumentAuthorizationService.CanQueryGlobalAuditAsync`. |
| `/document-control/configuration` | page | Auth (MainLayout); Documents.ConfigManage | Document Control Configuration (`/document-control/configuration`) [Documents.ConfigManage] | same | Renamed from "Configuration" and moved to ADMINISTRATION > System in W5-1.5. |
| `/document-control/reassignments` | page | Auth (MainLayout); (Documents.ConfigManage OR Documents.Reassign) | Needs Reassignment (`/document-control/reassignments`) [Documents.ConfigManage OR Documents.Reassign] | same | Any-of permission guard. |
| `/inventory/materials` | page | Auth (MainLayout); Materials.Manage | Materials Stock (`/inventory/materials`) [Materials.Manage AND lab in {MICRO, FP}] | menu stricter **NEW FINDING** | Consolidated to one bare entry in W5-1.5. |
| `/inventory/materials/:materialId` | page | Auth (MainLayout); Materials.Manage | — | no menu entry | One stock lot (W5-3.7a). The server answers 403 for another laboratory. |
| `/inventory/equipment` | page | Auth (MainLayout); Equipment.Manage | Equipment Inventory (`/inventory/equipment`) [Equipment.Manage AND lab in {MICRO, FP}] | menu stricter **NEW FINDING** | Consolidated to one bare entry in W5-1.5. |
| `/inventory/equipment/:equipmentId` | page | Auth (MainLayout); Equipment.Manage | — | no menu entry | One instrument (W5-3.7b). The server answers 403 for another laboratory. |
| `/inventory/approved-media` | redirect | Auth (MainLayout) | — | no menu entry | Target: `/laboratory-configuration/media?tab=approved`. Redirect itself is unguarded, landing at /laboratory-configuration/media?tab=approved which requires Media.Prepare. |
| `/inventory/approved-cryovials` | redirect | Auth (MainLayout) | — | no menu entry | Target: `/laboratory-configuration/cryovials?tab=approved`. Redirect itself is unguarded, landing at /laboratory-configuration/cryovials?tab=approved which requires Cryovials.Manage. |
| `/monitoring-plan` | page | Auth (MainLayout); MonitoringPlan.View | Monitoring Plan (`/monitoring-plan`) [MonitoringPlan.View] | same | — |
| `/competency/matrix` | page | Auth (MainLayout); Competency.View | Qualification Matrix (`/competency/matrix`) [Competency.View] | same | — |
| `/competency/my` | page | Auth (MainLayout); Competency.View | My Qualifications (`/competency/my`) [Competency.View] | same | — |
| `/admin` | redirect | Auth (MainLayout > AdminLayout) | — | no menu entry | Target: `first-permitted-admin-tab-or-dashboard`. Lands on last/first permitted admin tab or /dashboard when no admin tab is permitted. |
| `/admin/users` | page | Auth (MainLayout > AdminLayout); Users.Manage | Users (`/admin/users`) [Users.Manage] | same | Relative path under /admin. |
| `/admin/company-sign-in` | page | Auth (MainLayout > AdminLayout); Users.Manage | Company sign-in (`/admin/company-sign-in`) [Users.Manage] | same | Added under ADMINISTRATION > People & Access in W5-1.5. |
| `/admin/settings` | page | Auth (MainLayout > AdminLayout); System.ConfigureSettings | Settings (`/admin/settings`) [System.ConfigureSettings] | same | — |
| `/admin/integrations` | page | Auth (MainLayout > AdminLayout); System.ConfigureSettings | Integrations settings (`/admin/integrations`) [System.ConfigureSettings] | same | Added under ADMINISTRATION > Integrations in W5-1.5. |
| `/admin/access-review` | page | Auth (MainLayout > AdminLayout); Access.Review | Access Review (`/admin/access-review`) [Access.Review] | same | — |
| `/admin/organization` | page | Auth (MainLayout > AdminLayout); Documents.ConfigManage | Organization (`/admin/organization`) [Documents.ConfigManage] | same | — |
| `/admin/jobs` | page | Auth (MainLayout > AdminLayout); System.ManageJobs | Jobs (`/admin/jobs`) [System.ManageJobs] | same | — |
| `/admin/roles` | page | Auth (MainLayout > AdminLayout); Roles.Manage | Roles (`/admin/roles`) [Roles.Manage] | same | — |
| `/admin/roles/new` | page | Auth (MainLayout > AdminLayout); Roles.Manage | — | no menu entry | — |
| `/admin/roles/:id` | page | Auth (MainLayout > AdminLayout); Roles.Manage | — | no menu entry | — |
| `/admin/audit` | page | Auth (MainLayout > AdminLayout); Audit.View | System Audit Trail (`/admin/audit`) [Audit.View] | same | Renamed from "Audit Trail" in W5-1.5. |
| `/admin/error-log` | page | Auth (MainLayout > AdminLayout); System.ViewErrorLog | Error Log (`/admin/error-log`) [System.ViewErrorLog] | same | — |
| `/admin/overview` | page | Auth (MainLayout > AdminLayout); System.ViewErrorLog | Database overview (`/admin/overview`) [System.ViewErrorLog] | same | Added under ADMINISTRATION > System in W5-1.5. |
| `/users` | redirect | Auth (MainLayout) | — | no menu entry | Target: `/admin/users`. Preserves query string; target requires Users.Manage. |
| `/roles` | redirect | Auth (MainLayout) | — | no menu entry | Target: `/admin/roles`. Preserves query string; target requires Roles.Manage. |
| `/roles/new` | redirect | Auth (MainLayout) | — | no menu entry | Target: `/admin/roles/new`. Preserves query string; target requires Roles.Manage. |
| `/roles/:id` | redirect | Auth (MainLayout) | — | no menu entry | Target: `/admin/roles/:id`. Preserves :id param and query string; target requires Roles.Manage. |
| `/audit-search` | redirect | Auth (MainLayout) | — | no menu entry | Target: `/admin/audit`. Preserves query string; target requires Audit.View. |
| `/error-monitoring` | redirect | Auth (MainLayout) | — | no menu entry | Target: `/admin/error-log`. Preserves query string; target requires System.ViewErrorLog. |
| `/admin/security-policy` | redirect | Auth (MainLayout) | — | no menu entry | Target: `/admin/settings`. Preserves query string; target requires System.ConfigureSettings. |
| `*` | not-found | Auth (MainLayout) | — | no menu entry | Catch-all 404 route inside MainLayout. |

---

## KNOWN MISMATCH (04 §4)

1. **`/stability/dashboard` (fixed in W5-1.5 — now `same`)** — Menu now uses `allPermissions: [PERMISSIONS.STABILITY_VIEW, PERMISSIONS.STABILITY_APPROVE]`, matching `AppRoutes.tsx`'s nested `<PermissionRoute>`.
2. **`/document-control/audit` (fixed in W5-1.3 — now `same`)** — Previously unguarded; now wrapped in `DocumentAuditRoute` matching `DocumentAuthorizationService.CanQueryGlobalAuditAsync` (authenticated active user with a resolved role AND `Reviewer` OR `SectionHead` OR `Audit.View`). Denied users see `Access not available` at `/document-control/audit`.

---

## NEW FINDING

1. **Two-flag redirect bounce in `MainLayout` (fixed in W5-1.3 — `frontend/src/layouts/MainLayout.tsx:347-352`)**:
   - Previously, `mustChangePassword` and `signingPasswordRequired` each exempted only their own target path, bouncing indefinitely when both were `true`.
   - W5-1.3 makes the `signingPasswordRequired` redirect conditional on `!mustChangePassword`: with both flags set, the user goes to `/change-password` first and stays there; `/set-signing-password` is enforced only when `mustChangePassword` is `false` and `signingPasswordRequired` is `true`.
2. **21 lab-scoped routes have menu-only lab membership checks (17 `menu stricter`, 4 `route unguarded` — menu work deferred to W5-1.5)**:
   - **17 `menu stricter` routes** (`PermissionRoute(...)` on route, menu adds `MICRO` or `FP` lab membership): `Microbiology Laboratory` / `Microbiology Configuration` (`menuConfig.ts:181-220`) require `labCodes.includes("MICRO")` (or `Sections.ViewAll`) for `/laboratory-configuration/media`, `/laboratory-configuration/cryovials`, `/laboratory-configuration/biological-waste`, `/laboratory-configuration/test-master`, `/laboratory-configuration/environmental-monitoring`, `/laboratory-configuration/equipment`, plus `/preparation`, `/laboratory-configuration/solution-master`, `/laboratory-configuration/label-formats`, `/inventory/materials`, and `/inventory/equipment` (also offered under `FP`); `Physicochemical Configuration` (`menuConfig.ts:251-267`) requires `labCodes.includes("FP")` for `/laboratory-configuration/fp-test-master`, `/laboratory-configuration/rm-pm-test-master`, `/laboratory-configuration/equation-types`, `/laboratory-configuration/fp-instruments`, `/laboratory-configuration/columns`, and `/laboratory-configuration/hplc-methods`.
   - **4 `route unguarded` menu-discrepancy routes** (intentionally authenticated-only; server filters reads by readable section IDs, empty scope returns empty lists; menu requires `labCodes.includes("FP")` in `menuConfig.ts:232-235`): `/working-standards`, `/hplc-workspace`, `/gc-workspace`, `/icp-workspace`. Deep-link actions enforce separate permissions server-side (`WorkingStandards.Qualify`, `Samples.Review`, `Samples.Approve`, `Hplc.Operate`, and `Hplc.Operate` + `WorkingStandards.Qualify` for qualification writes).

---

## How to keep this current

1. Update `frontend/src/routes/effectiveAccessTable.ts` whenever a route is added, moved, or re-guarded in `AppRoutes.tsx` (or `retentionRoutes()` / `legacyAdminRedirects.tsx`), or when a menu predicate changes in `menuConfig.ts`.
2. Run the route characterization suite:
   ```bash
   cd frontend
   npx vitest run src/routes --maxWorkers=2
   ```
3. `effectiveAccess.characterisation.test.tsx` parses `AppRoutes.tsx` via the TypeScript compiler AST (resolving nested relative paths, index routes, `retentionRoutes()`, and `LEGACY_ADMIN_REDIRECTS`) and asserts two-way equality against `EFFECTIVE_ACCESS_TABLE` as well as two-way coverage of `getGroupedMenu(...)`. Any added, removed, or renamed route or menu entry fails the test until the table and documentation are updated.
