# MicroLIMS status

**Read this first** to answer "what is still there". Update it in the same PR as the work it describes (CLAUDE.md Rule 7.10): one line changes when a PR merges, an item starts or a decision is made. Dates are absolute. History stays in git; this file holds only what is current.

_Last updated: 2026-12-16, `main` at `65fd2ce3` (merge of #212)._

## In progress

| Item | Where | State |
|---|---|---|
| W5 UI modernization, Phase 0 (characterization tests before any visual change) | worktrees `I:\MicroLIMS-wt-r4\w5-0-*`, plan `briefs\W5-execution-plan.md` (v2, approved 2026-12-16) | Lanes 0.1, 0.2, 0.2b, 0.3a, 0.3b in progress; local until the user says push |
| Process guardrails (local gate, pre-push hook, test-data ratchet, lessons log, this file) | branch `chore/process-guardrails` | Built 2026-12-16; awaiting the user's review |

## Open decisions (need the user)

| Item | Question |
|---|---|
| CONF-060 | Do voided samples count when numbering references? (site QA) |
| QA wording | URS-MDM-017/022 list 6 label types, the code has 8; URS-NTF-019 on how unavailable favourites appear |

## Recently merged

| PR | What | Date |
|---|---|---|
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
