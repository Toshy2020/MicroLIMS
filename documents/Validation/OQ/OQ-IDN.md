# OQ-IDN Microbial Identification

Status **Draft**

Reference the applicable approved site procedures and attach objective evidence for every executed step.

### OQ-IDN-01

**ID:** OQ-IDN-01

**Requirements:** URS-IDN-001

**Objective:** Control organism master data

**Preconditions and test data:** An analyst without MasterData.Manage and a Section Head with it. A disposable organism entry and one referenced entry.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | As the analyst, search for an unlisted organism and challenge the create, update and delete APIs. | The picker refers the analyst to the Section Head. All three writes are refused. | | | |
| 2 | As the authorized Section Head, add an organism with genus, reopen it, edit it and inspect the audit trail. | The supplied genus persists and the audit record identifies the actor and changes. | | | |
| 3 | Delete the disposable entry and attempt to delete the referenced entry. | The authorized deletion succeeds for the disposable entry and the referenced entry is protected. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-IDN-02

**ID:** OQ-IDN-02

**Requirements:** URS-IDN-002

**Objective:** Trace isolates and preserve history

**Preconditions and test data:** Entered room, water and machine-part readings, an unentered location, matching and mismatched plating results, and users from two sections.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Record isolates against eligible entered readings and a read plating step with a biochemical step in its segment. Attempt a non-plating, mismatched, unread and out-of-section source. | Eligible records retain the source, actor and UTC time. Ineligible and out-of-scope sources are refused. | | | |
| 2 | Create two isolates concurrently, then sub-culture one. Void the parent with a reason and challenge the same write using a stale version. | Numbers are unique. The child retains the parent and source links. The void reason persists and the stale write is refused. | | | |
| 3 | Challenge update or deletion of immutable facts with the validation fixture and inspect the audit trail. | The database preserves the isolate history, and the audit trail records the permitted changes. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-IDN-03

**ID:** OQ-IDN-03

**Requirements:** URS-IDN-003

**Objective:** Capture immutable method evidence

**Preconditions and test data:** Controlled kit data, a VITEK 2 printout, an entered location and a pathogen plate with configured simple tests.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Record a kit attempt and a typed VITEK 2 attempt. Repeat VITEK 2 without an entry reason. | Valid attempts retain their facts, actor and UTC time. Missing entry reason is refused. | | | |
| 2 | Compare the location and pathogen choices with their server-provided lists. Verify that the pathogen list changes across plate segments. Challenge duplicate, unconfigured and excluded test types. | The lists reflect the source and the server refuses invalid entries. | | | |
| 3 | Challenge an attempt against a voided isolate and a direct write to an existing attempt fact or detail. | The invalid write is refused and the stored facts and audit evidence are preserved. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-IDN-04

**ID:** OQ-IDN-04

**Requirements:** URS-IDN-004

**Objective:** Control identity acceptance and replacement

**Preconditions and test data:** Mapped and unmapped names, configured and absent thresholds, independent Section Heads, and approved SAP-linked and non-SAP samples.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Record an unmapped name and change its threshold before creating the mapping. | The attempt is held, then released and evaluated against its original applied threshold. | | | |
| 2 | Accept a proposed result, then exercise below-threshold, missing-threshold and simple-test choices. Attempt self-confirmation, stale confirmation and an invalid password. | The server applies the expected transition and refuses invalid signatures without an identity change. | | | |
| 3 | Confirm as an independent Section Head. As an ordinary reader, inspect the printed name, UTC time and meaning in the attempt and the isolate list. On an approved sample, as the analyst, confirm that a proposed result cannot be accepted over the final identity and propose it as the new identity with a reason. As an independent Section Head, confirm it from the identification queue. On the decided SAP-linked sample, read the isolate before QA signs, then sign the request as QA on QA's own screen. | The signed manifestation is visible. On the SAP-linked sample the earlier identity stays final until QA signs; the replacement then retains prior history and shows both signatures. | | | |
| 4 | On separate attempts, open the signing window to confirm a first identity, to reject, and to replace a final identity on an approved sample. After signing, read each signature in the isolate window (Signatures on the attempt card). | The window names the isolate, decision, organism or genus and analyst choice, and shows "I confirm this identification decision.", "I reject this identification decision." or "I approve replacing the final identity of this isolate." respectively. The same statement is read back for each recorded signature. | | | |
| 5 | On an isolate that already has a final identity and whose section is not yet reviewed, open the signing window to confirm another accepted identification. Try to sign without a reason, then sign with one. Confirm a Repeat choice. | The window is titled as a replacement, shows the current and new final identity and the replace statement, and asks for no QA signature. It does not sign without a reason. One signature is recorded as a replacement and read back with the replace statement. The Repeat confirmation states that the final identity is not changed and records the confirm statement. | | | |
| 6 | On an isolate with a final identity, propose a new identity. While it waits, read the isolate, the identification queue, the section review signing window and the final approval signing window. Reject the proposal and read the isolate again. | The earlier identity stays final while the proposal waits and after the rejection. The queue row says "Replaces final identity". Both signing windows warn "A replacement identity is waiting for a Section Head's signature" with the isolate number and still allow signing. The proposing window states that the proposal cannot be withdrawn and that a rejected proposal needs a new attempt. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-IDN-05

**ID:** OQ-IDN-05

**Requirements:** URS-IDN-005

**Objective:** Enforce source requirements and outcome consistency

**Preconditions and test data:** An earlier and a last biochemical step on one plate segment, configured source target, qualifying room and water readings, an alert-only reading, and a machine-part reading.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open each biochemical step and verify that its isolate list matches the source plate. Add the first isolate from the biochemical step. Challenge submission without an isolate and with an isolate lacking final identity. | The server enforces the earlier and last step rules, with the refusal shown in the form. | | | |
| 2 | Record a final target identity and submit Not Detected. Then use a different accepted identity and submit Detected with and without the reason. | Not Detected is refused for the configured target. Detected requires a reason when the target is absent, and the reason is recorded and audited. | | | |
| 3 | Inspect the open register and sample banner before and after correcting a qualifying reading or voiding its isolate. Approve through the existing workflow. | Only qualifying room and water readings create location requirements. Scope and counts reflect current records, history remains and sample approval proceeds independently. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

### OQ-IDN-06

**ID:** OQ-IDN-06

**Requirements:** URS-IDN-006

**Objective:** Trace identification through screens and reports

**Preconditions and test data:** Completed pathogen, EM and water records and a VITEK 2 printout. Real instrument exports are required for the deferred import challenge.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Transcribe the printout with a reason, then check the isolate detail and Section Head work queues. | The attempt stays linked to the selected isolate and appropriate queue items open that record. | | | |
| 2 | Compare the sample report and applicable certificate with pathogen final identities. Compare the EM, water and machine-part reports with final identities per location, including a voided isolate and a Gram/morphology-only and a not-identified result. | Reports show the corresponding identities for every location type and the voided isolate as voided. Certificate row order and evaluated result stay consistent. | | | |
| 3 | Once configured import is delivered, challenge a matching and an unknown isolate number with real exports. | The match requires confirmation and the unknown result remains available for matching. Record this step as deferred until import is delivered. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Automated evidence from lane 12 (PostgreSQL tests): `IdentificationQueuePostgresTests.Queue_is_permission_and_section_scoped_clamped_and_excludes_recorder_and_chooser` and `Signature_manifestations_carry_the_signed_decision_and_names_are_projected` (OQ-IDN-04, OQ-IDN-06); `IdentificationReportPostgresTests.Sample_projection_reports_location_isolates_of_every_type_and_keeps_pathogen_organisms_separate` (OQ-IDN-06); `BiochemicalIdentificationPostgresTests.Current_biochemical_read_resolves_each_source_segment_and_refuses_outside_section` (OQ-IDN-05); `IdentificationAttemptPostgresTests.Allowed_simple_tests_read_returns_location_and_plate_segment_sets_and_refuses_outside_section` (OQ-IDN-03); `IdentificationAcceptancePostgresTests.Replacement_read_changes_after_sample_decision_without_section_signoff` and `Identity_change_after_approval_refused` (OQ-IDN-04). They support, and do not replace, the executed manual steps above.

Record any failed step on the deviation form and retain the original result.
