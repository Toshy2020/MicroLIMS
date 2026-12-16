# Current-UI screenshots (baseline before modernization)

**Captured:** 2026-12-09, `origin/main` `030ffa7a`, local API + Vite dev server against a **disposable database with fake data only** (created through the application's own API/UI, so audit trails and signatures are real). Never production. Browser: headless Brave via `playwright-core`. Times shown in the UI are Africa/Cairo (EET).

**This folder holds a curated set** of 22 screens in light and dark at 1440 × 900 (full-page), plus three at 768 × 1024. The full capture (~1,030 PNGs across 6 roles, 457 route/role rows, ~150 MB) was kept outside the repository; its index with per-screen observations, console errors and data state is `full-capture-index.md` (file names there refer to the external set).

File name: `<role>--<NNN>-<screen>-<light|dark>[-768].png`.

| Screen | Role | Files | What to look at |
|---|---|---|---|
| Sign in | anonymous | `anon--500-login-*` | auth page owns its own heading style |
| My Work | Analyst | `analyst1--002-my-work-*` (+ `-768`) | queue grouping; the home for every role |
| Analyst dashboard | Analyst | `analyst1--001-dashboard-*` | own tiles vs `KpiStrip` |
| Microbiology workspace | Analyst | `analyst1--014-microbiology-workspace-*` (+ `-768`) | ~110 px rows; dark table header `#424242` off-palette; "+ + New Sample"; columns cut at 768 px |
| New sample wizard | Analyst | `analyst1--504-receiving-new-sample-wizard-*` | dialog chrome |
| Test workflow (TAMC) | Analyst | `analyst1--508-micro-workspace-test-workflow-dialog-TAMC-*` | the 1,553-line bench dialog |
| Global search | Analyst | `analyst1--516-my-work-global-search-*` | Ctrl+K — keep |
| Collapsed sidebar rail | Analyst | `analyst1--518-my-work-sidebar-collapsed-*` | keep |
| Review section of sample summary | Reviewer | `reviewer1--800-…`, `reviewer1--801-…` | client-written meaning sentence (gap G2); review decision below the fold; "Open Printable Report" outweighs disabled "Submit Review" |
| Section Head dashboard | Section Head | `sectionhead1--001-dashboard-*` | |
| Receive sample register | Section Head | `sectionhead1--013-receiving-*` (+ `-768`) | doubled status vocabulary; locked Approve/Review look like faded primary buttons |
| Void confirmation | Section Head | `sectionhead1--604-receiving-void-confirmation-*` | signed void with reason — keep |
| Items configuration | Section Head | `sectionhead1--050-laboratory-configuration-items-*` | configuration pattern |
| Test master | Section Head | `sectionhead1--024-laboratory-configuration-test-master-*` | |
| QA approval signature | QA | `qa1--804-qa-approval-signature-dialog-*` | second-signature path |
| Document library | QA | `qa1--805-document-control-library-*` | most divergent module |
| OOS tracking | QA | `qa1--034-oos-tracking-*` | |
| Users | System Admin | `admin--095-admin-users-*` | create form permanently above the list; persistent second-factor banner |
| Roles | System Admin | `admin--102-admin-roles-*` | |
| Items as System Admin | System Admin | `admin--048-laboratory-configuration-items-*` | System Administrator sees lab Items edit/delete (finding G10) |
| Audit trail search | System Admin | `admin--614-audit-search-with-filters-*` | table clipped right; raw `xmin` values in diffs; UTC/EET labels mixed |

## Runtime findings (from the full capture)

| # | Finding |
|---|---|
| R1 | Sidebar is ~2,000 px tall for a Section Head (70+ links, 9 groups); several lab/config pairs use near-identical icons. |
| R2 | Persistent yellow "Second-factor setup required" banner pushes every page down (users in the enforcement window). |
| R3 | Locked actions (Approve/Review) render as faded primary buttons with the reason in small text beneath — easy to miss. |
| R4 | Register: doubled status vocabulary (Pending Approval vs Under Approval; "Voided" twice; "Awaiting test selection" twice); rows ~110-130 px tall; at 768 px the Tests and Next Action columns are cut off. |
| R5 | Dialog chrome varies (title colour, radius); repeated "Step 1 of 2"; "Code * *" double required marker; "+ + New Sample" double plus. |
| R6 | Sample Summary: generic title; three status labels that disagree; "No lifecycle events yet" although history exists; review decision below the fold. |
| R7 | Admin Users: create form always expanded; action icons clipped; three tab rows stacked (admin tabs, page, Active/Inactive). |
| R8 | Audit trail table clipped at the right edge; user names wrap to six lines; long upper-case action chips overflow; raw `xmin` row versions in change diffs; UTC and EET labels both used. |
| R9 | System Administrator sees laboratory Items edit/delete controls and Microbiology tabs — the System vs Laboratory administration boundary (CLAUDE.md Frozen Principle 3) is not visible in the UI. Refused routes redirect silently. |
| R10 | Heuristic DOM checks over 383 page captures: 54 low-contrast text hits in light, 14 in dark; 111 pages with targets under 24 px; 55 pages without an `<h1>`; 10 pages with unlabelled inputs. These are automated heuristics, not a full WCAG audit — confirm each before fixing. |
| R11 | Every page logs a SignalR negotiation console error in this local setup (likely the dev origin/port; production behaviour not checked). |
| R12 | React warning on Admin Users create: `<div>` inside `<p>` / nested table element (hydration-type DOM nesting warning). |

## Not captured (data could not be created in the time box)

Microbiology incubating, count-entry and pathogen-chain states (media GPT needs a 72 h minimum reading time); water, EM and after-cleaning samples; HPLC/GC/ICP runs; titration; stability, OOS-trend and quality data; completed MFA enrolment. These screens need a longer-running seeded environment before Phase 3 reaches them.
