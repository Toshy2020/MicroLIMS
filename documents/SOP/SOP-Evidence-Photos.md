# Plate and Evidence Photos

**Draft template — not approved**

Complete `[SITE: ...]` placeholders and obtain QA approval before placing this SOP into operational use.

## 1. Purpose

This procedure defines controls for capturing, reviewing, voiding, retaining, and reporting photographic evidence of culture plates and laboratory readings in MicroLIMS (`URS-PHO-001` to `URS-PHO-005`).

## 2. Scope

Applies to Microbiology testing (`PlateCount`, `SelectivePlating`, `ConfirmatoryPlating`, `BiochemicalTest`, location grids, pathogen sessions), Media Evaluation (`GrowthPromotion`, `IndicationInhibition`, `EnrichmentCharacteristics`), Sample Summary review, and Sample Report PDF exports across `[SITE: laboratory sections using plate photography]`.

## 3. Site configuration

- **Required workflow steps (`Test Master`):** `[SITE: list of tests and step types where "Photo required at reading" is enabled and QA/Section Head approval reference]`.
- **Required media evaluation settings (`Media Configurations`):** `[SITE: per-section ON/OFF settings for GrowthPromotion, IndicationInhibition, and EnrichmentCharacteristics]`.
- **Approved imaging devices & calibration/lighting rules:** `[SITE: approved bench tablets, cameras, resolution/lighting requirements, and maximum allowed file size override if different from the 25 MB default]`.
- **Sample Report PDF default:** MicroLIMS exports Sample Summary PDFs without photos unless **Include photos** is selected; Certificates of Analysis never include plate photos (`[SITE: state whether internal investigation packets must include photos]`).

## 4. Procedure

### 4.1 Capturing plate photos during testing

1. During step execution, open **Take / add photo** in the step's **Plate photos** section. Use the live camera stream when available, or **Choose file instead** (`JPG`, `JPEG`, `PNG`, `WEBP`, up to `25 MB`) if camera permission is unavailable or restricted (`[SITE: approved local transfer method when using a standalone camera]`).
2. Inspect the preview for focus, legibility of colonies, sample/plate identification, and illumination; retake if unclear before selecting **Use & upload**. Add an optional descriptive caption (maximum 200 characters).
3. Steps configured with **Photo required** refuse result saving (`EvidencePhoto.Required`) until at least one non-voided photo is recorded for that reading or location. Before navigating away, verify that the recorded thumbnail appears and the recorded photo count includes it.

### 4.2 Offline queue handling ("Not yet recorded")

- If a tablet loses network connectivity during upload, MicroLIMS saves the capture in the signed-in user's local browser queue (`photoQueue`) and shows the queued entry with its file name, the **"Not yet recorded"** badge, and **Retry** / **Discard** buttons.
- **A queued photo is NOT a laboratory record:** it is not stored in MicroLIMS, has no audit trail, is invisible to other users, and does **not** satisfy **Photo required** checks on step save.
- When connectivity returns, MicroLIMS flushes queued photos automatically or via **Retry**; once accepted, the queued entry clears and the recorded thumbnail and recorded photo count update.
- If the server refuses a queued upload, the entry remains in the strip with **"Upload failed: ..."** status and **Retry** / **Discard** buttons:
  - If a queued pending upload is refused because its reading was already saved while offline (server message `EvidencePhoto.PendingTargetAlreadyRecorded`), the analyst must **Discard** the queued entry and add the photo again to the saved reading with an added-later reason (10 to 1,000 characters).
  - If the owning sample section was approved or closed (or a Media Evaluation was **Completed**) while offline, the analyst must **Discard** the stale queued item and escalate per `[SITE: deviation / late-documentation SOP]`.

### 4.3 Added-later photos and voiding

1. **Added-later photos:** Uploading a photo after a reading has already been recorded/locked (and before section approval or media evaluation completion) requires a documented reason of 10 to 1,000 characters explaining why the image was attached late and verifying chain-of-custody of the plate (`[SITE: approved acceptable reasons, e.g., plate retained in incubator hold shelf under ID ...]`). MicroLIMS flags such photos with **`Added later`**.
2. **Voiding:** Photos cannot be deleted. To supersede an unclear, wrong-plate, or artifact photo before section approval/completion, open **Void photo** and enter a 10 to 1,000 character reason (`[SITE: permitted void reasons]`). Voided photos remain visible in the listing and audit trail, show **`Voided`** attribution, are excluded from Sample Report PDF appendices, and no longer count toward **Photo required**.
3. **Closed records:** Once a sample section is approved/closed or a Media Evaluation is **Completed**, MicroLIMS blocks all further uploads and voids.

### 4.4 Review, verification, and reporting

1. During technical review (**Sample Summary**) and Pathogen Session review, verify thumbnails, captions, and photo metadata in **PhotoViewer** (uploader name, lab-time upload timestamp, optional device-reported capture time, SHA-256 hash, and file size).
2. Explicitly examine every photo bearing an **`Added later`** or **`Voided`** badge against bench logbooks and plate retention records per `[SITE: reviewer verification checklist]`.
3. When generating printable evidence packets, select **Include photos** on the Sample Report page or **Export PDF** controls to include the **Evidence Photos Appendix**; verify the printed CoA remains photo-free.
