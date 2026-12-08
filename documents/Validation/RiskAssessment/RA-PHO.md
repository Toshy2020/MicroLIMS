# RA-PHO Plate and Evidence Photos Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-PHO |
| Title | Plate and Evidence Photos Risk Assessment |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent, draft from F2 |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-08 | AI coding agent | Initial draft from F2 design specification and Lane 16 backend implementation. |

## Risk assessment

Site QA assigns the risk scores and classifications and approves the acceptance criteria.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-PHO-001 | Orphaned, mislinked, or altered original photo evidence | [SITE: severity] | [SITE: probability] | [SITE: detectability] | [SITE: RPN] | [SITE: classification] | Database check constraints enforce single target and context coherence; server writes original bytes unaltered and records server SHA-256 and UTC timestamp | Verify target links, context coherence constraints, and byte-identical original retrieval |
| URS-PHO-002 | Corrupt, unsupported, or misoriented image stored or duplicated on retry | [SITE: severity] | [SITE: probability] | [SITE: detectability] | [SITE: RPN] | [SITE: classification] | Server-side extension/MIME/magic-byte/size validation, SkiaSharp decode check and EXIF orientation transform on derivatives only, partial unique dedupe indexes | Challenge invalid types/sizes/corrupt bytes, EXIF orientations, and concurrent/sequential retry dedupe |
| URS-PHO-003 | Evidence photo deleted, silently overwritten, or re-voided | [SITE: severity] | [SITE: probability] | [SITE: detectability] | [SITE: RPN] | [SITE: classification] | Append-only PostgreSQL triggers (`trg_evidencephotos_immutable`, `trg_evidencephotos_no_truncate`), single-shot void with mandatory reason, audited original downloads | Challenge `UPDATE`, `DELETE`, `TRUNCATE`, second void, and verify download audit entries |
| URS-PHO-004 | Unauthorized section upload, missing added-later justification, or post-approval tampering | [SITE: severity] | [SITE: probability] | [SITE: detectability] | [SITE: RPN] | [SITE: classification] | Write section scope, `TestWorkflowExecute` policy, `ICompetencyGuard`, mandatory 10–1000 char added-later reason after lock, and hard-stop after section approval or media completion | Challenge cross-section access, competency refusal, missing added-later reason, and post-approval upload/void |
| URS-PHO-005 | Required plate photo bypassed by voiding, alternate recorder path, or config drift | [SITE: severity] | [SITE: probability] | [SITE: detectability] | [SITE: RPN] | [SITE: classification] | `PhotoRequirementService` wired across all workflow and session recorders, atomic pending binding, void exclusion, and `PhotoRequiredAtReading` snapshot | Challenge every recorder with missing and voided photos, pending binding, and post-reading config toggles |
