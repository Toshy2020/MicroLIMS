import { afterEach, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ExcursionDialog } from "./ExcursionDialog";
import { chamber, renderStability } from "./testFixtures";

afterEach(() => localStorage.clear());

it("submits the selected chamber and UTC excursion interval", async () => {
  const user = userEvent.setup();
  const record = vi.fn().mockResolvedValue(undefined);
  renderStability(<ExcursionDialog chambers={[chamber]} onRecord={record} onClose={vi.fn()} />);
  const dialog = within(await screen.findByRole("dialog"));
  await user.selectOptions(dialog.getByRole("combobox", { name: "Chamber" }), "24");
  await user.type(dialog.getByLabelText("Start date and time (UTC)", { exact: false }), "2036-09-08T09:00");
  await user.type(dialog.getByLabelText("End date and time (UTC)", { exact: false }), "2036-09-08T10:00");
  await user.type(dialog.getByRole("spinbutton", { name: "Extreme measurement" }), "30");
  await user.type(dialog.getByRole("textbox", { name: "Description" }), "High reading");
  await user.click(dialog.getByRole("button", { name: "Record excursion" }));
  expect(record).toHaveBeenCalledWith({
    equipmentId: 24, fromUtc: "2036-09-08T09:00:00Z", toUtc: "2036-09-08T10:00:00Z",
    extremeValue: 30, description: "High reading"
  });
});
