import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createTheme, ThemeProvider } from "@mui/material/styles";
import type { TFunction } from "i18next";
import { Toaster } from "sonner";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { AuditActionBadge } from "./components/AuditActionBadge";
import { AuditDiffViewer } from "./components/AuditDiffViewer";
import { AuditRawJsonViewer } from "./components/AuditRawJsonViewer";
import { computeAuditDiff } from "./utils/auditDiffUtils";

const show = (action: string, previousValue: string | null, newValue: string | null, compact = false, entityName?: string) =>
  render(
    <PinnedLightTheme>
      <AuditDiffViewer action={action} previousValue={previousValue} newValue={newValue} compact={compact} entityName={entityName} />
    </PinnedLightTheme>
  ).container;

const stubPhone = () =>
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("max-width"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {}
  }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each([false, true])("Audit diff tells the truth (compact: %s)", (compact) => {
  it.each(["USER_ROLE_CHANGED", "Updated", "TEST_TAKEN"])("compares both sides for %s", (action) => {
    const box = show(action, '{"Role":"Analyst"}', '{"Role":"Reviewer"}', compact);
    expect(box.textContent).toContain("Analyst");
    expect(box.textContent).toContain("Reviewer");
    expect(box.textContent).not.toMatch(/No field value changes/);
  });

  it("shows the only side that was recorded", () => {
    const box = show("TEST_TAKEN", null, '{"Analyst":"Bob"}', compact);
    expect(box.textContent).toContain("Bob");
    expect(box.textContent).not.toMatch(/No field value changes/);
  });

  it.each([
    ["plain text", "in service", "retired"],
    ["arrays", '["a.read"]', '["a.write"]'],
    ["broken JSON", '{"x":', '{"y":']
  ])("shows %s as old and new text", (_name, before, after) => {
    const box = show("Updated", before, after, compact);
    expect(box.textContent).toContain(before);
    expect(box.textContent).toContain(after);
    expect(box.textContent).not.toMatch(/No field value changes/);
  });

  it("says no changes only for equal sides, and says when nothing was recorded", () => {
    show("TEST_TAKEN", '{"A":1}', '{"A":1}', compact);
    expect(screen.getByText("No field value changes detected")).toBeTruthy();
    cleanup();
    show("TEST_TAKEN", "", "", compact);
    expect(screen.getByText("No field value changes detected")).toBeTruthy();
    expect(screen.queryByText("No values were recorded for this event.")).toBeNull();
    cleanup();
    show("TEST_TAKEN", null, null, compact);
    expect(screen.getByText("No values were recorded for this event.")).toBeTruthy();
    expect(screen.queryByText("No field value changes detected")).toBeNull();
  });

  it("treats empty text to null (and null to empty text) as a change, never as no values", () => {
    const box = show("Update", "", null, compact);
    expect(box.textContent).toContain("empty text");
    expect(box.textContent).not.toContain("No values were recorded for this event.");
    cleanup();
    const box2 = show("Update", null, "", compact);
    expect(box2.textContent).toContain("empty text");
    expect(box2.textContent).not.toContain("No values were recorded for this event.");
  });

  it("names skipped bookkeeping fields when they are the only difference", () => {
    const box = show("Update", '{"LastModifiedAt":"a"}', '{"LastModifiedAt":"b"}', compact);
    expect(box.textContent).toContain("Only bookkeeping fields differ");
    expect(box.textContent).toContain("LastModifiedAt");
    expect(box.textContent).not.toMatch(/No field value changes/);
  });
});

describe.each([false, true])("Audit diff never hides a possible change (compact: %s)", (compact) => {
  it("lists a redacted value as hidden and does not say no changes", () => {
    const box = show("Update", '{"PasswordHash":"[REDACTED]","A":1}', '{"PasswordHash":"[REDACTED]","A":1}', compact);
    expect(box.textContent).toContain("Password");
    expect(box.textContent).not.toContain("(PasswordHash)");
    expect(box.textContent).toContain("Hidden value: a change cannot be shown here");
    expect(box.textContent).not.toMatch(/No field value changes/);
  });

  it("tells null from empty text", () => {
    const box = show("Update", '{"Note":null}', '{"Note":""}', compact);
    expect(box.textContent).toContain("no value");
    expect(box.textContent).toContain("empty text");
  });

  it("shows the stored text when two times would read the same", () => {
    const box = show("Update", '{"At":"2026-10-05T14:20:00.100Z"}', '{"At":"2026-10-05T14:20:00.200Z"}', compact);
    expect(box.textContent).toContain("14:20:00.100Z");
    expect(box.textContent).toContain("14:20:00.200Z");
  });

  it.each(["Create", "TEST_TAKEN"])("lists empty fields of a one-sided %s entry", (action) => {
    const box = show(action, null, '{"Note":null,"Code":""}', compact);
    expect(box.textContent).toContain("no value");
    expect(box.textContent).toContain("empty text");
    expect(box.textContent).not.toMatch(/No values were recorded/);
  });

  it("shows whitespace-only text quoted, never as a dash, and preserves spaces with pre-wrap", () => {
    const box = show("Create", null, '{"Location":"   "}', compact);
    expect(box.textContent).toContain('"   "');
    expect(box.textContent).not.toContain("—");
    const valEl = screen.getByText('"   "', { normalizer: (text) => text });
    expect(getComputedStyle(valEl).whiteSpace).toBe("pre-wrap");
  });

  it.each([
    ["extra space", "Room 3", "Room  3", '"Room 3"', '"Room  3"'],
    ["tab", "Room\t3", "Room 3", '"Room\\t3"', '"Room 3"'],
    ["non-breaking space", "Room\u00a03", "Room 3", '"Room\\u00a03"', '"Room 3"'],
    ["line break", "Room\n3", "Room 3", '"Room\\n3"', '"Room 3"']
  ])("quotes and escapes %s when values are equal after trimming and collapsing whitespace", (_kind, before, after, expBefore, expAfter) => {
    const box = show("Update", JSON.stringify({ Location: before }), JSON.stringify({ Location: after }), compact);
    expect(box.textContent).toContain(expBefore);
    expect(box.textContent).toContain(expAfter);
    cleanup();
    // Same rule for non-JSON values
    const rawBox = show("Update", before, after, compact);
    expect(rawBox.textContent).toContain(expBefore);
    expect(rawBox.textContent).toContain(expAfter);
  });

  it("shows whitespace-only non-object text quoted, never as a dash", () => {
    const box = show("Update", "   ", null, compact);
    expect(box.textContent).toContain('"   "');
  });
});

describe("Audit diff of a deletion", () => {
  it("lists the old values in the full view", () => {
    const box = show("Delete", '{"Name":"Incubator 4"}', null);
    expect(box.textContent).toContain("Incubator 4");
  });
});

const row = (name: RegExp | string) =>
  within(screen.getByRole("rowheader", { name }).closest("tr") as HTMLElement).getAllByRole("cell").map((c) => c.textContent);
const headers = () => screen.getAllByRole("columnheader").map((h) => h.textContent);

describe("Field / Before / After table", () => {
  it("hides the technical key for agreed names and shows it when no agreed name exists", () => {
    show(
      "Update",
      '{"Location":"Room 3","CalibrationIntervalValue":6,"AutoOutOfServiceSince":"2026-12-01","FirmwareVersion":"1.0","Code":"A","InstrumentType":"Balance","ManufacturerName":"Mettler","SerialNumber":"S1","CreatedAt":"2026-12-01T08:00:00Z","FullName":"Ali","ReadAt":"2026-12-01T09:00:00Z"}',
      '{"Location":"Room 4","CalibrationIntervalValue":12,"AutoOutOfServiceSince":"2026-12-02","FirmwareVersion":"2.0","Code":"B","InstrumentType":"pH Meter","ManufacturerName":"Sartorius","SerialNumber":"S2","CreatedAt":"2026-12-02T08:00:00Z","FullName":"Sara","ReadAt":"2026-12-02T09:00:00Z"}'
    );
    expect(headers()).toEqual(["Field", "Before", "After"]);
    expect(row("Location")).toEqual(["Room 3", "Room 4"]);
    expect(row("Calibration interval value (CalibrationIntervalValue)")).toEqual(["6", "12"]);
    expect(row("Taken out of service automatically since")).toEqual(["01 Dec 2026", "02 Dec 2026"]);
    expect(row("Firmware version")).toEqual(["1.0", "2.0"]);
    expect(row("Code")).toEqual(["A", "B"]);
    expect(row("Instrument type")).toEqual(["Balance", "pH Meter"]);
    expect(row("Manufacturer")).toEqual(["Mettler", "Sartorius"]);
    expect(row("Serial number")).toEqual(["S1", "S2"]);
    expect(row("Created at")).toEqual(["01 Dec 2026, 08:00:00 UTC", "02 Dec 2026, 08:00:00 UTC"]);
    expect(row("Full name")).toEqual(["Ali", "Sara"]);
    expect(row("Reading time")).toEqual(["01 Dec 2026, 09:00:00 UTC", "02 Dec 2026, 09:00:00 UTC"]);
  });

  it("shows the technical key for unknown fields in compact, full, and phone views", () => {
    const prev = '{"AlarmRelayNo":2,"Code":"BAL-1"}';
    const next = '{"AlarmRelayNo":4,"Code":"BAL-2"}';
    // compact
    const compactBox = show("Update", prev, next, true);
    expect(compactBox.textContent).toContain("Alarm relay no (AlarmRelayNo)");
    expect(compactBox.textContent).toContain("Code:");
    expect(compactBox.textContent).not.toContain("(Code)");
    cleanup();
    // full
    const fullBox = show("Update", prev, next, false);
    expect(fullBox.textContent).toContain("Alarm relay no (AlarmRelayNo)");
    expect(fullBox.textContent).not.toContain("(Code)");
    cleanup();
    // phone
    stubPhone();
    const phoneBox = show("Update", prev, next, false);
    expect(phoneBox.textContent).toContain("Alarm relay no (AlarmRelayNo)");
    expect(phoneBox.textContent).not.toContain("(Code)");
  });

  it("adds the technical name when two fields read the same", () => {
    show("Update", '{"Comment":"a","Comment / reason":"b","Code":"x"}', '{"Comment":"c","Comment / reason":"d","Code":"y"}');
    expect(row(/Comment \/ reason \(Comment\)/)).toEqual(["a", "c"]);
    expect(row(/Comment \/ reason \(Comment \/ reason\)/)).toEqual(["b", "d"]);
    expect(row("Code")).toEqual(["x", "y"]);
  });

  it("spans hidden value across both Before and After columns", () => {
    show("Update", '{"PasswordHash":"[REDACTED]","FullName":"Ali"}', '{"PasswordHash":"[REDACTED]","FullName":"Ali M."}');
    const cells = within(screen.getByRole("rowheader", { name: "Password" }).closest("tr") as HTMLElement).getAllByRole("cell");
    expect(cells).toHaveLength(1);
    expect(cells[0].getAttribute("colspan")).toBe("2");
    expect(cells[0].textContent).toBe("Hidden value: a change cannot be shown here");
  });

  it("names an empty side of a change: no value, empty text or not recorded, never a dash", () => {
    show(
      "Update",
      '{"FirmwareVersion":"","SerialNumber":"B-330912","Location":null}',
      '{"FirmwareVersion":"4.2.1","SerialNumber":null,"Location":"Room 3","Code":"A"}'
    );
    expect(row("Firmware version")).toEqual(["empty text", "4.2.1"]);
    expect(row("Serial number")).toEqual(["B-330912", "no value"]);
    expect(row("Location")).toEqual(["no value", "Room 3"]);
    expect(row("Code")).toEqual(["not recorded", "A"]);
  });

  it("names a deleted value as deleted", () => {
    show("Delete", '{"Name":"Incubator 4"}', null);
    expect(headers()).toEqual(["Field", "Deleted value"]);
    expect(row("Name")).toEqual(["Incubator 4"]);
  });

  it("folds empty fields away, shows and hides them with aria-expanded; 0, No and empty lists are values", async () => {
    const user = userEvent.setup();
    show("Create", null, '{"Code":"BAL-07","Note":null,"Serial":"","Count":0,"IsActive":false,"Tags":[]}');
    expect(headers()).toEqual(["Field", "Value"]);
    expect(screen.getAllByRole("rowheader").map((h) => h.textContent)).toEqual([
      "Code",
      "Count",
      "Is active (IsActive)",
      "Tags"
    ]);
    expect(row("Count")).toEqual(["0"]);
    expect(row("Is active (IsActive)")).toEqual(["No"]);

    const showBtn = screen.getByRole("button", { name: "Show 2 empty fields" });
    expect(showBtn.getAttribute("aria-expanded")).toBe("false");
    await user.click(showBtn);
    expect(row("Note")).toEqual(["no value"]);
    expect(row("Serial")).toEqual(["empty text"]);

    const hideBtn = screen.getByRole("button", { name: "Hide 2 empty fields" });
    expect(hideBtn.getAttribute("aria-expanded")).toBe("true");
    await user.click(hideBtn);
    expect(screen.queryByRole("rowheader", { name: "Note" })).toBeNull();
    expect(screen.getByRole("button", { name: "Show 2 empty fields" }).getAttribute("aria-expanded")).toBe("false");
  });

  it("renders a stacked list on a phone for changed, created, deleted, and hidden entries without fixed px label column", () => {
    stubPhone();
    // Changed
    show("Update", '{"Location":"Room 3"}', '{"Location":"Room 4"}');
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getAllByRole("term").map((x) => x.textContent)).toEqual(["Location"]);
    const defs = screen.getAllByRole("definition");
    expect(defs.map((x) => x.textContent)).toEqual(["Before Room 3", "After Room 4"]);
    expect(getComputedStyle(defs[0]).gridTemplateColumns).not.toContain("88px");
    expect(getComputedStyle(defs[0]).flexWrap).toBe("wrap");
    cleanup();

    // Created
    show("Create", null, '{"Code":"BAL-07"}');
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getAllByRole("term").map((x) => x.textContent)).toEqual(["Code"]);
    expect(screen.getAllByRole("definition").map((x) => x.textContent)).toEqual(["Value BAL-07"]);
    cleanup();

    // Deleted
    show("Delete", '{"Code":"BAL-07B"}', null);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getAllByRole("term").map((x) => x.textContent)).toEqual(["Code"]);
    expect(screen.getAllByRole("definition").map((x) => x.textContent)).toEqual(["Deleted value BAL-07B"]);
    cleanup();

    // Hidden
    show("Update", '{"PasswordHash":"[REDACTED]"}', '{"PasswordHash":"[REDACTED]"}');
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getAllByRole("term").map((x) => x.textContent)).toEqual(["Password"]);
    expect(screen.getAllByRole("definition").map((x) => x.textContent)).toEqual(["Hidden value: a change cannot be shown here"]);
  });

  it("in the list, opens the entry for the changes that do not fit and counts the empty fields", async () => {
    const user = userEvent.setup();
    const onViewAll = vi.fn();
    render(
      <PinnedLightTheme>
        <AuditDiffViewer compact action="Create" previousValue={null} newValue='{"A":1,"B":2,"C":3,"D":4,"E":null}' onViewAll={onViewAll} />
      </PinnedLightTheme>
    );
    expect(screen.getByText("1 empty")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "2 more fields" }));
    expect(onViewAll).toHaveBeenCalledTimes(1);
  });

  it("flips the compact arrow horizontally in RTL so it still points from Before to After", () => {
    const rtlTheme = createTheme({ direction: "rtl" });
    const { container } = render(
      <ThemeProvider theme={rtlTheme}>
        <AuditDiffViewer compact action="Update" previousValue='{"Code":"A"}' newValue='{"Code":"B"}' />
      </ThemeProvider>
    );
    const arrow = Array.from(container.querySelectorAll("span")).find((el) => el.textContent === "→");
    expect(arrow).toBeTruthy();
    expect(arrow!.style.transform).toBe("scaleX(-1)");
    cleanup();

    const ltrBox = show("Update", '{"Code":"A"}', '{"Code":"B"}', true);
    const ltrArrow = Array.from(ltrBox.querySelectorAll("span")).find((el) => el.textContent === "→");
    expect(ltrArrow).toBeTruthy();
    expect(ltrArrow!.style.transform).toBe("");
  });
});

describe("Label building rules", () => {
  it("uses own-property lookup only and applies short forms and snake_case/camelCase splitting", () => {
    const diff = computeAuditDiff(
      "Create",
      null,
      JSON.stringify({
        toString: "x",
        constructor: "y",
        sample_id: 1,
        user_ids: 2,
        startedAtUtc: "2026-12-01T10:00:00Z",
        lastPmOn: "2026-12-01",
        phValue: 7,
        ipAddress: "127.0.0.1",
        oosNumber: "OOS-1",
        hplcMethodId: 3,
        erpOutboxId: 4,
        sopCode: "SOP-1"
      })
    );
    const labels = Object.fromEntries(diff.changes.map((c) => [c.key, c.label]));
    expect(labels.toString).toBe("To string");
    expect(labels.constructor).toBe("Constructor");
    expect(labels.sample_id).toBe("Sample ID");
    expect(labels.user_ids).toBe("User IDs");
    expect(labels.startedAtUtc).toBe("Started at UTC");
    expect(labels.lastPmOn).toBe("Last PM on");
    expect(labels.phValue).toBe("pH value");
    expect(labels.ipAddress).toBe("IP address");
    expect(labels.oosNumber).toBe("OOS number");
    expect(labels.hplcMethodId).toBe("HPLC method ID");
    expect(labels.erpOutboxId).toBe("ERP outbox ID");
    expect(labels.sopCode).toBe("SOP code");
  });

  it("passes t when formatting values inside lists", () => {
    const fakeT = ((key: string) => (key === "diff.noTimeZone" ? "بدون منطقة زمنية" : key)) as unknown as TFunction;
    const diff = computeAuditDiff("Create", null, JSON.stringify({ Times: ["2026-12-19T15:40:00"] }), undefined, fakeT);
    expect(diff.changes[0].newDisplay).toBe("[2026-12-19T15:40:00 (بدون منطقة زمنية)]");
  });
});

describe("Dates and times in recorded values", () => {
  const one = (key: string, before: string, after: string, entityName?: string) => {
    show("Update", JSON.stringify({ [key]: before }), JSON.stringify({ [key]: after }), false, entityName);
    return screen.getAllByRole("cell").map((c) => c.textContent);
  };

  it("shows a calendar day without a time", () => {
    expect(one("CalibrationDueDate", "2026-12-02T00:00:00Z", "2027-12-28T00:00:00Z", "EquipmentInventory")).toEqual(["02 Dec 2026", "28 Dec 2027"]);
    cleanup();
    expect(one("AutoOutOfServiceSince", "2026-12-16", "2026-12-17", "EquipmentInventory")).toEqual(["16 Dec 2026", "17 Dec 2026"]);
  });

  it("converts +02:00 timestamps to UTC under a non-UTC system time zone", () => {
    vi.stubEnv("TZ", "Asia/Tokyo");
    expect(one("ReadAt", "2026-10-05T10:30:00+02:00", "2026-10-05T12:00:00+02:00", "MediaEvaluation")).toEqual([
      "05 Oct 2026, 08:30:00 UTC",
      "05 Oct 2026, 10:00:00 UTC"
    ]);
  });

  it("never hides a time of day: not in a date field, and not at midnight in a time field", () => {
    expect(one("ExpiryDate", "2026-12-02T00:00:00Z", "2026-12-02T10:30:00Z", "Material")).toEqual(["02 Dec 2026", "02 Dec 2026, 10:30:00 UTC"]);
    cleanup();
    expect(one("StartedAt", "2026-12-02T00:00:00Z", "2026-12-02T01:00:00Z", "Incubation")).toEqual(["02 Dec 2026, 00:00:00 UTC", "02 Dec 2026, 01:00:00 UTC"]);
  });

  it("does not invent a zone for a time stored without one", () => {
    expect(one("ReadAt", "2026-12-19T15:40:00", "2026-12-19T15:45:00")).toEqual([
      "2026-12-19T15:40:00 (no time zone recorded)",
      "2026-12-19T15:45:00 (no time zone recorded)"
    ]);
  });

  it("shows the stored text when a day and midnight of that day would read the same", () => {
    expect(one("ExpiryDate", "2026-12-02", "2026-12-02T00:00:00Z", "Material")).toEqual(['"2026-12-02"', '"2026-12-02T00:00:00Z"']);
  });

  it.each([
    ["invalid plain Feb 30", "CalibrationDueDate", "2026-02-30"],
    ["invalid plain month/day", "CalibrationDueDate", "2026-13-45"],
    ["invalid UTC timestamp Feb 30", "ReadAt", "2026-02-30T10:30:00Z"],
    ["invalid no-zone timestamp Feb 30", "ReadAt", "2026-02-30T10:30:00"],
    ["invalid offset timestamp Feb 30", "ReadAt", "2026-02-30T10:30:00+02:00"],
    ["invalid hour 24", "ReadAt", "2026-10-05T24:00:00Z"],
    ["invalid minute 60", "ReadAt", "2026-10-05T10:60:00Z"],
    ["invalid second 60", "ReadAt", "2026-10-05T10:30:60Z"],
    ["invalid offset hour 25", "ReadAt", "2026-10-05T10:30:00+25:00"],
    ["invalid offset minute 60", "ReadAt", "2026-10-05T10:30:00+02:60"]
  ])("leaves %s exactly as stored", (_name, key, invalid) => {
    expect(one(key, invalid, "ok", "EquipmentInventory")).toEqual([invalid, "ok"]);
  });

  it("leaves text that is not a date as it is", () => {
    expect(one("BatchNumber", "2026-12-02", "2026-13-45T00:00:00Z")).toEqual(["2026-12-02", "2026-13-45T00:00:00Z"]);
  });
});

describe("Audit action badge", () => {
  it.each([["Create", "Created"], ["Update", "Changed"], ["Delete", "Deleted"], ["USER_ROLE_CHANGED", "USER_ROLE_CHANGED"]])("%s reads %s", (action, text) => {
    render(<PinnedLightTheme><AuditActionBadge action={action} /></PinnedLightTheme>);
    expect(screen.getByText(text)).toBeTruthy();
  });
});

describe("Raw values", () => {
  it("sets aria-controls only while the region exists", async () => {
    const user = userEvent.setup();
    render(<PinnedLightTheme><AuditRawJsonViewer previousValue='{"A":1}' newValue='{"A":2}' /></PinnedLightTheme>);
    const showBtn = screen.getByRole("button", { name: "Show raw values" });
    expect(showBtn.getAttribute("aria-controls")).toBeNull();
    await user.click(showBtn);
    const hideBtn = screen.getByRole("button", { name: "Hide raw values" });
    const controlsId = hideBtn.getAttribute("aria-controls");
    expect(controlsId).toBeTruthy();
    expect(document.getElementById(controlsId!)).toBeTruthy();
    await user.click(hideBtn);
    expect(screen.getByRole("button", { name: "Show raw values" }).getAttribute("aria-controls")).toBeNull();
  });

  it("shows the technical names, keeps empty text distinct from null, and copies objects/arrays as JSON and everything else as exact stored text", async () => {
    const user = userEvent.setup();
    render(<PinnedLightTheme><AuditRawJsonViewer previousValue='{"LocationCode":"R3"}' newValue="in service" /></PinnedLightTheme>);
    expect(screen.queryByText(/LocationCode/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Show raw values" }));
    expect(screen.getByRole("group", { name: "Before" }).textContent).toContain('"LocationCode": "R3"');
    expect(screen.getByRole("group", { name: "After" }).textContent).toBe("in service");
    await user.click(screen.getByRole("button", { name: /Copy/ }));
    expect(JSON.parse(await navigator.clipboard.readText())).toEqual({ previousValue: { LocationCode: "R3" }, newValue: "in service" });
    cleanup();

    // "" vs null
    render(<PinnedLightTheme><AuditRawJsonViewer previousValue="" newValue={null} /></PinnedLightTheme>);
    await user.click(screen.getByRole("button", { name: "Show raw values" }));
    expect(screen.getByRole("group", { name: "Before" }).textContent).toBe("");
    expect(screen.getByRole("group", { name: "After" }).textContent).toBe("null");
    await user.click(screen.getByRole("button", { name: /Copy/ }));
    expect(JSON.parse(await navigator.clipboard.readText())).toEqual({ previousValue: "", newValue: null });
    cleanup();

    // Primitive JSON strings stay exact stored text (not coerced to number/boolean/null)
    render(<PinnedLightTheme><AuditRawJsonViewer previousValue="123" newValue="[1,2]" /></PinnedLightTheme>);
    await user.click(screen.getByRole("button", { name: "Show raw values" }));
    await user.click(screen.getByRole("button", { name: /Copy/ }));
    expect(JSON.parse(await navigator.clipboard.readText())).toEqual({ previousValue: "123", newValue: [1, 2] });
  });

  it("displays and copies broken JSON as exact stored text", async () => {
    const user = userEvent.setup();
    render(<PinnedLightTheme><AuditRawJsonViewer previousValue='{"broken":' newValue="plain" /></PinnedLightTheme>);
    await user.click(screen.getByRole("button", { name: "Show raw values" }));
    expect(screen.getByRole("group", { name: "Before" }).textContent).toBe('{"broken":');
    await user.click(screen.getByRole("button", { name: /Copy/ }));
    expect(JSON.parse(await navigator.clipboard.readText())).toEqual({ previousValue: '{"broken":', newValue: "plain" });
  });

  it("shows an error toast when clipboard copy is refused", async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("denied"));
    render(
      <PinnedLightTheme>
        <Toaster />
        <AuditRawJsonViewer previousValue='{"A":1}' newValue='{"A":2}' />
      </PinnedLightTheme>
    );
    await user.click(screen.getByRole("button", { name: "Show raw values" }));
    await user.click(screen.getByRole("button", { name: /Copy/ }));
    expect(await screen.findByText("The raw values could not be copied.")).toBeTruthy();
  });
});

describe("Values that differ only by a character nobody can see", () => {
  it.each([["zero-width space", "\u200B", "\\u200b"], ["direction mark", "\u200E", "\\u200e"], ["soft hyphen", "\u00AD", "\\u00ad"]])("%s is written out", (_name, char, written) => {
    show("Update", JSON.stringify({ BatchNumber: "LOT1" }), JSON.stringify({ BatchNumber: `LOT${char}1` }));
    expect(row("Batch number")).toEqual(['"LOT1"', `"LOT${written}1"`]);
  });
});
