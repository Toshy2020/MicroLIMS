# FS-ERP Functional Specification

| Field | Value |
|---|---|
| Document number | FS-ERP |
| Title | SAP QM integration functional specification |
| Version | 0.5 |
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
| 0.3 | 2026-12-25 | AI coding agent | W5-3.4d screens: FS-ERP-001 (key window), FS-ERP-002 (monitor page), FS-ERP-003 (expected samples total), FS-ERP-004 (mapping page), FS-ERP-006 and FS-ERP-007 (approval window and recorded signature sentences). |
| 0.4 | 2026-12-26 | AI coding agent | QA signs post-decision changes on their own screen; SAP messages held while waiting (user decision 2026-12-26): FS-ERP-005, FS-ERP-006, FS-ERP-007. |
| 0.5 | 2026-12-30 | AI coding agent | FS-ERP-003: quantity, expiry and cause rules when an expected sample is received; correction of wrong SAP dates with a reason. |

## Functions

### FS-ERP-001
**Satisfies:** URS-ERP-001
**Function:** Missing, expired or wrong-kind credentials must be refused. Administrators can rotate keys with an overlap and revoke keys. A new key is shown once; its window stays open after copying, and closing it without copying asks for confirmation, as do leaving the page, refresh and closing the tab. Leaving while a new or rotated key is still being issued asks too. The client list shows when a client was last seen and the key expiry when recorded.
**Code:** `backend/MicroLIMS.API/Authorization/ClientKeyAuthenticationHandler.cs`, `backend/MicroLIMS.Application/Services/Erp/IntegrationClientService.cs`
**Verified by:** reading (not run)

### FS-ERP-002
**Satisfies:** URS-ERP-002
**Function:** The inbox persists an inbound message before processing, replays the stored receipt using client and external message ID, and reclaims stale work atomically. The ERP messages page keeps the tab, filters and page in its address, shows times in UTC, and does not send a sample ID that is not a whole number of 1 or more. `ErpMonitorController` exposes inbox monitoring (`GET api/erp/inbox`, `GET api/erp/inbox/{id}/payload`, policy `Erp.Monitor`) and inbox reprocessing (`POST api/erp/inbox/{id}/reprocess`, policy `Erp.Configure`), verifying section access via `ErpMonitorService.RequireInboxAccessAsync` before calling `ErpInboxService.ReprocessAsync`.
**Code:** `backend/MicroLIMS.Application/Services/Erp/ErpInboxService.cs`; `backend/MicroLIMS.API/Controllers/Erp/ErpMonitorController.cs` — `ListInbox`, `InboxPayload`, `Reprocess`; `backend/MicroLIMS.Application/Services/Erp/ErpMonitorService.cs` — `ListInboxAsync`, `GetPayloadAsync`, `RequireInboxAccessAsync`
**Verified by:** reading (not run)
**Conflicts:** CONF-245, CONF-247

### FS-ERP-003
**Satisfies:** URS-ERP-003
**Function:** The inbound handlers onboard unknown materials as inactive, create expected samples for active items and mapped plants, and notify on cancellation after receiving. Receiving retains the ERP lot link, requires the sample quantity, refuses an inactive or unknown cause of testing and refuses an expiry date not after the manufacturing date (FS-RCV-017, FS-RCV-018). The receiving window shows the dates SAP sent; when they break the date rule, or when the receiver presses Correct dates, the right dates can be entered with a reason. A date that differs from SAP's without a reason is refused (`Erp.ExpectedSampleDateReasonRequired`). The sample gets the corrected dates, the expected sample keeps the values SAP sent, and the audit event `SampleDatesCorrectedAtReceipt` (old value, new value, reason, user, time) is saved in the same transaction as the sample. Dates equal to SAP's need no reason. No printed document changes. The expected samples list is paged (at most 100 per page) and returns the total of waiting lots in the laboratories the reader may see.
**Code:** `backend/MicroLIMS.Application/Services/Erp/MaterialMasterHandler.cs`, `backend/MicroLIMS.Application/Services/Erp/InspectionLotHandler.cs`, `backend/MicroLIMS.Application/Services/Erp/InspectionLotCancelledHandler.cs`, `backend/MicroLIMS.Application/Services/Erp/ExpectedSampleService.cs`; `frontend/src/modules/receiving/dialogs/ExpectedSampleRegistration.tsx`
**Verified by:** PostgreSQL tests `ErpDecisionOutboxPostgresTests` (date correction and cause); frontend test `ExpectedSampleRegistration.test.tsx`

### FS-ERP-004
**Satisfies:** URS-ERP-004
**Function:** The final-decision hook queues three rows. The payload builder uses the active mappings and reported values. Missing decision mapping, empty or ambiguous result mapping and missing archive cause holds. The mapping page chooses the laboratory section by name, offers only the decisions Approved and Rejected, and deactivates or reactivates a mapping after confirmation, stating what deactivation does (a held usage decision also holds back the results and certificate messages of its lot). A plant mapping can be reactivated only onto an active laboratory section. The test list for a characteristic mapping includes frozen tests, labelled as frozen.
**Code:** `backend/MicroLIMS.Application/Services/Erp/ErpFinalDecisionHook.cs`, `backend/MicroLIMS.Application/Services/Erp/ErpDecisionPayloadBuilder.cs`
**Verified by:** reading (not run)

### FS-ERP-005
**Satisfies:** URS-ERP-005
**Function:** The dispatcher uses the lot number as OrderingKey, applies backoff and records failures. REST uses a stable idempotency key. Agent pickup binds confirmation to the claiming agent. Neither the dispatcher nor agent pickup takes an ERP message of a sample that has a waiting signature request, including a message created while it waits.
**Code:** `backend/MicroLIMS.Application/Services/Erp/IntegrationOutboxDispatcher.cs`, `backend/MicroLIMS.Application/Services/Erp/ErpOutboundAgentService.cs`, `backend/MicroLIMS.Infrastructure/Erp/RestErpTransport.cs`
**Verified by:** reading (not run)
**Conflicts:** CONF-244

### FS-ERP-006
**Satisfies:** URS-ERP-006, URS-SIG-005
**Function:** QA correction gate (user decision 2026-12-26). The gate applies to a SAP-linked sample that is Approved or Rejected or has a usage decision row, to voiding, changing the customer and adding a laboratory. Replacing a final identity needs it when the sample is Approved or Rejected or the laboratory section review of the isolate is signed (FS-IDN-004); a usage decision row alone does not. The action is not performed: it is submitted as a signature request (FS-SIG-006), and no window asks for a QA user name or password. At submission the sample's Pending, Sending and Failed ERP messages are held with the text "Pending QA request #n (kind): reason"; a void also takes over configuration-held messages. A message already being sent is held too, and the requester is warned that it may already have been delivered. QA signs the request on their own screen, with the statement "I approve this change to the ERP-linked sample after its final decision." The change, the passing of the holds to QA, the open manual SAP correction task and the audit event `ERP_POST_DECISION_CORRECTION_APPROVED` are saved together. Refusal, withdrawal or an outdated request returns the messages it held to their earlier state, except a message that was already being sent, which stays held with a note to verify it in SAP before release. Without a gate the three sample actions are performed at once as before. The final-decision hook suppresses new ERP rows when the sample already has a usage decision row. QA closes the manual task with a comment.
**Code:** `backend/MicroLIMS.Application/Services/Erp/PostDecisionCorrectionGate.cs`, `backend/MicroLIMS.Application/Services/Erp/ErpCorrectionService.cs`, `backend/MicroLIMS.Application/Services/Erp/ErpFinalDecisionHook.cs`, `backend/MicroLIMS.Application/Services/SignatureRequests/SignatureRequestService.cs`
**Verified by:** PostgreSQL tests `ErpCorrectionPostgresTests`, `SignatureRequestPostgresTests`, `SignatureRequestVoidAndCustomerPostgresTests`; OQ-ERP-06, OQ-SIG-03
**Conflicts:** CONF-246

### FS-ERP-007
**Satisfies:** URS-ERP-007
**Function:** QA signs the release with a reason after the sample reaches a final decision, open correction work is closed and no signature request is waiting for the sample (`Erp.OutboxReleaseWaitingRequestExists`). The release is signed by one person, in their own session. Mapping-held decision and result payloads are rebuilt and validated. Correction-held rows retain their payload. Only the signed-in QA user can sign a release: the window shows that signer read-only, together with the message, its type, the lot, the sample and the hold reason. The signature reads "I approve releasing this held ERP message for delivery."
**Code:** `backend/MicroLIMS.API/Controllers/Erp/ErpOutboxController.cs`, `backend/MicroLIMS.Application/Services/Erp/ErpCorrectionService.cs`
**Verified by:** reading (not run)
**Conflicts:** CONF-246
