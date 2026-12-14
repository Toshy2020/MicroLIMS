# Corrections from the role-guide and SOP review

Line references point to the source chapters before these edits.

| Chapter and original lines | Finding and correction | Code evidence |
|---|---|---|
| 02, lines 4–11 and 25–44 | Added the three later roles. Corrected the availability of security records, Monitoring Plan, Quality Events and permission-controlled receiving. | `RoleType`, `AuditSearchPage`, `AuditController`, `MonitoringPlanController`, `QualityEvents` routes and receiving controllers. |
| 04, lines 4–122 and 147–168 | Replaced the four-role, 50-permission account and all-permissions administrator claim with seven roles, 113 permission codes, enforcement status and seed grants. Updated the role wizard and receiving rules. | `RoleType`, `PermissionConstants`, `DbSeeder.SeedPermissionsAndGrants`, `SampleController`, `ReceiptLabGuard`, `CreateRolePage`. |
| 27, lines 320 and 499 | Removed System Administrator from the default HPLC/GC/ICP operator list. | `DbSeeder.SeedPermissionsAndGrants` and `PermissionConstants.SystemAdministratorGrants`. |
| 35, lines 25–30, 41, 61, 80–86 and 103 | Added QA to the Audit Trail defaults, stated the extra gate for security events and login history, and corrected search paging and CSV export. | `PermissionConstants.QaGrants`, `AuditController`, `AuditSearchPage`, `AuditExportService`. |
| 39, lines 79–90, 113–115, 131 and 155 | Corrected the e-mail reset flow, signed role changes, the password recovery refusal and the seven base-role options. | `AuthenticationController`, `AuthenticationService.ConfirmPasswordResetAsync`, `AdminPasswordRecoveryService`, `UserService.ChangeRoleAsync`, `CreateRolePage.BASE_TYPES`. |
| 43, lines 75 and 88 | Corrected administrator sign-off limits, built-in QA and the own-laboratory receiving requirement. | `PermissionConstants.SystemAdministratorGrants`, `RoleType` and the sample and monitoring receiving controllers. |
