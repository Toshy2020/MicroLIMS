Template. Not an approved procedure until completed and approved by the site.

| Field | Value |
|---|---|
| Number | |
| Title | |
| Version | |
| Effective date | |
| Author | |
| Reviewer | |
| Approver | |

# Audit trail review

## 1. Purpose

Review attributable changes and follow up on findings.

## 2. Scope

Record-specific or period reviews of laboratory audit events and supporting security records when authorised.

## 3. Responsibilities

A user with `Audit.View` reads entries. The authorised reviewer with `Audit.Review` performs and signs the review. [SITE TO DEFINE: review assignment and independence rules].

## 4. Definitions

The laboratory audit trail records data changes. The security audit trail and sign-in history record security activity.

## 5. Procedure

1. At [SITE TO DEFINE: audit review frequency and triggers], set the record or period and select [SITE TO DEFINE: systems, event classes and sampling approach].
2. In **System Audit Trail** (**ADMINISTRATION**), filter by record, user, time or action as appropriate. Inspect identity, timestamps, reason and before/after values when present.
3. Use the audit CSV export when approved. Preserve its filters and check whether the export was truncated. The export function records an `AuditExported` event.
4. Use **Audit Trail Reviews** to start the formal review of the scope. Record findings against the evidence and route them to [SITE TO DEFINE: findings and escalation owner].
5. Enter the conclusion and sign from the account that started the review. Follow the approved process for resolving findings.

## 6. Records

Keep the review ID, signed conclusion, exported evidence and finding references for [SITE TO DEFINE: retention and location].

## 7. References

[Audit trail and change history](../../UserManual/reference/35-audit-trail.md).

## 8. Change history

| Version | Effective date | Change | Approved by |
|---|---|---|---|
| | | | |
