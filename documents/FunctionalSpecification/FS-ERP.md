# FS-ERP Functional Specification

| Field | Value |
|---|---|
| Document number | FS-ERP |
| Title | SAP QM integration functional specification |
| Version | 0.2 |
| Status | Draft |
| Author | AI coding agent, draft from code |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-02 | AI coding agent | First draft, written from the code as built. |
| 0.2 | 2026-12-15 | AI coding agent, draft from code | Reconciled with the code: FS-ERP-002. |

## Functions

### FS-ERP-001
**Satisfies:** URS-ERP-001
**Function:** Missing, expired or wrong-kind credentials must be refused. Administrators can rotate keys with an overlap and revoke keys.
**Code:** `backend/MicroLIMS.API/Authorization/ClientKeyAuthenticationHandler.cs`, `backend/MicroLIMS.Application/Services/Erp/IntegrationClientService.cs`
**Verified by:** reading (not run)

### FS-ERP-002
**Satisfies:** URS-ERP-002
**Function:** The inbox persists an inbound message before processing, replays the stored receipt using client and external message ID, and reclaims stale work atomically. `ErpMonitorController` exposes inbox monitoring (`GET api/erp/inbox`, `GET api/erp/inbox/{id}/payload`, policy `Erp.Monitor`) and inbox reprocessing (`POST api/erp/inbox/{id}/reprocess`, policy `Erp.Configure`), verifying section access via `ErpMonitorService.RequireInboxAccessAsync` before calling `ErpInboxService.ReprocessAsync`.
**Code:** `backend/MicroLIMS.Application/Services/Erp/ErpInboxService.cs`; `backend/MicroLIMS.API/Controllers/Erp/ErpMonitorController.cs` — `ListInbox`, `InboxPayload`, `Reprocess`; `backend/MicroLIMS.Application/Services/Erp/ErpMonitorService.cs` — `ListInboxAsync`, `GetPayloadAsync`, `RequireInboxAccessAsync`
**Verified by:** reading (not run)
**Conflicts:** CONF-245, CONF-247

### FS-ERP-003
**Satisfies:** URS-ERP-003
**Function:** The inbound handlers onboard unknown materials as inactive, create expected samples for active items and mapped plants, and notify on cancellation after receiving. Receiving retains the ERP lot link.
**Code:** `backend/MicroLIMS.Application/Services/Erp/MaterialMasterHandler.cs`, `backend/MicroLIMS.Application/Services/Erp/InspectionLotHandler.cs`, `backend/MicroLIMS.Application/Services/Erp/InspectionLotCancelledHandler.cs`, `backend/MicroLIMS.Application/Services/Erp/ExpectedSampleService.cs`
**Verified by:** reading (not run)

### FS-ERP-004
**Satisfies:** URS-ERP-004
**Function:** The final-decision hook queues three rows. The payload builder uses the active mappings and reported values. Missing decision mapping, empty or ambiguous result mapping and missing archive cause holds.
**Code:** `backend/MicroLIMS.Application/Services/Erp/ErpFinalDecisionHook.cs`, `backend/MicroLIMS.Application/Services/Erp/ErpDecisionPayloadBuilder.cs`
**Verified by:** reading (not run)

### FS-ERP-005
**Satisfies:** URS-ERP-005
**Function:** The dispatcher uses the lot number as OrderingKey, applies backoff and records failures. REST uses a stable idempotency key. Agent pickup binds confirmation to the claiming agent.
**Code:** `backend/MicroLIMS.Application/Services/Erp/IntegrationOutboxDispatcher.cs`, `backend/MicroLIMS.Application/Services/Erp/ErpOutboundAgentService.cs`, `backend/MicroLIMS.Infrastructure/Erp/RestErpTransport.cs`
**Verified by:** reading (not run)
**Conflicts:** CONF-244

### FS-ERP-006
**Satisfies:** URS-ERP-006
**Function:** The correction gate verifies a distinct QA signer and records a manual task and holds. The final-decision hook suppresses new ERP rows when the sample already has a usage decision row. QA closes the manual task with a comment.
**Code:** `backend/MicroLIMS.Application/Services/Erp/PostDecisionCorrectionGate.cs`, `backend/MicroLIMS.Application/Services/Erp/ErpCorrectionService.cs`, `backend/MicroLIMS.Application/Services/Erp/ErpFinalDecisionHook.cs`
**Verified by:** reading (not run)
**Conflicts:** CONF-246

### FS-ERP-007
**Satisfies:** URS-ERP-007
**Function:** QA signs the release with a reason after the sample reaches a final decision and open correction work is closed. Mapping-held decision and result payloads are rebuilt and validated. Correction-held rows retain their payload.
**Code:** `backend/MicroLIMS.API/Controllers/Erp/ErpOutboxController.cs`, `backend/MicroLIMS.Application/Services/Erp/ErpCorrectionService.cs`
**Verified by:** reading (not run)
**Conflicts:** CONF-246
