# OQ-AUD Audit Trail Operational Qualification

Status **Draft**

Use isolated qualification records and retain evidence under the assigned execution record.

## Acceptance criteria on hold

Hold decisions on automatic audit actor and correlation fallbacks, database protection of Workflow History, and section scope (CONF-032 to CONF-035), and per-section review scope and scheduling (CONF-186, CONF-187).

### OQ-AUD-01

**ID:** OQ-AUD-01

**Requirements:** URS-AUD-001, URS-AUD-002, URS-AUD-004

**Objective:** Verify automatic audit capture, redaction and retained audit records.

**Preconditions and test data:** Disposable regulated fixtures, a permitted account, an authorized audit reader and prearranged fault and immutability evidence from the qualification environment.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Perform controlled create, update and supported delete actions and a disposable account credential change through Users. Inspect the resulting records in System Audit Trail. | Each eligible mutation has the expected ID, actor, UTC timestamp and old/new values. Secret fields show masked values. | | | |
| 2 | Review approved fault evidence for a failed audit write and approved append-only evidence, correlating both with the fixture record numbers. | The failed audit write leaves no committed business change. Stored Audit Trail records resist update and delete. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-AUD-02

**ID:** OQ-AUD-02

**Requirements:** URS-AUD-007, URS-AUD-008

**Objective:** Verify traceability and access to security evidence.

**Preconditions and test data:** A sample with known linked records, a user with Audit.View only, and a user also holding System.ViewSecurityAudit.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | From System Audit Trail, open the known sample entry and inspect its linked records. | The graph links to the source sample and expected records and does not include the unrelated fixture. | | | |
| 2 | Create known successful and failed sign-in events. Compare access to Security Events and Login History using both permission fixtures, including requests to the documented read endpoints if hidden. | Only the user with both permissions can retrieve the separate security records, which match the fixture attempts. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-AUD-03

**ID:** OQ-AUD-03

**Requirements:** URS-AUD-009, URS-AUD-010

**Objective:** Verify fixed-scope audit review and retained findings.

**Preconditions and test data:** An authorized review starter and another authorized reviewer, a past window with at least two known audit entries and separate approved trigger qualification evidence.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Start a review in Audit Trail Reviews using a known scope. Add a new matching audit entry after the start and inspect paged review entries and newer-entry count. | Scope and cutoff stay fixed. The later entry contributes to the newer count and does not enter the frozen set. | | | |
| 2 | Add and close a finding, challenge a second closure and signing by the nonstarter, open the signature window as the starter, record another finding as the other reviewer and try to sign. Reload, open the window again, close that finding as the other reviewer and try to sign. Reload, sign as the starter and export the review PDF. | The first closure and starter signature succeed. The repeated closure and other signer are refused. Both signatures prepared before a finding was recorded or closed are refused and nothing is signed. The PDF identifies the fixed review and includes the signed result and finding. | | | |
| 3 | Reopen the signed review and compare it with its PDF and approved trigger qualification evidence. | The signed record and final finding remain unchanged. The evidence covers attempted modification or deletion of the protected records. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-AUD-04

**ID:** OQ-AUD-04

**Requirements:** URS-AUD-011

**Objective:** Verify the contents and audit record of a table export.

**Preconditions and test data:** A scoped Qualification Matrix with known test rows, a user allowed to export, and authorized access to the export log.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Qualification Matrix, apply a fixture filter and select Export CSV, then match the returned rows and output columns against the export log. | The log records the acting user, timestamp, table, filters, columns, and the same row identifiers and count. | | | |
| 2 | For the same fixture submit an authorized request to the documented list-export action with a count different from the identifier list. | The mismatched request is refused and creates no successful export log entry. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
