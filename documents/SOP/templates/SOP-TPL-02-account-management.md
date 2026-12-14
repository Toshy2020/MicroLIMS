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

# Account management

## 1. Purpose

Manage access from initial request through disablement and review.

## 2. Scope

MicroLIMS accounts, permissions, section assignments, resets and access reviews.

## 3. Responsibilities

[SITE TO DEFINE: access request approver] approves the level of access. The System Administrator implements it. QA reviews the access snapshot.

## 4. Definitions

An access snapshot records users and their access at capture time.

## 5. Procedure

1. Record the request and approval on [SITE TO DEFINE: access request form and workflow]. Include role, sections and reason.
2. In **User Management**, create the user with the approved sign-in method and reason. Deliver a Local initial password through [SITE TO DEFINE: secure credential handover]. A Local user changes it at first sign-in.
3. Apply the approved role and section assignments. Use **Roles** only for approved grant changes. Verify the saved access against the request.
4. In **User Management**, disable leavers and enter the reason. Check the saved status and record the change against the request.
5. Use the authorised reset or recovery action after [SITE TO DEFINE: identity verification]. Use **Unlock** on a locked account with a reason when approved.
6. Review the actual security values in **System Settings**. The server uses configured password and lock settings.
7. In **Access Review**, generate and export the snapshot at [SITE TO DEFINE: access review frequency]. QA records findings and signs the draft after checking independence. The service allows an administrator with `Access.Review` to decide and sign only when there is no active, unlocked holder of `Access.Review.Sign`. Document any use of that fallback under [SITE TO DEFINE: fallback approval and evidence]. Implement approved changes through User Management.

security.password.minimumLength — current default 8 characters — confirm
security.lockout.durationMinutes — current default 15 minutes — confirm
security.lockout.maxFailedAttempts — current default 5 attempts — confirm

## 6. Records

Keep access requests, decisions, the signed snapshot and change evidence for [SITE TO DEFINE: retention and restricted location].

## 7. References

[Users and roles](../../UserManual/reference/39-users-roles-administration.md), [MFA SOP draft](../SOP-Multi-Factor-Authentication.md).

## 8. Change history

| Version | Effective date | Change | Approved by |
|---|---|---|---|
| | | | |
