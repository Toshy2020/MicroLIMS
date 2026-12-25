import { afterEach, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PullDialog } from "./PullDialog";
import { chamber, pull, renderStability } from "./testFixtures";

const facts = [{ label: "Pull window", value: "2036-09-08 to 2036-09-10" }];

afterEach(() => localStorage.clear());

it("shows an early pull read only, with the dates and the reason from the API", async () => {
  const onPull = vi.fn().mockResolvedValue(undefined);
  renderStability(<PullDialog facts={facts} pull={{ ...pull, canPullNow: false, pullBlockedReason: "Stability.PullNotOpen" }}
    chambers={[chamber]} justificationMeaning="Server statement" canJustify={false} onPull={onPull} onClose={vi.fn()} />);
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).queryByRole("combobox")).toBeNull();
  expect(within(dialog).queryByRole("spinbutton")).toBeNull();
  expect(within(dialog).getByText("2036-09-08 to 2036-09-10")).toBeTruthy();
  expect(within(dialog).getByText("The pull is unavailable until the window opens.")).toBeTruthy();
  expect(within(dialog).queryByRole("button", { name: "Record pull" })).toBeNull();
  expect(onPull).not.toHaveBeenCalled();
});

it("collects a signed justification for the selected expired chamber", async () => {
  const user = userEvent.setup();
  const onPull = vi.fn().mockResolvedValue(undefined);
  renderStability(<PullDialog facts={facts} pull={pull} chambers={[{ ...chamber, calibrationCurrent: false }]}
    justificationMeaning="Server calibration meaning" canJustify onPull={onPull} onClose={vi.fn()} />);
  let dialog = await screen.findByRole("dialog");
  await user.selectOptions(within(dialog).getByRole("combobox", { name: "Chamber" }), "24");
  await user.type(within(dialog).getByRole("spinbutton", { name: "Units taken" }), "2");
  await user.click(within(dialog).getByRole("button", { name: "Record pull" }));
  expect(await screen.findByText("Server calibration meaning")).toBeTruthy();
  dialog = screen.getByRole("dialog");
  await user.type(within(dialog).getByLabelText("Calibration justification", { exact: false }), "Reviewed chamber log");
  await user.type(within(dialog).getByLabelText("Password", { exact: false }), "secret");
  await user.click(within(dialog).getByRole("button", { name: "Sign" }));
  expect(onPull).toHaveBeenCalledWith({ equipmentId: 24, unitsTaken: 2, justification: "Reviewed chamber log", password: "secret" });
});

it("locks an expired chamber pull with an explanation when the user cannot sign justification", async () => {
  const user = userEvent.setup();
  const onPull = vi.fn().mockResolvedValue(undefined);
  renderStability(<PullDialog facts={facts} pull={pull} chambers={[{ ...chamber, calibrationCurrent: false }]}
    justificationMeaning="Server calibration meaning" canJustify={false} onPull={onPull} onClose={vi.fn()} />);
  const dialog = within(await screen.findByRole("dialog"));
  await user.selectOptions(dialog.getByRole("combobox", { name: "Chamber" }), "24");
  await user.type(dialog.getByRole("spinbutton", { name: "Units taken" }), "2");
  expect(dialog.getByText("A Section Head must sign the justification for this chamber’s expired calibration.")).toBeTruthy();
  expect(dialog.getByRole("button", { name: "Record pull" }).hasAttribute("disabled")).toBe(true);
  expect(onPull).not.toHaveBeenCalled();
});
