# IF-PUBLIC-API Public API v1 Guide

| Field | Value |
|---|---|
| Document number | IF-PUBLIC-API |
| Title | Public API v1 Guide |
| Version | 0.1 |
| Status | Draft |
| Author | AI coding agent, draft from code |
| Reviewer | To be assigned by QA |
| Approver | To be assigned by QA |
| Effective date | Set when Approved |

## Change history

| Version | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-03 | AI coding agent | First draft covering the v1 read interface and webhook delivery. |

## Authentication and scopes

Send the issued service-account key with `X-Api-Key`. Issued keys start with `lims_client_`. Use HTTPS and store the full key in a secret store. The administrator sees it only when it is created, issued, or rotated. Each account can have several keys. Rotation replaces one selected key and allows both keys to authenticate during the chosen overlap of 0 to 7 days, subject to expiry or revocation. At zero days, the old key stops immediately. Deploy and verify the new key within the overlap.

An internal service account can have any resource scope. A customer account belongs to one customer and can be granted Samples, Results, Certificates, Items and, explicitly, DocumentFiles. Each scope can restrict the laboratory section or cover all sections. Customer sample reads are limited to decided samples belonging to the account’s customer. Result data is limited to approved sections. Quality records, document listings and KPIs are internal. Document files require a separate file scope and a known document code.

```sh
curl --fail-with-body -H "X-Api-Key: ${MICROLIMS_API_KEY}" \
  "https://lims.example.invalid/api/public/v1/samples?status=Approved&page=1&pageSize=25"
```

## Read endpoints

All examples are GET requests relative to `/api/public/v1`. Use the authenticated OpenAPI document for the full schemas. Encode path parameters as single URL segments.

| Example | Scope and response |
|---|---|
| `/openapi.json` | Authenticated machine-readable contract |
| `/samples?itemCode=RM-01&batch=B-01&status=Approved` | Samples. Paged sample records with status, decision and customer where available |
| `/samples/RM-0001` | Samples. One sample matched by reference number |
| `/samples/RM-0001/results` | Results. Array of reported test values, units, specification text and conformance |
| `/samples/RM-0001/certificate` | Certificates. Archived certificate as `application/pdf` |
| `/items?page=1&pageSize=50` | Items. Paged item code, name, category and active flag |
| `/oos-investigations?sectionId=2` | Quality. Paged OOS investigation summaries |
| `/quality-records?type=Deviation&sectionId=2` | Quality. Paged quality summaries. The type filter accepts `Deviation`, `Capa`, `ChangeControl` or `Complaint` |
| `/documents?sectionId=2` | Documents. Paged effective document revisions |
| `/documents/SOP-001/file` | DocumentFiles. Effective controlled PDF |
| `/kpis?month=2026-01&sectionId=2` | Kpis. Monthly dashboard for the specified section |

Paged responses contain `items`, `page`, `pageSize` and `totalCount`. Page numbering starts at 1. The default page size is 25 and the maximum is 100. Samples, items, OOS investigations, quality records and documents support an inclusive `changedSince` filter. Send an ISO 8601 timestamp with an explicit offset, preferably UTC, for example `changedSince=2026-01-01T00:00:00Z`. The server compares in UTC. If using a positive offset, URL-encode the plus sign. For incremental reads, keep the same cutoff through the full page traversal and deduplicate records when reusing a watermark at the inclusive boundary.

### Certificate integrity and ownership

For a certificate response, compute SHA-256 over the downloaded PDF bytes and compare the digest with `X-Content-SHA256`. Customer access uses the customer captured on the archived certificate. Later changes to a sample’s customer do not transfer ownership of an existing archive.

## Errors and limits

Use the HTTP status and, when present, `errorDetails[].code` from the JSON response.

| Status | Meaning |
|---|---|
| 400 | Invalid input. The v1 filter checks return `PublicApi.InvalidFilter`. Request binding can also report field validation errors. |
| 401 | Missing, invalid, expired or revoked key. Check the credential and account state. |
| 403 | Authentication policy refusal, with `PublicApi.ClientKindForbidden` for an incompatible integration-client kind and `PublicApi.ScopeForbidden` for other client-policy scope refusals. |
| 404 | `PublicApi.RecordNotFound` for an absent or invisible record or resource. Customer requests for undecided samples are treated as invisible. |
| 429 | `PublicApi.RateLimited`. Wait at least the number of seconds in `Retry-After`. The default is 60 requests per 60 seconds per service account. An administrator can override the limit per account (1 to 6000). |
| 5xx | Server error. Back off before retrying reads. |

Administrative account errors include `PublicApi.InvalidAccount`, `PublicApi.InvalidCustomer`, `PublicApi.InvalidRate`, `PublicApi.InvalidScopes`, `PublicApi.CustomerScopeForbidden`, `PublicApi.AccountNotFound`, `PublicApi.InvalidOverlap`, `PublicApi.KeyNotRotatable`, `PublicApi.SectionScopeDenied` and `PublicApi.ServiceAccountRequiresDedicatedEndpoint`.

## Webhooks

Administrative routes use a human session with `Api.Manage`. The subscriber uses its service-account key to retrieve details from v1 after receiving a notification. Set up an HTTPS receiver before requesting a subscription. Delivery eligibility is restricted by account scopes, including customer and section. Supported events are `sample.approved`, `sample.rejected`, `oos.opened`, `oos.concluded`, `document.revision.effective`, `deviation.opened`, `deviation.closed`, `capa.opened` and `capa.closed`.

| Method and path under `/api/public-api/webhooks` | Operation |
|---|---|
| `GET /accounts/{accountId}?afterId=0&pageSize=25` | List subscriptions for an account |
| `POST /accounts/{accountId}` | Create from `url`, `events`, `isActive`. The response contains `subscription` and a one-time signing `secret`. |
| `PUT /{id}` | Update URL, events and active state |
| `POST /{id}/resume` | Resume an active, paused subscription |
| `GET /deliveries?beforeId=0&pageSize=25` | List visible deliveries, newest first |
| `POST /deliveries/{id}/resend` | Requeue a failed or delivered message for an eligible subscription |

Example subscription settings

```json
{"url":"https://receiver.example.invalid/microlims","events":["sample.approved"],"isActive":true}
```

The receiver gets an HTTPS POST with a JSON body containing `event`, `recordType`, `recordNumber`, `recordId`, `occurredAtUtc` and `deliveryId`. Verify the signature against the raw bytes before parsing. Use the UTF-8 bytes of the secret as displayed. Keep its hexadecimal characters as text.

| Header | Value |
|---|---|
| `X-MicroLIMS-Event` | Event name |
| `X-MicroLIMS-Delivery` | Delivery UUID, retained on retry and manual resend |
| `X-MicroLIMS-Timestamp` | Unix timestamp in seconds for this attempt |
| `X-MicroLIMS-Signature` | `sha256=` followed by the lowercase hexadecimal HMAC-SHA256 of `{timestamp}.{body}` |

Use a short timestamp tolerance and deduplicate using the delivery ID in the verified body. Confirm that any event and delivery headers you use match the signed body. Return 2xx after accepting the message durably, including when acknowledging a duplicate. The samples below expect one value per header and illustrate a five-minute tolerance.

### C# verification

```csharp
using System.Globalization;
using System.Security.Cryptography;
using System.Text;

static bool Verify(string secret, string timestamp, string signature, byte[] body, long nowUnixSeconds)
{
    if (!long.TryParse(timestamp, NumberStyles.None, CultureInfo.InvariantCulture, out long sent) ||
        sent < nowUnixSeconds - 300 || sent > nowUnixSeconds + 300 ||
        signature.Length != 71 || !signature.StartsWith("sha256=", StringComparison.Ordinal))
        return false;

    byte[] supplied;
    try { supplied = Convert.FromHexString(signature[7..]); }
    catch (FormatException) { return false; }

    byte[] prefix = Encoding.UTF8.GetBytes(timestamp + ".");
    byte[] signed = new byte[prefix.Length + body.Length];
    prefix.CopyTo(signed, 0);
    body.CopyTo(signed, prefix.Length);
    byte[] expected = HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), signed);
    return CryptographicOperations.FixedTimeEquals(supplied, expected);
}
```

### Python verification

```python
import hashlib
import hmac
import re

def verify(secret: str, timestamp: str, signature: str,
           body: bytes, now_unix_seconds: int) -> bool:
    if not re.fullmatch(r"[0-9]{1,19}", timestamp):
        return False
    if abs(now_unix_seconds - int(timestamp)) > 300:
        return False
    if not re.fullmatch(r"sha256=[0-9a-f]{64}", signature):
        return False
    signed = timestamp.encode("ascii") + b"." + body
    expected = "sha256=" + hmac.new(
        secret.encode("utf-8"), signed, hashlib.sha256
    ).hexdigest()
    return hmac.compare_digest(signature, expected)
```

The sender retries transient failures after approximately 1, 5 and 15 minutes, then hourly. It pauses the subscription after 24 hours of consecutive delivery failures and notifies the owner contact and administrators. Resolve connectivity or receiver failures before resuming. Use an absolute HTTPS URL with public DNS addresses only, without credentials or fragments. MicroLIMS checks addresses again when connecting, rejects private and other disallowed addresses, and disallows redirects. The receiver should answer promptly within the five-second delivery timeout.

## Administrative access-log export

Signed-in staff with `Api.ViewAccessLog` can export matching access-log entries as UTF-8 CSV through
`GET /api/public-api/access-log/export`. The optional `clientId` filters by account. The export includes all
matching rows, newest first. Requests matching more than 10,000 rows are refused.
The file contains log and account IDs, the key record ID, method, path,
allow-listed query parameters, status code, result count, duration, UTC timestamp and client IP.
The key prefix, credentials and correlation IDs (which may originate in a request header) are excluded.
Each download records the exporting user, filters and row count
in the data export log as `ApiAccessLogCsv`.

## Versioning

Changes to v1 are additive. Consumers should tolerate additional fields and handle values they do not recognize. Breaking changes require a new API version. MicroLIMS provides at least six months’ notice before retiring an old version.
