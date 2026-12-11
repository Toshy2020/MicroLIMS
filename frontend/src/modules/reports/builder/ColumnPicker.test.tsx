import { useState } from "react";
import { expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { ColumnPicker } from "./ColumnPicker";
import type { ReportField } from "./reportBuilderService";

const fields: ReportField[] = [
  { key: "reference", label: "Reference number", type: "Text", summable: false, unitKey: null },
  { key: "batch", label: "Batch", type: "Text", summable: false, unitKey: null }
];

function Editor() {
  const [columns, setColumns] = useState(["reference"]);
  return <ColumnPicker fields={fields} columns={columns} onChange={setColumns} />;
}

it("adds and removes a column and supports both reorder directions through the keyboard", async () => {
  const user = userEvent.setup();
  render(<PinnedLightTheme><MemoryRouter><Editor /></MemoryRouter></PinnedLightTheme>);
  await user.selectOptions(screen.getByRole("combobox", { name: "Column" }), "batch");
  await user.tab();
  await user.keyboard("{Enter}");
  const list = screen.getByRole("list");
  const order = () => within(list).getAllByRole("listitem").map(item => item.querySelector("span")?.textContent);
  expect(order()).toEqual(["Reference number", "Batch"]);
  screen.getByRole("button", { name: "Move up Batch" }).focus();
  await user.keyboard("{Enter}");
  expect(order()).toEqual(["Batch", "Reference number"]);
  screen.getByRole("button", { name: "Move down Batch" }).focus();
  await user.keyboard(" ");
  expect(order()).toEqual(["Reference number", "Batch"]);
  await user.click(screen.getByRole("button", { name: "Remove Batch" }));
  expect(order()).toEqual(["Reference number"]);
});

it("keeps keyboard focus on the button at the list end, ignores the move, and announces real moves", async () => {
  const user = userEvent.setup();
  render(<PinnedLightTheme><MemoryRouter><Editor /></MemoryRouter></PinnedLightTheme>);
  await user.selectOptions(screen.getByRole("combobox", { name: "Column" }), "batch");
  await user.click(screen.getByRole("button", { name: "Add column" }));
  const list = screen.getByRole("list");
  const order = () => within(list).getAllByRole("listitem").map(item => item.querySelector("span")?.textContent);
  const status = screen.getByRole("status");
  expect(status.textContent).toBe("");
  const up = screen.getByRole("button", { name: "Move up Batch" });
  up.focus();
  await user.keyboard("{Enter}");
  expect(order()).toEqual(["Batch", "Reference number"]);
  expect(status.textContent).toBe("Batch moved to position 1");
  const stillUp = screen.getByRole("button", { name: "Move up Batch" });
  expect(stillUp.getAttribute("aria-disabled")).toBe("true");
  expect(document.activeElement).toBe(stillUp);
  await user.keyboard("{Enter}");
  expect(order()).toEqual(["Batch", "Reference number"]);
  expect(status.textContent).toBe("Batch moved to position 1");
  expect(document.activeElement).toBe(stillUp);
});
