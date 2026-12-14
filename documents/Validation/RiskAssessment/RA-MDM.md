# RA-MDM Master Data Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-MDM |
| Title | Master Data Risk Assessment |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | AI coding agent | Initial risk assessment for URS-MDM. |

## Risk assessment

Scores proposed — pending QA review. Severity (S), probability (P) and detectability (D) are scored from 1 to 3, with D = 3 the hardest to detect. RPN is S × P × D. High is 12 or greater, Medium is 6–11, and Low is below 6.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-MDM-001 | An unauthorized master-data write can affect regulated test selection and interpretation. | 3 | 2 | 2 | 12 | High | Write policies and authenticated queries gate access, while a plausible unauthorized change may need audit review to detect. | OQ-MDM-01 — Verify scoped and attributable master-data writes. |
| URS-MDM-002 | An editor can change the method used by another laboratory. | 3 | 2 | 2 | 12 | High | Configure-section guards protect test and workflow writes, while a change can look normal to the target laboratory. | OQ-MDM-01 — Verify scoped and attributable master-data writes. |
| URS-MDM-003 | A foreign laboratory specification change can affect release limits without its approval. | 3 | 2 | 2 | 12 | High | The specification service checks ownership through Test Master, while an unauthorized accepted change requires audit review. | OQ-MDM-01 — Verify scoped and attributable master-data writes. |
| URS-MDM-004 | Malformed, unassigned or duplicate limits can drive the wrong conformance outcome. | 3 | 2 | 3 | 18 | High | Validation and uniqueness checks reject invalid combinations, while a plausible stored row requires comparison to approved criteria. | OQ-MDM-02 — Verify controlled authoring, copy and historical limits. |
| URS-MDM-005 | An inconsistent method configuration can produce a misleading analytical result. | 3 | 2 | 3 | 18 | High | Workflow and equation validators constrain test settings, while a mismatched approved method can be hard to identify after execution. | OQ-MDM-02 — Verify controlled authoring, copy and historical limits. |
| URS-MDM-006 | Unexplained titration or moisture changes obscure how a regulated result was produced. | 3 | 2 | 2 | 12 | High | The test update checks reason length and the audit records the reason, which needs inspection after saving. | OQ-MDM-02 — Verify controlled authoring, copy and historical limits. |
| URS-MDM-007 | A gap or multiple final steps can skip required laboratory work or block completion. | 3 | 2 | 2 | 12 | High | Step-order and final-step validation reject inconsistent workflows, while a complete but wrong sequence needs fixture comparison. | OQ-MDM-02 — Verify controlled authoring, copy and historical limits. |
| URS-MDM-008 | Deleting in-use data can detach historical laboratory evidence. | 3 | 2 | 2 | 12 | High | Reference guards refuse deletion and freezing retains items, while residual references require targeted comparison. | OQ-MDM-01 — Verify scoped and attributable master-data writes. |
| URS-MDM-009 | A stale form can silently restore obsolete methods or specifications. | 3 | 2 | 2 | 12 | High | Version checks protect supported writes with a version, while an overwrite may look like a valid newer value. | OQ-MDM-01 — Verify scoped and attributable master-data writes. |
| URS-MDM-010 | Missing attribution or values can make a master-data change impossible to reconstruct. | 3 | 2 | 3 | 18 | High | Automatic audit captures writes, while detecting loss requires comparison with the changed records. | OQ-MDM-01 — Verify scoped and attributable master-data writes. |
| URS-MDM-011 | Not GxP — not assessed | | | | | | | |
| URS-MDM-012 | A partial or unsigned workbook load can change multiple laboratory controls without a reliable source record. | 3 | 2 | 3 | 18 | High | Signed transactional import and stored file checksum preserve traceability, while partial drift needs reconciliation with every workbook row. | OQ-MDM-03 — Verify atomic configuration loading and independent activation. |
| URS-MDM-013 | Unverified workbook data can become selectable for regulated work. | 3 | 2 | 3 | 18 | High | The verification gate keeps new records inactive until a second signer approves them, while early availability can be hard to distinguish from approved data. | OQ-MDM-03 — Verify atomic configuration loading and independent activation. |
| URS-MDM-014 | Invalid CoA ordering can misplace report rows within their configured group. | 2 | 2 | 1 | 4 | Low | The Test Master exposes a bounded order, so a bad value or incorrect display sequence is directly observable. | Save boundary, blank and invalid CoA order values in Test Master and inspect certificate ordering. |
| URS-MDM-015 | An incorrect monitoring configuration can suppress a required alert or action. | 3 | 2 | 3 | 18 | High | Configuration services validate scopes and relationships, while a plausible but wrong limit needs comparison with the site fixture. | OQ-MDM-04 — Verify site-configured monitoring limits and media evaluation settings. |
| URS-MDM-016 | An incorrect media evaluation setup can apply the wrong approved challenge or condition. | 3 | 2 | 3 | 18 | High | Media configuration references approved conditions and challenges, while omissions may only surface on evaluation. | OQ-MDM-04 — Verify site-configured monitoring limits and media evaluation settings. |
| URS-MDM-017 | A label for the wrong identity or symbology can misidentify material used in testing. | 3 | 2 | 2 | 12 | High | Prefix and encoding rules and the assigned-code gate control rendering, while verifying correctness requires decoding. | OQ-MDM-05 — Verify label identity, signed-in scope and scan-to-select controls. |
| URS-MDM-018 | An unauthorized or unreadable print can lead to improper record labeling. | 3 | 2 | 2 | 12 | High | Type-specific permissions, copy bounds and renderer fit checks gate output, while physical readability needs inspection. | OQ-MDM-05 — Verify label identity, signed-in scope and scan-to-select controls. |
| URS-MDM-019 | Unattributed duplicate labels can be applied to the wrong physical record. | 3 | 2 | 3 | 18 | High | Reprint permissions, reason and sequential marks preserve attribution, while an unmarked duplicate can look original. | OQ-MDM-05 — Verify label identity, signed-in scope and scan-to-select controls. |
| URS-MDM-020 | A print without immutable evidence or a logged failed print can compromise custody reconstruction. | 3 | 2 | 3 | 18 | High | Append-only rows and audit events are committed after rendering, while discrepancies require comparing rendered and stored evidence. | OQ-MDM-05 — Verify label identity, signed-in scope and scan-to-select controls. |
| URS-MDM-021 | Changing a labeled asset identity or associating the wrong instrument can break barcode traceability. | 3 | 2 | 2 | 12 | High | The link uniqueness, printed-code guard and versioned format settings protect identity, while links and saved versions need reconciliation. | OQ-MDM-05 — Verify label identity, signed-in scope and scan-to-select controls. |
| URS-MDM-022 | An incorrect or overly broad scan result can reveal or select another record. | 3 | 2 | 2 | 12 | High | The resolver scopes record types and readable matches and reports ambiguity, while colliding codes require controlled fixtures. | OQ-MDM-05 — Verify label identity, signed-in scope and scan-to-select controls. |
| URS-MDM-023 | A scan can select the wrong record or unusable material for an analytical step. | 3 | 2 | 3 | 18 | High | Picker membership, type, usability and linked-instrument checks validate the resolved record, while a wrong compatible selection may look plausible. | OQ-MDM-05 — Verify label identity, signed-in scope and scan-to-select controls. |
| URS-MDM-024 | Camera decoding or shutdown failure can leave scanning unavailable or the stream active. | 2 | 2 | 2 | 8 | Medium | The camera path selects native or bundled decoding and stops the stream on detection or close, which requires device observation. | Using an approved HTTPS tablet, verify both supported barcode formats, local fallback and stream closure. |
| URS-MDM-025 | A partial or unreviewed paste can propagate wrong laboratory configuration across many rows. | 3 | 2 | 3 | 18 | High | The preview blocks invalid rows and the server commits batches atomically, while partial updates may require a complete inventory comparison. | OQ-MDM-03 — Verify atomic configuration loading and independent activation. |
| URS-MDM-026 | A wizard can save different values than the reviewed draft or lose a regulated setting. | 3 | 2 | 2 | 12 | High | Review, touched values and existing save validations control submission, while parity requires payload comparison. | OQ-MDM-02 — Verify controlled authoring, copy and historical limits. |
| URS-MDM-027 | Not GxP — not assessed | | | | | | | |
| URS-MDM-028 | A consequential change can proceed without an explanation attributable to the editor. | 3 | 2 | 3 | 18 | High | The server detects open use and records the mandatory reason, while omissions require audit comparison. | OQ-MDM-02 — Verify controlled authoring, copy and historical limits. |
| URS-MDM-029 | Removing or reusing a referenced specification can change past or current conformance. | 3 | 2 | 3 | 18 | High | Retirement preserves references and blocks affected recording, while verifying unchanged historical results requires comparison. | OQ-MDM-02 — Verify controlled authoring, copy and historical limits. |
| URS-MDM-030 | Copying protected identity or calibration details can confuse two records. | 3 | 2 | 2 | 12 | High | Preview and copy models reset protected fields, while hidden carryover requires saved-record inspection. | OQ-MDM-02 — Verify controlled authoring, copy and historical limits. |
| URS-MDM-031 | Not GxP — not assessed | | | | | | | |
| URS-MDM-032 | Not GxP — not assessed | | | | | | | |
| URS-MDM-033 | Not GxP — not assessed | | | | | | | |
| URS-MDM-034 | Recording or displaying the wrong SOP revision can misrepresent the method actually used. | 3 | 2 | 3 | 18 | High | First-write capture and immutability protect the stored reference, while a later revision can mask the error without historical comparison. | OQ-MDM-06 — Verify first-recorded SOP revision and later notices. |
