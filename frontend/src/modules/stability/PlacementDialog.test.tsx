import { afterEach, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { stabilityService } from "../../services/stabilityService";
import { PlacementDialog } from "./PlacementDialog";
import { detail, refusal, renderStability, storage } from "./testFixtures";

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

it("keeps the placement inputs and shows the server refusal", async () => {
  const user = userEvent.setup();
  const place = vi.spyOn(stabilityService, "place").mockRejectedValue(refusal("This chamber is assigned to a different condition."));
  renderStability(<PlacementDialog detail={{
    ...detail, batches: [{ id: 1, batchNumber: "LOT-01", mfgDate: null, expDate: null, batchSize: null, packagingDescription: null }],
    conditions: [{ id: 6, storageConditionId: 8, conditionLabel: storage.name, pack: "Blister", orientation: null, unitsPerPullSpare: 1 }]
  }} conditions={[storage]} onPlace={async input => { await stabilityService.place(42, 19, input); }} onClose={vi.fn()} />);
  const dialog = within(await screen.findByRole("dialog"));
  await user.selectOptions(dialog.getByRole("combobox", { name: "Batch" }), "1");
  await user.selectOptions(dialog.getByRole("combobox", { name: "Storage condition" }), "6");
  await user.selectOptions(dialog.getByRole("combobox", { name: "Chamber" }), "24");
  await user.type(dialog.getByRole("spinbutton", { name: "Units placed" }), "10");
  await user.type(dialog.getByLabelText("Placement date", { exact: false }), "2036-09-08");
  await user.click(dialog.getByRole("button", { name: "Record placement" }));
  expect((await dialog.findByRole("alert")).textContent).toContain("This chamber is assigned to a different condition.");
  const units = dialog.getByRole("spinbutton", { name: "Units placed" });
  expect(units).toHaveProperty("value", "10");
  expect(place).toHaveBeenCalledWith(42, 19, { batchId: 1, studyConditionId: 6, equipmentId: 24, units: 10, placementDate: "2036-09-08" });
});
