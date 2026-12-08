# OQ-PHO Plate and Evidence Photos

Status **Draft**

Reference the applicable approved site procedures and attach objective evidence for every executed step.

### OQ-PHO-01

**ID:** OQ-PHO-01

**Requirements:** URS-PHO-001

**Objective:** Capture, upload, list, and report evidence photos across reading targets and sample reports (`FS-PHO-001`, `FS-PHO-006`)

**Preconditions and test data:** Open test orders for Count Reading, Workflow Step Result, Environmental/Water/After-Cleaning Sample Location, Media Evaluation Challenge, and pre-save Pending targets; valid JPEG/PNG/WEBP image files; signed Sample Summary and Certificate of Analysis test data.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Upload evidence photos across `CountReading`, `StepResult`, `Location`, `MediaChallenge`, and `Pending` targets with caption and device timestamp (`Upload_stores_byte_identical_original_derivatives_and_audit_for_every_target_kind`) and inspect live camera capture plus file-chooser fallback in browser UI (`captures with the keyboard, previews, limits the caption and uploads`, `provides the file fallback after camera permission is denied and validates files and the later reason`, `submits a successful camera capture, publishes the recorded photo, and closes`). | Server stores byte-identical originals under `evidence-photos/{yyyy}/{guid}/{sha256}{ext}` with lowercase SHA-256, byte size, uploader ID, UTC timestamp, and `AuditLogs` entries; live camera capture and file-chooser fallback both preview and upload cleanly, updating `onUploaded` and closing the dialog. | | | |
| 2 | Call `ListForSampleAsync` across readable and restricted sections (`ListForSampleAsync_FiltersByReadableSections_AndDeniesUnreadableSample`) and challenge caption/device timestamp lengths exceeding 200 / 100 chars (`Upload_refuses_caption_and_device_time_exceeding_max_length`). | Readable sections list sample photos in order and unreadable samples are denied; oversized caption or device timestamp is refused. | | | |
| 3 | Disconnect network or reject connectivity during bench capture, observe the queued item in `PhotoStrip`, restore connectivity (`adds a reconnected upload to the open gallery (controlled false)`, `uses an origin-wide lock for independent queue instances sharing IndexedDB`), and verify Sample Summary PDF export with `includePhotos=false` vs `includePhotos=true` and Certificate of Analysis export (`SummaryPdf_WithIncludePhotosTrue_EmbedsNonVoidedPhotosAndCaptions_AndExcludesVoided`, `SummaryPdf_WithIncludePhotosFalse_OmitsPhotoAppendix`, `CertificateDocument_NeverIncludesEvidencePhotos`, `ImageBlock_WrapsLongCaptionAcrossMultipleLinesWithoutTruncation`, `ForSample_NeverEmitsImageBlocksByDefault`, `prints only active photos in the opted-in appendix and isolates appendix timestamps in Ltr`, `disables Print while the photo list is loading and retries a failed list fetch`). | Queued items show file name, `"Not yet recorded"` (or `"Upload failed: ..."` on refusal), and `Retry` / `Discard` controls until flushed by server upload, after which the recorded thumbnail and photo count appear; Sample Report PDF omits photos when `includePhotos=false`, gates Print until appendix images load, and embeds non-voided EXIF-oriented photos with multi-line wrapped captions (with continuation lines) when `true`; Certificate of Analysis never includes photos. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-PHO-02

**ID:** OQ-PHO-02

**Requirements:** URS-PHO-002

**Objective:** Validate file format/signature/size limits, upright EXIF derivatives, PNG PDF rendering, and SHA-256 deduplication (`FS-PHO-002`)

**Preconditions and test data:** Valid JPEG/PNG/WEBP/Gray8-PNG images across all 8 EXIF orientations, oversized images (>25 MB or pixel cap), MIME-spoofed/corrupt payloads, and identical image bytes uploaded twice to the same or distinct targets.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Submit unsupported extensions, spoofed MIME headers, corrupt bytes, oversized files, and pixel-cap images (`File_validator_rejects_unsupported_types_mismatches_and_oversized_files`, `Corrupt_image_bytes_are_refused`, `Oversized_dimensions_or_pixel_count_rejected_before_decode`). | Invalid files are refused with coded `BusinessRuleException` errors without persisting records or storage blobs. | | | |
| 2 | Verify EXIF orientation normalization, downscale caps (`<= 1600 px` display, `<= 320 px` thumb), no-upscale behavior, Gray8 handling, and `ToPng` rendering (`Derivative_respects_exif_orientation_original_unchanged`, `Derivatives_downscale_to_caps_and_never_upscale`, `Gray8_png_converts_upright_reliably`, `ToPng_encodes_oriented_png_and_rejects_invalid_bytes`). | Original bytes remain unchanged while display, thumbnail, and PNG outputs render upright within configured bounds. | | | |
| 3 | Upload identical image bytes twice to the same target and across distinct plate keys / unlocked targets (`Duplicate_upload_by_hash_and_target_returns_existing`, `Duplicate_hash_across_plate_keys_and_unlocked_step_result_binds_without_collision`). | Same-target duplicate returns the existing record idempotently; distinct plate keys bind independently without collision. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-PHO-03

**ID:** OQ-PHO-03

**Requirements:** URS-PHO-003

**Objective:** Verify PostgreSQL append-only protection, voiding workflow, void visibility, and audited original download (`FS-PHO-003`)

**Preconditions and test data:** Persisted `EvidencePhoto` rows and stored original blobs in PostgreSQL; users attempting direct SQL `UPDATE`/`DELETE`/`TRUNCATE`, voiding via `EvidencePhotoService`, re-uploading after void, and downloading originals.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Execute `UPDATE`, `DELETE`, `TRUNCATE`, and a second void against `EvidencePhotos`, plus migration downgrade checks (`Append_only_triggers_reject_arbitrary_update_delete_truncate_and_second_void`, `Down_guard_refuses_populated_data_and_empty_downgrade_preserves_prior_triggers`). | PostgreSQL triggers reject unauthorized mutations and repeated voids; populated downgrades are refused. | | | |
| 2 | Void a photo via `PhotoStrip` with a reason <10 chars and then with a valid 10–1,000 char reason, verify listings and PDF export, then re-upload the same bytes (`Voided_photo_stays_visible_in_list_and_is_audited`, `Voided_photo_allows_reuploading_identical_bytes_on_all_targets`). | Short reasons are rejected client- and server-side; valid void marks the photo `Voided` in the strip/list with `AuditLogs` trail, excludes it from active counts and PDFs, and permits fresh upload of replacement bytes. | | | |
| 3 | Download an original photo from `PhotoViewer` and test against tampered/missing storage bytes (`Original_download_verifies_hash_and_records_audit_event`, `Original_download_refuses_tampered_bytes_and_missing_files_without_download_audit`). | Valid original streams with SHA-256 verification and `EvidencePhotoOriginalDownloaded` audit record; tampered or missing blobs fail without download audit. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-PHO-04

**ID:** OQ-PHO-04

**Requirements:** URS-PHO-004

**Objective:** Enforce section scope, D4 competency, added-later reasons after lock, and terminal lockouts (`FS-PHO-004`)

**Preconditions and test data:** Users in Section A vs Section B, an analyst blocked by D4 competency gate, recorded/locked readings across sample and media workflows, an approved sample section, and a `Completed` media evaluation.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Attempt upload by an out-of-section user and by an analyst blocked by D4 competency (`Upload_to_other_section_reading_refused`, `Upload_refused_when_competency_gate_blocks_analyst`). | Both requests are refused with authorization / competency errors and leave `EvidencePhotos` unchanged. | | | |
| 2 | Upload a photo after a reading is recorded (`AddedLater = true`) without and with a 10–1,000 char reason (`Added_later_requires_reason_after_lock_and_marks_photo`, `does not demand a late reason when uploading to an unentered location`, `renders unresolved historical pathogen observations as view-only and uploads with exact StepResult ID when present`), and attempt a `Pending` upload after the matching reading, plate, location, or step is already recorded (`Saved_reading_refuses_pending_photo_with_recovery_instructions`, `Pending_count_upload_is_bound_and_late_pending_upload_is_refused`, `Pending_plate_upload_is_bound_and_late_pending_plate_upload_is_refused`, `Pending_location_upload_is_bound_and_late_pending_location_upload_is_refused`, `Pending_location_plate_upload_is_bound_and_late_pending_upload_is_refused`, `Pending_step_upload_is_bound_and_late_pending_step_upload_is_refused`). | Upload without a valid reason is refused; valid added-later upload sets `AddedLater = true`, stores `AddedLaterReason`, and displays the `Added later` badge to reviewers in Sample Summary and Sample Report. A `Pending` upload after the matching reading is saved is refused with `EvidencePhoto.PendingTargetAlreadyRecorded` and no `EvidencePhotos` row is created; the queued entry shows `"Upload failed: ..."` with `Retry`/`Discard` so the analyst discards it and adds the photo to the saved reading with an `Added later` reason. | | | |
| 3 | Attempt upload and void after section approval/closure or `MediaEvaluation` completion, including flushing a queued offline upload after approval (`Upload_and_void_refused_on_closed_sample_order_and_terminal_signoff_statuses`, `Upload_and_void_refused_after_section_approval_and_media_completion`, `Queued_upload_after_approval_refused`, `does not recreate a discarded row when its in-flight upload is refused`, `locks add, void, and queued Retry when the order is Approved, sample is locked via context, or permission is missing`, `keeps add and queued Retry enabled on an open order and surfaces server section-closed refusals`). | All post-approval uploads and voids are refused server-side; locked screens disable add, void, and queued `Retry` while preserving `Discard`, and any queued refusal surfaces `"Upload failed: ..."` with `Retry`/`Discard`. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-PHO-05

**ID:** OQ-PHO-05

**Requirements:** URS-PHO-005

**Objective:** Verify Test Master & Media Evaluation photo-requirement configuration, enforcement, atomic binding, and historical snapshots (`FS-PHO-005`)

**Preconditions and test data:** `SectionHead` / `MasterData.Manage` user, non-manager user, workflow steps of supported (`PlateCount`, `SelectivePlating`, `ConfirmatoryPlating`, `BiochemicalTest`) and unsupported (`BrothEnrichment`, `SelectiveBroth`) types, and laboratory section media evaluation settings (`GrowthPromotion`, `IndicationInhibition`, `EnrichmentCharacteristics`).

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Toggle `"Photo required at reading"` in Test Master for supported step types, confirm it hides and resets on `BrothEnrichment`/`SelectiveBroth` and rejects unsupported server calls, and toggle all three media evaluation settings in Media Configurations as a manager vs non-manager (`TestWorkflowStep_refuses_photo_required_on_unsupported_step_types`, `TestWorkflowStep_PhotoRequired_round_trips_through_master_data_and_current_step`, `MediaEvaluationPhotoSettings_crud_enforces_section_scope_and_all_three_evaluation_types`, `groups exactly three switches inside each named laboratory card`, `shows a settings error with Retry on failure and shows Photo required once settings recover`). | Manager configuration persists per named laboratory card with `If-Match` and audit trail; unsupported step types are rejected; non-managers see read-only toggles; settings fetch failures surface a retryable error rather than hiding required-photo state. | | | |
| 2 | Attempt result save on count, batch, water, location, pathogen, pathogen-session, and media challenge recorders without a photo, with only a voided photo, and across selective vs confirmatory location steps, then attach pending photo and save (`Required_photo_enforced_and_pending_bound_across_all_recorders`, `Voided_photo_does_not_satisfy_requirement`, `Selective_location_photo_does_not_satisfy_confirmatory_step`). | Missing or voided photos are refused with `EvidencePhoto.Required` surfaced above step actions; uploading a valid photo atomically binds pending photos onto the created reading. | | | |
| 3 | Record a reading under `PhotoRequired = true`, then toggle the configuration off and re-inspect historical records (`Requirement_snapshot_is_unaffected_by_later_configuration_change`). | Historical reading retains its snapshotted `PhotoRequiredAtReading = true` evaluation context unaffected by later configuration edits. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**
