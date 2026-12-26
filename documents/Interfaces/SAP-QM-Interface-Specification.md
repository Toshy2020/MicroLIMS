# IF-ERP SAP QM Interface Specification

| Field | Value |
|---|---|
| Document number | IF-ERP |
| Title | SAP QM interface specification |
| Version | 0.3 |
| Status | Draft |
| Author | AI coding agent, draft from code |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-02 | AI coding agent | First draft, written from the code as built. |
| 0.2 | 2026-12-25 | AI coding agent | Recorded signature sentences for release and post-decision correction; expected samples list returns a page with its total. |
| 0.3 | 2026-12-26 | AI coding agent | Post-decision corrections are signed by QA on their own screen; messages are held while a change waits; release refused while waiting; removed error codes (user decision 2026-12-26). |

## Purpose and actors

SAP QM or its middleware sends materials, inspection lots and cancellations to MicroLIMS. MicroLIMS returns the signed final usage decision, recorded results and archived certificate for linked samples. The SAP team maps these neutral messages into SAP. Direct IDoc/BAPI calls, stock movements and SAP-managed laboratory test specifications are outside this interface. The MicroLIMS administrator manages ERP clients and maps plants to laboratory sections, material categories to sample categories, final decisions to SAP codes, and test codes and optional parameters to SAP characteristics. Receiving staff receive expected samples. Section Heads complete onboarding of inactive items. The outbox worker delivers by REST or hands messages to the site agent. QA handles holds and manual SAP corrections.

## Authentication

Use the `X-Api-Key` header with the issued key, which starts with `lims_client_`. The `ClientKey` scheme requires `client_kind=Erp` for inbound ERP. MicroLIMS stores a key hash and short lookup prefix. An administrator with `Erp.Configure` can issue a replacement via `POST /api/integration-clients/{id}/rotate-key`. During the configured overlap both keys can authenticate, subject to expiry and revocation. Switch to the new key within the overlap, verify it, and retire the old key. Agent pickup uses the separate `X-Agent-Key` credential. Outbound REST authentication is configured independently.

## Inbound REST

`POST /api/erp/inbound` accepts `application/json` only. Each envelope has these fields.

| Field | Type | Required |
|---|---|---|
| externalMessageId | string, max 200 | Yes. Reuse for retries of the same message. |
| type | string, max 50 | Yes. Use the values below. |
| payload | object | Yes for a valid business message. |
| timestampUtc | ISO 8601 date-time or null | No. The inbox records server receive time. |
| version | string or null | No. Dispatch is by type. |

String limits below are applied after trimming. ISO 8601 date/time values are JSON strings.

### MaterialMaster

| Payload field | Type | Required |
|---|---|---|
| materialNumber | string, max 100 | Yes. Max 50 when creating a new item. |
| name | string, max 200 | Yes |
| sapCategory | string or null, max 50 | Required for a new item, with an active category mapping. |
| plant | string or null, max 50 | No. If supplied for a new item it needs an active plant mapping. |

An external-code match updates the item's name. An internal-code match without an external code can be linked and renamed. An internal-code match linked to a different external code is refused. A new item starts inactive.

```json
{"externalMessageId":"mm-101","type":"MaterialMaster","payload":{"materialNumber":"MAT-101","name":"Example material","sapCategory":"RAW","plant":"P100"}}
```

### InspectionLot

| Payload field | Type | Required |
|---|---|---|
| inspectionLotNumber | string, max 100 | Yes |
| origin | string, max 50 | Yes. Validated as text. |
| materialNumber | string, max 100 | Yes. New lots require a matching active item. |
| batchNumber | string, max 100 | Yes |
| controlNumber | string or null, max 100 | No |
| plant | string, max 50 | Yes. New lots require an active plant mapping. |
| quantity | decimal number or null | No |
| unit | string or null, max 30 | No |
| supplier | string or null, max 200 | No |
| supplierBatch | string or null, max 100 | No |
| mfgDate | ISO 8601 date-time or null | No. Normalized to UTC. |
| expDate | ISO 8601 date-time or null | No. Normalized to UTC. |

Creates an expected sample for receiving. A repeated lot number with a new message ID keeps the existing expected sample.

```json
{"externalMessageId":"lot-101","type":"InspectionLot","payload":{"inspectionLotNumber":"000000012345","origin":"GoodsReceipt","materialNumber":"MAT-101","batchNumber":"B-101","controlNumber":"C-101","plant":"P100","quantity":10.5,"unit":"kg","supplier":"Example Supplier","supplierBatch":"S-101","mfgDate":"2026-11-15T00:00:00Z","expDate":"2027-11-15T00:00:00Z"}}
```

### InspectionLotCancelled

| Payload field | Type | Required |
|---|---|---|
| inspectionLotNumber | string, max 100 | Yes |
| reason | string or null, max 500 | No |

An unknown lot is refused. An expected lot is cancelled. A repeated cancellation is accepted. For an already received lot the handler accepts with a warning and notification, and the received sample remains in the laboratory workflow.

```json
{"externalMessageId":"cancel-101","type":"InspectionLotCancelled","payload":{"inspectionLotNumber":"000000012345","reason":"Receipt cancelled in SAP"}}
```

### Receipt and deduplication

The synchronous receipt is the only receipt message. Its `data` contains `accepted` (boolean, true only for Processed), `status` (string enum Received, Processed or Refused), `reasons` (string array), `inboxMessageId` (64-bit integer), `resultEntity` (nullable string) and `resultId` (nullable 32-bit integer).

```json
{"success":true,"message":null,"data":{"accepted":true,"status":"Processed","reasons":[],"inboxMessageId":42,"resultEntity":"ExpectedSample","resultId":123},"errors":null}
```

| HTTP status | Meaning |
|---|---|
| 200 | Receipt returned. Inspect `data.accepted` and `data.status` for business refusals, including unsupported message types. |
| 400 | Invalid JSON, model binding or envelope validation. |
| 401 | Missing or invalid authentication. |
| 403 | Authenticated client fails the ERP policy. |
| 415 | Unsupported content type. |
| 503 | Recognized transient processing failure. Retry with the same ID. |
| 500 | Unhandled server failure. |

The inbox deduplicates by `(ClientId, ExternalMessageId)`. A replay returns the existing receipt, including when refused or still being processed. When a Received row is stale, a retry atomically reclaims processing of the stored type and payload. The default threshold is 120 seconds since the last attempt. The service also has explicit reprocessing for refused or stale rows.

## Outbound messages

MicroLIMS queues the following three types after final decision for an ERP-linked sample. REST posts to `EndpointUrl` when absolute, resolves a relative endpoint against `BaseUrl`, or uses `BaseUrl` directly when no override is set. The POST headers are `Idempotency-Key` (the stable message GUID), `X-Message-Type` and `X-Attachment-Sha256` when present. Deduplicate using the GUID. SAP's durable acceptance and deduplication behavior (to confirm).

| REST envelope field | Type | Presence |
|---|---|---|
| messageGuid | UUID string | Always |
| type | string | Always |
| inspectionLotNumber | string | When populated. Set for these messages. |
| sampleId | integer | When populated. Set for these messages. |
| createdAtUtc | ISO 8601 date-time | Always |
| payload | object | Always for these message types |
| attachmentFileName | string | With an attachment. The storage basename or a GUID-based fallback. |
| attachmentSha256 | string | When the hash is set |
| attachmentBase64 | string | With an attachment in Base64Json mode |

Messages without attachments and messages in `Base64Json` mode use `application/json`. The default attachment transport uses `multipart/form-data` with the envelope in `payload` (JSON) and PDF bytes in `attachment` (including the SHA-256 header when available). The supported message format is JSON. XML and CSV serializers are absent.

### UsageDecision

| Payload field | Type | Presence |
|---|---|---|
| inspectionLotNumber | string | Always |
| decisionCode | string or null | Always. Null while held for missing active decision mapping. |
| decidedBy | string or null | Always. Matching signoff signature name or user lookup. |
| decidedAtUtc | ISO 8601 date-time | Always. Signature, signoff or sample approval time, with current time as fallback. |
| sampleNumber | string | Always. MicroLIMS sample reference. |

```json
{"messageGuid":"f4d6b7a2-6dae-4ede-9aea-141bc8a2e601","type":"UsageDecision","inspectionLotNumber":"000000012345","sampleId":567,"createdAtUtc":"2026-12-02T10:00:00Z","payload":{"inspectionLotNumber":"000000012345","decisionCode":"A1","decidedBy":"Example Reviewer","decidedAtUtc":"2026-12-02T10:00:00Z","sampleNumber":"S-567"}}
```

### Results

The payload always has `inspectionLotNumber` (string) and `results` (array). Only mapped effective results are sent. The parameter mapping takes precedence over the test-level mapping. Superseded and OOS-invalidated orders are excluded.

| Result field | Type | Presence |
|---|---|---|
| characteristic | string | Always |
| value | string | Always. Reported display value. |
| unit | string or null | Always |
| specLimit | string or null | Always. Reported specification text. |
| conformance | string | Always. Recorded comparison status. |

Conformance values are `WithinLimits`, `AlertLimitExceeded`, `ActionLimitExceeded`, `OutOfSpecification`, `LimitsNotConfigured`, `RequiresReview`, `Absent`, `Detected`, `PendingConfirmation`, `NotDetected`, `NextStageRequired` and `Inconclusive`. An unset enum can produce the string `"0"`.

```json
{"messageGuid":"f4d6b7a2-6dae-4ede-9aea-141bc8a2e602","type":"Results","inspectionLotNumber":"000000012345","sampleId":567,"createdAtUtc":"2026-12-02T10:00:00Z","payload":{"inspectionLotNumber":"000000012345","results":[{"characteristic":"CHAR-01","value":"<10","unit":"CFU/g","specLimit":"≤100 CFU/g","conformance":"WithinLimits"}]}}
```

### Certificate

| Payload field | Type | Presence |
|---|---|---|
| inspectionLotNumber | string | Always |
| fileName | string or null | Always. Archive record filename. |
| sha256 | string or null | Always. Archive content hash. |

If the archive is missing, the two archive metadata fields are null and the row is held. The JSON below is the envelope part of a multipart delivery and uses an illustrative hash. The PDF is the separate attachment part.

```json
{"messageGuid":"f4d6b7a2-6dae-4ede-9aea-141bc8a2e603","type":"Certificate","inspectionLotNumber":"000000012345","sampleId":567,"createdAtUtc":"2026-12-02T10:00:00Z","payload":{"inspectionLotNumber":"000000012345","fileName":"S-567.pdf","sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},"attachmentFileName":"S-567.pdf","attachmentSha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}
```

### Agent file pickup and ConfirmWritten

In `AgentFile` mode (`File` alias), the worker makes the message available for pickup. The agent uses `GET /api/erp/outbound/next`. HTTP 200 returns either `data: null` or a claim bound to the authenticated agent code. The response data fields are `id` (64-bit integer), `messageGuid` (UUID string), `type` (string), `inspectionLotNumber` (nullable string), `sampleId` (nullable integer), `payloadJson` (JSON encoded as a string with the corresponding payload above), `createdAtUtc` (ISO 8601 date-time), and `attachmentFileName`, `attachmentSha256` and `attachmentBase64` (nullable strings).

```json
{"success":true,"message":null,"data":{"id":301,"messageGuid":"f4d6b7a2-6dae-4ede-9aea-141bc8a2e601","type":"UsageDecision","inspectionLotNumber":"000000012345","sampleId":567,"payloadJson":"{\"inspectionLotNumber\":\"000000012345\",\"decisionCode\":\"A1\",\"decidedBy\":\"Example Reviewer\",\"decidedAtUtc\":\"2026-12-02T10:00:00Z\",\"sampleNumber\":\"S-567\"}","createdAtUtc":"2026-12-02T10:00:00Z","attachmentFileName":null,"attachmentSha256":null,"attachmentBase64":null},"errors":null}
```

After writing, the owning agent calls `POST /api/erp/outbound/{guid}/written` with no body. HTTP 200 returns `messageGuid`, `status` (string Delivered) and `deliveredAtUtc` (date-time) in `data`. Repeat confirmations by the delivering agent are idempotent. Invalid state or another agent returns 400, and unknown GUID returns 404. The agent endpoints can return 401/403 for authentication or policy failure and are rate limited. The confirmation records the agent write. The final pickup directory, file naming and SAP ingestion acknowledgment (to confirm).

```json
{"success":true,"message":null,"data":{"messageGuid":"f4d6b7a2-6dae-4ede-9aea-141bc8a2e601","status":"Delivered","deliveredAtUtc":"2026-12-02T10:01:00Z"},"errors":null}
```

## Ordering, retries, holds and corrections

- `OrderingKey` is the inspection lot number. UsageDecision, Results and Certificate queue in that order. Older undelivered rows, including held or failed rows, block later rows for the same key. Network delivery runs outside the transaction.
- Any REST 2xx marks delivery successful. All non-2xx responses received by the transport are retryable, including 4xx. Timeouts, transport errors and expired send or pickup leases also enter retry handling. Retry delays are 1, 5, 15 and then 60 minutes. Default maximum is 24 attempts, after which the row is Failed. Unsupported transport mode is a permanent failure. `POST /api/erp/outbox/{id}/retry` permits manual retry of failed rows with `Erp.Configure`.
- Missing decision mapping holds UsageDecision. No mapped results or duplicate mapped characteristics (case-insensitive) hold Results. Missing certificate archive holds Certificate. The hook publishes notifications for held rows.
- `POST /api/erp/outbox/{id}/release-hold` requires `Erp.ApproveCorrection`, the acting QA user's own `qaUsername` and `qaPassword` (one signer, the signed-in user), and a `reason` up to 1,000 characters. The sample must be Approved or Rejected, have no open manual correction task and have no waiting signature request. Release rebuilds mapping-held decision/results rows using current mappings. Certificate release requires attachment path and hash. A successful release signs `ErpHeldMessageReleased` ("I approve releasing this held ERP message for delivery.") and requeues the existing row.
- The correction gate applies to SAP-linked samples once Approved or Rejected or once a UsageDecision outbox row exists, even before delivery. The action is submitted as a signature request and answered with 202 Accepted (status `Waiting`); no QA credentials are sent with it. QA, distinct from the requester and the original approvers, signs the request in their own session with a reason as `ErpCorrectionApproved` ("I approve this change to the ERP-linked sample after its final decision."). Affected rows are held from submission and no ERP message of the sample is delivered or offered for pickup while the request waits; signing records a manual SAP correction task. Refusal, withdrawal or an outdated request restores the held rows, except rows that were being sent when held, which stay held for QA to verify in SAP. In-flight delivery may already have reached SAP. These requests are part of the MicroLIMS user interface and do not change the SAP messages or their payloads.
- After SAP has the decision, perform the SAP correction manually following the QA-approved MicroLIMS change. After a QA-approved reopen and re-decision, an existing UsageDecision row suppresses all new ERP decision, results and certificate rows. Existing correction-held rows can be released after the task closes and the sample has a final decision. Release preserves their stored payload, so QA must verify the payload and SAP state before any release. See [Deviation handling SOP](../SOP/SOP-Deviation-Handling.md).

The worker alerts QA and administrators when an ERP row fails. A certificate SHA-256 mismatch fails the row without delivery. During pickup a hash mismatch returns no message to the agent. Agent throttling returns HTTP 429.

For corrections the gate holds Pending, Sending and Failed rows. A void also takes over configuration-held rows. Delivered rows retain their delivery status.

Manual correction tasks are visible to users with `Erp.Monitor` via `GET /api/erp/manual-correction-tasks` (optional `openOnly`, `page`, `pageSize`). `POST /api/erp/manual-correction-tasks/{id}/close` requires `Erp.ApproveCorrection` and a nonblank string `comment` of up to 2,000 characters. Retry, release, and task closure return 200 on success, 400 for business-rule refusals, 401 or 403 for authentication or permission failures, 404 for missing records, and 409 for concurrency conflicts on task closure.

`GET /api/erp/expected-samples` (`page`, `pageSize`, at most 100) requires `Samples.ReceiveOwnLab` and returns `items`, `page`, `pageSize`, `totalCount` and `totalPages` for the waiting lots in the reader's laboratories.

## Configuration names

Outbound credentials belong only in configuration/environment. Keep them out of the database, integration payloads and logs. The REST transport redacts configured secrets and Basic and Bearer credential patterns from captured errors. Authentication modes are None, Bearer, Basic and ApiKey. Site endpoint, transport, authentication and attachment selections (to confirm).

| Environment names | 
|---|
| `Erp__Outbound__Enabled`, `Erp__Outbound__IntervalSeconds`, `Erp__Outbound__Transport` |
| `Erp__Outbound__BaseUrl`, `Erp__Outbound__EndpointUrl`, `Erp__Outbound__TimeoutSeconds` |
| `Erp__Outbound__AuthType`, `Erp__Outbound__Token`, `Erp__Outbound__Username`, `Erp__Outbound__Password`, `Erp__Outbound__ApiKeyHeaderName`, `Erp__Outbound__ApiKeyValue` |
| `Erp__Outbound__AttachmentMode`, `Erp__Outbound__SendLeaseMinutes`, `Erp__Outbound__AgentPickupTimeoutMinutes` |
| `Erp__MaxAttempts`, `Erp__Inbound__StaleReceivedSeconds` |

## Error codes

English locale text is shown below. Double braces identify substitution parameters. Coded API errors can carry `errorDetails`. Business receipts can also contain plain-text reasons.

| Code | English text |
|---|---|
| `Erp.ClientCodeRequired` | Client code is required. |
| `Erp.ClientCodeInvalid` | Client code must be 1 to {{maxLength}} characters using letters, digits, hyphens, or underscores. |
| `Erp.ClientDuplicateCode` | An integration client with code '{{code}}' already exists. |
| `Erp.ClientNameRequired` | Client name is required. |
| `Erp.ClientNameTooLong` | Client name cannot exceed {{maxLength}} characters. |
| `Erp.ClientKindInvalid` | Select a valid integration client kind. |
| `Erp.ClientExpiryInPast` | Key expiry must be in the future. |
| `Erp.ClientNotFound` | Integration client {{clientId}} not found. |
| `Erp.ClientRevoked` | Integration client {{clientCode}} is revoked. |
| `Erp.ClientKeyNotFound` | Integration client key {{keyId}} not found. |
| `Erp.ClientKeyAlreadyRevoked` | This client key has already been revoked. |
| `Erp.ClientOverlapNegative` | Key rotation overlap minutes cannot be negative. |
| `Erp.ClientRevokeReasonRequired` | A reason is required to revoke an integration client or key. |
| `Erp.ClientRevokeReasonTooLong` | Revoke reason cannot exceed {{maxLength}} characters. |
| `Erp.PlantRequired` | Plant code is required. |
| `Erp.PlantTooLong` | Plant code cannot exceed {{maxLength}} characters. |
| `Erp.SectionNotFound` | Laboratory section {{sectionId}} was not found. |
| `Erp.SectionInactive` | Laboratory section {{sectionCode}} is inactive. |
| `Erp.PlantMappingDuplicate` | A mapping for plant '{{plant}}' and section '{{sectionCode}}' already exists. |
| `Erp.PlantMappingNotFound` | Plant mapping {{mappingId}} was not found. |
| `Erp.SapCategoryRequired` | SAP category is required. |
| `Erp.SapCategoryTooLong` | SAP category cannot exceed {{maxLength}} characters. |
| `Erp.SampleCategoryInvalid` | Select a valid sample category. |
| `Erp.CategoryMappingDuplicate` | A mapping for SAP category '{{sapCategory}}' already exists. |
| `Erp.CategoryMappingNotFound` | Category mapping {{mappingId}} was not found. |
| `Erp.DecisionInvalid` | Decision must be 'Approved' or 'Rejected'. |
| `Erp.SapCodeRequired` | SAP usage decision code is required. |
| `Erp.SapCodeTooLong` | SAP usage decision code cannot exceed {{maxLength}} characters. |
| `Erp.DecisionMappingDuplicate` | A mapping for decision '{{decision}}' already exists. |
| `Erp.DecisionMappingNotFound` | Decision mapping {{mappingId}} was not found. |
| `Erp.TestCodeRequired` | Test code is required. |
| `Erp.TestCodeTooLong` | Test code cannot exceed {{maxLength}} characters. |
| `Erp.TestDefinitionNotFound` | Test definition '{{testCode}}' was not found. |
| `Erp.ParameterNameTooLong` | Parameter name cannot exceed {{maxLength}} characters. |
| `Erp.CharacteristicRequired` | SAP characteristic is required. |
| `Erp.CharacteristicTooLong` | SAP characteristic cannot exceed {{maxLength}} characters. |
| `Erp.CharacteristicMappingDuplicate` | A characteristic mapping for test '{{testCode}}' already exists. |
| `Erp.CharacteristicMappingNotFound` | Characteristic mapping {{mappingId}} was not found. |
| `Erp.MessageIdRequired` | External message id is required. |
| `Erp.MessageIdTooLong` | External message id cannot exceed {{maxLength}} characters. |
| `Erp.MessageTypeRequired` | Message type is required. |
| `Erp.MessageTypeTooLong` | Message type cannot exceed {{maxLength}} characters. |
| `Erp.InboxMessageNotFound` | Inbox message {{inboxMessageId}} was not found. |
| `Erp.InboxNotRefused` | Only refused inbox messages can be reprocessed. |
| `Erp.OutboxMessageNotFound` | Outbox message {{messageId}} was not found. |
| `Erp.OutboxNotAwaitingAgent` | Only outbox messages awaiting agent pickup can be confirmed as written. |
| `Erp.OutboxAgentMismatch` | This outbox message was picked up by a different agent. |
| `Erp.OutboxAttachmentHashMismatch` | Certificate attachment integrity check failed (SHA-256 mismatch). |
| `Erp.OutboxNotFailed` | Only failed outbox messages can be retried. |
| `Erp.InboundProcessingFailed` | Inbound message processing failed due to an internal error and can be reprocessed. |
| `Erp.InboundTransientFailure` | Inbound message processing encountered a temporary error; please retry. |
| `Erp.PostCommitNotificationFailed` | Message was processed, but post-commit notification dispatch failed. |
| `Erp.ExpectedSampleNotFound` | The expected sample could not be found. |
| `Erp.ExpectedSampleOutsideScope` | The expected sample or a target laboratory is outside your assigned sections. |
| `Erp.ExpectedSampleCancelled` | The expected sample was cancelled. |
| `Erp.ExpectedSampleAlreadyReceived` | The expected sample has already been received. |
| `Erp.ExpectedSampleChanged` | The expected sample changed. Refresh and try again. |
| `Erp.ExpectedSampleControlNumberConflict` | The supplied control number does not match the expected sample's control number. |
| `Erp.LinkedSampleLotNumberRequired` | An ERP-linked sample requires an inspection lot number. |
| `Erp.DecisionMappingMissing` | No active ERP usage decision mapping exists for {{decision}}. |
| `Erp.ResultsNoMappedResults` | No mapped effective results remain to send to ERP. |
| `Erp.ResultsDuplicateCharacteristic` | Multiple effective results map to the same SAP characteristic ({{characteristic}}). |
| `Erp.CorrectionApprovalRequired` | QA approval is required to modify an ERP-linked sample after its final decision. |
| `Erp.CorrectionQaUsernameRequired` | QA approver username is required. |
| `Erp.CorrectionQaPasswordRequired` | QA approver password is required. |
| `Erp.CorrectionApproverUnauthorized` | The specified user is not authorized to approve ERP post-decision corrections. |
| `Erp.OutboxNotHeld` | Only held ERP outbox messages can be released. |
| `Erp.OutboxReleaseReasonRequired` | A reason is required to release a held ERP outbox message. |
| `Erp.OutboxReleaseReasonTooLong` | Held message release reason cannot exceed {{maxLength}} characters. |
| `Erp.OutboxReleaseSampleNotDecided` | The sample must be approved or rejected before a held ERP message can be released. |
| `Erp.OutboxReleaseOpenTaskExists` | Cannot release a held ERP message while an open manual SAP correction task exists for this sample. |
| `Erp.OutboxReleaseCertificateIncomplete` | Cannot release a held certificate message because the archived certificate attachment is missing. |
| `Erp.OutboxReleaseWaitingRequestExists` | Cannot release a held ERP message while a signature request is waiting for this sample. |
| `Erp.ManualTaskNotFound` | Manual SAP correction task {{taskId}} was not found. |
| `Erp.ManualTaskAlreadyClosed` | This manual SAP correction task is already closed. |
| `Erp.ManualTaskCloseCommentRequired` | A closing comment is required to close a manual SAP correction task. |
| `Erp.ManualTaskCloseCommentTooLong` | Manual correction task closing comment cannot exceed {{maxLength}} characters. |
