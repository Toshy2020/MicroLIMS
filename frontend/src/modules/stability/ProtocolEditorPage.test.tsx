import { afterEach, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { stabilityService } from "../../services/stabilityService";
import { ProtocolEditorPage } from "./ProtocolEditorPage";
import { detail, renderStability, storage } from "./testFixtures";

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

it("adds a batch, condition, time point and test and saves the server version", async () => {
  const user = userEvent.setup();
  vi.spyOn(stabilityService, "detail").mockResolvedValue(detail);
  vi.spyOn(stabilityService, "conditions").mockResolvedValue([storage]);
  const save = vi.spyOn(stabilityService, "saveDraft").mockResolvedValue(detail.protocol);
  renderStability(<ProtocolEditorPage />, ["Stability.Manage"], 12, "/stability/studies/42/edit");
  await user.click(await screen.findByRole("button", { name: "Add batch" }));
  await user.type(screen.getByLabelText("Batch number", { exact: false }), "LOT-01");
  await user.click(screen.getByRole("button", { name: "Add condition" }));
  await user.selectOptions(screen.getByRole("combobox", { name: "Storage condition, Condition 1" }), "8");
  await user.type(screen.getByRole("textbox", { name: "Pack, Condition 1" }), "Blister");
  await user.click(screen.getByRole("button", { name: "Add time point" }));
  const months = screen.getByRole("spinbutton", { name: "Months, Condition 1, time point 1" });
  await user.clear(months);
  await user.type(months, "6");
  const units = screen.getByRole("spinbutton", { name: "Units required, Condition 1, time point 1" });
  await user.clear(units);
  await user.type(units, "3");
  await user.click(screen.getByRole("combobox", { name: /^Tests, Condition 1, time point 1/ }));
  await user.click(screen.getByRole("option", { name: "ASSAY" }));
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Save draft" }));
  expect(save).toHaveBeenCalledWith(42, 19, {
    batches: [{ batchNumber: "LOT-01", mfgDate: null, expDate: null, batchSize: null, packagingDescription: null }],
    conditions: [{ storageConditionId: 8, pack: "Blister", orientation: null, unitsPerPullSpare: 0,
      timePoints: [{ months: 6, windowDaysBefore: 0, windowDaysAfter: 0, unitsRequired: 3, testCodes: ["ASSAY"] }] }]
  });
});

it("locks editing when the protocol is no longer a draft", async () => {
  vi.spyOn(stabilityService, "detail").mockResolvedValue({
    ...detail, protocol: { ...detail.protocol, status: "Approved" }
  });
  vi.spyOn(stabilityService, "conditions").mockResolvedValue([storage]);
  renderStability(<ProtocolEditorPage />, ["Stability.Manage"], 12, "/stability/studies/42/edit");
  expect(await screen.findByText("Only a draft protocol can be edited.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Add batch" })).toBeNull();
});
