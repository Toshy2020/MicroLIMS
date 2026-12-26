import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { publicApiService } from "../../../services/publicApiService";
import type { SampleRecord } from "../types/receivingTypes";
import { ReceiveService } from "../services/ReceiveService";
import { ChangeCustomerDialog } from "./ChangeCustomerDialog";

vi.mock("../../../services/publicApiService", () => ({
  publicApiService: { activeCustomers: vi.fn(), changeSampleCustomer: vi.fn() },
}));
vi.mock("../services/ReceiveService", () => ({ ReceiveService: { getSample: vi.fn() } }));
vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn().mockResolvedValue({ ErpCorrectionApproved: "Recorded ErpCorrectionApproved" })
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
  expect(await qa.findByText("Recorded ErpCorrectionApproved")).toBeTruthy();
  expect(qa.getByText("RM-7")).toBeTruthy();
  expect(qa.getByText("Customer: A · Customer A → B · Customer B")).toBeTruthy();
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

const sample = { sampleId: 7, version: 12, status: "Approved", customerId: 11, referenceNumber: "RM-7" } as SampleRecord;
async function openQaForRetiredCustomer() {
  const user = userEvent.setup();
  vi.mocked(publicApiService.activeCustomers).mockResolvedValue([{ id: 22, code: "B", name: "Customer B", isActive: true, version: 1 }]);
  vi.mocked(publicApiService.changeSampleCustomer)
    .mockRejectedValue({ response: { data: { errorDetails: [{ code: "Erp.CorrectionApprovalRequired" }] } } });
  render(<PinnedLightTheme><MemoryRouter><ChangeCustomerDialog sample={sample} onClose={vi.fn()} onSaved={vi.fn()} /></MemoryRouter></PinnedLightTheme>);
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Customer" }).getAttribute("aria-disabled")).toBeNull());
  await user.click(screen.getByRole("combobox", { name: "Customer" }));
  await user.click(await screen.findByRole("option", { name: /Customer B/ }));
  await user.type(screen.getByRole("textbox", { name: /Reason/ }), "Corrected");
  await user.click(screen.getByRole("button", { name: "Save" }));
  const qa = within(await screen.findByRole("dialog", { name: "QA correction approval" }));
  await qa.findByText("Recorded ErpCorrectionApproved");
  await user.type(qa.getByLabelText(/QA username/), "quality");
  await user.type(qa.getByLabelText(/QA password/), "secret-password");
  await user.type(qa.getByLabelText(/Reason/), "Verified");
  return { user, qa };
}
const signButton = (qa: Awaited<ReturnType<typeof openQaForRetiredCustomer>>["qa"]) =>
  qa.getByRole<HTMLButtonElement>("button", { name: "Sign" });

it("blocks QA signing until the retired current customer is named from the sample", async () => {
  let arrive: (record: SampleRecord) => void = () => {};
  vi.mocked(ReceiveService.getSample).mockReturnValue(new Promise(resolve => { arrive = resolve; }));
  const { qa } = await openQaForRetiredCustomer();
  expect(qa.getByText("Loading the current customer…")).toBeTruthy();
  expect(signButton(qa).disabled).toBe(true);
  await act(async () => { arrive({ ...sample, customerCode: "A", customerName: "Retired Customer" }); });
  expect(qa.getByText("Customer: A · Retired Customer → B · Customer B")).toBeTruthy();
  expect(signButton(qa).disabled).toBe(false);
  expect(ReceiveService.getSample).toHaveBeenCalledWith(7);
});

it("keeps signing blocked when the current customer cannot be loaded and retries on request", async () => {
  vi.mocked(ReceiveService.getSample)
    .mockRejectedValueOnce(new Error("down"))
    .mockResolvedValue({ ...sample, customerCode: "A", customerName: "Retired Customer" });
  const { user, qa } = await openQaForRetiredCustomer();
  expect(await qa.findByText("The current customer could not be loaded. Signing is blocked until it is shown.")).toBeTruthy();
  expect(signButton(qa).disabled).toBe(true);
  await user.click(qa.getByRole("button", { name: "Retry" }));
  expect(await qa.findByText("Customer: A · Retired Customer → B · Customer B")).toBeTruthy();
  expect(signButton(qa).disabled).toBe(false);
});
