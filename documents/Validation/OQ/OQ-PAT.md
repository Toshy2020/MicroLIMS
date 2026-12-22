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
| 3 | On a fixture order whose predecessor steps are finished, start the selective plating incubation, then repeat the same start from a second session. Do the same for the session confirmatory start (Start Confirmatory Incubation) and for the shared enrichment start followed by a start of the same step from one joining test's own workflow. Then start the shared enrichment again for a sample on which a test already has an enrichment incubation, running or read. | Each repeat is refused with the "already" message ("Pathogen.IncubationAlreadyStarted" or "Media has already been selected"); the second shared enrichment start is refused with "An incubation has already been started for step ... of test order #..., whether it is still running or already read. Reset the session to start again." (`Pathogen.SharedStartAlreadyStarted`), and the first incubation record is kept unchanged; a second start that truly overlapped the first waits for it and shows the same message. "Another request has just started an incubation for this step." (HTTP 409) appears only if the database backstop caught a write the checks missed. For the shared enrichment the first record is kept (a database error is never shown); after a session reset the start works again. Exactly one open incubation exists per test order and step. | | | |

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
| 4 | On an EM, Water or After Cleaning sample with three locations, record growth for the first two locations only in Primary Matrix. Open Confirmatory Plating: the setup lists those two locations. Choose the lots and incubator, set the start time to a time at least as long ago as the minimum incubation time of the confirmatory medium, and click Start Confirmatory Incubation (the screen starts all available locations, so the third is not yet part of it). The test is locked while that minimum time has not passed, so primary entry is possible again only after it; with the start time set in the past it is possible at once. Then record growth for the third location in Primary Matrix and open the setup again. | The first start covers the two recorded locations. After the minimum time the Primary Matrix accepts the third location. The Start Confirmatory Incubation button is then disabled and the screen says "Cannot start yet: (third location). The confirmatory incubation for (first) and (second) is still open and closes when all of its locations are read." The setup lists only locations no start covers. | | | |
| 5 | The screen moves to "2. Plate Observations" by itself after the start. Read every medium of the first location only and click Save Readings & Continue. Then read the second location and save again. After the second save the setup ("1. Shared Media Setup") opens by itself because the third location can now start. Look at the rows listed and at the message under the buttons. | Each location has one row with one choice per required medium, and each row shows its medium as text ("Medium 1: name"). Save Readings & Continue is disabled, with the message "Nothing new to save", until every medium of at least one location is read; a location still being read can be saved later. After the first location the incubation stays open and the screen stays on Plate Observations. After the second it closes; the closing time and the closing user are recorded in the audit trail of the incubation (the session screens do not show them). The test leaves Incubating when its last open incubation closes. A reading you leave unchanged is not saved again and no new audit row exists for it. The third location has no row and is listed as "Locations not on a confirmatory incubation yet: (third)." A reading for it sent directly to the server is refused with nothing saved; that check is carried out by the automated tests and is not executable on the screen. | | | |
| 6 | In the setup that opened, start the third location with its own lot, incubator and times, then read it on Plate Observations. Compare the readers and times of the first two locations with step 5, and check that each medium shown on a row is the one chosen at its start. After the start, the lots, incubator and start time typed for it are cleared and the setup shows fresh defaults with a new start time. Then reset the session (reason of at least 10 characters) and inspect the audit trail. | The third start is accepted and its readings are saved. The first two locations' readings, readers and times are unchanged and no new audit rows exist for them. The medium shown for each row is the one chosen at its start. The reset removes the saved locations and media with the incubations and each removal is in the audit trail with the reason. | | | |
| 7 | In the setup of a test with two confirmatory media choose lots of the same medium for both positions. | The screen says "The same medium is chosen for more than one position. Choose a lot of a different medium for position 2." at the second position, the button stays off and nothing is sent; the first choice is kept. The same refusal, and the refusals for a lot of another medium and for a missing lot, are made by the server (`Pathogen.ConfirmatoryMaterialDuplicated`, `Pathogen.ConfirmatoryLotNotOfMaterial`, `Pathogen.ConfirmatoryLotRequired`) and are carried out by the automated tests. A lot id that does not exist is refused by the server with "The lot chosen for medium 1 was not found. Choose a lot from the list." (`Pathogen.ConfirmatoryLotNotFound`); that check is carried out by the automated tests. | | | |
| 8 | On a location that already has a stored plate for the first medium, put it on a new start whose first medium is a different medium, then read the location with that start's medium on the first position. | The stored plate keeps the medium it was read on (the screen shows that medium; the server keeps the plate's material and its expected-appearance text) and the reading is corrected, not duplicated. | | | |
| 9 | While a start is incubating, change the confirmatory media count of the test in Test Master (lower it from two to one, or raise it from one to two). Back on Plate Observations, read only the first medium of a location of that start, then every medium the start was made with. | The screen and the server keep the count the start was made with: with a start of two media and the count lowered, the first medium alone does not decide the location and both do; with a start of one medium and the count raised, the one medium decides the location and the start closes, and a second position is not accepted. A new start made afterwards uses the count configured at that time. | | | |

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
