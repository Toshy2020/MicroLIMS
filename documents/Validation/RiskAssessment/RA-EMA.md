# RA-EMA Environmental Monitoring Analytics Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-EMA |
| Title | Environmental Monitoring Analytics Risk Assessment |
| Version | 0.2 |
| Status | Draft |
| Author | AI coding agent, draft from F1 |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-05 | AI coding agent | Initial draft from F1 and the lane 13 user decisions. |
| 0.2 | 2026-12-06 | AI coding agent | Added trend reports, flora, rule lifecycle, evaluation and firing effects. |

## Risk assessment

Site QA assigns the risk scores and classifications and approves the acceptance criteria.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-EMA-001 | Incorrect grade assignment or incomplete mapping | [SITE: severity] | [SITE: probability] | [SITE: detectability] | [SITE: RPN] | [SITE: classification] | Controlled grade list, complete audited mapping, and active grade validation after mapping | Challenge missing, duplicate, and invalid grade assignments and inspect the audit |
| URS-EMA-002 | Incorrect marker placement or lost drawing history | [SITE: severity] | [SITE: probability] | [SITE: detectability] | [SITE: RPN] | [SITE: classification] | Append-only drawing versions with byte hash, normalized coordinates, current marker version, and confirmation | Challenge refused file formats, historical drawing mutations, stale versions, and drawing replacement |
| URS-EMA-003 | Incorrect or unauthorized room state | [SITE: severity] | [SITE: probability] | [SITE: detectability] | [SITE: RPN] | [SITE: classification] | Map every stored verdict and apply precedence, including NeedsReview for unset or unresolved verdicts. Use laboratory dates, existing occurrence calculation, permissions, and section scope. Show Needs Review with an icon and a text label | Challenge every verdict, state precedence, date boundaries, due work, and out-of-scope access |
| URS-EMA-004 | Duplicate review or missing linked reading | [SITE: severity] | [SITE: probability] | [SITE: detectability] | [SITE: RPN] | [SITE: classification] | Serialized opening and idempotent links, room/source matching, stable origin sample, and system audit attribution | Challenge concurrent callers, foreign-room input, replay, and triggering-sample selection |
| URS-EMA-005 | Misleading trends, out-of-scope flora or unaudited exports | [SITE: severity] | [SITE: probability] | [SITE: detectability] | [SITE: RPN] | [SITE: classification] | Section-owned seasons, entry timestamp requirement, laboratory-date bounds, null empty recovery rates, final-isolate filter and bounded, audited CSV exports | Challenge disjoint Section Heads, shared rooms, dates, empty buckets, wrapped seasons and export logs |
| URS-EMA-006 | Retroactive evaluation or failed approval due to a trend error | [SITE: severity] | [SITE: probability] | [SITE: detectability] | [SITE: RPN] | [SITE: classification] | Append-only effective versions, section-owned rules, approval queue and bounded worker retries | Challenge reversed approvals, split periods, inactive rules and five evaluation failures with unrelated sections |
| URS-EMA-007 | Duplicate firing, lost evidence or premature alert | [SITE: severity] | [SITE: probability] | [SITE: detectability] | [SITE: RPN] | [SITE: classification] | Unique pattern key, atomic review and flags, immutable firing and flags, durable post-commit notification delivery | Challenge concurrent/replayed detections, failed transactions, failed notification delivery and correction after firing |
