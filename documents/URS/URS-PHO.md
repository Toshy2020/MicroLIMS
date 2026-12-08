# URS-PHO Plate and Evidence Photos User Requirements Specification

| Field | Value |
|---|---|
| Document number | URS-PHO |
| Title | Plate and Evidence Photos User Requirements Specification |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent, draft from F2 |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-08 | AI coding agent | Initial draft from F2 design specification and confirmed decisions. |

## Requirements

### URS-PHO-001
**Requirement:** Capture and upload plate evidence photos linked to count test readings, pathogen workflow step results, environmental monitoring / water / after-cleaning sample locations, media evaluation challenges, or pre-save pending targets, storing the original file bytes unaltered alongside a server-computed SHA-256 hash, uploader identity, UTC receipt timestamp, optional caption, and optional device capture timestamp.
**GxP:** Yes
**Status:** Active

### URS-PHO-002
**Requirement:** Validate uploaded photo files server-side by extension, declared MIME type, magic-byte signature, and maximum size (default 25 MB), reject unreadable or corrupt images, generate upright display and thumbnail JPEG derivatives honoring EXIF orientation without altering the original file, and deduplicate repeated uploads of the same SHA-256 hash to the same target.
**GxP:** Yes
**Status:** Active

### URS-PHO-003
**Requirement:** Protect evidence photo records against deletion, truncation, and unauthorized edits at the database level, permitting only one-time binding of a pending photo to its saved reading and one-time voiding with a mandatory reason, while keeping voided photos visibly marked in listings and auditing every original photo download.
**GxP:** Yes
**Status:** Active

### URS-PHO-004
**Requirement:** Enforce laboratory-section scope, test-execution permissions, analyst competency gates, and lifecycle lock rules on evidence photo actions: require an added-later reason once a reading is recorded, mark added-later photos for reviewers, and refuse both uploads and voids once the owning sample section is approved/closed or the media evaluation is completed.
**GxP:** Yes
**Status:** Active

### URS-PHO-005
**Requirement:** Allow Section Heads to configure photo requirements per test workflow step and per laboratory section and media evaluation type (growth promotion, indication/inhibition, enrichment characteristics), refuse result recording when a required non-voided photo is absent, atomically bind pending photos upon save, and snapshot the active requirement onto each reading so later configuration changes do not alter historical records.
**GxP:** Yes
**Status:** Active
