import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { AuthProvider } from "../../contexts/AuthContext";
import { erpService, type ExpectedSample } from "../../services/erpService";
import { masterDataOptions } from "../../services/masterDataOptions";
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
  vi.mocked(erpService.expectedSamples).mockResolvedValueOnce([lot]).mockResolvedValue([]);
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
