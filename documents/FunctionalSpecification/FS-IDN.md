# FS-IDN Microbial Identification Functional Specification

| Field | Value |
|---|---|
| Document number | FS-IDN |
| Title | Microbial identification functional specification |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent, draft from E4 design |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-05 | AI coding agent | First draft from the approved E4 design and user decisions. |

## Functions

### FS-IDN-001
**Satisfies:** URS-IDN-001
**Function:** The organism list requires MasterData.Manage for creation, updates and deletion. The picker directs other users to their Section Head. Genus is optional, trimmed and audited.
**Code:** `backend/MicroLIMS.Application/Services/MasterData/OrganismMasterDataService.cs`
**Verified by:** OrganismListControlPostgresTests, OrganismPicker.test.tsx

### FS-IDN-002
**Satisfies:** URS-IDN-002
**Function:** An isolate derives its test order from exactly one source. Decision D (2026-12-05) allows a SelectivePlating or ConfirmatoryPlating result after its plate reading is recorded. The recorded incubation step number, step name and exact result type must match the configured step, which must have a BiochemicalTest step before the next configured plating step. The other eligible source is an entered SampleLocation of any LocationType, including Room, WaterSamplingPoint and MachinePart, regardless of result status. Its advisory-locked number uses the laboratory year. Sub-cultures inherit the parent source. Voiding requires a reason and current version. Writes enforce TestWorkflow.Execute and section scope, and recording captures competency and SOP context.
**Code:** `backend/MicroLIMS.Application/Services/Identification/IsolateService.cs`
**Verified by:** IsolatePostgresTests, AppendOnlyTriggerCatalogPostgresTests

### FS-IDN-003
**Satisfies:** URS-IDN-003
**Function:** Record pending attempts with the reported name as entered. Typed VITEK 2 requires an entry reason and uses no ingest file or hash. Only Gram, Catalase, Oxidase and Coagulase are permitted for location isolates. Pathogen isolates use the configured biochemical tests from every BiochemicalTest step whose nearest preceding plating step is the source, with the legacy single test as a per-step fallback. Optional identification percentages are within 0–100 inclusive. Duplicate types, Antibiogram and IdentificationKit are refused as simple tests. Attempt facts and detail rows are immutable. Recording enforces permission, scope, competency and SOP capture.
**Code:** `backend/MicroLIMS.Application/Services/Identification/IdentificationService.cs`
**Verified by:** IdentificationAttemptPostgresTests, AppendOnlyTriggerCatalogPostgresTests

### FS-IDN-004
**Satisfies:** URS-IDN-004
**Function:** Hold unmapped VITEK 2 and kit names for mapping to an organism or a genus. Store mappings by method and trimmed case-insensitive reported name. Freeze the applied threshold when recording an attempt, using the VITEK 2 card threshold before the method threshold. Configuration has no default confidence. A new mapping releases held attempts using the frozen threshold and preserves evaluated history. Future work includes Section Head room and sampling-point settings under `Identification.Configure` (E4 design §5.7). At or above threshold the analyst may accept. Below threshold or without a threshold the analyst chooses acceptance of the mapped identity, repeat, another method, genus only, or not identified with a reason and an independent Section Head confirms. The final accepted identity can be a species, genus only, Gram and morphology only, or not identified. A later accepted attempt can replace final identity while preserving history. Decision G requires a reasoned analyst choice and a signed Section Head confirmation for simple tests. The database requires the choice, chooser and nonblank reason together, plus a nonblank genus for genus-only choices. Confirmation independently checks that attribution. Accept requires a mapped organism or genus. Decision H requires a Section Head signature and reason to replace a final identity when the section of the isolate has a review signature or the sample is Approved or Rejected. For a SAP-linked sample, apply the QA correction gate in the same transaction. Setting the first final identity is independent of approval.
**Code:** `backend/MicroLIMS.Application/Services/Identification/IdentificationMasterData.cs`, `backend/MicroLIMS.Application/Services/Identification/IdentificationAcceptance.cs`
**Verified by:** IdentificationAcceptancePostgresTests, IdentificationAttemptPostgresTests

### FS-IDN-005
**Satisfies:** URS-IDN-005
**Function:** Decision E requires a non-voided isolate from the nearest preceding plate on earlier biochemical steps of the plate segment and a non-voided isolate with a final identity on the last biochemical step. Fill an empty result with a final-identity summary when available. Refuse submission if neither provides a result. Serialize submission with isolate mutations on the source plate and compare final organism IDs with its configured target, per the lead clarification. Not Detected is refused if the target is identified. Detected with all isolates identified as other organisms requires a reason. Decision F applies the requirement to room and water point readings. Machine-part isolates are optional. Each qualifying reading requires one final identity for an action-limit, out-of-specification or adverse trend reading flagged by F1 when available. Alert alone does not qualify. Open identifications appear in My Work and the register. EM and water approval proceeds independently.
**Code:** `backend/MicroLIMS.Application/Services/Identification/IdentificationRequirementService.cs`, `backend/MicroLIMS.Application/Services/Identification/BiochemicalIdentification.cs`, `backend/MicroLIMS.Application/Services/MyWork/Sources/IdentificationSource.cs`
**Verified by:** IdentificationRequirementPostgresTests, BiochemicalIdentificationPostgresTests

### FS-IDN-006
**Satisfies:** URS-IDN-006
**Function:** Defer VITEK 2 import until the site supplies real exports. Continue manual entry with a reason. Configured import will match by isolate number and retain unmatched instrument results for confirmation. Show method entry and identity in the biochemical step and EM and water screens, Section Head queues and applicable sample reports and certificates.
**Code:** `backend/MicroLIMS.Domain/Entities/InstrumentIngest.cs` (existing ingest model, VITEK 2 import and screens pending).
