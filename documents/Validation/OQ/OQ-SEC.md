# OQ-SEC Application Security and Access Control Operational Qualification

Status **Draft**

Use isolated qualification records and retain evidence under the assigned execution record.

## Acceptance criteria on hold

Hold the disputed lockout/reset semantics and recovery exceptions (CONF-036 to CONF-039) and site MFA rollout and company sign-in policy questions (CONF-188, CONF-191, CONF-192, CONF-194 to CONF-196). URS-SEC-030 describes a cap for company sign-in generally, while FS-SEC-036 applies it only in OpenID Connect mode. Hold any Active Directory cap acceptance criterion until that scope is resolved. Use existing configured limits and a site-approved provider for the remaining checks.

### OQ-SEC-01

**ID:** OQ-SEC-01

**Requirements:** URS-SEC-001, URS-SEC-002, URS-SEC-003, URS-SEC-004, URS-SEC-010, URS-SEC-011

**Objective:** Verify local sign-in, access revocation and security evidence.

**Preconditions and test data:** Disposable active, disabled and locked accounts, configured authentication settings, separate browser sessions, and an administrator permitted to use Users, Roles and System Audit Trail.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | At sign-in compare the response for an unknown, disabled and locked account and a wrong password. On an active fixture reach the configured lockout threshold and inspect its existing session. | Sign-in refusals are generic. Lockout ends the affected session, and the attempts can be reconciled in Security Events and Login History. | | | |
| 2 | From Users use Sessions to list and revoke active sessions with a reason, then try access and refresh from each affected session. On another fixture exercise a successful refresh, prior-token refusal and sign-out. | Only active sessions are listed. Revocation is recorded with a reason. Rotation invalidates the previous refresh token and sign-out ends the selected session. | | | |
| 3 | As administrator alter a fixture's role or permissions in Users or Roles and challenge its existing access. Unlock the locked fixture using Users. | Existing access is revalidated and stale rights are refused. An authorized unlock restores ability to sign in with valid credentials. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-SEC-02

**ID:** OQ-SEC-02

**Requirements:** URS-SEC-005, URS-SEC-006, URS-SEC-007, URS-SEC-008

**Objective:** Verify password change and recovery controls.

**Preconditions and test data:** Isolated accounts with configured password policy and history, a qualification mail sink and a Users administrator with isolated test identities.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Use Change Password with a wrong current credential, a policy-rejected password and a recent password, then use acceptable credentials. | The first three changes are refused. The valid change ends prior sessions. | | | |
| 2 | Request password reset for a known and unknown account, redeem the known fixture token, and separately test expired and previously used tokens. | The request response does not disclose account existence. Only an unexpired, unused token changes the password. | | | |
| 3 | In Users use administrator recovery for a separate account with a documented reason. Challenge self-recovery, wrong tries and reuse using approved fixtures. | Self-recovery and invalid or consumed codes are refused. The permitted issuance and recovery can be reconciled to the target and acting administrator. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-SEC-03

**ID:** OQ-SEC-03

**Requirements:** URS-SEC-013, URS-SEC-014

**Objective:** Verify independent QA access and access review.

**Preconditions and test data:** A QA user, an administrator with Access.Review, a role available for incompatible-grant testing and signed access-review fixtures.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Roles challenge a forbidden grant combination. As QA read a different section's record and attempt a write requiring membership. | The grant and the write are refused. Authorized QA reading is available across sections. | | | |
| 2 | In Access Review attempt a finding and signing as the administrator while an eligible QA signer exists. Repeat on an isolated fixture with no active unlocked signer, then exercise an independent QA review. | The available signer blocks administrator decisions. The permitted fallback works only without an eligible signer, and QA can record and sign an eligible review. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-SEC-04

**ID:** OQ-SEC-04

**Requirements:** URS-SEC-015, URS-SEC-016, URS-SEC-017, URS-SEC-018, URS-SEC-019

**Objective:** Verify second-factor readiness, use and recovery.

**Preconditions and test data:** Disposable account and administrator fixtures, current test authenticator, isolated mail sink, approved short timing fixtures and approved key-management evidence.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Settings challenge enabling required MFA without two ready administrators, then with the required accounts. Review startup and key-rotation qualification evidence. | The unready switch is refused. The ready switch follows the configured policy. Evidence shows startup refuses required operation without keys and encrypted factors remain usable across approved key rotation. | | | |
| 2 | At sign-in use the offered verification or enrollment screen. Check an allowed time step, a clearly out-of-window code, and reuse of accepted code and challenge on fixture attempts. | Only valid, unused verification succeeds and the resulting session is marked MFA-verified. | | | |
| 3 | Use the recovery-code option for a disposable account, attempt reuse, and regenerate codes through Profile with current credentials. | A used code is refused on reuse, use triggers notification, and regeneration replaces the prior set. Qualification evidence shows storage contains only hashes. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-SEC-05

**ID:** OQ-SEC-05

**Requirements:** URS-SEC-020, URS-SEC-021, URS-SEC-022

**Objective:** Verify device trust revocation, factor administration and audit boundaries.

**Preconditions and test data:** Disposable authenticator fixtures, trusted browsers, a Users administrator, and an account with a permitted signed action in Settings.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Use the trusted computer option at sign-in, then revoke it from Profile or Users → Sessions. Repeat with a fixture password change or factor reset. | A currently trusted browser is recognized. After revocation or the account change, that browser must verify the second factor again. | | | |
| 2 | In Users attempt reset and hardware-token assignment for the acting administrator and for an authorized separate account with a reason. | Self-actions are refused. Authorized actions appear in both audit trails with actor, target and reason. | | | |
| 3 | Challenge configured second-factor failures and review Security Events, Login History and System Audit Trail. Complete the permitted electronic signature in Settings with the MicroLIMS credential. | Failure attempts affect the challenge and applicable lockout and appear in security evidence without secret values. The signature uses its separate password verification. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-SEC-06

**ID:** OQ-SEC-06

**Requirements:** URS-SEC-023, URS-SEC-025, URS-SEC-026, URS-SEC-027, URS-SEC-028

**Objective:** Verify company sign-in activation, linking and emergency access.

**Preconditions and test data:** A site-approved qualification provider, linked and unlinked identities, an MFA-ready emergency administrator, a small import file with valid and invalid rows and matched prior/reissued subject fixtures.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Company sign-in challenge each readiness blocker, test the approved connection, and switch on only when the specified prerequisites are present. Exercise switch-off after the other steps. | Blocked activation leaves the existing mode in effect. The configured mode can be enabled once ready and switched off through the authorized action. | | | |
| 2 | Preview the link file in Company sign-in and apply eligible links with a reason. At sign-in challenge unlinked and changed subjects, then exercise explicit relink from Users on a separate eligible fixture. | Preview identifies valid and invalid rows. No unlinked or mismatched identity can access the old account. An authorized relink is recorded with the reason. | | | |
| 3 | At sign-in challenge ordinary local access while company sign-in is on, then use an emergency administrator and its second factor. | Ordinary local access is refused. The emergency session requires its second factor and produces the security event and administrator notification. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-SEC-07

**ID:** OQ-SEC-07

**Requirements:** URS-SEC-024, URS-SEC-029, URS-SEC-030, URS-SEC-031

**Objective:** Verify signing separation, credential handling and eligible company session lifetime.

**Preconditions and test data:** Company-linked test users, approved company sign-in mode fixtures, a MicroLIMS role and section assignment distinct from provider groups, and site-approved session cap and directory leaver evidence.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Sign in with the company fixture and, when prompted, set a MicroLIMS signing password. In Settings attempt a signed action with the company password, then with the MicroLIMS signing password. | The company password cannot sign. The separate signing password can sign the action, and review of the approved credential evidence finds no company password stored in application or audit data. | | | |
| 2 | Compare the signed-in account's effective role, sections and permissions with the MicroLIMS configuration. Inspect OpenID Connect refresh behavior on either side of the configured cap and review the Active Directory leaver qualification evidence. | Effective access matches MicroLIMS grants. OpenID Connect refresh succeeds before the cap and is refused after it. Disabled or missing directory accounts are deactivated and their sessions revoked, and lookup failure leaves the account and sessions unchanged. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
