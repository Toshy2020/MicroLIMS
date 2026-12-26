import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Toaster } from "sonner";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { AuthProvider } from "../../contexts/AuthContext";
import { erpService, type ExpectedSample } from "../../services/erpService";
import { masterDataOptions } from "../../services/masterDataOptions";
import { ExpectedSamples } from "./ExpectedSamples";
import { ReceivingPage } from "../receiving/ReceivingPage";
import { ReceiveService } from "../receiving/services/ReceiveService";
import { publicApiService } from "../../services/publicApiService";
import { labelService } from "../../services/labelService";

vi.mock("../receiving/services/ReceiveService", () => ({ ReceiveService: { getRecordsPaged: vi.fn() } }));
vi.mock("../../services/labelService", () => ({ labelService: { getStatus: vi.fn() } }));
vi.mock("../../services/publicApiService", () => ({ publicApiService: { activeCustomers: vi.fn() } }));
vi.mock("../../services/erpService", () => ({ erpService: { expectedSamples: vi.fn(), receiveExpected: vi.fn() } }));
vi.mock("../../services/masterDataOptions", () => ({
  masterDataOptions: { getCausesOfTesting: vi.fn(), getSamplers: vi.fn(), getProductionStages: vi.fn() },
}));
afterEach(() => { cleanup(); localStorage.clear(); vi.resetAllMocks(); });

it("opens registration with the SAP values and submits the expected-sample receipt", async () => {
  const user = userEvent.setup();
  const lot: ExpectedSample = {
    id: 4, inspectionLotNumber: "SAP-205", itemId: 3, itemCode: "RM1", itemName: "Incoming item",
    batchNumber: "B-42", controlNumber: "C-2", mfgDate: "2026-01-01T00:00:00Z", expDate: "2027-01-01T00:00:00Z",
    quantity: 5, unit: "g", supplier: null, supplierBatch: null, sectionIds: [2],
  };
  const paged = (items: ExpectedSample[]) => ({ items, page: 1, pageSize: 25, totalCount: items.length, totalPages: items.length ? 1 : 0 });
  vi.mocked(erpService.expectedSamples).mockResolvedValueOnce(paged([lot])).mockResolvedValue(paged([]));
  vi.mocked(erpService.receiveExpected).mockResolvedValue({ id: 99, referenceNumber: "RM-99" });
  vi.mocked(masterDataOptions.getCausesOfTesting).mockResolvedValue([{ id: 8, name: "Routine receipt" }]);
  vi.mocked(masterDataOptions.getSamplers).mockResolvedValue([]);
  vi.mocked(masterDataOptions.getProductionStages).mockResolvedValue([]);
  vi.mocked(ReceiveService.getRecordsPaged).mockRejectedValue(new Error("Register unavailable"));
  vi.mocked(publicApiService.activeCustomers).mockResolvedValue([{ id: 51, code: "DEMO", name: "Demo Customer", isActive: true, version: 1 }]);
  vi.mocked(labelService.getStatus).mockResolvedValue([]);
  localStorage.setItem("microlims_permissions", JSON.stringify(["Samples.ReceiveOwnLab"]));
  render(<PinnedLightTheme><MemoryRouter><AuthProvider><ReceivingPage /></AuthProvider></MemoryRouter></PinnedLightTheme>);
  await user.click(screen.getByRole("tab", { name: "Expected samples" }));
  await user.click(await screen.findByRole("button", { name: "Receive inspection lot SAP-205" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Register expected sample" }));
  expect(dialog.getByLabelText<HTMLInputElement>("Inspection lot").value).toBe("SAP-205");
  expect(dialog.getByLabelText<HTMLInputElement>("Batch").value).toBe("B-42");
  expect(dialog.getByLabelText<HTMLInputElement>("SAP lot quantity").value).toBe("5 g");
  await user.click(await dialog.findByRole("combobox", { name: "Customer" }));
  await user.click(await screen.findByRole("option", { name: /Demo Customer/ }));
  await user.type(dialog.getByLabelText(/Sample quantity/), "2 g");
  await user.click(await dialog.findByRole("combobox", { name: /Cause of testing/ }));
  await user.click(await screen.findByRole("option", { name: "Routine receipt" }));
  await user.type(dialog.getByRole("combobox", { name: /Sampled by/ }), "Sam");
  await user.click(dialog.getByRole("button", { name: "Receive" }));
  await waitFor(() => expect(erpService.receiveExpected).toHaveBeenCalledWith(4, expect.objectContaining({
    customerId: 51, controlNumber: "C-2", sampledBy: "Sam", causeOfTestingId: 8, sampleQuantity: "2 g",
  })));
  expect(await screen.findByText("No expected samples")).toBeTruthy();
});

it("shows the server's total, asks for the next page and reports a failure once", async () => {
  const user = userEvent.setup();
  const lot: ExpectedSample = {
    id: 4, inspectionLotNumber: "SAP-205", itemId: 3, itemCode: "RM1", itemName: "Incoming item", batchNumber: "B-42",
    controlNumber: null, mfgDate: null, expDate: null, quantity: null, unit: null, supplier: null, supplierBatch: null, sectionIds: [2],
  };
  vi.mocked(erpService.expectedSamples)
    .mockResolvedValueOnce({ items: [lot], page: 1, pageSize: 25, totalCount: 31, totalPages: 2 })
    .mockRejectedValue(new Error("down"));
  render(<PinnedLightTheme><MemoryRouter><ExpectedSamples revision={0} onReceive={() => undefined} /><Toaster /></MemoryRouter></PinnedLightTheme>);
  expect(await screen.findByText("1–25 of 31")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Go to next page" }));
  expect(erpService.expectedSamples).toHaveBeenLastCalledWith(2, 25, expect.any(AbortSignal));
  expect(await screen.findByRole("button", { name: "Retry" })).toBeTruthy();
  expect(screen.getAllByText("Could not load ERP data. Try again.")).toHaveLength(1);
  // The rows already shown stay, but cannot be received while the list is unreliable.
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Receive inspection lot SAP-205" }).disabled).toBe(true);
});

it("steps back a page when the last lot on it is gone", async () => {
  const user = userEvent.setup();
  const lot = (id: number, number: string): ExpectedSample => ({
    id, inspectionLotNumber: number, itemId: 3, itemCode: "RM1", itemName: "Incoming item", batchNumber: "B-42",
    controlNumber: null, mfgDate: null, expDate: null, quantity: null, unit: null, supplier: null, supplierBatch: null, sectionIds: [2],
  });
  const first = { items: [lot(1, "SAP-1")], page: 1, pageSize: 25, totalCount: 26, totalPages: 2 };
  vi.mocked(erpService.expectedSamples)
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce({ items: [lot(26, "SAP-26")], page: 2, pageSize: 25, totalCount: 26, totalPages: 2 })
    .mockResolvedValueOnce({ items: [], page: 2, pageSize: 25, totalCount: 25, totalPages: 1 })
    .mockResolvedValue({ ...first, totalCount: 25, totalPages: 1 });
  const view = (revision: number) =>
    <PinnedLightTheme><MemoryRouter><ExpectedSamples revision={revision} onReceive={() => undefined} /></MemoryRouter></PinnedLightTheme>;
  const { rerender } = render(view(0));
  await user.click(await screen.findByRole("button", { name: "Go to next page" }));
  await screen.findByText("SAP-26");
  rerender(view(1));
  expect(await screen.findByText("SAP-1")).toBeTruthy();
  expect(screen.getByText("1–25 of 25")).toBeTruthy();
  expect(erpService.expectedSamples).toHaveBeenLastCalledWith(1, 25, expect.any(AbortSignal));
});
