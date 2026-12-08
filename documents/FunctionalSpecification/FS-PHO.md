# FS-PHO Plate and Evidence Photos Functional Specification

| Field | Value |
|---|---|
| Document number | FS-PHO |
| Title | Plate and Evidence Photos Functional Specification |
| Version | 0.2 |
| Status | Draft |
| Author | AI coding agent, draft from F2 |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-08 | AI coding agent | Initial draft from F2 design specification and Lane 16 backend implementation. |
| 0.2 | 2026-12-08 | AI coding agent | Added sample-level photo listing, Sample Report PDF optional Evidence Photos appendix (CoA excluded), UI capture/viewer/strip/offline queue, and master-data requirement toggles. |

## Functions

The unit and PostgreSQL integration test methods below implement verification coverage. Execution results are recorded separately.

### FS-PHO-001
**Satisfies:** URS-PHO-001
**Function:** `EvidencePhotoService` persists `EvidencePhoto` records bound to exactly one target (`CountReading`, `StepResult`, `Location`, `MediaChallenge`, or `Pending` key) with coherent `TestOrderId`/`MediaEvaluationId` context, stores the original file bytes unchanged under `evidence-photos/{yyyy}/{guid}/{sha256}{ext}`, records lowercase server-computed SHA-256, byte size, normalized content type, uploader ID, UTC receipt time from `TimeProvider`, optional caption (<= 200 chars), and optional device capture timestamp text (<= 100 chars).
**Code:** `backend/MicroLIMS.Application/Services/EvidencePhotos/EvidencePhotoService.cs`
**Verified by:** `Upload_stores_byte_identical_original_derivatives_and_audit_for_every_target_kind`.

### FS-PHO-002
**Satisfies:** URS-PHO-002
**Function:** `EvidencePhotoFileValidator` permits only `.jpg`, `.jpeg`, `.png`, and `.webp` matching declared MIME type, magic-byte signature, non-empty length, and configurable max size (`EvidencePhotos:MaxFileSizeBytes`, default 25 MB), refusing invalid inputs with coded `BusinessRuleException` errors. `PhotoDerivatives` decodes via SkiaSharp `SKCodec`, rejects corrupt images, transforms all 8 EXIF orientations upright, downscales display (<= 1600 px, JPEG 85) and thumbnail (<= 320 px, JPEG 80) without upscaling or altering `originalBytes`. `EvidencePhotoService` deduplicates by `(Sha256, target)` backed by partial unique PostgreSQL indexes, returning the existing record on retry.
**Code:** `backend/MicroLIMS.Infrastructure/Imaging/PhotoDerivatives.cs` and `backend/MicroLIMS.Application/Services/EvidencePhotos/EvidencePhotoFileValidator.cs`
**Verified by:** `Derivative_respects_exif_orientation_original_unchanged`, `Derivatives_downscale_to_caps_and_never_upscale`, `Corrupt_image_bytes_are_refused`, `File_validator_rejects_unsupported_types_mismatches_and_oversized_files`, and `Duplicate_upload_by_hash_and_target_returns_existing`.

### FS-PHO-003
**Satisfies:** URS-PHO-003
**Function:** PostgreSQL triggers (`trg_evidencephotos_immutable` and `trg_evidencephotos_no_truncate`) reject `DELETE`, `TRUNCATE`, and any `UPDATE` except one-time pending-to-reading binding or one-time void (`VoidedAtUtc`, `VoidedByUserId`, `VoidReason`). `EvidencePhotoService.VoidAsync` requires a 10–1000 character reason, records an `AuditLogs` entry, and leaves voided rows visible in `ListAsync`. `GetOriginalAsync` verifies SHA-256 integrity and records an `EvidencePhotoOriginalDownloaded` audit event via `IAuditEventService`.
**Code:** `backend/MicroLIMS.Persistence/Migrations/20261208070031_AddEvidencePhotos.cs` and `backend/MicroLIMS.Application/Services/EvidencePhotos/EvidencePhotoService.cs`
**Verified by:** `Append_only_triggers_reject_arbitrary_update_delete_truncate_and_second_void`, `Voided_photo_stays_visible_in_list_and_is_audited`, `Original_download_verifies_hash_and_records_audit_event`, and `Down_guard_refuses_populated_data_and_empty_downgrade_preserves_prior_triggers`.

### FS-PHO-004
**Satisfies:** URS-PHO-004
**Function:** Upload and void actions require `TestWorkflowExecute` permission, write section scope (`IUserSectionScopeService`), and D4 analyst competency (`ICompetencyGuard` for test-order targets). Once a reading is locked (saved `CountReading`, non-pending `StepResult` or submitted `ConfirmatoryPlating`, `SampleLocation` with `EnteredAt` / confirmatory observations, or `MediaChallenge` with `ReadAt`), uploading requires a 10–1000 character `addedLaterReason` and marks `AddedLater = true`, and any pre-save `Pending` upload targeting that already-recorded reading is refused with `EvidencePhoto.PendingTargetAlreadyRecorded` so the photo must be added again directly to the saved reading with an added-later reason. Once a sample/section is approved or closed or a `MediaEvaluation` is `Completed`, both uploads and voids are refused with coded `BusinessRuleException`.
**Code:** `backend/MicroLIMS.API/Controllers/EvidencePhotosController.cs` and `backend/MicroLIMS.Application/Services/EvidencePhotos/EvidencePhotoService.cs`
**Verified by:** `Upload_to_other_section_reading_refused`, `Upload_refused_when_competency_gate_blocks_analyst`, `Added_later_requires_reason_after_lock_and_marks_photo`, `Upload_and_void_refused_after_section_approval_and_media_completion`, `Saved_reading_refuses_pending_photo_with_recovery_instructions`, `Server_message_templates_cover_all_params`, `Pending_count_upload_is_bound_and_late_pending_upload_is_refused`, `Pending_plate_upload_is_bound_and_late_pending_plate_upload_is_refused`, `Pending_location_upload_is_bound_and_late_pending_location_upload_is_refused`, `Pending_location_plate_upload_is_bound_and_late_pending_upload_is_refused`, and `Pending_step_upload_is_bound_and_late_pending_step_upload_is_refused`.

### FS-PHO-005
**Satisfies:** URS-PHO-005
**Function:** `TestWorkflowStep.PhotoRequired` (configured via Test Master step endpoints, permitted only on `PlateCount`, `SelectivePlating`, `ConfirmatoryPlating`, and `BiochemicalTest` step types and refused otherwise with `EvidencePhoto.StepTypeNotSupported`) and `MediaEvaluationPhotoSetting` (per `(SectionId, EvaluationType)` covering `GrowthPromotion`, `IndicationInhibition`, and `EnrichmentCharacteristics` via `MasterData.Manage`) drive `PhotoRequirementService`. Every count, batch, water, location, pathogen confirmation, pathogen session (`SavePrimaryObservationsAsync`, `SaveBatchConfirmatoryPlateReadingsAsync`, `SaveResultMatrixAsync`), and media evaluation recorder atomically binds matching pending photos, excludes voided photos, refuses missing required photos with `EvidencePhoto.Required`, and snapshots `PhotoRequiredAtReading` onto the saved reading.
**Code:** `backend/MicroLIMS.Application/Services/EvidencePhotos/PhotoRequirementService.cs` and `backend/MicroLIMS.Application/Services/EvidencePhotos/MediaEvaluationPhotoSettingService.cs`
**Verified by:** `Required_photo_enforced_and_pending_bound_across_all_recorders`, `Voided_photo_does_not_satisfy_requirement`, `Requirement_snapshot_is_unaffected_by_later_configuration_change`, `MediaEvaluationPhotoSettings_crud_enforces_section_scope_and_all_three_evaluation_types`, and `TestWorkflowStep_PhotoRequired_round_trips_through_master_data_and_current_step`.

### FS-PHO-006
**Satisfies:** URS-PHO-001, URS-PHO-003
**Function:** `EvidencePhotoService.ListForSampleAsync` returns section-filtered photos for a sample's test orders via `GET /api/evidence-photos/sample/{sampleId}`. `SampleSummaryService.GenerateSummaryPdfAsync` and `GET /api/samples/{id}/summary/pdf?includePhotos=true` append an `Evidence Photos Appendix` with EXIF-oriented PNG images (`PhotoDerivatives.ToPng`) and wrapped multi-line captions with continuation lines (`ReportPdfRenderer.DrawImage`) for non-voided photos only, while `includePhotos=false` (default) and `CertificateOfAnalysisBuilder` exclude photos. Frontend `CameraCaptureDialog`, `PhotoStrip`, `PhotoViewer`, `photoQueue`, `WorkflowStepsSection`, `SampleReportPage`, and `MediaEvaluationPhotoSettingsCard` provide camera capture with file fallback, recorded thumbnails and active/total photo counts, offline queue entries showing the file name and `"Not yet recorded"` or `"Upload failed: ..."` status with `Retry`/`Discard` controls and cross-tab locking, added-later/void reason flows, target-keyed gallery reset, explicit lab/UTC time zone display, image-ready print gating, and per-laboratory settings cards.
**Code:** `backend/MicroLIMS.Application/Services/SampleSummaryService.cs`, `backend/MicroLIMS.Infrastructure/Pdf/ReportPdfRenderer.cs`, and `frontend/src/components/photos/PhotoStrip.tsx`
**Verified by:** `ListForSampleAsync_FiltersByReadableSections_AndDeniesUnreadableSample`, `SummaryPdf_WithIncludePhotosTrue_EmbedsNonVoidedPhotosAndCaptions_AndExcludesVoided`, `SummaryPdf_WithIncludePhotosFalse_OmitsPhotoAppendix`, `CertificateDocument_NeverIncludesEvidencePhotos`, `ImageBlock_WrapsLongCaptionAcrossMultipleLinesWithoutTruncation`, `ForSample_NeverEmitsImageBlocksByDefault`, `ToPng_encodes_oriented_png_and_rejects_invalid_bytes`, `submits a successful camera capture, publishes the recorded photo, and closes`, `adds a reconnected upload to the open gallery (controlled false)`, `uses an origin-wide lock for independent queue instances sharing IndexedDB`, `prints only active photos in the opted-in appendix and isolates appendix timestamps in Ltr`, `disables Print while the photo list is loading and retries a failed list fetch`, `passes the configured lab time zone to PhotoViewer and labels UTC explicitly when none is provided`, and `groups exactly three switches inside each named laboratory card`.
