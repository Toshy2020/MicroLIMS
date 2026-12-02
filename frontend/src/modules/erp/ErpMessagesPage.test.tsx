import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { erpService, type ErpMessage } from "../../services/erpService";
import { AuthProvider } from "../../contexts/AuthContext";
import { ErpMessagesPage } from "./ErpMessagesPage";

vi.mock("../../services/erpService", () => ({
  erpService: { messages: vi.fn(), retry: vi.fn(), release: vi.fn(), reprocess: vi.fn(), payload: vi.fn() },
}));
afterEach(() => { cleanup(); localStorage.clear(); vi.resetAllMocks(); });

const base: ErpMessage = {
  id: 10, type: "UsageDecision", status: "Failed", inspectionLotNumber: "LOT-10", sampleId: 5,
  timestampUtc: "2026-12-02T08:00:00Z", detail: "Delivery failed", externalMessageId: null, attempts: 3,
};
const page = (items: ErpMessage[]) => ({ items, page: 1, pageSize: 25, totalCount: items.length, totalPages: 1 });
function mount(permissions: string[]) {
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
  render(<PinnedLightTheme><MemoryRouter><AuthProvider><ErpMessagesPage /></AuthProvider></MemoryRouter></PinnedLightTheme>);
}

it("renders the inbox and applies a lot filter", async () => {
  const user = userEvent.setup();
  vi.mocked(erpService.messages).mockImplementation(async (_, filter) =>
    page(filter.inspectionLotNumber ? [] : [{ ...base, status: "Processed", type: "InspectionLot" }]));
  mount(["Erp.Monitor"]);
  expect(await screen.findByText("LOT-10")).toBeTruthy();
  await user.type(screen.getByRole("textbox", { name: "Inspection lot" }), "X");
  expect(await screen.findByText("No matching ERP messages")).toBeTruthy();
  expect(erpService.messages).toHaveBeenLastCalledWith("inbox", expect.objectContaining({ inspectionLotNumber: "X", page: 1 }), expect.any(AbortSignal));
});

it("retries a failed outbox row and refreshes its status", async () => {
  const user = userEvent.setup();
  let status = "Failed";
  vi.mocked(erpService.messages).mockImplementation(async direction =>
    page(direction === "outbox" ? [{ ...base, status }] : []));
  vi.mocked(erpService.retry).mockImplementation(async () => { status = "Pending"; });
  mount(["Erp.Monitor", "Erp.Configure"]);
  await user.click(screen.getByRole("tab", { name: "Outbox" }));
  await user.click(await screen.findByRole("button", { name: "Row actions for 10" }));
  await user.click(screen.getByRole("menuitem", { name: "Retry" }));
  expect(erpService.retry).toHaveBeenCalledWith(10);
  expect(await screen.findByText("Pending")).toBeTruthy();
});

it("reprocesses a refused inbound message and refreshes its status", async () => {
  const user = userEvent.setup();
  let status = "Refused";
  vi.mocked(erpService.messages).mockImplementation(async () =>
    page([{ ...base, type: "InspectionLot", status, attempts: null }]));
  vi.mocked(erpService.reprocess).mockImplementation(async () => {
    status = "Processed";
    return { accepted: true, reasons: [] };
  });
  mount(["Erp.Monitor", "Erp.Configure"]);
  await user.click(await screen.findByRole("button", { name: "Row actions for 10" }));
  await user.click(screen.getByRole("menuitem", { name: "Reprocess" }));
  expect(erpService.reprocess).toHaveBeenCalledWith(10);
  expect(await screen.findByText("Processed")).toBeTruthy();
});

it("opens the QA signing dialog and releases the held row with credentials", async () => {
  const user = userEvent.setup();
  vi.mocked(erpService.messages).mockImplementation(async direction =>
    page(direction === "outbox" ? [{ ...base, status: "Held" }] : []));
  vi.mocked(erpService.release).mockResolvedValue(undefined);
  mount(["Erp.Monitor", "Erp.ApproveCorrection"]);
  await user.click(screen.getByRole("tab", { name: "Outbox" }));
  await user.click(await screen.findByRole("button", { name: "Row actions for 10" }));
  await user.click(screen.getByRole("menuitem", { name: "Release hold" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Release hold" }));
  await user.type(dialog.getByLabelText(/QA username/), "qa-user");
  await user.type(dialog.getByLabelText(/QA password/), "signature-password");
  await user.type(dialog.getByLabelText(/Reason/), "Delivery verified");
  await user.click(dialog.getByRole("button", { name: "Sign" }));
  await waitFor(() => expect(erpService.release).toHaveBeenCalledWith(10, {
    qaUsername: "qa-user", qaPassword: "signature-password", reason: "Delivery verified",
  }));
});

it("shows the locked QA gate reason when releasing a held message without Erp.ApproveCorrection", async () => {
  const user = userEvent.setup();
  vi.mocked(erpService.messages).mockImplementation(async direction =>
    page(direction === "outbox" ? [{ ...base, status: "Held" }] : []));
  mount(["Erp.Monitor"]);
  await user.click(screen.getByRole("tab", { name: "Outbox" }));
  await user.click(await screen.findByRole("button", { name: "Row actions for 10" }));
  const releaseItem = screen.getByRole("menuitem", { name: /Release hold/ });
  expect(releaseItem.getAttribute("aria-disabled")).toBe("true");
  expect(within(releaseItem).getByText("A QA approver must sign to release this hold.")).toBeTruthy();
  expect(screen.queryByRole("dialog", { name: "Release hold" })).toBeNull();
});

it("clears the QA password from state after submitting when release fails", async () => {
  const user = userEvent.setup();
  vi.mocked(erpService.messages).mockImplementation(async direction =>
    page(direction === "outbox" ? [{ ...base, status: "Held" }] : []));
  vi.mocked(erpService.release).mockRejectedValueOnce(new Error("Invalid credentials"));
  mount(["Erp.Monitor", "Erp.ApproveCorrection"]);
  await user.click(screen.getByRole("tab", { name: "Outbox" }));
  await user.click(await screen.findByRole("button", { name: "Row actions for 10" }));
  await user.click(screen.getByRole("menuitem", { name: "Release hold" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Release hold" }));
  await user.type(dialog.getByLabelText(/QA username/), "qa-user");
  const passwordInput = dialog.getByLabelText<HTMLInputElement>(/QA password/);
  await user.type(passwordInput, "wrong-password");
  await user.type(dialog.getByLabelText(/Reason/), "Retry release");
  await user.click(dialog.getByRole("button", { name: "Sign" }));
  expect(await dialog.findByText("Could not complete the ERP action.")).toBeTruthy();
  expect(passwordInput.value).toBe("");
});
