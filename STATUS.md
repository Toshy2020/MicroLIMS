# MicroLIMS status

**Read this first** to answer "what is still there". Update it in the same PR as the work it describes (CLAUDE.md Rule 7.10): one line changes when a PR merges, an item starts or a decision is made. Dates are absolute. History stays in git; this file holds only what is current.

_Last updated: 2026-12-29, `main` at `b024e0ec` (merge of #218)._

`I:\` and `briefs\` paths exist only on the owner's Windows PC. A cloud session cannot read them: ask for the content instead of guessing it.

## In progress

| Item | Where | State |
|---|---|---|
| W5 UI modernization, Phase 3 (module by module): equipment pages (W5-3.7b), with a signed service status and due dates that only a signed calibration changes | branch `ui/w5-3-7b-equipment`, plan `docs/ui-modernization/07-implementation-roadmap.md` | Built, committed locally 2026-12-29, not pushed. Next: audit history table, laboratory configuration. Before Phase 3 closes: Arabic texts and the user manual |
| Protect `main` on GitHub (require a PR and the CI checks) | GitHub settings, owner only | Not done |

## Open decisions (need the user)

| Item | Question |
|---|---|
| CONF-060 | Do voided samples count when numbering references? (site QA) |
| QA wording | URS-MDM-017/022 list 6 label types, the code has 8; URS-NTF-019 on how unavailable favourites appear |

## Recently merged

| PR | What | Date |
|---|---|---|
| #218 | W5 Phase 3 so far: administration, communication, reports and KPI, stability, retention, identification, ERP, signature windows on each signer's own screen, Materials Stock | 2026-12-28 |
| #217 | Faster tests and CI: PostgreSQL tests in 8 parallel parts, CI test jobs side by side | 2026-12-25 |
| #216 | W5 UI modernization Phases 0-2 and GMP fixes up to G89 | 2026-12-24 |
| #215 | Search box no longer erases typed letters; the local gate runs on Linux | 2026-12-22 |
| #214 | Claude setup: CLAUDE.md split into `.claude/rules/`, project hooks and settings, Rule 6.5 (no optimistic UI) | 2026-12-22 |
| #213 | Process guardrails: local gate, pre-push hook, test-data ratchet, lessons log, this file | 2026-12-16 |
| #212 | W5-0: UI modernization audit and execution plan onto `main` (docs only) | 2026-12-16 |
| #211 | RTM baseline lock (High gaps block CI) + MediaPage search flake fix | 2026-12-16 |
| #210 | RTM: browser-only FS entries count OQ + passing frontend tests; High gaps 0 | 2026-12-16 |
| #209 | Arabic keys for G2/W4, glossary terms | 2026-12-16 |
| #202-#208 | Post-R6 leftovers W0-W4, CONF-251/252, FS reconciliation | 2026-12-12 to 2026-12-16 |

## Not ours

- PR #148 (database performance remediation plan, draft): leave alone.
- Worktrees under `I:\MicroLIMS\.claude\worktrees\` belong to other sessions.

## Where the detail lives

- Programme history and decisions: `briefs\HANDOFF-*.md` (newest first), the plans in `docs/superpowers/plans/`.
- Repeated mistakes and the checks that stop them: `docs/process/lessons-learned.md`.
- How "done" is decided: `scripts/gate/gate.ps1` (CLAUDE.md Rule 7.6).
