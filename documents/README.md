# Specification set index

This folder holds the user requirements (URS), functional specifications (FS), the calculation register and the list of conflicts for MicroLIMS. Every document is a draft. Only QA sets a document to Approved.

## Areas

Each of the 27 areas has one URS and one FS. Both are drafts. QLT (quality records) was added on 2026-11-25 ERP (SAP QM integration) on 2026-12-02, and STB (stability studies) on 2026-12-03.

| Area | URS file | FS file | Version | Status |
|---|---|---|---|---|
| RCV | `URS/URS-RCV.md` | `FunctionalSpecification/FS-RCV.md` | 0.1 | Draft 0.1 |
| MIC | `URS/URS-MIC.md` | `FunctionalSpecification/FS-MIC.md` | 0.1 | Draft 0.1 |
| PAT | `URS/URS-PAT.md` | `FunctionalSpecification/FS-PAT.md` | 0.1 | Draft 0.1 |
| WAT | `URS/URS-WAT.md` | `FunctionalSpecification/FS-WAT.md` | 0.1 | Draft 0.1 |
| ENV | `URS/URS-ENV.md` | `FunctionalSpecification/FS-ENV.md` | 0.1 | Draft 0.1 |
| ACL | `URS/URS-ACL.md` | `FunctionalSpecification/FS-ACL.md` | 0.1 | Draft 0.1 |
| PHY | `URS/URS-PHY.md` | `FunctionalSpecification/FS-PHY.md` | 0.1 | Draft 0.1 |
| INS | `URS/URS-INS.md` | `FunctionalSpecification/FS-INS.md` | 0.1 | Draft 0.1 |
| MED | `URS/URS-MED.md` | `FunctionalSpecification/FS-MED.md` | 0.1 | Draft 0.1 |
| SOL | `URS/URS-SOL.md` | `FunctionalSpecification/FS-SOL.md` | 0.1 | Draft 0.1 |
| CRY | `URS/URS-CRY.md` | `FunctionalSpecification/FS-CRY.md` | 0.1 | Draft 0.1 |
| WST | `URS/URS-WST.md` | `FunctionalSpecification/FS-WST.md` | 0.1 | Draft 0.1 |
| INV | `URS/URS-INV.md` | `FunctionalSpecification/FS-INV.md` | 0.1 | Draft 0.1 |
| EQP | `URS/URS-EQP.md` | `FunctionalSpecification/FS-EQP.md` | 0.1 | Draft 0.1 |
| OOS | `URS/URS-OOS.md` | `FunctionalSpecification/FS-OOS.md` | 0.1 | Draft 0.1 |
| MON | `URS/URS-MON.md` | `FunctionalSpecification/FS-MON.md` | 0.1 | Draft 0.1 |
| REV | `URS/URS-REV.md` | `FunctionalSpecification/FS-REV.md` | 0.1 | Draft 0.1 |
| SIG | `URS/URS-SIG.md` | `FunctionalSpecification/FS-SIG.md` | 0.1 | Draft 0.1 |
| AUD | `URS/URS-AUD.md` | `FunctionalSpecification/FS-AUD.md` | 0.1 | Draft 0.1 |
| RPT | `URS/URS-RPT.md` | `FunctionalSpecification/FS-RPT.md` | 0.1 | Draft 0.1 |
| MDM | `URS/URS-MDM.md` | `FunctionalSpecification/FS-MDM.md` | 0.1 | Draft 0.1 |
| NTF | `URS/URS-NTF.md` | `FunctionalSpecification/FS-NTF.md` | 0.1 | Draft 0.1 |
| ADM | `URS/URS-ADM.md` | `FunctionalSpecification/FS-ADM.md` | 0.1 | Draft 0.1 |
| SEC | `URS/URS-SEC.md` | `FunctionalSpecification/FS-SEC.md` | 0.1 | Draft 0.1 |
| QLT | `URS/URS-QLT.md` | `FunctionalSpecification/FS-QLT.md` | 0.2 | Draft — pending approval |
| ERP | `URS/URS-ERP.md` | `FunctionalSpecification/FS-ERP.md` | 0.1 | Draft |
| STB | `URS/URS-STB.md` | `FunctionalSpecification/FS-STB.md` | 0.1 | Draft |

## Other documents

| Document | Location | Status |
|---|---|---|
| Calculation register | `DesignSpecification/CalculationRegister.md` | Draft |
| Conflicts list | `Conflicts.md` | Draft |
| SAP QM interface specification | `Interfaces/SAP-QM-Interface-Specification.md` | Draft |
| SAP QM integration risk assessment | `Validation/RiskAssessment/RA-ERP.md` | Draft |
| Stability study risk assessment | `Validation/RiskAssessment/RA-STB.md` | Draft |
| SOP draft outline (Label printing and handling) | `SOP/SOP-Label-Printing-And-Handling.md` | Draft outline |
| SOP draft outline (Multi-factor authentication) | `SOP/SOP-Multi-Factor-Authentication.md` | Draft outline |
| SOP draft outline (Company sign-in, single sign-on) | `SOP/SOP-Single-Sign-On.md` | Draft outline |
| SOP draft template (Deviation handling) | `SOP/SOP-Deviation-Handling.md` | Draft template — pending approval |
| SOP draft template (CAPA) | `SOP/SOP-CAPA.md` | Draft template — pending approval |
| SOP draft template (Change control) | `SOP/SOP-Change-Control.md` | Draft template — pending approval |
| SOP draft template (Complaint handling) | `SOP/SOP-Complaint-Handling.md` | Draft template — pending approval |
| User Manual | [UserManual](UserManual/README.md) | Draft |
| Manual screenshots | [Screenshots](Screenshots/SCREENSHOT_PLAN.md) | Draft |
| SOP templates | SOP/templates/ (planned) | Template |
| Document Control set (Releases 1a to 1d) | `DocumentControl/` (see `DocumentControl/README.md`) | Moved, unchanged |

## Counts (2026-11-13)

The ERP area adds seven URS entries and seven FS entries. These are outside the snapshot below.

- URS entries: 271
- FS entries: 286
- Calculation register rows (CALC): 83
- Conflicts (CONF) entries: 108. Open: 103. Decided: 5. (This snapshot predates the quality entries.)
- QLT added 2026-11-25 and extended 2026-11-26 (D2 Task 9, the master-data change-control gate): 19 URS entries (URS-QLT-001..019) and 24 FS entries (FS-QLT-001..024). The R3 quality decisions are in Conflicts CONF-221 to CONF-241, all Decided or Fixed; CONF-242 was decided on 2026-12-03 and retains one named reportable retest with no averaging. The totals above are the 2026-11-13 snapshot and do not include QLT.

| Area | URS entries | FS entries |
|---|---|---|
| RCV | 12 | 12 |
| MIC | 12 | 11 |
| PAT | 12 | 13 |
| WAT | 8 | 7 |
| ENV | 5 | 4 |
| ACL | 8 | 7 |
| PHY | 15 | 16 |
| INS | 16 | 16 |
| MED | 12 | 12 |
| SOL | 9 | 8 |
| CRY | 10 | 11 |
| WST | 8 | 7 |
| INV | 10 | 11 |
| EQP | 12 | 14 |
| OOS | 2 | 2 |
| MON | 13 | 11 |
| REV | 12 | 10 |
| SIG | 4 | 5 |
| AUD | 10 | 12 |
| RPT | 9 | 8 |
| MDM | 24 | 35 |
| NTF | 5 | 5 |
| ADM | 12 | 12 |
| SEC | 31 | 37 |
| **Total** | **271** | **286** |

## Status of this set

- Every document is a Draft.
- An AI agent wrote these documents by reading the code.
- No statement has been verified by running the system.
- No pharmacopoeia or regulation reference is confirmed. Where a reference appears, it is marked "to be confirmed by QA".
- Only QA can set a document to Approved.
- The open conflicts are questions for the laboratory. They are not decisions.

## How to sign a document

1. Open the rendered document in the browser.
2. Print it and save the print as a PDF.
3. QA signs the PDF.
4. The signed copy is stored in Document Control.

## Open items for the site

1. Who is the QA reviewer and approver named in the document headers?
2. The document numbering your site uses (for example `ML-URS-001`), if it must follow an existing scheme.
3. The editions of USP, Ph. Eur. and BP in force at your site.

## Traceability coverage rule

A High-risk URS requires an OQ ID and a passing unit or PostgreSQL test for Covered status. If every FS entry linked to the URS is marked Browser only, a passing linked frontend test can satisfy the test requirement instead.

CI enforces the baseline in `scripts/docs/rtm-baseline.json`: the build fails if a URS listed there is no longer Covered, or if any High-risk URS is a Gap. When new requirements become Covered, add them with `build-rtm.mjs --update-baseline`, using the results of a full CI run.

## Templates and checks

- `_templates/URS-template.md` and `_templates/FS-template.md` hold the header table and the entry format.
- `node scripts/docs/check-documents.mjs documents` checks IDs, cross-references and headers. It skips `DocumentControl/` and `_templates/`.
