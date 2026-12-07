## 50. Environmental Monitoring Analytics

### View floor plans and room status

Open **EM Analytics** from the sidebar (**Floor Plans** tab) to inspect cleanroom and water sampling point status across an area over a laboratory-date range (default: last 30 days). Each marker displays a colour token, an icon, and a text label (never colour alone) following the priority **Adverse trend**, **Action**, **Alert**, **Needs review**, **Overdue**, **Within limits**, and **No data**. Rooms not yet positioned on the drawing appear beside the plan under **Not placed**.

Switch between **Plan** and **List** views at any time; the list view displays the same states, result counts, and last-sampled timestamps in a keyboard-accessible table. Focus any room marker with **Tab** and press **Enter** (or select a room in the list view) to open the **Room summary** panel showing latest results per test type, open excursion reviews, open monitoring deviations, and recent identified flora.

### Edit floor-plan areas, drawings, and markers

Users with `EmAnalytics.Configure` can create areas, toggle **Edit mode**, upload PNG or JPEG drawings (up to 20 MB), and add or reposition markers. In edit mode, drag markers or focus a marker and use the **Arrow** keys to move by 1% (**Shift+Arrow** by 5%). After uploading a new drawing version, verify marker alignment and click **Confirm marker positions** in the warning banner.

### Review trends and identified flora

Open the **Trends** tab to group entered EM room readings by **Room**, **Grade**, or **Test type** over **Month**, **Quarter**, or site-defined **Season** buckets. Periods with zero samples display **No data** for recovery rate rather than `0%`. Use **Export CSV** to download an audited CSV export.

Open the **Flora** tab to review organism, genus, and Gram-group counts per room, grade, and date range, with direct links to isolates and sample reports. As noted on the screen, **only identified plates appear** in flora totals.

### Configure adverse-trend rules, seasons, and grades

Users with `EmAnalytics.Configure` manage **Rules & Seasons** and **Grades**:

- **Adverse-trend rules:** All five rule types (**Consecutive alert-level results**, **Count within window**, **Contamination recovery rate**, **Repeating organism**, and **Control-chart run rules**) are available with none active or pre-filled by default. Create rules with an effective date and parameters, append future-effective versions (**New version**) without re-judging earlier results, inspect immutable **History**, or **Retire** a rule while preserving firing history.
- **Seasons:** Define section-scoped month ranges (supporting year-end wrap such as November to February) used by seasonal trend reports.
- **Grades and legacy mapping:** Maintain active controlled grades and complete the one-time **Map existing grades** workflow shown in the hub banner when unmapped legacy room grade texts remain.
