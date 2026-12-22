# System Administrator Role Guide

**Status** Draft. Complete site decisions and obtain approval before controlled use.

The seed grants administrative configuration and broad read access. Keep your own named account for routine administration. The seed does not grant execution, technical review or approval of laboratory data.

### Create and disable users
<!-- requirements: URS-ADM-001, URS-ADM-004 -->

**When:** An approved request authorises an account or a
leaver needs to lose access.

**Before you start:** Have the approved role, section,
sign-in method and reason.

1. Open **User Management**.

2. Create the account with its approved details and
   reason.

3. Arrange secure delivery of the initial credential
   through [SITE TO DEFINE: credential handover] .

4. For a leaver, open the account and select Disable.

5. Enter the reason and check the resulting status.

**The system checks:** `Users.Manage` is required. A Local
account must change its initial password. Server
continuity rules protect administrator access.

**What happens next:** The account is created or disabled
and the change is audited.

**More detail:** [39. Users roles administration](../reference/39-users-roles-administration.md)

#### Check the access request against the saved account

Match the selected role with the approved access
request. For a Local account use the approved
credential handover and ask the user to complete the
first sign-in password change.

Check the account state after the save. When disabling
an account, retain the reason, time, and account
identifier in the approved leaver record.

Use a separate user-management action for changing a
role or editing a profile. The server checks the
target, the acting user and continuity of
administrative access.

### Assign roles and sections
<!-- requirements: URS-ADM-003, URS-ADM-007 -->

**When:** An approved access change requires different
permissions or sections.

**Before you start:** Check the exact role and laboratory
assignment on the approval.

1. Open **User Management** and select the account.

2. Use the role change action for a new role.

3. Enter the reason and sign when prompted.

4. Open section assignment and save the approved
   laboratory scope.

5. Verify the resulting role and sections.

**The system checks:** User updates require `Users.Manage`
; editing role definitions requires `Roles.Manage`. The
service prevents conflicting administration and GxP
grants.

**What happens next:** The changed access takes effect
through server checks and token renewal as applicable.

**More detail:** [39. Users roles administration](../reference/39-users-roles-administration.md)

### Manage password and lock settings
<!-- requirements: URS-ADM-005, URS-SEC-002, URS-SEC-005 -->

**When:** An authorised security change or account
recovery is needed.

**Before you start:** Confirm the environment and approved
policy or identity verification.

1. Open **Settings** and review the Security
   settings.

2. Enter the approved password or lock setting and record
   the reason.

3. For a locked account, use Unlock in **User Management**
   and enter the reason.

4. Choose the site's approved password recovery path when
   a password must be reset.

**The system checks:** Settings require the settings
policy and user unlock requires `Users.Manage`. Password
reset and MFA reset are distinct actions.

**What happens next:** Settings and unlock actions are
auditable. A recovery case is complete when the user can
sign in under the approved process.

**More detail:** [05. Login session password](../reference/05-login-session-password.md)

#### Check the recovery path before closing a case

Distinguish an unlock from a forgotten password and
from an MFA problem. The actions change separate
account state.

For an emergency administrator account, use the
applicable environment's policy and the
sealed-envelope procedure. Review sign-in history and
security audit events with the approved reviewer.

Record the account, reason and recovery action. Keep
the password, recovery code and second factor out of
the supporting record.

### Prepare an access review
<!-- requirements: URS-SEC-014 -->

**When:** A periodic access review is due.

**Before you start:** Have the approved period label and
the responsible QA reviewer.

1. Open **Access Review**.

2. Generate a snapshot for the review period.

3. Inspect the review scope and export it when needed.

4. Give QA the review ID.

5. Implement approved account changes through User
   Management and retain the related decisions.

**The system checks:** The endpoint requires
`Access.Review`. If any active, unlocked user holds
`Access.Review.Sign`, the server requires that permission
to decide and sign. If no such user exists the service
allows an `Access.Review` holder to decide and sign,
subject to its other checks.

**What happens next:** The review stays Draft until an
eligible, independent signer signs it.

**More detail:** [39. Users roles administration](../reference/39-users-roles-administration.md)

### Change system settings
<!-- requirements: URS-ADM-008 -->

**When:** An approved environment change requires a
setting update.

**Before you start:** Have the setting key, approved value
and reason.

1. Open **Settings**.

2. Check the current value in the intended environment.

3. Enter the approved new value.

4. Enter the reason and confirm.

5. Refresh the view to check the saved value.

**The system checks:** The `System.ConfigureSettings`
policy controls access. The settings service validates
values and audits changes. GxP-relevant settings require
the acting administrator's password.

**What happens next:** Use the setting history to verify
the change and its attribution.

**More detail:** [39. Users roles administration](../reference/39-users-roles-administration.md)

#### Verify the environment and reason for a settings change

Check the environment name and the current setting
value before applying an approved change. Review the
displayed setting guidance and the permitted value
range.

If the setting is GxP-relevant, read the signature
meaning and confirm you are signing the intended
setting change.

Open the setting's history and check its before and
after values and reason against the approval. Record
the effective environment and verification result in
the change record.

### Check backups
<!-- requirements: URS-AUD-003 -->

**When:** A scheduled backup or restore test has been
reported.

**Before you start:** Have the approved environment and
operations evidence.

1. Open the database overview.

2. Check the last backup status and time against the
   backup log.

3. Ask the approved operator to verify the file and
   complete any restore test under the backup SOP.

4. Record the outcome in
   [SITE TO DEFINE: backup and restore register] .

**The system checks:** Backup run registration is
best-effort. The overview reports the latest recorded run
and cannot establish restorability.

**What happens next:** A restore-test record is produced
by the site's operations process.

**More detail:** [39. Users roles administration](../reference/39-users-roles-administration.md)

> **Note for reviewers:** Confirm the environment's
  deployment-specific backup job and database overview
  access with operations.

### Monitor application errors
<!-- requirements: URS-ADM-014 -->

**When:** A user reports an error or you are checking open
incidents.

**Before you start:** Have the approximate time, feature,
and any correlation identifier.

1. Check the application and server version in **About**.

2. Open **ADMINISTRATION** > **System** > **Error Log**.

3. Filter to the relevant period or status.

4. Open the matching incident and read the occurrences.

5. Record the resolution when investigation is complete.

6. Reopen the incident if further investigation is needed.

**The system checks:** The default grant includes
`System.ViewErrorLog`. The service groups captured errors
and can reopen a resolved incident on recurrence.

**What happens next:** The application incident status is
Open or Resolved. Track regulated impact through
[SITE TO DEFINE: quality event process] .

**More detail:** [40. Error monitoring](../reference/40-error-monitoring.md)

#### Reconcile a technical incident with user evidence

Ask for the affected record, user-visible message,
time zone and version in the site process. Identify
the incident through the matching time and correlation
details.

Review the occurrences before deciding that two
reports refer to the same failure. Check for a fresh
occurrence after marking an incident resolved.

If the issue may affect laboratory evidence, record
the link to the quality review or deviation and keep
the system incident available as technical evidence.

### Keep laboratory decisions with laboratory roles
<!-- requirements: URS-REV-012 -->

**When:** An administrator is asked to review, approve or
perform regulated laboratory work.

**Before you start:** Check the person's seeded and actual
grants.

1. Identify the requested laboratory action.

2. Refer it to an eligible user in the relevant section.

3. Use read access to gather evidence when authorised.

4. Use the administrator account only for the
   administrative correction if one is approved.

**The system checks:** Default administrator grants
exclude `TestWorkflow.Execute`, `Samples.Review` and
`Samples.Approve`. Role configuration guards incompatible
grants.

**What happens next:** The laboratory decision records the
eligible user's identity.

**More detail:** [04. Roles permissions](../reference/04-roles-permissions.md)
