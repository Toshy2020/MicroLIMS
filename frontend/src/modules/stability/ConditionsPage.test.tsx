import { afterEach, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { stabilityService } from "../../services/stabilityService";
import { ConditionsPage } from "./ConditionsPage";
import { refusal, renderStability, storage } from "./testFixtures";

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

it("shows the API refusal when a condition in use is edited", async () => {
  const user = userEvent.setup();
  vi.spyOn(stabilityService, "conditions").mockResolvedValue([storage]);
  const update = vi.spyOn(stabilityService, "updateCondition").mockRejectedValue(refusal("A condition in use can only be deactivated."));
  renderStability(<ConditionsPage />, ["Stability.Approve"]);
  await user.click(await screen.findByRole("button", { name: "Row actions for 8" }));
  await user.click(await screen.findByText("Edit condition"));
  const dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByRole("textbox", { name: "Name" }), " edited");
  await user.click(dialog.getByRole("button", { name: "Update condition" }));
  expect((await dialog.findByRole("alert")).textContent).toContain("A condition in use can only be deactivated.");
  expect(update).toHaveBeenCalledWith(8, 5, expect.objectContaining({ name: "25 C / 60% RH edited" }));
});

it("shows units beside condition numbers and a dash for missing humidity", async () => {
  vi.spyOn(stabilityService, "conditions").mockResolvedValue([
    { ...storage, relativeHumidityPct: null, relativeHumidityTolerancePct: null }
  ]);
  renderStability(<ConditionsPage />, ["Stability.View"]);
  expect(await screen.findByText("25 °C")).toBeTruthy();
  expect(screen.getByText("2 °C")).toBeTruthy();
  expect(screen.getAllByText("—")).toHaveLength(2);
});

it("shows the empty state when no storage conditions are configured", async () => {
  vi.spyOn(stabilityService, "conditions").mockResolvedValue([]);
  renderStability(<ConditionsPage />, ["Stability.View"]);
  expect(await screen.findByText("No storage conditions configured.")).toBeTruthy();
});
