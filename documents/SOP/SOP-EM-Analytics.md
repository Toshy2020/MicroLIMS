# Environmental Monitoring Analytics

**Draft template — not approved**

## Site configuration

- Controlled cleanroom grades and legacy text correspondence — [SITE: approved grade names, display order, and legacy grade mapping record].
- Floor-plan areas, drawings, and marker placement — [SITE: controlled area names, section ownership, approved drawing files, and marker confirmation sign-off].
- Site seasons — [SITE: approved season names and month ranges per laboratory section, including any year-end wrap].
- Adverse-trend rules and thresholds — [SITE: enabled rule types, scope (grade, room, test type), numeric thresholds, control-chart run rules, effective dates, and QA/Section Head approval references].

## Grade mapping and floor-plan maintenance

Maintain the controlled grade list before creating or editing rooms. Complete the one-time legacy grade mapping so every existing room classification maps to an active controlled grade; once complete, MicroLIMS refuses rooms without an active grade.

Upload floor-plan drawings as PNG or JPEG images (up to 20 MB; PDF drawings are not accepted). Whenever a new drawing version replaces an existing plan, inspect all room and water-point marker positions on the plan and select **Confirm marker positions** after verification. Ensure every active room in the area has a placed marker rather than remaining under **Not placed**.

## Trend, flora, and adverse-trend review

Review **Trends** by room, grade, or test type across months, quarters, or site seasons; buckets with zero samples display **No data** (never `0%`). Review **Flora** with the awareness that **only identified plates appear** (OOS, action-level, or trend-flagged plates requiring identification).

All five adverse-trend rule types ship disabled with no default numbers. Configure rules only from approved SOP limits, using future effective dates when appending new rule versions so historical results are never retroactively re-judged. Retire superseded rules rather than deleting historical records.

## Excursion and identification response

When `EmTrendWorker` detects an adverse trend, MicroLIMS persists `SampleLocationTrendFlag` markers on the contributing readings, notifies the responsible Section Head and QA, and opens or joins a room **Excursion** review. Complete required microbial identifications on flagged plates and investigate the excursion per [SITE: excursion investigation and deviation escalation SOP]. Review readings marked **Needs review** (`RequiresReview`, `PendingConfirmation`, `Inconclusive`, or unset verdicts) promptly so floor-plan state reflects finalized evaluations.
