# 05 — Proposed information architecture

**Status:** the menu in section 2 is built (W5-1.5) and the tree below follows `frontend/src/routes/menuConfig.ts`. The rest of this document is still a proposal for approval. Menu regrouping should preserve existing contracts. New queues, record routes and cross-page context remain conditional on verified scope, completeness and navigation support. See [the pilot plan](09-ux-review.md).

Inputs: `03-navigation-assessment.md` (current tree, findings N1-N24), the role matrix, the screen inventory (`02-screen-inventory.md`), and the measured queue times in `docs/ux-audit-2026-11-production-data.md`.

---

## 1. Design rules for the new structure

1. **Group by the kind of work, not by module history.** People look for "what I do" (receive, test, review, configure), not for "which module it was built in".
2. **One menu entry per screen.** Lab-specific copies (two "Solutions", two "Solution Preparation", two "Materials Stock", two "Label Formats") become one entry; Materials Stock and Equipment Inventory choose the lab with a **Laboratory** select on the page (shown when the user has two or more laboratories). Solution Preparation, Solutions and Label Formats are also one entry each and keep the laboratory handling of their own pages (see 09).
3. **Keep the two administrations apart** (CLAUDE.md Frozen Principle 3). *Laboratory configuration* (Section Head) and *System administration* (System Administrator) are separate top-level groups and never share a parent.
4. **URLs stay stable.** Phase 1 changes only the menu, headers and landing pages. Every existing URL keeps working; any later URL change ships with a redirect (the pattern in `routes/legacyAdminRedirects.tsx`). Favourites, help links, My Work targets, e-mails and bookmarks must not break.
5. **Queues are first.** Each role lands on the queue of work waiting for them, with overdue work on top.
6. **Visibility still follows permission codes** exactly as today (`PermissionRoute` + `menuConfig` permission). The IA moves entries; it does not widen or narrow anyone's access.
7. **Refusals are explained.** A blocked route shows an "access not available" page naming the missing permission's human label, instead of silently landing on My Work (finding N1).

---

## 2. Proposed top-level structure (9 groups before permission filtering)

```
HOME
  My Work ........................ /my-work              (queues: overdue · today · next 24 h · later)
  Dashboard ...................... /dashboard            (role/permission-based variant)
  Notifications .................. /notifications

SAMPLES
  Receive Sample ................. /receiving
  Tracking Board ................. /receiving/tracking
  Retention (folder) ............. Retained samples · Storage locations · Disposal
  Stability (folder) ............. Stability studies · Stability dashboard · Storage conditions

LABORATORY            [by laboratory membership, then permitted FP or RM & PM area where relevant]
  Microbiology Laboratory ........ /sections/microbiology-laboratory       (page of cards)
  Physicochemical Laboratory ..... /sections/physicochemical-laboratory    (page of cards)
  Workspaces (folder) ............ Microbiology Workspace · FP Workspace · RM & PM Workspace
  Instrument Runs (folder) ....... HPLC Workspace · GC Workspace · ICP Workspace       (physchem)
  Preparation (folder) ........... Media Preparation & Evaluation · Media Evaluation · Solution Preparation ·
                                   Working Standards · Reference Cryovials · Biological Waste Destruction
  Identification (folder) ........ Open identifications · Identification queues
  EM Analytics ................... /em-analytics

REVIEW & QUALITY
  OOS Tracking · OOS Trends
  Quality Events · Quality Trends
  Audit Trail Reviews ............ /audit-trail-reviews
  Monitoring Plan ................ /monitoring-plan
  Qualification Matrix · My Qualifications     (/competency/matrix · /competency/my)

DOCUMENTS
  Document Control Dashboard · Document Library · My Reading List · Training Matrix · Compliance Dashboard ·
  Needs Reassignment · Document Audit Trail
  (Document Control Configuration is under ADMINISTRATION > System: decision Q3)

INVENTORY             [a "Laboratory" select on the page when the user has two or more laboratories]
  Materials Stock ................ /inventory/materials
  Equipment Inventory ............ /inventory/equipment

REPORTS & ANALYTICS
  Reports ........................ /reports (overview, record search, media GPT, reference strains, control charts, performance)
  ERP Messages ................... /erp/messages          (moved out of HOME, finding N10)

LABORATORY CONFIGURATION   (Section Head; permission-filtered)
  Master Data (folder) ........... Items · Test Master · FP Test Master · RM & PM Test Master · Organisms (N7) ·
                                   Master Testing Materials · Master Data Workbook
  Methods (folder) ............... HPLC Methods · Equation Types · Solutions
  Laboratory Setup (folder) ...... Equipment · Physicochemical Instruments · Chromatography Columns · Label Formats ·
                                   Receiving Configuration · Water · Environmental Monitoring · After Cleaning
  Rules (folder) ................. Working Hours · Escalation Rules · OOS Templates · Quality Configuration · Retention rules

ADMINISTRATION        (System Administrator; permission-filtered)
  People & Access (folder) ....... Users · Roles · Access Review · Company sign-in
  System (folder) ................ Settings · Organization · Jobs · Error Log · Database overview · Document Control Configuration
  Integrations (folder) .......... Integrations settings · Service Accounts · Webhooks · API Access Log · ERP Mappings
  Customers
  System Audit Trail
```

Account menu (unchanged place): profile, change password, signing password, language, messages, discussions, sign out. Messages/Discussions also get an unread count on a header icon (finding N9).

### What this fixes

| Finding | Fix in the new IA |
|---|---|
| N1 silent redirect | access-not-available page |
| N6, N7 orphans | Organisms, Media Evaluation, ERP Mappings, OOS Trends and Quality Trends have entries. Specifications has no entry: its old address opens Items. |
| N8 hidden admin tabs | every admin tab has a menu entry; all admin pages share one tab shell |
| N10 ERP in Overview | ERP Messages moved to Reports & Analytics; ERP Mappings is in Administration |
| N11, N13 duplicated lab items | one entry each; Materials Stock and Equipment Inventory have a "Laboratory" select on the page |
| N12 three "Audit Trail" entries | renamed by scope: *System Audit Trail*, *Document Audit Trail*, *Audit Trail Reviews* |
| N15 naming | group names in upper case; page labels keep their existing English wording (for example Receive Sample); group keys separated from labels and URL slugs |
| N19 deep routes | record header + breadcrumbs reach run and sample level |
| N20 three tab mechanisms | one convention: tabs in the URL (`?tab=`), persisted per user |
| N21, N22 focus/landmark | AppShell work in Phase 1 |

---

## 3. Role landing and top tasks

| Role | Lands on | Top tasks one click from home |
|---|---|---|
| Analyst | My Work (assigned tests: ready to read, incubation ending, overdue) | Workspace, receive sample (own lab), preparation, materials stock |
| Reviewer | My Work → review queue first | Review queue, workspace, document reviews, OOS |
| Section Head | My Work → approval queue + team overview | Approval queue, dashboard, configuration, assign analysts, competency |
| QA | My Work → QA approvals, audit-trail reviews, quality events | Tracking, audit trail reviews, quality configuration, access review |
| QC Manager | Dashboard (today it lands on **Items**, finding N5) | Items final approval, KPIs, escalation rules |
| R&D Manager | Stability dashboard | Stability studies, reports |
| System Administrator | Administration overview | Users, roles, settings, jobs, error log |

Dashboard and tour choice should follow **permissions** (what the user can act on) rather than the base-role string, so custom roles get the right home (finding N5). This needs only frontend logic over data the app already loads; confirm in Phase 1.

---

## 4. Record-centred pages

Today a sample is mostly seen through `SampleSummaryDialog` (996 lines) opened from registers. Proposal for a later phase: a **sample record page** (`/samples/:id`, new route on existing endpoints) with the standard RecordHeader, tabs *Overview · Tests & results · Documents & photos · History & audit · Signatures*, and the next allowed action in a side panel. The dialog stays as a quick view. Equivalent record pages already exist for documents, OOS investigations, quality records and stability protocols and would adopt the same header.

**Must be confirmed before building:** which existing endpoints feed the dialog today, so the page reuses them unchanged.

---

## 5. Open decisions (for the user)

| # | Question | Recommendation |
|---|---|---|
| Q1 | Keep all current URLs in Phase 1 and change only the menu? | Yes — lowest risk; URL clean-up later with redirects. |
| Q2 | Add Review queue and Approval queue entries as filtered views (no API change)? | Pilot separate views only after reconciling paged results and counts with the authorized source. Keep existing links meanwhile. |
| Q3 | Document Control configuration: under Laboratory configuration or Administration? | Built under ADMINISTRATION > System (Document Control Configuration). |
| Q4 | Lab switcher in the header (global) or per page? | Show scope globally. Pilot switching on lists only. Open records retain their own scope. See 09. |
| Q5 | Sample record page in this programme or later? | Later (Phase 4) — after shell, tokens and shared components. |
