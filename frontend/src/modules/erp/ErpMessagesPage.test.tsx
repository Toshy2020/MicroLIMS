import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { Toaster } from "sonner";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { erpService, type ErpMessage } from "../../services/erpService";
import { getSignatureMeanings, type SignatureMeaningCatalogue } from "../../services/signatureMeaningService";
import { AuthProvider } from "../../contexts/AuthContext";
import { ErpMessagesPage } from "./ErpMessagesPage";

vi.mock("../../services/erpService", () => ({
  erpService: { messages: vi.fn(), retry: vi.fn(), release: vi.fn(), reprocess: vi.fn(), payload: vi.fn() },
}));
vi.mock("../../services/signatureMeaningService", () => ({ getSignatureMeanings: vi.fn() }));
beforeEach(() => {
  vi.mocked(getSignatureMeanings).mockResolvedValue({ ErpHeldMessageReleased: "Recorded release statement" } as SignatureMeaningCatalogue);
});
afterEach(() => { cleanup(); localStorage.clear(); vi.resetAllMocks(); startNewLabsSession(); });

const base: ErpMessage = {
  id: 10, type: "UsageDecision", status: "Failed", inspectionLotNumber: "LOT-10", sampleId: 5,
  timestampUtc: "2026-12-02T08:00:00Z", detail: "Delivery failed", externalMessageId: null, attempts: 3,
};
const page = (items: ErpMessage[]) => ({ items, page: 1, pageSize: 25, totalCount: items.length, totalPages: 1 });
function Location() {
  const navigate = useNavigate();
  return <><span data-testid="url">{useLocation().search}</span>
    <button type="button" onClick={() => navigate("/erp/messages")}>Go to inbox address</button></>;
}
function mount(permissions: string[], url = "/erp/messages") {
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
  localStorage.setItem("microlims_username", "qa-user");
  localStorage.setItem("microlims_full_name", "Quality Person");
  render(<PinnedLightTheme><MemoryRouter initialEntries={[url]}><AuthProvider><ErpMessagesPage /><Location /><Toaster /></AuthProvider></MemoryRouter></PinnedLightTheme>);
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
  const dialog = within(await screen.findByRole("dialog", { name: /^Electronic signature\s*Release hold$/ }));
  // The server accepts only the signed-in user, so the name is shown, not typed.
  expect(dialog.queryByRole("textbox", { name: /username/i })).toBeNull();
  expect(dialog.getByText("Quality Person")).toBeTruthy();
  expect(await dialog.findByText("Recorded release statement")).toBeTruthy();
  expect(dialog.getByText("Signature meaning").nextElementSibling?.textContent).toBe("Recorded release statement");
  for (const fact of ["Message 10 · Usage decision", "LOT-10", "Sample 5", "Delivery failed"]) {
    expect(dialog.getByText(fact)).toBeTruthy();
  }
  const password = dialog.getByLabelText(/^Password/);
  expect(password.getAttribute("autocomplete")).toBe("current-password");
  await user.type(password, "signature-password");
  await user.type(dialog.getByLabelText(/Reason/), "Delivery verified");
  await user.click(dialog.getByRole("button", { name: "Sign and release" }));
  await waitFor(() => expect(erpService.release).toHaveBeenCalledWith(10, {
    qaUsername: "qa-user", qaPassword: "signature-password", reason: "Delivery verified",
  }));
  expect(await screen.findByText("Message 10 was released for delivery.")).toBeTruthy();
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
  expect(screen.queryByRole("dialog", { name: /Release hold/ })).toBeNull();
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
  const dialog = within(await screen.findByRole("dialog", { name: /^Electronic signature\s*Release hold$/ }));
  await dialog.findByText("Recorded release statement");
  const passwordInput = dialog.getByLabelText<HTMLInputElement>(/^Password/);
  await user.type(passwordInput, "wrong-password");
  await user.type(dialog.getByLabelText(/Reason/), "Retry release");
  await user.click(dialog.getByRole("button", { name: "Sign and release" }));
  expect(await dialog.findByText("Could not complete the ERP action.")).toBeTruthy();
  expect(passwordInput.value).toBe("");
});

it("keeps signing blocked while the statement cannot be loaded and retries on request", async () => {
  const user = userEvent.setup();
  vi.mocked(getSignatureMeanings).mockRejectedValueOnce(new Error("down"));
  vi.mocked(erpService.messages).mockResolvedValue(page([{ ...base, status: "Held" }]));
  mount(["Erp.Monitor", "Erp.ApproveCorrection"], "/erp/messages?tab=outbox");
  await user.click(await screen.findByRole("button", { name: "Row actions for 10" }));
  await user.click(screen.getByRole("menuitem", { name: "Release hold" }));
  const dialog = within(await screen.findByRole("dialog", { name: /^Electronic signature\s*Release hold$/ }));
  await user.type(dialog.getByLabelText(/^Password/), "signature-password");
  await user.type(dialog.getByLabelText(/Reason/), "Delivery verified");
  expect((await dialog.findByRole("alert")).textContent).toContain("The recorded signature statement is unavailable.");
  expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Sign and release" }).disabled).toBe(true);
  await user.click(dialog.getByRole("button", { name: "Retry" }));
  expect(await dialog.findByText("Recorded release statement")).toBeTruthy();
  expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Sign and release" }).disabled).toBe(false);
});

it("takes the tab, filters and page from the URL and writes changes back", async () => {
  const user = userEvent.setup();
  vi.mocked(erpService.messages).mockResolvedValue({ items: [base], page: 2, pageSize: 50, totalCount: 60, totalPages: 2 });
  mount(["Erp.Monitor"], "/erp/messages?tab=outbox&status=Failed&sample=5&lot=LOT-10&page=2&size=50");
  expect(await screen.findByText("LOT-10")).toBeTruthy();
  expect(erpService.messages).toHaveBeenCalledWith("outbox", expect.objectContaining(
    { status: "Failed", sampleId: 5, inspectionLotNumber: "LOT-10", page: 2, pageSize: 50 }), expect.any(AbortSignal));
  expect(screen.getByRole("link", { name: "Sample 5" }).getAttribute("href")).toBe("/samples/5/report");
  await user.click(screen.getByRole("tab", { name: "Inbox" }));
  expect(screen.getByTestId("url").textContent).toBe("?tab=inbox");
});

it("sends one request after typing pauses and keeps the rows while it loads", async () => {
  const user = userEvent.setup();
  vi.mocked(erpService.messages).mockResolvedValueOnce(page([base])).mockReturnValue(new Promise(() => {}));
  mount(["Erp.Monitor"]);
  await screen.findByText("LOT-10");
  await user.type(screen.getByRole("textbox", { name: "Inspection lot" }), "0123456789");
  expect(await screen.findByText("Updating the list…")).toBeTruthy();
  expect(erpService.messages).toHaveBeenCalledTimes(2);
  expect(screen.getByText("LOT-10")).toBeTruthy();
});

it("does not send a sample id that is not a whole number of 1 or more", async () => {
  const user = userEvent.setup();
  vi.mocked(erpService.messages).mockResolvedValue(page([base]));
  mount(["Erp.Monitor"]);
  await screen.findByText("LOT-10");
  const field = screen.getByRole("textbox", { name: "Sample ID" });
  for (const value of ["0", "-3", "1.5"]) {
    await user.clear(field);
    await user.type(field, `${value}{Enter}`);
    expect(screen.getByText("Enter a whole number of 1 or more. This entry is not applied.")).toBeTruthy();
  }
  expect(vi.mocked(erpService.messages).mock.calls.every(call => call[1].sampleId === undefined)).toBe(true);
  expect(screen.getByTestId("url").textContent).toBe("");
});

it("names the message and sample in the read-only dialogs and confirms a retry", async () => {
  const user = userEvent.setup();
  vi.mocked(erpService.messages).mockResolvedValue(page([base]));
  vi.mocked(erpService.payload).mockResolvedValue("{}");
  vi.mocked(erpService.retry).mockResolvedValue(undefined);
  mount(["Erp.Monitor", "Erp.Configure"], "/erp/messages?tab=outbox");
  await user.click(await screen.findByRole("button", { name: "Row actions for 10" }));
  await user.click(screen.getByRole("menuitem", { name: "View payload" }));
  const payload = await screen.findByRole("dialog", { name: "Payload of message 10 (Usage decision)" });
  await user.click(within(payload).getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await user.click(screen.getByRole("button", { name: "Row actions for 10" }));
  await user.click(screen.getByRole("menuitem", { name: "Retry" }));
  expect(await screen.findByText("Message 10 was queued again.")).toBeTruthy();
});

it("reports a load failure once", async () => {
  vi.mocked(erpService.messages).mockRejectedValue(new Error("down"));
  mount(["Erp.Monitor"]);
  expect(await screen.findByRole("button", { name: "Retry" })).toBeTruthy();
  expect(screen.getAllByRole("alert")).toHaveLength(1);
});

it("moves to the last page when the address asks for a page past the end", async () => {
  vi.mocked(erpService.messages).mockImplementation(async (_direction, filters) => filters.page === 2
    ? { items: [base], page: 2, pageSize: 25, totalCount: 30, totalPages: 2 }
    : { items: [], page: filters.page ?? 1, pageSize: 25, totalCount: 30, totalPages: 2 });
  mount(["Erp.Monitor"], "/erp/messages?page=9");
  expect(await screen.findByText("LOT-10")).toBeTruthy();
  expect(screen.getByTestId("url").textContent).toBe("?page=2");
});

it("keeps the payload window bound to its own direction when the address changes", async () => {
  const user = userEvent.setup();
  vi.mocked(erpService.messages).mockResolvedValue(page([base]));
  vi.mocked(erpService.payload).mockResolvedValue("outbox payload");
  mount(["Erp.Monitor"], "/erp/messages?tab=outbox");
  await user.click(await screen.findByRole("button", { name: "Row actions for 10" }));
  await user.click(screen.getByRole("menuitem", { name: "View payload" }));
  await screen.findByText("outbox payload");
  // The browser's Back button: the address changes while the window is open.
  await user.click(screen.getByRole("button", { name: "Go to inbox address", hidden: true }));
  await waitFor(() => expect(erpService.messages).toHaveBeenLastCalledWith("inbox", expect.anything(), expect.any(AbortSignal)));
  expect(vi.mocked(erpService.payload).mock.calls.every(call => call[0] === "outbox")).toBe(true);
});

it("closes an open row menu when the direction changes", async () => {
  const user = userEvent.setup();
  vi.mocked(erpService.messages).mockResolvedValue(page([base]));
  mount(["Erp.Monitor", "Erp.Configure"], "/erp/messages?tab=outbox");
  await user.click(await screen.findByRole("button", { name: "Row actions for 10" }));
  expect(screen.getByRole("menuitem", { name: "Retry" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Go to inbox address", hidden: true }));
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
});

it("clears the sample filter when the entry is invalid, keeping the typed text", async () => {
  const user = userEvent.setup();
  vi.mocked(erpService.messages).mockResolvedValue(page([base]));
  mount(["Erp.Monitor"], "/erp/messages?sample=5");
  await screen.findByText("LOT-10");
  const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Sample ID" });
  await user.clear(field);
  await user.type(field, "0{Enter}");
  await waitFor(() => expect(screen.getByTestId("url").textContent).toBe(""));
  expect(field.value).toBe("0");
  expect(screen.getByText("Enter a whole number of 1 or more. This entry is not applied.")).toBeTruthy();
  expect(vi.mocked(erpService.messages).mock.calls.slice(-1)[0][1].sampleId).toBeUndefined();
});

it("reset clears invalid text and drops an entry that has not been sent yet", async () => {
  const user = userEvent.setup();
  vi.mocked(erpService.messages).mockResolvedValue(page([base]));
  mount(["Erp.Monitor"], "/erp/messages?status=Failed&tab=outbox");
  await screen.findByText("LOT-10");
  await user.type(screen.getByRole("textbox", { name: "Sample ID" }), "0{Enter}");
  await user.click(screen.getByRole("button", { name: "Reset" }));
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Sample ID" }).value).toBe("");
  expect(screen.queryByText("Enter a whole number of 1 or more. This entry is not applied.")).toBeNull();

  await user.type(screen.getByRole("textbox", { name: "Inspection lot" }), "X");
  await user.type(screen.getByRole("textbox", { name: "Sample ID" }), "7");
  await user.click(screen.getByRole("button", { name: "Reset" }));
  // Longer than the debounce delay: nothing may arrive late.
  await new Promise(resolve => setTimeout(resolve, 500));
  expect(screen.getByTestId("url").textContent).toBe("?tab=outbox");
});

it("disables row actions while a new filter is loading", async () => {
  const user = userEvent.setup();
  vi.mocked(erpService.messages).mockResolvedValueOnce(page([base])).mockReturnValue(new Promise(() => {}));
  mount(["Erp.Monitor", "Erp.Configure"], "/erp/messages?tab=outbox");
  await screen.findByText("LOT-10");
  await user.type(screen.getByRole("textbox", { name: "Inspection lot" }), "LOT{Enter}");
  await screen.findByText("Updating the list…");
  await user.click(screen.getByRole("button", { name: "Row actions for 10" }));
  expect(screen.getByRole("menuitem", { name: "Retry" }).getAttribute("aria-disabled")).toBe("true");
});

it("shows the reasons of a refused reprocess and confirms an accepted one", async () => {
  const user = userEvent.setup();
  vi.mocked(erpService.messages).mockResolvedValue(page([{ ...base, status: "Refused" }]));
  vi.mocked(erpService.reprocess)
    .mockResolvedValueOnce({ accepted: false, reasons: ["Plant is not mapped."] } as Awaited<ReturnType<typeof erpService.reprocess>>)
    .mockResolvedValueOnce({ accepted: true, reasons: [] } as unknown as Awaited<ReturnType<typeof erpService.reprocess>>);
  mount(["Erp.Monitor", "Erp.Configure"]);
  await user.click(await screen.findByRole("button", { name: "Row actions for 10" }));
  await user.click(screen.getByRole("menuitem", { name: "Reprocess" }));
  expect(await screen.findByText("Plant is not mapped.")).toBeTruthy();
  await waitFor(() => expect(erpService.messages).toHaveBeenCalledTimes(2));
  await user.click(await screen.findByRole("button", { name: "Row actions for 10" }));
  await user.click(screen.getByRole("menuitem", { name: "Reprocess" }));
  expect(await screen.findByText("Message 10 was reprocessed.")).toBeTruthy();
});

it("keeps one filter bar and one table when the tabs are switched", async () => {
  const user = userEvent.setup();
  vi.mocked(erpService.messages).mockResolvedValue(page([base]));
  mount(["Erp.Monitor"]);
  for (const tab of ["Outbox", "Inbox", "Outbox"]) {
    await user.click(screen.getByRole("tab", { name: tab }));
    await screen.findByText("LOT-10");
    expect(screen.getAllByRole("textbox", { name: "Inspection lot" })).toHaveLength(1);
    expect(screen.getAllByRole("table")).toHaveLength(1);
  }
});
