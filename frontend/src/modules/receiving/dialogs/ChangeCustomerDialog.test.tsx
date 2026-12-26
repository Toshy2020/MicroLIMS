import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { AxiosError, AxiosHeaders } from "axios";
import { publicApiService } from "../../../services/publicApiService";
import { ReceiveService } from "../services/ReceiveService";
import { signatureRequestService, type SignatureRequestDto } from "../../../services/signatureRequestService";
import type { SampleRecord } from "../types/receivingTypes";
import { ChangeCustomerDialog } from "./ChangeCustomerDialog";

vi.mock("../../../services/publicApiService", () => ({
  publicApiService: { activeCustomers: vi.fn(), changeSampleCustomer: vi.fn() },
}));
vi.mock("../services/ReceiveService", () => ({
  ReceiveService: { getSample: vi.fn() }
}));
vi.mock("../../../services/signatureRequestService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../services/signatureRequestService")>();
  return {
    ...actual,
    signatureRequestService: {
      ...actual.signatureRequestService,
      getSampleChangeApproval: vi.fn()
    }
  };
});

afterEach(() => { cleanup(); vi.resetAllMocks(); });

const sample = { sampleId: 7, version: 12, status: "Approved", customerId: 11, referenceNumber: "RM-7" } as SampleRecord;
const customers = [
  { id: 11, code: "A", name: "Customer A", isActive: true, version: 1 },
  { id: 22, code: "B", name: "Customer B", isActive: true, version: 1 },
];

it("completes immediately when changeSampleCustomer returns 200 done", async () => {
  const user = userEvent.setup();
  vi.mocked(signatureRequestService.getSampleChangeApproval).mockResolvedValue({
    qaRequired: false, meaning: null, meaningText: null
  });
  vi.mocked(publicApiService.activeCustomers).mockResolvedValue(customers);
  vi.mocked(publicApiService.changeSampleCustomer).mockResolvedValueOnce({
    kind: "done",
    data: { sampleId: 7, customerId: 22, version: 13 }
  });
  const onSaved = vi.fn();
  render(<PinnedLightTheme><MemoryRouter>
    <ChangeCustomerDialog sample={sample} onClose={vi.fn()} onSaved={onSaved} onWaiting={vi.fn()} />
  </MemoryRouter></PinnedLightTheme>);

  await waitFor(() => expect(screen.getByRole("combobox", { name: "Customer" }).getAttribute("aria-disabled")).toBeNull());
  expect(screen.queryByText(/QA approval is required/)).toBeNull();
  await user.click(screen.getByRole("combobox", { name: "Customer" }));
  await user.click(await screen.findByRole("option", { name: /Customer B/ }));
  await user.type(screen.getByRole("textbox", { name: /Reason/ }), "Receipt allocation corrected");
  await user.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  expect(publicApiService.changeSampleCustomer).toHaveBeenCalledWith(7, 12, 22, "Receipt allocation corrected", false);
});

it("shows QA notice only (no signature dialog) and Sent for signature on 202 Waiting", async () => {
  const user = userEvent.setup();
  vi.mocked(signatureRequestService.getSampleChangeApproval).mockResolvedValue({
    qaRequired: true, meaning: null, meaningText: null
  });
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

  expect(await screen.findByText(/QA approval is required\. Nothing changes until QA signs on their own screen\./)).toBeTruthy();
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Customer" }).getAttribute("aria-disabled")).toBeNull());
  await user.click(screen.getByRole("combobox", { name: "Customer" }));
  await user.click(await screen.findByRole("option", { name: /Customer B/ }));
  await user.type(screen.getByRole("textbox", { name: /Reason/ }), "Corrected");
  await user.click(screen.getByRole("button", { name: "Save" }));

  expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull();
  expect(await screen.findByText(/Sent for signature\. Nothing has changed yet\./)).toBeTruthy();
  expect(screen.getByText("Message 9 may already have been sent.")).toBeTruthy();
  expect(screen.getByRole("link", { name: "View request" }).getAttribute("href")).toBe("/signature-requests/58");
  expect(publicApiService.changeSampleCustomer).toHaveBeenCalledWith(7, 12, 22, "Corrected", true);
  expect(onSaved).not.toHaveBeenCalled();
  expect(onWaiting).toHaveBeenCalledTimes(1);
});

it("offers Reload on 409, refreshes version, and resubmits with the new version and same reason", async () => {
  const user = userEvent.setup();
  vi.mocked(signatureRequestService.getSampleChangeApproval).mockResolvedValue({
    qaRequired: true, meaning: null, meaningText: null
  });
  vi.mocked(publicApiService.activeCustomers).mockResolvedValue(customers);
  vi.mocked(ReceiveService.getSample).mockResolvedValueOnce({ ...sample, version: 19 });
  const conflict = new AxiosError("Conflict", undefined, undefined, undefined, {
    status: 409, statusText: "Conflict", headers: new AxiosHeaders(), config: { headers: new AxiosHeaders() }, data: { message: "Sample changed." }
  });
  vi.mocked(publicApiService.changeSampleCustomer)
    .mockRejectedValueOnce(conflict)
    .mockResolvedValueOnce({
      kind: "waiting", requestId: 59, deliveryWarning: null,
      request: { id: 59, version: 1, kind: "SampleCustomerChange", status: "Waiting", requiredSigner: "Qa" } as SignatureRequestDto
    });

  render(<PinnedLightTheme><MemoryRouter>
    <ChangeCustomerDialog sample={sample} onClose={vi.fn()} onSaved={vi.fn()} onWaiting={vi.fn()} />
  </MemoryRouter></PinnedLightTheme>);

  await waitFor(() => expect(screen.getByRole("combobox", { name: "Customer" }).getAttribute("aria-disabled")).toBeNull());
  await user.click(screen.getByRole("combobox", { name: "Customer" }));
  await user.click(await screen.findByRole("option", { name: /Customer B/ }));
  await user.type(screen.getByRole("textbox", { name: /Reason/ }), "Keep customer reason");
  await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", false));
  await user.click(screen.getByRole("button", { name: "Save" }));

  await user.click(await screen.findByRole("button", { name: "Reload" }));
  await waitFor(() => expect(ReceiveService.getSample).toHaveBeenCalledWith(7));
  expect((screen.getByRole("textbox", { name: /Reason/ }) as HTMLTextAreaElement).value).toBe("Keep customer reason");

  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(publicApiService.changeSampleCustomer).toHaveBeenNthCalledWith(2, 7, 19, 22, "Keep customer reason", true));
});

const refusal = (status: number, code: string, message: string) =>
  new AxiosError(message, undefined, undefined, undefined, {
    status, statusText: "Refused", headers: new AxiosHeaders(), config: { headers: new AxiosHeaders() },
    data: { success: false, message, errors: null, errorDetails: [{ code, params: {} }] }
  });

async function saveCustomer(user: ReturnType<typeof userEvent.setup>) {
  vi.mocked(signatureRequestService.getSampleChangeApproval).mockResolvedValue({ qaRequired: true, meaning: null, meaningText: null });
  vi.mocked(publicApiService.activeCustomers).mockResolvedValue(customers);
  render(<PinnedLightTheme><MemoryRouter>
    <ChangeCustomerDialog sample={sample} onClose={vi.fn()} onSaved={vi.fn()} onWaiting={vi.fn()} />
  </MemoryRouter></PinnedLightTheme>);
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Customer" }).getAttribute("aria-disabled")).toBeNull());
  await user.click(screen.getByRole("combobox", { name: "Customer" }));
  await user.click(await screen.findByRole("option", { name: /Customer B/ }));
  await user.type(screen.getByRole("textbox", { name: /Reason/ }), "Corrected");
  await user.click(screen.getByRole("button", { name: "Save" }));
}

it("offers Reload when a request is already waiting", async () => {
  const user = userEvent.setup();
  vi.mocked(publicApiService.changeSampleCustomer).mockRejectedValueOnce(
    refusal(400, "SignatureRequest.AlreadyWaiting", "A signature request is already waiting for this record."));
  await saveCustomer(user);
  expect(await screen.findByRole("button", { name: "Reload" })).toBeTruthy();
});

it("shows a failed Reload and keeps the reason", async () => {
  const user = userEvent.setup();
  vi.mocked(publicApiService.changeSampleCustomer).mockRejectedValueOnce(refusal(409, "Concurrency.RecordChanged", "Sample changed."));
  vi.mocked(ReceiveService.getSample).mockRejectedValueOnce(new Error("offline"));
  await saveCustomer(user);
  await user.click(await screen.findByRole("button", { name: "Reload" }));
  expect(await screen.findByText("The record could not be reloaded. Retry before continuing.")).toBeTruthy();
  expect(screen.getByDisplayValue("Corrected")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
});
