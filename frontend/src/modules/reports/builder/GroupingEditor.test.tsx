import { useState } from "react";
import { expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { GroupingEditor } from "./GroupingEditor";
import type { ReportAggregate, ReportField } from "./reportBuilderService";

const fields: ReportField[] = [
  { key: "test", label: "Test", type: "Text", summable: false, unitKey: null },
  { key: "unit", label: "Unit", type: "Text", summable: false, unitKey: null },
  { key: "measurement", label: "Measurement", type: "Number", summable: true, unitKey: "unit" },
  { key: "id", label: "Identifier", type: "Number", summable: false, unitKey: null }
];

function Editor() {
  const [state, setState] = useState<{ groups: string[]; aggregates: ReportAggregate[] }>({ groups: [], aggregates: [] });
  return <GroupingEditor fields={fields} {...state} onChange={(groups, aggregates) => setState({ groups, aggregates })} />;
}

it("limits grouping to two distinct levels and offers aggregates on summable numeric fields", async () => {
  const user = userEvent.setup();
  render(<PinnedLightTheme><MemoryRouter><Editor /></MemoryRouter></PinnedLightTheme>);
  const first = screen.getByRole("combobox", { name: "Group level 1" });
  const second = screen.getByRole("combobox", { name: "Group level 2" });
  expect(second.hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("button", { name: "Add aggregate" }).hasAttribute("disabled")).toBe(true);
  await user.selectOptions(first, "test");
  expect(within(second).queryByRole("option", { name: "Test" })).toBeNull();
  await user.selectOptions(second, "unit");
  expect(screen.queryByRole("combobox", { name: "Group level 3" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Add aggregate" }));
  const aggregate = screen.getByRole("combobox", { name: "Aggregate 1" });
  expect(within(aggregate).getAllByRole("option").map(option => option.textContent)).toEqual([
    "Count of Measurement", "Sum of Measurement", "Average of Measurement", "Minimum of Measurement", "Maximum of Measurement"
  ]);
  await user.selectOptions(aggregate, "Sum:measurement");
  expect((aggregate as HTMLSelectElement).value).toBe("Sum:measurement");
});
