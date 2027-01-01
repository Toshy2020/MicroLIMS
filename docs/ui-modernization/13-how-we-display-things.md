# 13 — How we display things

**Status:** all 12 rules approved by the user on 2026-12-25. Not yet applied to finished pages.
**Examples:** `display-rules.html` (light and dark; invented data).

This adds to `06-design-system.md`, which covers tokens, components and page patterns. This document says which form each kind of information takes. CLAUDE.md wins where they differ. Nothing here changes a laboratory rule, a signature, a permission or recorded data.

## Rules

| # | Information | Rule | Shared part |
|---|---|---|---|
| D1 | A record | Own page: way back to the same place in the list, number, status, then the actions the server allows. | `LabPage`, breadcrumb |
| D2 | Separate parts of one record | Tabs, with the open tab in the address. Status, problems and the next action stay above them. | MUI `Tabs` |
| D3 | One short action | A window that names the record, asks before discarding typed text, and has a button that says what happens. | `AppDialog` family, `DraftGuard` |
| D4 | A list | Table on a computer, all columns visible at 1440 px, at most two lines per row. Cards with the same information on a phone. | `RegisterTable`, `DetailTable` |
| D5 | Facts | Labelled pairs. In tables, related values share a cell: number + reference, item + batch, location + position. Numbers and IDs do not wrap. The item name is shown in full when it is being signed for or destroyed. | `RecordFacts` |
| D6 | Status | Word + icon + tone from the shared map; the same everywhere. A category or tag must not look like a status. | `StatusBadge` |
| D7 | Progress | Steps from the server's status and signatures only. Signed steps show name and time. No estimates. | `DisposalProgress` is the model |
| D8 | Signature | Signer (name, username, role), record facts, full reason, warning if any, "Signature meaning" with the server's text, password. A refusal keeps the window open. | `SignatureDialog` with `details` |
| D9 | Problems | Above the normal content, only when there are any, naming the record and the next step. | `Alert`, problem list |
| D10 | Missing value | "—" for not applicable or not recorded yet. Words when the gap affects a decision. A load failure is an error, never a dash or zero. | `LoadErrorAlert`, `PartialOutageBanner` |
| D11 | Dates, times, numbers | `20 Dec 2026`. Regulated times always carry the zone. The unit stays beside the number. Server precision is unchanged. | `utils/formatDate.ts` |
| D12 | Chart | One-line summary, limits labelled on the plot, a different shape outside limits, "Show table". | `ChartWithTable` |

## Decisions (user, 2026-12-25)

1. **Signed and audit times (D11):** UTC, through `formatUtcDateTime`. Working times such as incubation stay in local time with the zone shown. Today `formatUtcDateTime` is used in 24 files and `formatDateTimeWithTimeZone` in 149; each use must be sorted into signed/audit or working time before it is changed.
2. **Calendar dates (D11):** `20 Dec 2026` everywhere on screen, through `formatLabCalendarDate`. The retention tables print `2026-12-20` today and need correcting.
3. **Signature layout (D8):** the remaining signature windows move to the `details` layout in one batch, not module by module. 70 files render `SignatureDialog`; one page uses `details` today. The batch changes the display only: trigger, meaning text, reason rules, second signer, password check and recorded data stay the same.

## Where the app stands

Text search of the UI modernization branch at `1cdde6d5`, excluding tests, the gallery and translations. These are leads for a later check, not a list of faults.

| Pattern | Files |
|---|---|
| Hand-built `<Table>` / shared `RegisterTable` / shared `DetailTable` | 118 / 69 / 28 |
| `<Chip>` / `StatusBadge` | 161 / 99 |
| Raw `<Dialog>` | 35 |
| "-" typed as the missing value / "—" | 7 / 183 |
| `RecordFacts` (still lives inside the stability module) | 10 |

## Use

- New batches follow D1–D12. Design reviews raise only exceptions.
- Finished pages are checked once and corrected in one later batch.
- `RecordFacts` and the progress steps move to `components/` when a third module needs them.
