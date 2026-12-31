# URS-INS User Requirements Specification

| Field | Value |
|---|---|
| Document number | URS-INS |
| Title | Instrument runs (HPLC, GC and ICP) user requirements |
| Version | 0.3 |
| Status | Draft |
| Author | Claude (AI agent), draft from code |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-11-12 | Claude (AI agent), draft from code | First draft, written from the code as built. |
| 0.2 | 2026-12-30 | AI coding agent | Added the limit of a retest (URS-INS-022). |
| 0.3 | 2026-12-30 | AI coding agent | URS-INS-022 covers the method acceptance limit of an after-cleaning HPLC test. |
| 0.4 | 2026-12-30 | AI coding agent | URS-INS-022: a retest must test what failed (user decision). |

## Requirements

Each requirement below is a need that the code as built serves. Gaps found in the code are written in the FS entries and in `documents/_conflicts/CONF-task6.md`, not as requirements here. This document covers the HPLC and GC workspace, the ICP workspace and the calculation and judgement of their results. The qualification of working standards on an HPLC run is in URS-WST. The dissolution calculation is in URS-PHY.

### URS-INS-001
**Requirement:** The system shall let only users who hold the HPLC-operate permission change an HPLC, GC or ICP run, shall limit that change to laboratory sections of which the user is a member, and shall let a user read runs only in the laboratory sections the user may read.
**GxP:** Yes
**Serves:** 21 CFR 11.10(d); EU GMP Annex 11 clause 12 (to be confirmed by QA)
**Status:** Active

### URS-INS-002
**Requirement:** The system shall refuse to start a run on an instrument that already has an open run, whose calibration due date has passed, or that the equipment inventory shows as out of service or retired.
**GxP:** Yes
**Serves:** 21 CFR 211.68; EU GMP Annex 15 (to be confirmed by QA)
**Status:** Active

### URS-INS-003
**Requirement:** The system shall start an HPLC or GC run only with an active method of the same laboratory as the instrument, a compatible active column whose designation matches the method, and a prepared, unexpired mobile phase for every channel of the method, and shall keep a copy of the method as it was when the run started.
**GxP:** Yes
**Serves:** 21 CFR 211.160(b); EU GMP Annex 11 clause 4 (to be confirmed by QA)
**Status:** Active

### URS-INS-004
**Requirement:** The system shall judge system suitability on the server against the criteria saved with the run's method, shall record the pass or fail with the reasons, shall require the analyst's electronic signature to confirm it, and shall not let samples be assigned to a run whose system suitability has not passed.
**GxP:** Yes
**Serves:** 21 CFR 211.160(b); 21 CFR 11.50; System suitability, chapter pointer USP <621> (to be confirmed by QA)
**Status:** Active

### URS-INS-005
**Requirement:** The system shall accept a reference standard lot for system suitability only when it is of the standard configured on the method, belongs to the laboratory of the run, is released, not rejected, in date and in stock, and shall deduct the weighed standard from the lot when system suitability is confirmed.
**GxP:** Yes
**Serves:** 21 CFR 211.194(a)(2); EU GMP Annex 11 clause 4 (to be confirmed by QA)
**Status:** Active

### URS-INS-006
**Requirement:** The system shall let an analyst assign to a run only the test orders of the method's tests in the run's laboratory that are not finished and not already on another open run, and shall let a sample be removed from a run only with a reason and only before its result is sent for review.
**GxP:** Yes
**Serves:** EU GMP Annex 11 clause 4; ALCOA+ data integrity (to be confirmed by QA)
**Status:** Active

### URS-INS-007
**Requirement:** The system shall check each entered replicate on the server (sample weight, responses, internal standard response, related-substance peaks) against the saved method and the replicate count configured for the stage, and shall refuse a replicate set that does not match.
**GxP:** Yes
**Serves:** 21 CFR 211.194(a); ALCOA+ data integrity (to be confirmed by QA)
**Status:** Active

### URS-INS-008
**Requirement:** The system shall calculate the HPLC assay result, the amount per unit, and the result on a dried or anhydrous basis on the server from the entered replicates, the confirmed system suitability standard and the method's theoretical weights, and shall compare it with the specification configured by the Section Head.
**GxP:** Yes
**Serves:** 21 CFR 211.194(a)(5); EU GMP Annex 11 clause 4 (to be confirmed by QA)
**Status:** Active

### URS-INS-009
**Requirement:** The system shall calculate GC residual solvents in ppm and HPLC related substances in percent on the server, using the method's standard concentration, solution volume, reference solution, correction factors and disregard limit, and shall report a result without any signal as "Not detected".
**GxP:** Yes
**Serves:** Residual solvents, chapter pointer USP <467> (to be confirmed by QA)
**Status:** Active

### URS-INS-010
**Requirement:** The system shall let an analyst send a run sample's result for review only after system suitability has passed, all entries are complete and the sample's instrument report has been uploaded, shall require the analyst's password as an electronic signature, and shall link the stored result to the run and to the system suitability record.
**GxP:** Yes
**Serves:** 21 CFR 11.50; 21 CFR 11.70; EU GMP Annex 11 clause 14 (to be confirmed by QA)
**Status:** Active

### URS-INS-011
**Requirement:** The system shall accept instrument evidence files of the types PDF, PNG and JPEG up to 25 MB for an open run, shall keep a replaced file with the reason for the replacement, and shall show a reviewer the current evidence of a test order.
**GxP:** Yes
**Serves:** 21 CFR 11.10(e); ALCOA+ data integrity (to be confirmed by QA)
**Status:** Active

### URS-INS-012
**Requirement:** The system shall judge an ICP calibration on the server element by element against a minimum correlation, shall require the analyst's electronic signature to confirm it, shall treat a confirmed calibration as usable for a limited time, and shall accept a calibration standard only from a usable reference standard lot of the laboratory.
**GxP:** Yes
**Serves:** 21 CFR 211.160(b); 21 CFR 11.50 (to be confirmed by QA)
**Status:** Active

### URS-INS-013
**Requirement:** The system shall assign samples to an ICP run only while the calibration is confirmed and in date, shall require the analyst's electronic signature for the assignment, and shall refuse to enter or send results for an element that was not calibrated, failed calibration or whose calibration has expired.
**GxP:** Yes
**Serves:** 21 CFR 11.50; EU GMP Annex 11 clause 4 (to be confirmed by QA)
**Status:** Active

### URS-INS-014
**Requirement:** The system shall calculate the ICP assay percent or impurity ppm on the server from the reported concentration, the test's target, theoretical amount and sample form, and the actual weight, and shall compare it with the specification.
**GxP:** Yes
**Serves:** 21 CFR 211.194(a)(5); EU GMP Annex 11 clause 4 (to be confirmed by QA)
**Status:** Active

### URS-INS-015
**Requirement:** The system shall propose ICP results from the uploaded instrument report only as values for the analyst to check and save, and shall flag values that came from optical character recognition.
**GxP:** Yes
**Serves:** ALCOA+ accuracy; EU GMP Annex 11 clause 5 (to be confirmed by QA)
**Status:** Active

### URS-INS-016
**Requirement:** The system shall let an analyst close a run as abandoned only with a reason, shall let a run be completed only when every assigned sample has been sent for review or removed, and shall refuse to abandon or complete a run that is already closed.
**GxP:** Yes
**Serves:** 21 CFR 211.194(a); ALCOA+ data integrity (to be confirmed by QA)
**Status:** Active

### URS-INS-017
**Requirement:** The system shall support configurable, append-only versioned instrument data formats (`Frame`, `ExportCsv`, and `ExportXml`), shall validate parser keys and configuration JSON (including sample payload testing) before saving or activating a format, and shall manage multi-instrument edge agents (`InstrumentAgent`) with per-agent hashed keys, key rotation, reason-required revocation, and request rate throttling (including per-IP pre-authentication throttling and per-agent post-authentication rate limits).
**GxP:** Yes
**Serves:** 21 CFR 11.10(d); 21 CFR 211.68; EU GMP Annex 11 clause 4 & clause 12 (to be confirmed by QA)
**Status:** Active

### URS-INS-018
**Requirement:** The system shall capture raw instrument frames from either the browser (Web Serial) or a local agent into an append-only reading store (`InstrumentReading`) with exact decimal values, units, and SHA-256 hashes, shall enforce single-use consumption (`InstrumentReadingUse` unique constraint) so one reading cannot be reused across two laboratory records or fields, and shall refuse unstable, overload, underload, device-error, or unreadable readings from populating regulated measurements.
**GxP:** Yes
**Serves:** 21 CFR 11.10(e); 21 CFR 211.68; ALCOA+ data integrity (to be confirmed by QA)
**Status:** Active

### URS-INS-019
**Requirement:** The system shall support configurable daily balance verification (`BalanceCheckConfig` and `BalanceCheckRecord`) with check weights and absolute or percent tolerances, shall require the analyst's electronic signature to record a balance check, shall enforce that a passing check exists for the current laboratory date before accepting balance weights when `dailyCheckEnabled` is enabled, and shall enforce/flag any balance reading or manual entry below the balance's configured minimum weight.
**GxP:** Yes
**Serves:** 21 CFR 211.68(a); 21 CFR 11.50; Balances / Analytical balances, USP <41> & <1251> pointers (to be confirmed by QA)
**Status:** Active

### URS-INS-020
**Requirement:** The system shall record end-to-end value provenance (`ValueSource`: `Manual`, `Instrument`, `InstrumentOcr`) alongside connected measurements across testing (HPLC/GC, ICP-OES, titration, UV-Vis, weight variation) and preparation (media and solution preparation) workflows, shall require an explicit reason of 10 to 1,000 characters when a value is typed manually on a connected field, and shall display source attribution (`SourceBadge`) during entry, review, and in sample summary reports.
**GxP:** Yes
**Serves:** 21 CFR 11.10(e); EU GMP Annex 11 clause 5; ALCOA+ attributable and original data integrity (to be confirmed by QA)
**Status:** Active

### URS-INS-021
**Requirement:** The system shall parse uploaded CSV and XML instrument export files (`csv-map` and `xml-map`, with XML DTD/XXE prohibited), shall quarantine unparseable, corrupt, manifest-invalid, or clock-drifted exports while retaining the original payload bytes and SHA-256 hash, shall match parsed rows against open-run samples on the server (`InjectionMatcher`) without auto-selecting ambiguous matches, shall require analyst confirmation and electronic signature to adopt rows onto an open HPLC or ICP run, and shall monitor local agent heartbeats and health status (`Online`, `Late`, `Offline`, `Never seen`, `Revoked`) on the Integrations screen.
**GxP:** Yes
**Serves:** 21 CFR 11.10(e); 21 CFR 11.50; 21 CFR 211.68; EU GMP Annex 11 clause 4 & clause 5 (to be confirmed by QA)
**Status:** Active

### URS-INS-022
**Requirement:** The system shall judge a retested HPLC or ICP result against the limits that judged its first result, including the residue limit of an after-cleaning HPLC test when the method was changed since, and shall show the person entering the result that the limit of the first result is used. It shall not record a retest with a method version that lacks an analyte or impurity that failed in the first result, and shall name it before the result is entered.
**GxP:** Yes
**Serves:** 21 CFR 211.160, 211.194(a) (to be confirmed by QA)
**Status:** Active
