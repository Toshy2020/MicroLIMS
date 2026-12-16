# 05 — Proposed information architecture

**Status:** proposal for approval. Nothing here is built yet. Menu regrouping should preserve existing contracts. New queues, record routes and cross-page context remain conditional on verified scope, completeness and navigation support. See [the pilot plan](09-ux-review.md).

Inputs: `03-navigation-assessment.md` (current tree, findings N1-N24), the role matrix, the screen inventory (`02-screen-inventory.md`), and the measured queue times in `docs/ux-audit-2026-11-production-data.md`.

---

## 1. Design rules for the new structure

1. **Group by the kind of work, not by module history.** People look for "what I do" (receive, test, review, configure), not for "which module it was built in".
2. **One menu entry per screen.** Lab-specific copies (two "Solutions", two "Solution Preparation", two "Materials Stock", two "Label Formats") become one entry; the lab is chosen with a **lab context switcher** on compatible lists after validating the section and area mapping in 09.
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
  Receive sample ................. /receiving
  Sample tracking ................ /receiving/tracking
  Retained samples ............... /retention/samples     (+ storage locations, disposal, rules as tabs)
  Stability studies .............. /stability/studies     (+ conditions, dashboard)

LABORATORY            [section: Microbiology or Physicochemical, then permitted FP or RM & PM area where relevant]
  Workspace ...................... /microbiology/workspace · /physicochemical/workspace · /physicochemical/rm-pm-workspace
  Instrument runs ................ /hplc-workspace · /gc-workspace · /icp-workspace       (physchem)
  Preparation .................... media /laboratory-configuration/media (+ evaluation), solutions /preparation,
                                   working standards /working-standards, reference cryovials, biological waste
  Identification ................. /identification/open · /identification/queues
  Environmental monitoring ....... /em-analytics

REVIEW & QUALITY
  Review queue (new view) ........ filtered My Work / workspace data: results awaiting technical review
  Approval queue (new view) ...... filtered My Work / workspace data: samples awaiting release
  OOS / OOT investigations ....... /oos-tracking (+ trends)
  Quality events ................. /quality (+ trends)
  Audit trail reviews ............ /audit-trail-reviews
  Monitoring plan ................ /monitoring-plan
  Competency ..................... /competency/matrix · /competency/my

DOCUMENTS
  Library · My reading list · Training matrix · Compliance dashboard · Needs reassignment · Document audit trail
  (Document configuration moves to LABORATORY CONFIGURATION or ADMINISTRATION — decision Q3)

INVENTORY             [same lab switcher]
  Materials stock ................ /inventory/materials
  Equipment inventory ............ /inventory/equipment

REPORTS & ANALYTICS
  Reports ........................ /reports (overview, record search, media GPT, reference strains, control charts, performance)
  ERP messages ................... /erp/messages          (moved out of HOME, finding N10)

LABORATORY CONFIGURATION   (Section Head; permission-filtered)
  Master data .... Items · Specifications (now findable, N6) · Test masters (per lab) · Organisms (N7) · Master testing materials · Master data workbook
  Methods ........ HPLC methods · Equation types · Solutions master
  Lab setup ...... Equipment · Instruments · Chromatography columns · Label formats · Receiving configuration · Water · Environmental monitoring · After cleaning
  Rules .......... Working hours · Escalation rules · OOS templates · Quality configuration · Retention rules
  Customers

ADMINISTRATION        (System Administrator; permission-filtered)
  People & access . Users · Roles · Access review · Company sign-in
  System ........... Settings · Integrations · Organization · Jobs · Database overview · Error log
  Integrations ..... Service accounts · Webhooks · API access log · ERP mappings
  System audit trail
```

Account menu (unchanged place): profile, change password, signing password, language, messages, discussions, sign out. Messages/Discussions also get an unread count on a header icon (finding N9).

### What this fixes

| Finding | Fix in the new IA |
|---|---|
| N1 silent redirect | access-not-available page |
| N6, N7 orphans | Specifications, Organisms, Media evaluation, ERP mappings, trends get entries or tabs |
| N8 hidden admin tabs | every admin tab has a menu entry; all admin pages share one tab shell |
| N10 ERP in Overview | moved to Reports & Analytics / Administration |
| N11, N13 duplicated lab items | one entry + lab switcher |
| N12 three "Audit Trail" entries | renamed by scope: *System audit trail*, *Document audit trail*, *Audit trail reviews* |
| N15 naming | sentence case everywhere; group keys separated from labels and URL slugs |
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
| Q3 | Document Control configuration: under Laboratory configuration or Administration? | Laboratory configuration if Section Heads own document types; Administration if QA/IT does. Needs your answer. |
| Q4 | Lab switcher in the header (global) or per page? | Show scope globally. Pilot switching on lists only. Open records retain their own scope. See 09. |
| Q5 | Sample record page in this programme or later? | Later (Phase 4) — after shell, tokens and shared components. |
