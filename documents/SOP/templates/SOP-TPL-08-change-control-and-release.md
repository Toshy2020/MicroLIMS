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

# Change control and release

## 1. Purpose

Keep system changes traceable from request to authorisation for use.

## 2. Scope

Software releases, migrations and configuration changes under the site's change control.

## 3. Responsibilities

[SITE TO DEFINE: change owner, installer, test reviewer and release approver] perform and approve their assigned steps.

## 4. Definitions

IQ is installation qualification. The RTM links requirements and verification evidence.

## 5. Procedure

1. In **Quality Events**, propose the change control when the system is the site's register. Record scope, reason and affected records.
2. Complete impact and risk assessment and record [SITE TO DEFINE: approval and rollback criteria]. Identify affected requirements and regression risks.
3. Run [SITE TO DEFINE: approved verification and acceptance plan]. Record CI evidence if relevant and update the RTM against the release under review.
4. Obtain the installation approval. Use [SITE TO DEFINE: approved installation and IQ runbook]. `deploy.sh` is a placeholder. `apply-migrations.sh` applies pending migrations to its configured target and requires an approved target and change window.
5. Complete IQ, confirm the running version in **About**, and issue the approved release note. Record the actual verification evidence and obtain [SITE TO DEFINE: release decision and communications].

## 6. Records

Keep approvals, exact version, risks, testing, traceability, IQ and release note for [SITE TO DEFINE: retention and location].

## 7. References

[Change Control](../SOP-Change-Control.md), [Validation](../../Validation/README.md), [RTM](../../Validation/Traceability/RTM.md), `.github/workflows/ci.yml`.

## 8. Change history

| Version | Effective date | Change | Approved by |
|---|---|---|---|
| | | | |
