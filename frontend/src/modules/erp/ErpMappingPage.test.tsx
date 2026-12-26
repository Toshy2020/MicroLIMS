import { afterEach, expect, beforeEach, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError } from "axios";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { erpService, type ErpMappings } from "../../services/erpService";
import { laboratorySectionService } from "../../services/laboratorySectionService";
import { masterDataOptions } from "../../services/masterDataOptions";
import { ErpMappingPage } from "./ErpMappingPage";

vi.mock("../../services/erpService", () => ({
  erpService: { mappings: vi.fn(), saveMapping: vi.fn(), setMappingActive: vi.fn() },
}));
vi.mock("../../services/laboratorySectionService", () => ({
  laboratorySectionService: {
    getSections: vi.fn(),
  },
}));
vi.mock("../../services/masterDataOptions", () => ({ masterDataOptions: { getTestDefinitions: vi.fn() } }));
afterEach(() => { cleanup(); localStorage.clear(); vi.resetAllMocks(); });
beforeEach(() => { vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue([]); });

beforeEach(() => { vi.mocked(laboratorySectionService.getSections).mockResolvedValue([]); });
const none: ErpMappings = { plants: [], categories: [], decisions: [], characteristics: [] };
const sections = [{ sectionId: 2, sectionCode: "MIC", sectionName: "Microbiology", departmentId: 1, departmentCode: "QC", departmentName: "QC" }];
function mount(mappings: Partial<ErpMappings> = {}) {
  vi.mocked(erpService.mappings).mockResolvedValue({ ...none, ...mappings });
  vi.mocked(laboratorySectionService.getSections).mockResolvedValue(sections);
  render(<PinnedLightTheme><MemoryRouter><ErpMappingPage /></MemoryRouter></PinnedLightTheme>);
  return userEvent.setup();
}
const decision = { id: 4, version: 123, decision: "Approved", sapCode: "A", isActive: true };

it("saves a plant mapping with the laboratory chosen by name", async () => {
  const user = mount();
  await user.click(await screen.findByRole("button", { name: /Add mapping — Plant mappings/ }));
  const dialog = within(await screen.findByRole("dialog", { name: "Add mapping: Plant mappings" }));
  await user.type(dialog.getByRole("textbox", { name: "Plant" }), "1000");
  await user.click(dialog.getByRole("combobox", { name: /Laboratory section/ }));
  await user.click(await screen.findByRole("option", { name: "Microbiology" }));
  await user.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(erpService.saveMapping).toHaveBeenCalledWith("plants", { plant: "1000", sectionId: 2 }, undefined));
});

it("offers only the usage decisions the server accepts and asks before dropping typed text", async () => {
  const user = mount();
  await user.click(await screen.findByRole("button", { name: /Add mapping — Usage decision mappings/ }));
  const dialog = within(await screen.findByRole("dialog", { name: "Add mapping: Usage decision mappings" }));
  await user.click(dialog.getByRole("combobox", { name: /Usage decision/ }));
  expect((await screen.findAllByRole("option")).map(option => option.textContent)).toEqual(["Approved", "Rejected"]);
  await user.click(screen.getByRole("option", { name: "Rejected" }));
  await user.click(dialog.getByRole("button", { name: "Cancel" }));
  const ask = within(await screen.findByRole("alertdialog"));
  await user.click(ask.getByRole("button", { name: "Cancel" }));
  expect(await screen.findByRole("dialog", { name: "Add mapping: Usage decision mappings" })).toBeTruthy();
});

it("reloads the current values after a stale save", async () => {
  const user = mount({ decisions: [decision] });
  vi.mocked(erpService.saveMapping).mockRejectedValueOnce(Object.assign(new AxiosError("stale"), { response: { status: 409 } }));
  await user.click(await screen.findByRole("button", { name: "Row actions for 4" }));
  await user.click(screen.getByRole("menuitem", { name: "Edit" }));
  const dialog = within(await screen.findByRole("dialog", { name: /Edit mapping/ }));
  await user.type(dialog.getByRole("textbox", { name: /SAP code/ }), "X");
  await user.click(dialog.getByRole("button", { name: "Save" }));
  vi.mocked(erpService.mappings).mockResolvedValue({ ...none, decisions: [{ ...decision, version: 124, sapCode: "NEW" }] });
  await user.click(await dialog.findByRole("button", { name: "Reload current values" }));
  await waitFor(() => expect(screen.getByRole<HTMLInputElement>("textbox", { name: /SAP code/ }).value).toBe("NEW"));
});

it("deactivates a mapping only after confirmation", async () => {
  const user = mount({ decisions: [decision] });
  await user.click(await screen.findByRole("button", { name: "Row actions for 4" }));
  await user.click(screen.getByRole("menuitem", { name: "Deactivate" }));
  const confirm = within(await screen.findByRole("alertdialog", { name: "Deactivate" }));
  expect(confirm.getByText(/Usage decision mappings: Approved · A/)).toBeTruthy();
  expect(erpService.setMappingActive).not.toHaveBeenCalled();
  await user.click(confirm.getByRole("button", { name: "Deactivate" }));
  await waitFor(() => expect(erpService.setMappingActive).toHaveBeenCalledWith(
    "decisions", expect.objectContaining({ id: 4, version: 123 }), false));
});

it("sends the loaded row version and keeps the edit open on a stale save", async () => {
  const user = userEvent.setup();
  const mapping = { id: 4, version: 123, decision: "Approved", sapCode: "A", isActive: true };
  vi.mocked(erpService.mappings).mockResolvedValue({ plants: [], categories: [], decisions: [mapping], characteristics: [] });
  vi.mocked(erpService.saveMapping).mockRejectedValueOnce(Object.assign(new AxiosError("stale"), { response: { status: 409 } }));
  render(<PinnedLightTheme><MemoryRouter><ErpMappingPage /></MemoryRouter></PinnedLightTheme>);
  await user.click(await screen.findByRole("button", { name: "Row actions for 4" }));
  await user.click(screen.getByRole("menuitem", { name: "Edit" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Edit mapping: Usage decision mappings (Approved · A)" }));
  const code = dialog.getByRole("textbox", { name: /SAP code/ });
  await user.clear(code);
  await user.type(code, "ACCEPT");
  await user.click(dialog.getByRole("button", { name: "Save" }));
  expect((await dialog.findByRole("alert")).textContent).toContain("This mapping changed");
  await waitFor(() => expect(erpService.saveMapping).toHaveBeenCalledWith(
    "decisions", { decision: "Approved", sapCode: "ACCEPT" }, expect.objectContaining({ id: 4, version: 123 }),
  ));
});

const tests = [
  { id: 1, code: "LIVE", displayName: "Live test", isActive: true, workflowType: "CountTest" },
  { id: 2, code: "OLD", displayName: "Old test", isActive: false, workflowType: "CountTest" },
];
const characteristic = { id: 9, version: 1, testCode: "OLD", parameterName: null, characteristic: "CH1", isActive: true };
async function editRow(user: ReturnType<typeof userEvent.setup>, id: number) {
  await user.click(await screen.findByRole("button", { name: `Row actions for ${id}` }));
  await user.click(screen.getByRole("menuitem", { name: "Edit" }));
  return within(await screen.findByRole("dialog", { name: /Edit mapping/ }));
}

it("offers frozen tests for a mapping and labels them", async () => {
  vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue(tests);
  const user = mount();
  await user.click(await screen.findByRole("button", { name: /Add mapping — Characteristic mappings/ }));
  const dialog = within(await screen.findByRole("dialog", { name: /Add mapping/ }));
  await user.click(dialog.getByRole("combobox", { name: /Test code/ }));
  expect((await screen.findAllByRole("option")).map(option => option.textContent))
    .toEqual(["LIVE: Live test", "OLD: Old test (frozen)"]);
});

it("keeps the stored code and offers a retry when the test list cannot be loaded", async () => {
  vi.mocked(masterDataOptions.getTestDefinitions).mockRejectedValueOnce(new Error("down")).mockResolvedValue(tests);
  const user = mount({ characteristics: [characteristic] });
  const dialog = await editRow(user, 9);
  const field = dialog.getByRole<HTMLInputElement>("combobox", { name: /Test code/ });
  expect(field.value).toBe("OLD");
  expect(await dialog.findByText("The test list could not be loaded.")).toBeTruthy();
  await user.click(dialog.getByRole("button", { name: "Load the test list again" }));
  await waitFor(() => expect(field.value).toBe("OLD: Old test (frozen)"));
});

it("does not reopen the editor when a reload returns after cancel", async () => {
  const user = mount({ decisions: [decision] });
  vi.mocked(erpService.saveMapping).mockRejectedValueOnce(Object.assign(new AxiosError("stale"), { response: { status: 409 } }));
  const dialog = await editRow(user, 4);
  await user.type(dialog.getByRole("textbox", { name: /SAP code/ }), "X");
  await user.click(dialog.getByRole("button", { name: "Save" }));
  let finish: (value: ErpMappings) => void = () => {};
  vi.mocked(erpService.mappings).mockReturnValue(new Promise(resolve => { finish = resolve; }));
  await user.click(await dialog.findByRole("button", { name: "Reload current values" }));
  await user.click(dialog.getByRole("button", { name: "Cancel" }));
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await act(async () => { finish({ ...none, decisions: [{ ...decision, version: 124 }] }); });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("says an inactive mapping stays inactive after saving", async () => {
  const user = mount({ decisions: [{ ...decision, isActive: false }] });
  const dialog = await editRow(user, 4);
  expect(dialog.getByText("This mapping is inactive. Saving does not reactivate it.")).toBeTruthy();
});

it("hints at reactivating when the duplicate is an inactive mapping", async () => {
  const user = mount({ decisions: [{ ...decision, isActive: false }] });
  vi.mocked(erpService.saveMapping).mockRejectedValue(Object.assign(new AxiosError("dup"), {
    response: { status: 400, data: { message: "A mapping already exists.", errorDetails: [{ code: "Erp.DecisionMappingDuplicate" }] } },
  }));
  await user.click(await screen.findByRole("button", { name: /Add mapping — Usage decision mappings/ }));
  const dialog = within(await screen.findByRole("dialog", { name: /Add mapping/ }));
  await user.click(dialog.getByRole("combobox", { name: /Usage decision/ }));
  await user.click(await screen.findByRole("option", { name: "Approved" }));
  await user.type(dialog.getByRole("textbox", { name: /SAP code/ }), "B");
  await user.click(dialog.getByRole("button", { name: "Save" }));
  expect((await dialog.findByRole("alert")).textContent)
    .toContain("An inactive mapping already uses these values. Reactivate it from its row instead of adding a new one.");
});

it("states what deactivating does for each kind of mapping", async () => {
  const user = mount({
    plants: [{ id: 1, version: 1, plant: "1000", sectionId: 2, sectionCode: "MIC", sectionName: "Microbiology", isActive: true }],
    categories: [{ id: 2, version: 1, sapCategory: "ROH", sampleCategory: "RawMaterial", isActive: true }],
    decisions: [decision], characteristics: [characteristic],
  });
  for (const [id, consequence] of [
    [1, "are refused unless another active mapping covers the plant"],
    [2, "New materials with this SAP category are refused"],
    [4, "results and certificate messages of the same lot wait behind them"],
    [9, "a results message with no mapped result is held"],
  ] as const) {
    await user.click(await screen.findByRole("button", { name: `Row actions for ${id}` }));
    await user.click(screen.getByRole("menuitem", { name: "Deactivate" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Deactivate" });
    expect(confirm.textContent).toContain(consequence);
    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  }
});

it("reactivates after confirmation and reports a conflicting change", async () => {
  const user = mount({ decisions: [{ ...decision, isActive: false }] });
  vi.mocked(erpService.setMappingActive).mockRejectedValue(Object.assign(new AxiosError("stale"), { response: { status: 409 } }));
  await user.click(await screen.findByRole("button", { name: "Row actions for 4" }));
  await user.click(screen.getByRole("menuitem", { name: "Reactivate" }));
  await user.click(within(await screen.findByRole("dialog", { name: "Reactivate" })).getByRole("button", { name: "Reactivate" }));
  expect(erpService.setMappingActive).toHaveBeenCalledWith("decisions", expect.objectContaining({ id: 4, version: 123 }), true);
  expect(await screen.findByText("This mapping changed. Check the current values and try again.")).toBeTruthy();
  expect(erpService.mappings).toHaveBeenCalledTimes(2);
});

it("ignores a reload that returns after the same mapping was opened again", async () => {
  const user = mount({ decisions: [decision] });
  vi.mocked(erpService.saveMapping).mockRejectedValueOnce(Object.assign(new AxiosError("stale"), { response: { status: 409 } }));
  const first = await editRow(user, 4);
  await user.type(first.getByRole("textbox", { name: /SAP code/ }), "X");
  await user.click(first.getByRole("button", { name: "Save" }));
  let finish: (value: ErpMappings) => void = () => {};
  vi.mocked(erpService.mappings).mockReturnValue(new Promise(resolve => { finish = resolve; }));
  await user.click(await first.findByRole("button", { name: "Reload current values" }));
  await user.click(first.getByRole("button", { name: "Cancel" }));
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const second = await editRow(user, 4);
  await user.type(second.getByRole("textbox", { name: /SAP code/ }), "Z");
  await act(async () => { finish({ ...none, decisions: [{ ...decision, version: 124, sapCode: "NEW" }] }); });
  expect(second.getByRole<HTMLInputElement>("textbox", { name: /SAP code/ }).value).toBe("AZ");
});
