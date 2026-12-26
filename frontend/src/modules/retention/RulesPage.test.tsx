import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ItemService } from "../laboratoryConfiguration/items/services/ItemService";
import { laboratorySectionService } from "../../services/laboratorySectionService";
import { retentionService } from "../../services/retentionService";
import { RulesPage } from "./RulesPage";
import { refusal, renderRetention, retentionRule } from "./testFixtures";

beforeEach(() => {
  vi.spyOn(laboratorySectionService, "getMySections").mockResolvedValue([
    {
      sectionId: 2,
      sectionCode: "FP",
      sectionName: "Physicochemical",
      departmentId: 1,
      departmentCode: "QC",
      departmentName: "Quality Control"
    }
  ]);
  vi.spyOn(ItemService, "getAll").mockResolvedValue([]);
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it("handles loading, error/retry, and empty rules state", async () => {
  const user = userEvent.setup();
  let calls = 0;
  let rejectFirst!: (err: unknown) => void;
  vi.spyOn(retentionService, "listRules").mockImplementation(() => {
    calls += 1;
    if (calls === 1) {
      return new Promise((_, reject) => {
        rejectFirst = reject;
      });
    }
    return Promise.resolve([]);
  });

  renderRetention(<RulesPage />, ["Retention.Manage"]);
  expect(document.querySelector(".MuiSkeleton-root")).toBeTruthy();
  rejectFirst(refusal("Rules load failed"));
  await user.click(await screen.findByRole("button", { name: "Retry" }));
  expect(await screen.findByText("No retention rules configured.")).toBeTruthy();
});

it("creates a rule, shows partial outage when items fail, and runs reasoned recalculation", async () => {
  const user = userEvent.setup();
  vi.spyOn(retentionService, "listRules").mockResolvedValue([retentionRule]);
  vi.spyOn(ItemService, "getAll").mockRejectedValue(new Error("Items down"));
  const createRule = vi.spyOn(retentionService, "createRule").mockResolvedValue(retentionRule);
  const recalc = vi.spyOn(retentionService, "recalculateRule").mockResolvedValue(3);

  renderRetention(<RulesPage />, ["Retention.Manage"]);

  expect(await screen.findByText("Months after receipt")).toBeTruthy();
  expect(screen.getByText(`${retentionRule.months} months`)).toBeTruthy();
  expect(await screen.findByText(/Some data could not be loaded.*Item/i)).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "New rule" }));
  const createDialog = within(await screen.findByRole("dialog"));
  await user.selectOptions(createDialog.getByRole("combobox", { name: /Sample category/i }), "RawMaterial");
  await user.selectOptions(createDialog.getByRole("combobox", { name: /Retention basis/i }), "MonthsAfterExpiry");
  const monthsInput = createDialog.getByRole("spinbutton", { name: /Months/i });
  await user.clear(monthsInput);
  await user.type(monthsInput, "36");
  await user.click(createDialog.getByRole("button", { name: "Create rule" }));

  expect(createRule).toHaveBeenCalledWith({
    sectionId: 2,
    category: "RawMaterial",
    itemId: null,
    basis: "MonthsAfterExpiry",
    months: 36,
    isActive: true
  });

  await user.click(screen.getByRole("button", { name: "Row actions for 5" }));
  await user.click(await screen.findByText("Recalculate open samples"));
  const recalcDialog = within(await screen.findByRole("dialog"));
  await user.type(recalcDialog.getByRole("textbox", { name: /Reason/i }), "Updated shelf life policy");
  await user.click(recalcDialog.getByRole("button", { name: "Recalculate open samples" }));

  expect(recalc).toHaveBeenCalledWith(5, 2, "Updated shelf life policy");
});

it("edits a rule and displays duplicate/invalid and stale-version refusals", async () => {
  const user = userEvent.setup();
  vi.spyOn(retentionService, "listRules").mockResolvedValue([retentionRule]);
  vi.spyOn(retentionService, "createRule")
    .mockRejectedValueOnce(refusal("An active rule already exists for this category or item."))
    .mockRejectedValueOnce(refusal("Choose a valid category, item, retention basis, and a period of 1 to 600 months."));
  const updateRule = vi
    .spyOn(retentionService, "updateRule")
    .mockRejectedValueOnce(refusal("The retention record changed. Reload before submitting again."))
    .mockResolvedValueOnce({ ...retentionRule, months: 30, version: 3 });

  renderRetention(<RulesPage />, ["Retention.Manage"]);

  // Create refusals (duplicate and invalid)
  await user.click(await screen.findByRole("button", { name: "New rule" }));
  const createDialog = within(await screen.findByRole("dialog"));
  await user.click(createDialog.getByRole("button", { name: "Create rule" }));
  expect(await createDialog.findByText("An active rule already exists for this category or item.")).toBeTruthy();

  await user.click(createDialog.getByRole("button", { name: "Create rule" }));
  expect(await createDialog.findByText(/Choose a valid category/i)).toBeTruthy();
  await user.click(createDialog.getByRole("button", { name: "Cancel" }));

  // Edit rule: stale version refusal then success
  await user.click(screen.getByRole("button", { name: "Row actions for 5" }));
  await user.click(await screen.findByText("Edit"));
  const editDialog = within(await screen.findByRole("dialog"));
  const monthsInput = editDialog.getByRole("spinbutton", { name: /Months/i });
  await user.clear(monthsInput);
  await user.type(monthsInput, "30");
  await user.click(editDialog.getByRole("button", { name: "Update rule" }));
  expect(await editDialog.findByText(/retention record changed/i)).toBeTruthy();

  await user.click(editDialog.getByRole("button", { name: "Update rule" }));
  expect(updateRule).toHaveBeenLastCalledWith(5, 2, {
    basis: "MonthsAfterReceipt",
    months: 30,
    isActive: true
  });
});
