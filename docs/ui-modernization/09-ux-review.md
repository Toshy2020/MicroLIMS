# 09 — UX review and pilot plan

**12 December 2026 · Proposal for review**
This follow-up uses the working tree at `757fc95f` and selected evidence from the 9 December audit. The original counts and screenshots describe that earlier build. No live walkthrough, validation run or approval is implied.

## 1. Start with finding the right record

Open the [interactive prototype](receiving.html) locally in a browser. Search for Product Q, compare the two batches, open one and press Escape. Then reset, select Approved and inspect Signatures. Try bench mode, dark mode and the RTL layout preview. The English examples are synthetic and offline. The prototype has no write actions or live access checks.

[Register preview](screenshots/prototype-register.png) · [Summary preview](screenshots/prototype-summary.png)

Open the [testing workspace](workspace.html) in its [default table](screenshots/prototype-workspace-table.png). Inspect either Product Q batch to open the [split layout](screenshots/prototype-workspace.png), expand an order and open Sample Summary. Clear the selection to return to the table. Check both batches and search for one ID. Verify the hidden count, use Show selected and switch sections to clear the selection.

The [workspace page](../../frontend/src/modules/receivingTesting/ReceivingTestingWorkspacePage.tsx) distinguishes inspecting a sample from checking rows. Two checked records open the grouped panel. [Work queues](../../frontend/src/modules/receiving/components/SampleStatusKpiCards.tsx) can overlap. The prototype uses fixed membership and shows the assigner view with Unassigned visible. Cards and Kanban are alternative starting views. The [selected sample panel](../../frontend/src/modules/testingWorkspace/SelectedSampleTestingPanel.tsx) also supports live documents, quality records, audit, corrections and regulated actions. These remain outside the offline preview, along with role enforcement, live conflict banners, exports and grouped execution.

Prototype the Receiving register and read-only sample summary together before changing navigation across the product. This tests the existing shared components against a common problem with a visible outcome. Keep the module rollout order in [07](07-implementation-roadmap.md) for production changes.

In the [768 px capture](screenshots/sectionhead1--013-receiving-light-768.png), the first record begins about 430 px down. Tests are clipped, the next action is off screen and adjacent rows repeat the same item name. A faster route to the wrong sample would be a poor result.

| Region | Desktop | Narrow layout |
|---|---|---|
| Header | One page title, current scope, refresh and one prominent Receive action. Keep the MFA deadline and setup action visible when applicable. | Wrap the security notice and scope. Move the explanatory paragraph to contextual help. |
| Register toolbar | Search, active filters, result count and view controls in one band. | Keep search and the active filter summary visible. Group density and column settings under View. |
| RegisterTable | Lead with the linked sample ID and item. Follow with batch/control, section, sample status, due time and next action. | Prioritize ID, batch, section, status and a named Open action. Expand the row for secondary metadata. Keep comparison columns reachable by keyboard if scrolling is necessary. |
| Sample summary | Repeat ID, batch and section above evidence. Label sample status and test status separately. Keep History and Signatures directly reachable. | Stack sections in reading order. Preserve full identifiers and units. A sticky action area must never cover focused content. |
| Return | Restore the initiating row, search, sort, filters and page after closing. | If the row left the queue, announce the change and focus the register heading. Never open the next sample automatically. |

Use the existing neutral surfaces and purple primary action. Reserve status color for meaning, pair it with text and shape, and keep print secondary. Show a persistent server refusal beside the affected action. Never collapse different server states into one label to simplify a row. An unrecognized value needs its original text and neutral styling, with no inferred decision or eligibility.

For office work, reduce repeated metadata before reducing text size. For bench work, keep 48 px targets and test with the intended touch device. In Arabic, isolate mixed-direction IDs and units and verify the copied identifier matches the source. Check 1440 and 768 px, 200% zoom, and reflow at 320 CSS px. Keep two-dimensional scrolling local to tables that require it.

## 2. Resolve scope before consolidating navigation

The [lab hook](../../frontend/src/hooks/useMyLabs.ts) exposes section codes and separate physicochemical areas. The [preference hook](../../frontend/src/hooks/usePersistedLab.ts) can fall back from an unmatched URL to a remembered or first available lab. A preference cannot establish record scope.

- On lists, display the authorized section and applicable area. Test an invalid link, a removed assignment, no sections, a custom role and two tabs in different scopes. Explain an unavailable explicit scope before showing another context.
- On a record, use the server-returned identity. A preference change must never retarget an open form. Guard unsaved input, cancel stale reads, clear old selections and refetch before enabling actions in a new scope.
- [My Work targets](../../frontend/src/modules/myWork/targetRoutes.ts) provide navigation. Before promising queues, reconcile distinct record IDs, counts, pagination, filters and section access against the authorized source across multiple pages. Test review and approval separately, including self-review refusal. Never derive eligibility from status or a role label.
- For G10, verify effective permissions and service enforcement with separate system and laboratory administrators. A visible edit button is evidence of exposure in the UI. It does not establish that a write succeeds. Keep grant changes outside this proposal.

## 3. Protect the decision and the evidence

The [signature URS](../../documents/URS/URS-SIG.md) and [FS](../../documents/FunctionalSpecification/FS-SIG.md) are marked Draft. URS-SIG-001 and 002 are useful trace references. Confirm the effective controlled versions with QA before changing behavior. Where evidence is incomplete, record a gap and keep the affected change out of the visual release.

| Scenario | Required demonstration |
|---|---|
| G1 and G2, signing and output | Compare the exact meaning presented before signing with the server-bound record and rendered output. Check printed name, UTC time with explicit zone and meaning after reopening and on PDF. Verify the specific record version. If pre-sign wording is unavailable, escalate the contract question separately. |
| G3, credentials | Exercise local password, directory signing password and independent second signer where applicable. Verify signer identity, wrong-password refusal, cancellation and fresh entry. Never copy credentials between fields or retain them in screenshots, logs or drafts. |
| G4, delayed or failed request | Show progress while waiting. On refusal, preserve the last confirmed state and explain the failure. If the outcome is unknown, reconcile with the server before another attempt. Never fabricate a time or replay a signature. |
| G5–G9, action-specific controls | Check the exact action, reason, permission, signature and concurrency requirements. For stale records, show the conflict, reload current evidence and require a fresh decision. Exercise denied actions and verify no unauthorized business change. Preserve required failure audit entries. |
| Partial outage or lost live updates | Distinguish unavailable history from an empty history. Keep unaffected content usable. Expose refresh and prevent stale data from being presented as a confirmed update. Test with live updates disconnected. |

For each action in [04](04-gmp-workflow-protection-matrix.md), capture the matrix ID, action, controlled requirement and revision, role and scope, record version, expected positive and negative outcomes, test ID, observed result, evidence link and reviewer disposition. Split row 60 by module and action. A grouped row or screenshot alone cannot demonstrate coverage. For regulated mutations use separate database contexts and verify persisted fields and audit changes per AGENTS.md §4.4.

## 4. Decide whether to expand

Compare the existing screen and prototype with representative analysts, reviewers and section heads using equivalent synthetic cases. Alternate the order. Ask each person to locate one of two similar batches, identify its section and current state, explain a blocked action, find the history and return to the same list. Record unaided completion, wrong-record selections, missed warnings, backtracking and median task time by role. Report participant counts and individual failures.

Stop the pilot for any wrong-record submission, hidden refusal, missing evidence, lost input during ordinary navigation or inaccessible critical action. Investigate selection errors even if corrected before submission. Expand only after the same tasks remain accurate, navigation improves against baseline and [08](08-regression-test-strategy.md) passes. Retain the prior route and layout for rollback. Rollback must preserve completed records and audit history.

### Contrast check for the proposed input boundaries

Calculated from opaque sRGB relative luminance using `(lighter + 0.05) / (darker + 0.05)`. Essential boundaries require at least 3:1 under project rules.

| Theme | Original on paper | Revised on paper | Revised on default | Revised on sunken | Revised on raised |
|---|---:|---:|---:|---:|---:|
| Light | 1.62 | 3.81 | 3.52 | 3.36 | 3.81 |
| Dark | 2.02 | 4.46 | 4.89 | 5.06 | 4.04 |

These numbers cover only the proposed strong border in [06](06-design-system.md). Verify actual composited styles, text, focus, icons and status pairs in both themes before adoption.
