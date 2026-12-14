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

# Backup and restore

## 1. Purpose

Produce backups and demonstrate recovery in an approved test environment.

## 2. Scope

Managed backup schedules, backup verification and restore tests.

## 3. Responsibilities

[SITE TO DEFINE: backup operator, restore tester and approver] own the operations and review.

## 4. Definitions

A BackupRun is a best-effort record of a database dump attempt. A restore test is a separate verification.

## 5. Procedure

1. Schedule `scripts/DatabaseBackup/backup.sh` through the approved scheduler at [SITE TO DEFINE: backup schedule and recovery objectives]. Confirm [SITE TO DEFINE: host, scope, secure backup location and off-site handling].
2. Check the backup job exit status and output file. Compare with the latest BackupRun in the admin database overview when available. Investigate missing run records and failed files under [SITE TO DEFINE: failure escalation].
3. Verify the backup against [SITE TO DEFINE: backup file checks and applicable external storage or configuration backups].
4. At [SITE TO DEFINE: restore-test frequency], use the approved isolated target and test plan. Review the connection and target before using `scripts/Restore/restore.sh`. The supplied script targets a fixed local database and cleans existing objects.
5. Complete [SITE TO DEFINE: restored record, audit and application acceptance checks]. Record the target, backup ID, outcome and reviewer decision.

## 6. Records

Keep scheduler logs, dump identifiers, last run status, and approved restore evidence for [SITE TO DEFINE: retention and location].

## 7. References

`scripts/DatabaseBackup/backup.sh`, `scripts/Restore/restore.sh`, `BackupRun` and `DatabaseOverviewService`.

## 8. Change history

| Version | Effective date | Change | Approved by |
|---|---|---|---|
| | | | |
