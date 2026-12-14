# OQ-PAT Pathogen Testing Workflows Operational Qualification

Status **Draft**

Use isolated qualification records and retain evidence under the assigned execution record.

## Acceptance criteria on hold

Hold unsettled lot and start-time rules (CONF-013, CONF-014), configured branching and disputed confirmation outcomes (CONF-015 to CONF-017), observation revision and reset retention outside the proven path (CONF-018), server count/text authority and sterility source (CONF-019, CONF-020), full actor coverage for segregation (CONF-021), and remaining timing and name-matching questions (CONF-010, CONF-028). The cross-sample batch rejection decision in CONF-214 is pending user confirmation.

### OQ-PAT-01

**ID:** OQ-PAT-01

**Requirements:** URS-PAT-001, URS-PAT-008

**Objective:** Verify session scope and supervised reset controls.

**Preconditions and test data:** Prepared fixture sessions in separate sections, a same-section executor, an out-of-section executor, a same-section supervisor, and rejected and voided fixtures.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open Pathogen Testing Session Workspace as the scoped executor and challenge a session write with the out-of-section and no-execute accounts. | Only the properly scoped executor can write. The refusals leave the session unchanged. | | | |
| 2 | Try Reset Session with an executor and on rejected and voided fixtures as the supervisor. On an eligible fixture challenge a missing reason, then provide a documented reason. | The unauthorized, closed and undocumented attempts are refused. The eligible reset returns the session to its initial state and records the reason. Compare the invalidated result with its original evidence. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-PAT-02

**ID:** OQ-PAT-02

**Requirements:** URS-PAT-002, URS-PAT-003

**Objective:** Verify preparation and all-or-nothing shared start.

**Preconditions and test data:** A prepared and unprepared synthetic qualification sample, configured matching orders, a nonmatching order, a fixture with a missing joining window, and site-approved test assets.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Open Shared TSB Enrichment / Incubation in Pathogen Testing Session Workspace and challenge an unprepared sample, then the missing joining window on a prepared sample. | The starts are refused and no joining order acquires a new incubation. | | | |
| 2 | On a prepared fixture with eligible assets, start and compare the affected orders with the configured matching set. | Matching orders share the recorded start and retain their configured windows. A nonmatching order does not join. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-PAT-03

**ID:** OQ-PAT-03

**Requirements:** URS-PAT-004, URS-PAT-007, URS-PAT-009

**Objective:** Verify configured ordering, entry readiness and completion gates.

**Preconditions and test data:** A configured workflow with finished, locked and missing location-by-test cells across independent fixtures.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Assigned Test Workflows, attempt the next step with an unfinished predecessor and attempt an early save for a clearly locked test from Primary Observation Matrix (Panel A). | The out-of-order and locked actions are refused with the applicable reason. No new observation is stored for the locked test. | | | |
| 2 | In Testing Session Review try Complete Testing Session with a missing result. Repeat with all required results and prerequisites met. | Missing results block completion. The eligible session submits the active tests for review. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-PAT-04

**ID:** OQ-PAT-04

**Requirements:** URS-PAT-005, URS-PAT-006, URS-PAT-010, URS-PAT-011

**Objective:** Verify attribution of primary and confirmatory observations and the settled decision cases.

**Preconditions and test data:** Synthetic location fixtures with no growth and growth, configured confirmatory media, a site-approved disagreement fixture and a per-test selective-plating fixture.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | In Primary Observation Matrix (Panel A), record the fixture observations and compare the locations listed on Confirmatory Plating (Panel B) with the source rows. | The recorded observations are attributed to their test and location, and no-growth locations are excluded from the confirmation list. | | | |
| 2 | Challenge the configured media count in Panel B. Enter the approved disagreement readings and inspect the saved result. In a per-test Workflow challenge an omitted observation for a plated medium and inspect the saved appearance snapshots after a valid submission. | The invalid media or observation set is refused. The disagreement is inconclusive, and accepted observations retain their applied appearance evidence. | | | |
| 3 | In the per-test Workflow use the settled no-growth fixture at selective plating. | The order reports Not Detected without requiring a later observation. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.

### OQ-PAT-05

**ID:** OQ-PAT-05

**Requirements:** URS-PAT-012

**Objective:** Verify independent handling of a result submitted without biochemical confirmation.

**Preconditions and test data:** A synthetic per-test order at the configured analyst decision, separate analyst and reviewer identities and a second matched fixture for the approval path.

| Step | Action | Expected result | Actual result | Pass / Fail | Evidence reference |
|---|---|---|---|---|---|
| 1 | Use the analyst decision in the Workflow to submit the fixture as detected without biochemical confirmation. Inspect the result flag in review. | The result is derived from the selected decision and the need for biochemical review is visible. | | | |
| 2 | Attempt review as the recording analyst, then return as an independent reviewer first without and then with a reason. Approve the matched fixture as an independent reviewer. | Self-review and a reasonless return are refused. A valid return reopens biochemical work, and the separate independent approval clears the flag. | | | |

**Actual result:**

**Pass / Fail:**

**Evidence reference:**

**Executed by / date:**

**Reviewed by / date:**

Record any failed step on the deviation form and retain the original result.
