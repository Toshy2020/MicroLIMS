import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { publicApiService } from "../../../services/publicApiService";
import type { SampleRecord } from "../types/receivingTypes";
import { ChangeCustomerDialog } from "./ChangeCustomerDialog";

vi.mock("../../../services/publicApiService", () => ({
  publicApiService: { activeCustomers: vi.fn(), changeSampleCustomer: vi.fn() },
}));

afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("uses the original reason and row version when QA approves an SAP-linked correction", async () => {
  const user = userEvent.setup();
  const sample = {
    sampleId: 7, version: 12, status: "Approved", customerId: 11, referenceNumber: "RM-7",
  } as SampleRecord;
  vi.mocked(publicApiService.activeCustomers).mockResolvedValue([
    { id: 11, code: "A", name: "Customer A", isActive: true, version: 1 },
    { id: 22, code: "B", name: "Customer B", isActive: true, version: 1 },
  ]);
  vi.mocked(publicApiService.changeSampleCustomer)
    .mockRejectedValueOnce({ response: { data: { errorDetails: [{ code: "Erp.CorrectionApprovalRequired" }] } } })
    .mockRejectedValueOnce({ response: { data: { message: "Invalid QA credentials" } } })
    .mockResolvedValueOnce({ sampleId: 7, customerId: 22, version: 13 });
  const onSaved = vi.fn();
  render(<PinnedLightTheme><MemoryRouter>
    <ChangeCustomerDialog sample={sample} onClose={vi.fn()} onSaved={onSaved} />
  </MemoryRouter></PinnedLightTheme>);

  await waitFor(() => expect(screen.getByRole("combobox", { name: "Customer" }).getAttribute("aria-disabled")).toBeNull());
  await user.click(screen.getByRole("combobox", { name: "Customer" }));
  await user.click(await screen.findByRole("option", { name: /Customer B/ }));
  await user.type(screen.getByRole("textbox", { name: /Reason/ }), "Receipt allocation corrected");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(publicApiService.changeSampleCustomer).toHaveBeenNthCalledWith(1, 7, 12, 22, "Receipt allocation corrected", undefined);

  const qa = within(await screen.findByRole("dialog", { name: "QA correction approval" }));
  await user.type(qa.getByLabelText(/QA username/), "quality");
  const passwordInput = qa.getByLabelText<HTMLInputElement>(/QA password/);
  await user.type(passwordInput, "wrong-password");
  await user.type(qa.getByLabelText(/Reason/), "Allocation verified");
  await user.click(qa.getByRole("button", { name: "Sign" }));
  await waitFor(() => expect(qa.getByText("Could not complete the ERP action.")).toBeTruthy());
  expect(passwordInput.value).toBe("");

  await user.type(passwordInput, "test-password");
  await user.click(qa.getByRole("button", { name: "Sign" }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  expect(publicApiService.changeSampleCustomer).toHaveBeenNthCalledWith(3, 7, 12, 22, "Receipt allocation corrected", {
    qaUsername: "quality", qaPassword: "test-password", reason: "Allocation verified",
  });
});
