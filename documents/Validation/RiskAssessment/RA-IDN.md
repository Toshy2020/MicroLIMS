# RA-IDN Microbial Identification Risk Assessment

| Field | Value |
|---|---|
| Document number | RA-IDN |
| Title | Microbial identification risk assessment |
| Version | 0.3 |
| Status | Draft |
| Author | AI coding agent, draft from E4 design |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-05 | AI coding agent | First draft from the approved E4 design and user decisions. |
| 0.2 | 2026-12-26 | AI coding agent | URS-IDN-004 controls updated for the 2026-12-26 replacement and warning decisions. Scores unchanged, pending QA review. |
| 0.3 | 2026-12-26 | AI coding agent | URS-IDN-004 controls updated: QA signs on their own screen. Scores unchanged, pending QA review. |

## Risk assessment

Proposed — pending QA review. Rows are keyed by their URS IDs. Severity (S), probability (P) and detectability (D) use a 1–3 scale. D = 3 is hardest to detect. RPN is S × P × D. Low is below 6, Medium is 6–11 and High is 12 or greater.

| URS ID | Failure mode | S | P | D | RPN | Class | Existing controls | Verification |
|---|---|---|---|---|---|---|---|---|
| URS-IDN-001 | Unauthorized master-data change or loss of a supplied genus | 3 | 2 | 2 | 12 | High | Master-data permission policies and audit trail | Challenge all three write policies and verify genus persistence and audit |
| URS-IDN-002 | Untraceable or overwritten isolate history | 3 | 2 | 2 | 12 | High | Source constraints, section scope, locked numbering and version-checked void. Decision D (2026-12-05) traces pathogen isolates to a SelectivePlating or ConfirmatoryPlating result with a recorded plate reading, a matching configured step and a BiochemicalTest step before the next plating step. An entered result of any status qualifies for Room, WaterSamplingPoint or MachinePart | Challenge source eligibility, unauthorized writes, concurrent numbering and trigger guards |
| URS-IDN-003 | Loss of identification provenance or recording against an ineligible isolate | 3 | 2 | 2 | 12 | High | Immutable attempt facts and details, typed-entry reason, and Gram, Catalase, Oxidase or Coagulase only for location isolates | Challenge method validation, audit trail and database immutability |
| URS-IDN-004 | Incorrect organism identity is accepted | 3 | 2 | 2 | 12 | High | Store the applied threshold and preserve evaluated mappings and attempt history. Decision G requires a reasoned analyst choice and independent Section Head signature for a simple-tests final identity. The database and confirmation service check choice attribution. Replacing a final identity is proposed by the analyst and signed by a Section Head from their own queue, before and after section review, with a separate QA signature on QA's own screen for decided SAP-linked samples; the earlier identity stays final until signed; section review and final approval warn while it waits | Verify unmapped release, threshold paths, proposal, rejection, warning and post-approval changes |
| URS-IDN-005 | Required identification is lost or outcome conflicts with the accepted identity | 3 | 2 | 2 | 12 | High | Decision E requires an isolate for earlier biochemical steps and a final identity for the last step on each plate. Check the source plate target by organism ID. Serialize submission with isolate mutations and refuse when both the entered result and identity summary are blank. Decision F requires identification for qualifying room and water reads. Keep machine-part identification optional and expose open work by section | Verify required sources, voids, corrections, configured target and independent approval |
| URS-IDN-006 | Wrong instrument-to-isolate match or missing report identity | 3 | 2 | 2 | 12 | High | Typed-entry reason until the site supplies real VITEK 2 export files, then confirmed matching and report traceability | Verify manual entry during deferral and use real exports to verify later matching |
