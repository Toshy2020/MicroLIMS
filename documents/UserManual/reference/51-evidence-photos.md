## 51. Plate and Evidence Photos

### Capture a plate photo during testing

Every supported microbiology workflow step (`PlateCount`, `SelectivePlating`, `ConfirmatoryPlating`, `BiochemicalTest`), location grid (`SampleLocation`), pathogen session matrix, and media evaluation challenge includes a **Plate photos** strip:

1. Select **Take / add photo** to open the capture dialog.
2. When a camera is available, select a device (for example back vs. front camera on a tablet), verify the live preview, and select **Take photo**, or select **Choose file instead** to attach a `JPG`, `JPEG`, `PNG`, or `WEBP` image up to `25 MB`.
3. Review the preview, optionally add a caption (up to 200 characters), and select **Use & upload**. Once recorded, the photo appears as a thumbnail in the strip and increments the recorded photo count (`1 photo`, `2 photos`, or active/total count when voided photos exist).

If camera permission is denied or no camera is attached, MicroLIMS displays browser-specific permission guidance alongside the file-chooser fallback.

### Required photos

Steps marked **Photo required** in **Test Master** and media evaluation types enabled under **Media Configurations** display a **Photo required** badge on the **Plate photos** strip. At least one active (non-voided) photo must be uploaded before saving the reading; saving without one is refused by the server with an alert above the step actions.

### Offline device queue ("Not yet recorded")

If a photo upload fails because of a network outage, MicroLIMS stores the image locally for the signed-in user and displays the queued entry in the strip with its file name, a **Not yet recorded** badge, and **Retry** / **Discard** buttons. Queued items are flushed automatically when connectivity returns (moving into the recorded thumbnails and updating the photo count once accepted). A queued item is not yet recorded in MicroLIMS, cannot be seen by reviewers, and does not satisfy **Photo required** until uploaded.

If the server refuses a queued upload, the entry stays in the strip with an **Upload failed** message and **Retry** / **Discard** buttons:

- **Reading already saved (`EvidencePhoto.PendingTargetAlreadyRecorded`):** Select **Discard** on the queued item and add the photo again to the saved reading with an **Added later** reason (10–1,000 characters).
- **Section approved/closed or Media Evaluation Completed:** Select **Discard** on the stale queued item.

### Added-later photos and voiding

- **Added later:** Attaching a photo after a reading is already saved (before section approval or media evaluation completion) requires a 10–1,000 character reason and marks the photo **Added later** for reviewers.
- **Voiding:** Existing photos cannot be deleted. Select **Void photo** in **Plate photos** or the viewer, enter a 10–1,000 character reason, and confirm. Voided photos remain visible with the **Voided** badge and audit details, no longer count as active photos, and are omitted from Sample Report PDF photo appendices.
- Once a sample's laboratory section is approved/closed or a Media Evaluation is **Completed**, uploads and voids are locked.

### Review, metadata viewer, and Sample Reports

- Click any thumbnail in **Testing Workspace**, **Pathogen Session**, **Sample Summary**, or **Sample Report** to open **PhotoViewer**, inspect zoom controls (`100%`–`250%`), view server SHA-256 hash, size, uploader name, lab-time upload timestamp, any device capture time hint, and download the unchanged original file.
- In **Sample Summary** and on the **Sample Report** page, select **Include photos** (unchecked by default) to include the **Evidence Photos Appendix** in printed reports and exported PDFs. **Certificate of Analysis** documents never include plate photos.

### Configure photo requirements (Managers / Section Heads)

- **Test Master:** In workflow step configuration, select **Photo required at reading** on supported step types (`PlateCount`, `SelectivePlating`, `ConfirmatoryPlating`, `BiochemicalTest`).
- **Media Configurations:** Use **Media Evaluation Photo Requirements** (one named card per laboratory section) to enable or disable required photos for **Growth Promotion**, **Indication / Inhibition**, and **Enrichment Characteristics**.
