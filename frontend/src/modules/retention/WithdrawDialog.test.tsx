import { afterEach, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { oosInvestigationService } from "../../services/oosInvestigationService";
import { retentionService } from "../../services/retentionService";
import { WithdrawDialog } from "./WithdrawDialog";
import { refusal, renderRetention, retainedDetail, retainedSummary } from "./testFixtures";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it("withdraws quantity with optional OOS investigation and displays refusal above remaining quantity", async () => {
  const user = userEvent.setup();
  const onSuccess = vi.fn();
  vi.spyOn(oosInvestigationService, "getForSample").mockResolvedValue([
    {
      id: 77,
      number: "OOS-2026-0077",
      kind: "Oos",
      status: "AwaitingRetest",
      sampleId: 100,
      sampleReferenceNumber: "FP-2026-0100",
      sampleDisplayName: "Paracetamol",
      batchNumber: "B-42",
      sectionId: 2,
      sectionName: "Physicochemical",
      openedAtUtc: "2026-06-30T10:00:00Z",
      openedByName: "Sam",
      phaseOneDueDate: null,
      dueDate: null,
      isOverdue: false,
      conclusion: null,
      concludedAtUtc: null,
      rootCauseCategoryName: null,
      testCodes: ["ASSAY"],
      version: 1
    }
  ]);
  const withdraw = vi
    .spyOn(retentionService, "withdraw")
    .mockRejectedValueOnce(refusal("Cannot withdraw more than remaining quantity (40 g)."))
    .mockResolvedValueOnce(retainedDetail);

  renderRetention(
    <WithdrawDialog open sample={retainedSummary} onClose={vi.fn()} onSuccess={onSuccess} />,
    ["Retention.Move", "Oos.View"]
  );

  const dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByRole("spinbutton", { name: /Quantity to withdraw/i }), "45");
  await user.type(dialog.getByRole("textbox", { name: /Purpose/i }), "OOS retest");
  await user.selectOptions(dialog.getByRole("combobox", { name: /Linked OOS investigation/i }), "77");
  await user.click(dialog.getByRole("button", { name: "Record withdrawal" }));

  expect((await dialog.findByRole("alert")).textContent).toContain("40 g");

  const qtyInput = dialog.getByRole("spinbutton", { name: /Quantity to withdraw/i });
  await user.clear(qtyInput);
  await user.type(qtyInput, "10");
  await user.click(dialog.getByRole("button", { name: "Record withdrawal" }));

  expect(withdraw).toHaveBeenLastCalledWith(10, 4, {
    quantity: 10,
    reason: "OOS retest",
    oosInvestigationId: 77
  });
  expect(onSuccess).toHaveBeenCalled();
});

it("disables withdrawal when disposal has been requested", async () => {
  renderRetention(
    <WithdrawDialog
      open
      sample={{ ...retainedSummary, status: "DisposalRequested" }}
      onClose={vi.fn()}
      onSuccess={vi.fn()}
    />,
    ["Retention.Move"]
  );
  expect(await screen.findByText(/custody moves, withdrawals, and corrections are locked/i)).toBeTruthy();
  expect((screen.getByRole("button", { name: "Record withdrawal" }) as HTMLButtonElement).disabled).toBe(true);
});
