import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { publicApiService } from "../../../services/publicApiService";
import type { SignatureRequestDto } from "../../../services/signatureRequestService";
import type { SampleRecord } from "../types/receivingTypes";
import { ChangeCustomerDialog } from "./ChangeCustomerDialog";

vi.mock("../../../services/publicApiService", () => ({
  publicApiService: { activeCustomers: vi.fn(), changeSampleCustomer: vi.fn() },
}));

afterEach(() => { cleanup(); vi.resetAllMocks(); });

const sample = { sampleId: 7, version: 12, status: "Approved", customerId: 11, referenceNumber: "RM-7" } as SampleRecord;
const customers = [
  { id: 11, code: "A", name: "Customer A", isActive: true, version: 1 },
  { id: 22, code: "B", name: "Customer B", isActive: true, version: 1 },
];

it("completes immediately when changeSampleCustomer returns 200 done", async () => {
  const user = userEvent.setup();
  vi.mocked(publicApiService.activeCustomers).mockResolvedValue(customers);
  vi.mocked(publicApiService.changeSampleCustomer).mockResolvedValueOnce({
    kind: "done",
    data: { sampleId: 7, customerId: 22, version: 13 }
  });
  const onSaved = vi.fn();
  render(<PinnedLightTheme><MemoryRouter>
    <ChangeCustomerDialog sample={sample} onClose={vi.fn()} onSaved={onSaved} />
  </MemoryRouter></PinnedLightTheme>);

  await waitFor(() => expect(screen.getByRole("combobox", { name: "Customer" }).getAttribute("aria-disabled")).toBeNull());
  await user.click(screen.getByRole("combobox", { name: "Customer" }));
  await user.click(await screen.findByRole("option", { name: /Customer B/ }));
  await user.type(screen.getByRole("textbox", { name: /Reason/ }), "Receipt allocation corrected");
  await user.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  expect(publicApiService.changeSampleCustomer).toHaveBeenCalledWith(7, 12, 22, "Receipt allocation corrected");
});

it("shows Sent for signature (never calls onSaved) when changeSampleCustomer returns 202 Waiting", async () => {
  const user = userEvent.setup();
  vi.mocked(publicApiService.activeCustomers).mockResolvedValue(customers);
  vi.mocked(publicApiService.changeSampleCustomer).mockResolvedValueOnce({
    kind: "waiting",
    requestId: 58,
    deliveryWarning: "Message 9 may already have been sent.",
    request: { id: 58, version: 1, kind: "SampleCustomerChange", status: "Waiting", requiredSigner: "Qa" } as SignatureRequestDto
  });
  const onSaved = vi.fn();
  const onWaiting = vi.fn();
  render(<PinnedLightTheme><MemoryRouter>
    <ChangeCustomerDialog sample={sample} onClose={vi.fn()} onSaved={onSaved} onWaiting={onWaiting} />
  </MemoryRouter></PinnedLightTheme>);

  await waitFor(() => expect(screen.getByRole("combobox", { name: "Customer" }).getAttribute("aria-disabled")).toBeNull());
  await user.click(screen.getByRole("combobox", { name: "Customer" }));
  await user.click(await screen.findByRole("option", { name: /Customer B/ }));
  await user.type(screen.getByRole("textbox", { name: /Reason/ }), "Corrected");
  await user.click(screen.getByRole("button", { name: "Save" }));

  expect(await screen.findByText(/Sent for signature\. Nothing has changed yet\./)).toBeTruthy();
  expect(screen.getByText("Message 9 may already have been sent.")).toBeTruthy();
  expect(screen.getByRole("link", { name: "View request" }).getAttribute("href")).toBe("/signature-requests/58");
  expect(onSaved).not.toHaveBeenCalled();
  expect(onWaiting).toHaveBeenCalledTimes(1);
});
