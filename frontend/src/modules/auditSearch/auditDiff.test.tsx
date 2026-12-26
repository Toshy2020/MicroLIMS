import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { AuditDiffViewer } from "./components/AuditDiffViewer";

const show = (action: string, previousValue: string | null, newValue: string | null, compact = false) =>
  render(
    <PinnedLightTheme>
      <AuditDiffViewer action={action} previousValue={previousValue} newValue={newValue} compact={compact} />
    </PinnedLightTheme>
  ).container;

afterEach(cleanup);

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
    show("TEST_TAKEN", null, null, compact);
    expect(screen.getByText("No values were recorded for this event.")).toBeTruthy();
    expect(screen.queryByText("No field value changes detected")).toBeNull();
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
    expect(box.textContent).toMatch(/Password\s+Hash/);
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
});

describe("Audit diff of a deletion", () => {
  it("lists the old values in the full view", () => {
    const box = show("Delete", '{"Name":"Incubator 4"}', null);
    expect(box.textContent).toContain("Incubator 4");
  });
});
