import { useState } from "react";
import { expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { FilterEditor } from "./FilterEditor";
import type { FieldType, ReportField, ReportFilter } from "./reportBuilderService";

const common = ["Equals", "Does not equal", "Is one of", "Is empty"];
const ordered = [...common, "Greater than", "Greater than or equal to", "Less than", "Less than or equal to", "Between"];
const dated = [...ordered, "Last N days"];
const operators: Record<FieldType, string[]> = {
  Text: [...common, "Contains"], Number: ordered, Date: dated, DateTime: dated, Enum: common, Bool: common
};
const fields: ReportField[] = (Object.keys(operators) as FieldType[]).map(type => ({
  key: type, label: type, type, summable: false, unitKey: null
}));

function Editor() {
  const [filters, setFilters] = useState<ReportFilter[]>([]);
  return <FilterEditor fields={fields} filters={filters} onChange={setFilters} />;
}

it("offers exactly the operators supported for each server field type", async () => {
  const user = userEvent.setup();
  render(<PinnedLightTheme><MemoryRouter><Editor /></MemoryRouter></PinnedLightTheme>);
  await user.click(screen.getByRole("button", { name: "Add filter" }));
  for (const [type, expected] of Object.entries(operators)) {
    await user.selectOptions(screen.getByRole("combobox", { name: "Filter 1 field" }), type);
    expect(within(screen.getByRole("combobox", { name: "Filter 1 operator" }))
      .getAllByRole("option").map(option => option.textContent)).toEqual(expected);
  }
});
