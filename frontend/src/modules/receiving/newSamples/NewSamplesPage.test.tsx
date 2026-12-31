import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { resetDraftDb, rawStoredDrafts } from "../../../services/drafts/draftTestUtils";
import { draftStore } from "../../../services/drafts/draftStore";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { entryDefaultsService } from "../../../services/entryDefaultsService";
import { publicApiService } from "../../../services/publicApiService";
import { laboratorySectionService } from "../../../services/laboratorySectionService";
import { resetSharedMyLabsRequests } from "../../../hooks/useMyLabs";
import { clearCachedLabs } from "../../../hooks/myLabsCache";
import { LAST_CHOICE_CAPTION } from "../../../components/entry/LastChoiceField";
import { PERMISSIONS } from "../../../routes/routes";
import { ReceiveService } from "../services/ReceiveService";
import { AxiosError, AxiosHeaders } from "axios";
import { choose, field, refusal, renderPage, signIn } from "./newSamplesTestUtils";

vi.mock("../services/ReceiveService", () => ({
  ReceiveService: { receiveBatch: vi.fn(), receiptLabs: vi.fn(), itemGrades: vi.fn(), uploadSampleDocument: vi.fn() }
}));
vi.mock("../../../services/entryDefaultsService", () => ({ entryDefaultsService: { get: vi.fn() } }));
vi.mock("../../../services/publicApiService", () => ({ publicApiService: { activeCustomers: vi.fn() } }));
vi.mock("../../../services/laboratorySectionService", () => ({
  laboratorySectionService: { getMySections: vi.fn(), getSections: vi.fn() }
}));
vi.mock("../../../services/masterDataOptions", () => ({
  masterDataOptions: {
    getCausesOfTesting: vi.fn(),
    getSamplers: vi.fn(),
    getProductionStages: vi.fn(),
    getWaterDepartments: vi.fn(),
    getDepartments: vi.fn(),
    getMachines: vi.fn(),
    getItems: vi.fn()
  }
}));

const SECTIONS = [
  { sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology Laboratory" },
  { sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical Laboratory", physchemAreas: ["fp", "rmpm"] }
];
const ITEMS: Record<string, Array<{ id: number; name: string }>> = {
  FinishedProduct: [{ id: 10, name: "Paracetamol 500mg" }],
  RawMaterial: [{ id: 11, name: "Lactose Monohydrate" }],
  PackagingMaterial: [{ id: 12, name: "HDPE Bottle" }]
};

beforeEach(async () => {
  vi.resetAllMocks();
  await resetDraftDb();
  localStorage.clear();
  sessionStorage.clear();
  resetSharedMyLabsRequests();
  clearCachedLabs();
  signIn();
  vi.mocked(entryDefaultsService.get).mockResolvedValue({ defaults: [] });
  vi.mocked(publicApiService.activeCustomers).mockResolvedValue([]);
  vi.mocked(laboratorySectionService.getMySections).mockResolvedValue(SECTIONS as never);
  vi.mocked(laboratorySectionService.getSections).mockResolvedValue(SECTIONS as never);
  vi.mocked(masterDataOptions.getCausesOfTesting).mockResolvedValue([{ id: 1, name: "Routine" }, { id: 2, name: "Retest" }] as never);
  vi.mocked(masterDataOptions.getSamplers).mockResolvedValue([] as never);
  vi.mocked(masterDataOptions.getProductionStages).mockResolvedValue([{ id: 1, name: "Bulk", isActive: true }] as never);
  vi.mocked(masterDataOptions.getWaterDepartments).mockResolvedValue([{ id: 30, name: "Purified Water Loop" }] as never);
  vi.mocked(masterDataOptions.getDepartments).mockResolvedValue([{ id: 40, name: "Cleanroom A" }] as never);
  vi.mocked(masterDataOptions.getMachines).mockResolvedValue([{ id: 50, name: "Blender 01" }] as never);
  vi.mocked(masterDataOptions.getItems).mockImplementation((category) => Promise.resolve((ITEMS[category as string] ?? []) as never));
  vi.mocked(ReceiveService.receiptLabs).mockResolvedValue([
    { sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology Laboratory", testCount: 1, canWrite: true },
    { sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical Laboratory", testCount: 2, canWrite: true }
  ]);
  vi.mocked(ReceiveService.itemGrades).mockResolvedValue([]);
  vi.mocked(ReceiveService.receiveBatch).mockResolvedValue({
    samples: [{ row: 0, sampleId: 101, referenceNumber: "FP-2612-001", preparationStatus: "NeedsPreparation" }]
  });
  vi.mocked(ReceiveService.uploadSampleDocument).mockResolvedValue({} as never);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// The hidden file input inside a sample's certificate button.
const coaInput = (number: number) =>
  screen.getByRole("button", { name: new RegExp(`, sample ${number}$`) }).querySelector("input") as HTMLInputElement;

const save = () => screen.getByRole("button", { name: "Save All Samples" });
const ready = () => waitFor(() => expect((save() as HTMLButtonElement).disabled).toBe(false));

async function shared(user: UserEvent, cause = "Routine", sampledBy = "Alice") {
  await choose(user, "Cause of testing, all samples", cause);
  await user.type(screen.getByRole("combobox", { name: "Sampled by, all samples" }), sampledBy);
  await user.tab();
}

async function product(user: UserEvent, number = 1, batch = "B-1", control = "C-1") {
  await choose(user, `Item, sample ${number}`, "Paracetamol 500mg");
  await choose(user, `Production Stage, sample ${number}`, "Bulk");
  await user.type(field("Batch number", number), batch);
  await user.type(field("Control number", number), control);
}

describe("New samples - payloads", () => {
  it("records a product with the shared values and every laboratory that has tests [FS-RCV-014]", async () => {
    const user = userEvent.setup();
    const { router } = renderPage();
    await ready();
    await shared(user);
    await product(user);
    await user.type(field("Quantity"), "50g");
    await user.click(save());

    await waitFor(() =>
      expect(ReceiveService.receiveBatch).toHaveBeenCalledWith({
        category: "Product",
        items: [
          {
            itemId: 10, causeOfTestingId: 1, sampleQuantity: "50g", sampledBy: "Alice", batchNumber: "B-1",
            controlNumber: "C-1", mfgDate: null, expDate: null, productionStage: "Bulk", targetSectionIds: [1, 2], grade: null
          }
        ]
      })
    );
    await waitFor(() => expect(router.state.location.pathname).toBe("/receiving"));
    expect(screen.getByTestId("received").textContent).toContain("FP-2612-001");
  }, 30000);

  it("asks for the grade of a raw material that has grades and sends it", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.itemGrades).mockResolvedValue(["EP", "USP"]);
    renderPage();
    await ready();
    await user.click(screen.getByRole("button", { name: "Raw Material" }));
    await ready();
    await shared(user);
    await choose(user, "Item, sample 1", "Lactose Monohydrate");
    await choose(user, "Grade, sample 1", "EP");
    await user.type(field("Batch number"), "B-RM");
    await user.type(field("Control number"), "C-RM");
    await user.click(save());

    await waitFor(() =>
      expect(ReceiveService.receiveBatch).toHaveBeenCalledWith({
        category: "Product",
        items: [expect.objectContaining({ itemId: 11, grade: "EP", productionStage: null, targetSectionIds: [1, 2] })]
      })
    );
  }, 30000);

  it.each([
    ["Water", "Department, sample 1", "Purified Water Loop", { category: "Water", water: [{ waterDepartmentId: 30, causeOfTestingId: 1, sampleQuantity: "", sampledBy: "Alice", controlNumber: "", sampledAt: null, labSectionId: 1 }] }],
    ["Environmental Monitoring", "Department, sample 1", "Cleanroom A", { category: "EM", em: [{ departmentId: 40, causeOfTestingId: 1, sampledBy: "Alice", controlNumber: "", sampledAt: null }] }]
  ])("records %s from the microbiology workspace with its optional control number empty", async (type, control, value, payload) => {
    const user = userEvent.setup();
    const { router } = renderPage("/receiving/new?from=micro");
    await user.click(await screen.findByRole("button", { name: type }));
    await ready();
    await shared(user);
    await choose(user, control, value);
    await user.click(screen.getByRole("checkbox", { name: "Choose later, sample 1" }));
    await user.click(save());

    await waitFor(() => expect(ReceiveService.receiveBatch).toHaveBeenCalledWith(payload));
    await waitFor(() => expect(router.state.location.pathname).toBe("/microbiology/workspace"));
  }, 30000);

  it("records an after cleaning sample in the physicochemical laboratory with its ticked techniques", async () => {
    const user = userEvent.setup();
    renderPage("/receiving/new?from=fp");
    await user.click(await screen.findByRole("button", { name: "After Cleaning" }));
    await ready();
    await shared(user);
    await choose(user, "Previous Product, sample 1", "Paracetamol 500mg");
    const techniques = screen.getByRole("group", { name: "Techniques, sample 1" });
    await user.click(within(techniques).getByRole("checkbox", { name: "UV" }));
    await user.click(within(techniques).getByRole("checkbox", { name: "Other tests" }));
    await user.type(field("Previous batch number"), "PB-1");
    await choose(user, "Machine, sample 1", "Blender 01");
    await user.click(screen.getByRole("checkbox", { name: "Choose later, sample 1" }));
    await user.click(save());

    await waitFor(() =>
      expect(ReceiveService.receiveBatch).toHaveBeenCalledWith({
        category: "AfterCleaning",
        afterCleaning: [
          {
            machineId: 50, causeOfTestingId: 1, sampledBy: "Alice", controlNumber: "", previousProductName: "Paracetamol 500mg",
            previousProductBatchNumber: "PB-1", sampledAt: null, labSectionId: 2, previousProductItemId: 10, techniques: ["UV", "Other"]
          }
        ]
      })
    );
  }, 30000);

  it("sends the retained quantity and unit", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.receiptLabs).mockResolvedValue([
      { sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology Laboratory", testCount: 1, canWrite: true },
      { sectionId: 3, sectionCode: "QC2", sectionName: "Secondary Laboratory", testCount: 1, canWrite: false }
    ]);
    renderPage();
    await ready();
    await shared(user);
    await product(user);
    await user.type(field("Retained Qty"), "25");
    await choose(user, "Retained quantity unit, sample 1", "g");
    await user.click(save());

    await waitFor(() =>
      expect(ReceiveService.receiveBatch).toHaveBeenCalledWith({
        category: "Product",
        items: [expect.objectContaining({ retentionQuantity: 25, retentionQuantityUnit: "g" })]
      })
    );
  }, 30000);
});

describe("New samples - refusals", () => {
  it("does not send a sample that lacks values or repeats the manufacturing date as expiry", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();
    await user.type(field("Retained Qty"), "0");
    await user.click(save());

    expect(ReceiveService.receiveBatch).not.toHaveBeenCalled();
    const summary = await screen.findByRole("alert");
    expect(summary.textContent).toContain("Nothing was saved.");
    expect(document.activeElement).toBe(summary);
    const quantity = field("Retained Qty");
    const unit = screen.getByRole("combobox", { name: "Retained quantity unit, sample 1" });
    expect(document.getElementById(quantity.getAttribute("aria-describedby") ?? "")?.textContent).toMatch(/Enter a retention quantity between/);
    expect(document.getElementById(unit.getAttribute("aria-describedby") ?? "")?.textContent).toMatch(/Choose a retention unit/);

    await user.click(within(summary).getByRole("button", { name: /Sample 1 · Control number/ }));
    await waitFor(() => expect(document.activeElement).toBe(field("Control number")));
  }, 30000);

  it("holds Save while a list failed to load and reads it again on Retry", async () => {
    const user = userEvent.setup();
    vi.mocked(masterDataOptions.getCausesOfTesting).mockRejectedValueOnce(new Error("down"));
    renderPage();

    expect(await screen.findByText("Some lists could not be loaded. What you typed is kept.")).toBeTruthy();
    expect((save() as HTMLButtonElement).disabled).toBe(true);
    await user.type(field("Batch number"), "KEPT");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await ready();
    expect((field("Batch number") as HTMLInputElement).value).toBe("KEPT");
  }, 30000);

  it("keeps every value and puts each server refusal on its own sample", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.receiveBatch).mockRejectedValue(
      refusal([{ row: 1, field: "batchNumber", message: "Batch number already exists" }])
    );
    const { router } = renderPage();
    await ready();
    await shared(user);
    await product(user, 1, "B-1", "C-1");
    await user.click(screen.getByRole("button", { name: "Add Another Sample" }));
    await product(user, 2, "B-2", "C-2");
    await user.click(save());

    const summary = await screen.findByRole("alert");
    expect(summary.textContent).toContain("1 problem in 1 sample");
    const second = field("Batch number", 2);
    expect(document.getElementById(second.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Batch number already exists");
    expect(field("Batch number", 1).getAttribute("aria-describedby")).toBeNull();
    expect((second as HTMLInputElement).value).toBe("B-2");
    expect(router.state.location.pathname).toBe("/receiving/new");

    // The refusal goes when the field is changed.
    await user.type(second, "X");
    expect(second.getAttribute("aria-describedby")).toBeNull();
  }, 40000);

  it("refuses the page to a user without the own-laboratory permission", async () => {
    localStorage.clear();
    signIn([PERMISSIONS.SAMPLES_RECEIVE]);
    renderPage("/receiving/new?from=micro");
    expect(await screen.findByRole("heading", { level: 1, name: "Access not available" })).toBeTruthy();
  });
});

describe("New samples - shared values and rows", () => {
  it("asks before changing typed samples and can keep the old value on them", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();
    await shared(user);
    await product(user);
    await choose(user, "Cause of testing, all samples", "Retest");

    const dialog = await screen.findByRole("dialog", { name: /Change Cause of testing for 1 sample\?/ });
    await user.click(within(dialog).getByRole("button", { name: "Only for new samples" }));
    await user.click(screen.getByRole("button", { name: "Add Another Sample" }));
    await product(user, 2, "B-2", "C-2");
    await user.click(save());

    await waitFor(() =>
      expect(ReceiveService.receiveBatch).toHaveBeenCalledWith({
        category: "Product",
        items: [
          expect.objectContaining({ batchNumber: "B-1", causeOfTestingId: 1 }),
          expect.objectContaining({ batchNumber: "B-2", causeOfTestingId: 2 })
        ]
      })
    );
  }, 40000);

  it("duplicates without batch, control number or techniques, and Undo returns a removed sample", async () => {
    const user = userEvent.setup();
    renderPage("/receiving/new?from=fp");
    await user.click(await screen.findByRole("button", { name: "After Cleaning" }));
    await ready();
    const uv = (number: number) =>
      within(screen.getByRole("group", { name: `Techniques, sample ${number}` })).getByRole("checkbox", { name: "UV" }) as HTMLInputElement;
    await user.click(uv(1));
    await user.type(field("Control number"), "C-1");
    await user.type(field("Previous batch number"), "PB-1");
    await choose(user, "Machine, sample 1", "Blender 01");

    await user.click(screen.getByRole("button", { name: "Duplicate sample 1" }));
    expect(screen.getByRole("combobox", { name: "Machine, sample 2" }).textContent).toContain("Blender 01");
    expect(uv(2).checked).toBe(false);
    expect((field("Control number", 2) as HTMLInputElement).value).toBe("");
    expect((field("Previous batch number", 2) as HTMLInputElement).value).toBe("");

    await user.click(screen.getByRole("button", { name: "Add Another Sample" }));
    expect(uv(3).checked).toBe(false);

    await user.click(screen.getByRole("button", { name: "Remove sample 1" }));
    expect(screen.queryByRole("textbox", { name: "Control number, sample 3" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect((field("Control number", 1) as HTMLInputElement).value).toBe("C-1");
    expect(uv(1).checked).toBe(true);
  }, 40000);

  it("previews a pasted block and only changes the samples on Paste [FS-RCV-014]", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();
    await user.click(field("Batch number"));
    await user.paste("B-1\tC-1\nB-2\tC-2");

    const dialog = await screen.findByRole("dialog", { name: "Paste preview" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((field("Batch number") as HTMLInputElement).value).toBe("");

    await user.click(field("Batch number"));
    await user.paste("B-1\nB-2");
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Paste" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((field("Batch number", 1) as HTMLInputElement).value).toBe("B-1");
    expect((field("Batch number", 2) as HTMLInputElement).value).toBe("B-2");
  }, 30000);

  it("asks before the sample type change would discard typed samples", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();
    await user.type(field("Batch number"), "B-1");
    await user.click(screen.getByRole("button", { name: "Raw Material" }));

    const dialog = await screen.findByRole("dialog", { name: "Change to Raw Material?" });
    await user.click(within(dialog).getByRole("button", { name: "Stay" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((field("Batch number") as HTMLInputElement).value).toBe("B-1");

    await user.click(screen.getByRole("button", { name: "Raw Material" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Discard them" }));
    await ready();
    expect((field("Batch number") as HTMLInputElement).value).toBe("");
  }, 30000);

  it("asks before leaving with typed samples", async () => {
    const user = userEvent.setup();
    const { router } = renderPage();
    await ready();
    await user.type(field("Batch number"), "B-1");
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Nothing has been recorded.");
    expect(router.state.location.pathname).toBe("/receiving/new");
    await user.click(within(dialog).getByRole("button", { name: "Leave" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/receiving"));
  }, 30000);
});

describe("New samples - certificates, defaults and draft", () => {
  it("keeps the saved samples locked and sends only the certificate again", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.receiveBatch).mockResolvedValue({
      samples: [{ row: 0, sampleId: 301, referenceNumber: "RM-2612-001", preparationStatus: "NeedsPreparation", warnings: ["Quantity is below the minimum."] }]
    });
    vi.mocked(ReceiveService.uploadSampleDocument).mockRejectedValueOnce(new Error("timeout")).mockResolvedValueOnce({} as never);
    const { router } = renderPage();
    await ready();
    await user.click(screen.getByRole("button", { name: "Raw Material" }));
    await ready();
    await shared(user);
    await choose(user, "Item, sample 1", "Lactose Monohydrate");
    await user.type(field("Batch number"), "B-1");
    await user.type(field("Control number"), "C-1");
    const file = new File(["pdf"], "coa.pdf", { type: "application/pdf" });
    await user.upload(coaInput(1), file);
    await user.click(save());

    const card = await screen.findByRole("group", { name: "Saved sample RM-2612-001" });
    expect(card.textContent).toContain("Certificate not attached. coa.pdf");
    expect(screen.getAllByRole("alert").map((a) => a.textContent).join(" ")).toContain("1 sample received: RM-2612-001. 1 supplier certificate could not be attached.");
    expect(card.textContent).toContain("Quantity is below the minimum.");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save All Samples" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/receiving"));
    expect(ReceiveService.receiveBatch).toHaveBeenCalledTimes(1);
    expect(vi.mocked(ReceiveService.uploadSampleDocument).mock.calls).toEqual([[301, file], [301, file]]);
    expect(screen.getByTestId("received").textContent).toContain("Quantity is below the minimum.");
  }, 40000);

  it("pre-fills sampled by and cause from the server's last choice, labelled and editable [FS-RCV-014]", async () => {
    const user = userEvent.setup();
    vi.mocked(entryDefaultsService.get).mockResolvedValue({
      defaults: [
        { field: "sampledBy", id: null, text: "Alice", label: "Alice", lastUsedAtUtc: "2026-12-13T08:00:00Z" },
        { field: "causeOfTestingId", id: 1, text: null, label: "Routine", lastUsedAtUtc: "2026-12-13T08:00:00Z" }
      ]
    });
    renderPage();
    const sampledBy = () => screen.getByRole("combobox", { name: "Sampled by, all samples" }) as HTMLInputElement;
    await waitFor(() => expect(sampledBy().value).toBe("Alice"));
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Cause of testing, all samples" }).textContent).toContain("Routine"));
    expect(screen.getAllByText(LAST_CHOICE_CAPTION)).toHaveLength(2);

    await user.clear(sampledBy());
    await user.type(sampledBy(), "Bob");
    expect(screen.getAllByText(LAST_CHOICE_CAPTION)).toHaveLength(1);
  }, 30000);

  it("never overwrites a value typed before the last choice arrives [FS-RCV-014]", async () => {
    const user = userEvent.setup();
    let answer: (value: Awaited<ReturnType<typeof entryDefaultsService.get>>) => void = () => {};
    vi.mocked(entryDefaultsService.get).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    renderPage();
    const sampledBy = screen.getByRole("combobox", { name: "Sampled by, all samples" }) as HTMLInputElement;
    await user.type(sampledBy, "Bob");
    await user.tab();
    await act(async () => {
      answer({ defaults: [{ field: "sampledBy", id: null, text: "Alice", label: "Alice", lastUsedAtUtc: "2026-12-13T08:00:00Z" }] });
    });

    expect(sampledBy.value).toBe("Bob");
    expect(screen.queryByText(LAST_CHOICE_CAPTION)).toBeNull();
  }, 30000);

  it("keeps a draft on this computer without the certificate file and offers it again", async () => {
    const user = userEvent.setup();
    const first = renderPage();
    await ready();
    await user.click(screen.getByRole("button", { name: "Raw Material" }));
    await ready();
    await user.type(field("Batch number"), "DRAFT-B1");
    await user.upload(coaInput(1), new File(["pdf"], "secret-coa.pdf", { type: "application/pdf" }));

    await waitFor(() => expect(screen.getByText(/Draft saved on this computer at \d{2}:\d{2}/)).toBeTruthy(), { timeout: 3000 });
    await waitFor(async () => expect(JSON.stringify(await rawStoredDrafts())).toContain("receiving"), { timeout: 3000 });
    expect(JSON.stringify(await rawStoredDrafts())).not.toContain("secret-coa.pdf");
    first.unmount();

    renderPage();
    await ready();
    await user.click(screen.getByRole("button", { name: "Raw Material" }));
    await user.click(await screen.findByRole("button", { name: /Restore entry/i }));
    expect((field("Batch number") as HTMLInputElement).value).toBe("DRAFT-B1");
    expect(screen.getByRole("button", { name: "Attach CoA, sample 1" })).toBeTruthy();
  }, 40000);
});

describe("New samples - dates, keys and paste checks", () => {
  it("does not save a half typed manufacturing date", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();
    await shared(user);
    await product(user);
    const mfg = screen.getByRole("group", { name: "Mfg date, sample 1" });
    await user.click(within(mfg).getByRole("spinbutton", { name: "Month" }));
    await user.keyboard("03");
    await user.click(save());

    expect(await screen.findAllByText(/Enter a complete date/i)).not.toHaveLength(0);
    expect(ReceiveService.receiveBatch).not.toHaveBeenCalled();
  }, 30000);

  it("moves down with Enter, copies the field above with Ctrl+D and saves with Ctrl+Enter", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();
    await shared(user);
    await product(user, 1, "B-1", "C-1");
    await user.click(screen.getByRole("button", { name: "Add Another Sample" }));
    await choose(user, "Item, sample 2", "Paracetamol 500mg");
    await choose(user, "Production Stage, sample 2", "Bulk");

    await user.click(field("Batch number", 1));
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(field("Batch number", 2));
    await user.keyboard("{Control>}d{/Control}");
    expect((field("Batch number", 2) as HTMLInputElement).value).toBe("B-1");
    await user.type(field("Control number", 2), "C-2");
    await user.keyboard("{Control>}{Enter}{/Control}");

    await waitFor(() => expect(ReceiveService.receiveBatch).toHaveBeenCalledTimes(1));
  }, 40000);

  it("blocks Paste on a date it cannot read and names the fields it does not paste", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();
    await user.click(field("Batch number"));
    await user.paste("B-1\tC-1\t10 g\tnot a date\nB-2\tC-2\t10 g\t2027-01-05");

    const dialog = await screen.findByRole("dialog", { name: "Paste preview" });
    expect(dialog.textContent).toContain("Use a date as DD/MM/YYYY or YYYY-MM-DD.");
    expect((within(dialog).getByRole("button", { name: "Paste" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(field("Batch number"));
    await user.paste("B-1\tC-1\nB-2\tC-2");
    expect((await screen.findByRole("dialog")).textContent).not.toContain("Not pasted, choose by hand");
  }, 30000);

  it("refuses a paste that would pass 100 samples", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();
    await user.click(field("Batch number"));
    await user.paste(Array.from({ length: 101 }, (_, i) => `B-${i}`).join("\n"));

    const dialog = await screen.findByRole("dialog", { name: "Paste preview" });
    expect(dialog.textContent).toContain("Maximum 100 rows per batch.");
    expect((within(dialog).getByRole("button", { name: "Paste" }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(dialog).getByRole("button", { name: "Add as new samples" }) as HTMLButtonElement).disabled).toBe(true);
  }, 40000);
});

describe("New samples - customer", () => {
  it("sends the customer chosen for all samples with the receipt", async () => {
    const user = userEvent.setup();
    vi.mocked(publicApiService.activeCustomers).mockResolvedValue([{ id: 51, code: "DEMO", name: "Demo Customer", isActive: true, version: 1 }]);
    renderPage();
    await ready();
    await shared(user);
    await choose(user, "Customer, all samples", "DEMO · Demo Customer");
    await product(user);
    await user.click(save());

    await waitFor(() =>
      expect(ReceiveService.receiveBatch).toHaveBeenCalledWith(
        expect.objectContaining({ items: [expect.objectContaining({ customerId: 51, itemId: 10 })] })
      )
    );
  }, 30000);
});

const LABS_WITHOUT_FP = [
  { sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology Laboratory", testCount: 1, canWrite: true },
  { sectionId: 3, sectionCode: "QC2", sectionName: "Secondary Laboratory", testCount: 1, canWrite: true }
];
const TWO_PRODUCTS = [{ id: 10, name: "Paracetamol 500mg" }, { id: 13, name: "Ibuprofen 200mg" }];

async function typeDate(user: UserEvent, name: string, ddmmyyyy: string) {
  const group = screen.getByRole("group", { name });
  await user.click(within(group).getByRole("spinbutton", { name: "Day" }));
  await user.keyboard(ddmmyyyy);
}

const describedBy = (element: Element) =>
  (element.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ");

describe("New samples - after the server answered", () => {
  it("shows the samples as received when the draft cannot be cleared, and sends once", async () => {
    const user = userEvent.setup();
    const remove = vi.spyOn(draftStore, "remove").mockRejectedValue(new Error("storage"));
    const { router } = renderPage();
    await ready();
    await shared(user);
    await product(user);
    await user.click(save());

    await waitFor(() => expect(router.state.location.pathname).toBe("/receiving"));
    expect(screen.getByTestId("received").textContent).toContain("FP-2612-001");
    expect(ReceiveService.receiveBatch).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalled();
    remove.mockRestore();
  }, 30000);

  it("closes the certificate button while uploading and leaves by the breadcrumb as Done does", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.receiveBatch).mockResolvedValue({ samples: [{ row: 0, sampleId: 301, referenceNumber: "RM-2612-001", preparationStatus: "NeedsPreparation" }] });
    let fail: (reason: Error) => void = () => {};
    vi.mocked(ReceiveService.uploadSampleDocument)
      .mockRejectedValueOnce(new Error("timeout"))
      .mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    const { router } = renderPage();
    await ready();
    await user.click(screen.getByRole("button", { name: "Raw Material" }));
    await ready();
    await shared(user);
    await choose(user, "Item, sample 1", "Lactose Monohydrate");
    await user.type(field("Batch number"), "B-1");
    await user.type(field("Control number"), "C-1");
    await user.upload(coaInput(1), new File(["pdf"], "coa.pdf", { type: "application/pdf" }));
    await user.click(save());

    const choice = await screen.findByRole("button", { name: "Choose another certificate file for RM-2612-001" });
    expect(choice.getAttribute("aria-disabled")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(choice.getAttribute("aria-disabled")).toBe("true"));
    expect(choice.getAttribute("tabindex")).toBe("-1");
    expect(choice.querySelector("input")?.disabled).toBe(true);
    await act(async () => fail(new Error("timeout")));

    const trail = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(trail).queryByRole("link")).toBeNull();
    await user.click(within(trail).getByRole("button"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/receiving"));
    expect(screen.getByTestId("received").textContent).toContain("RM-2612-001");
  }, 40000);
});

describe("New samples - shared value not yet answered", () => {
  it("sends nothing on Ctrl+Enter from a changed shared field until the question is answered", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();
    await shared(user);
    await product(user);
    const sampledBy = screen.getByRole("combobox", { name: "Sampled by, all samples" });
    await user.clear(sampledBy);
    await user.type(sampledBy, "Bob");
    await user.keyboard("{Escape}{Control>}{Enter}{/Control}");

    const dialog = await screen.findByRole("dialog", { name: /Change Sampled by/ });
    expect(ReceiveService.receiveBatch).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Change 1 sample" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(save());
    await waitFor(() =>
      expect(ReceiveService.receiveBatch).toHaveBeenCalledWith(
        expect.objectContaining({ items: [expect.objectContaining({ sampledBy: "Bob" })] })
      )
    );
  }, 40000);

  it("keeps the new name when it is chosen from the list and the field is then left", async () => {
    const user = userEvent.setup();
    vi.mocked(masterDataOptions.getSamplers).mockResolvedValue([{ id: 1, name: "Alice" }, { id: 2, name: "Bob" }] as never);
    renderPage();
    await ready();
    await choose(user, "Cause of testing, all samples", "Routine");
    await choose(user, "Sampled by, all samples", "Alice");
    await product(user);
    await choose(user, "Sampled by, all samples", "Bob");

    const dialog = await screen.findByRole("dialog", { name: /Change Sampled by/ });
    await user.click(within(dialog).getByRole("button", { name: "Change 1 sample" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((screen.getByRole("combobox", { name: "Sampled by, all samples" }) as HTMLInputElement).value).toBe("Bob");
  }, 40000);

  it("never replaces a name still being typed with the last choice", async () => {
    const user = userEvent.setup();
    let answer: (value: Awaited<ReturnType<typeof entryDefaultsService.get>>) => void = () => {};
    vi.mocked(entryDefaultsService.get).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    renderPage();
    const sampledBy = screen.getByRole("combobox", { name: "Sampled by, all samples" }) as HTMLInputElement;
    await user.type(sampledBy, "Bo");
    await act(async () => {
      answer({ defaults: [{ field: "sampledBy", id: null, text: "Alice", label: "Alice", lastUsedAtUtc: "2026-12-13T08:00:00Z" }] });
    });

    expect(sampledBy.value).toBe("Bo");
    expect(screen.queryByText(LAST_CHOICE_CAPTION)).toBeNull();
  }, 30000);
});

describe("New samples - entrances and permissions", () => {
  it.each([
    ["/receiving/new", [PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB]],
    ["/receiving/new", [PERMISSIONS.SAMPLES_RECEIVE]],
    ["/receiving/new?from=fp", [PERMISSIONS.SAMPLES_RECEIVE]]
  ])("refuses %s to a user holding only %s", async (url, permissions) => {
    localStorage.clear();
    signIn(permissions);
    renderPage(url);
    expect(await screen.findByRole("heading", { level: 1, name: "Access not available" })).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("opens a workspace entrance with the own-laboratory permission alone", async () => {
    localStorage.clear();
    signIn([PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB]);
    renderPage("/receiving/new?from=micro");
    expect(await screen.findByRole("button", { name: "Water" })).toBeTruthy();
  });

  it("does not offer a draft of the register in a laboratory workspace", async () => {
    const user = userEvent.setup();
    const first = renderPage();
    await ready();
    await user.type(field("Batch number"), "REGISTER-B1");
    await waitFor(async () => expect(JSON.stringify(await rawStoredDrafts())).toContain("REGISTER-B1"), { timeout: 3000 });
    first.unmount();

    const workspace = renderPage("/receiving/new?from=micro");
    await screen.findByRole("button", { name: "Water" });
    await ready();
    expect(screen.queryByRole("button", { name: /Restore entry/i })).toBeNull();
    workspace.unmount();

    renderPage();
    expect(await screen.findByRole("button", { name: /Restore entry/i })).toBeTruthy();
  }, 40000);
});

describe("New samples - refusals and corrections", () => {
  it("refuses an expiry date equal to the manufacturing date", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();
    await shared(user);
    await product(user);
    await typeDate(user, "Mfg date, sample 1", "01032026");
    await typeDate(user, "Exp date, sample 1", "01032026");
    await user.click(save());

    expect((await screen.findByRole("alert")).textContent).toContain("1 problem in 1 sample");
    expect(screen.getByRole("alert").textContent).toContain("Exp date");
    expect(ReceiveService.receiveBatch).not.toHaveBeenCalled();
  }, 40000);

  it("forgets the retention laboratory with the item, and sends it only while the choice is offered", async () => {
    const user = userEvent.setup();
    vi.mocked(masterDataOptions.getItems).mockResolvedValue(TWO_PRODUCTS as never);
    vi.mocked(ReceiveService.receiptLabs).mockResolvedValue(LABS_WITHOUT_FP);
    renderPage();
    await ready();
    await shared(user);
    await product(user);
    await user.type(field("Retained Qty"), "25");
    await choose(user, "Retained quantity unit, sample 1", "g");
    await choose(user, "Sample 1 retention laboratory", "Secondary Laboratory");
    await user.click(screen.getByRole("button", { name: "Add Another Sample" }));
    await product(user, 2, "B-2", "C-2");
    await user.type(field("Retained Qty", 2), "5");
    await choose(user, "Retained quantity unit, sample 2", "g");
    await choose(user, "Sample 2 retention laboratory", "Secondary Laboratory");
    // Sample 1 changes item; sample 2 keeps one laboratory only, so nothing is offered for it.
    await user.clear(screen.getByRole("combobox", { name: "Item, sample 1" }));
    await choose(user, "Item, sample 1", "Ibuprofen 200mg");
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Sample 1 retention laboratory" })).toBeTruthy());
    await user.click(within(screen.getByRole("group", { name: "Laboratories, sample 2" })).getByRole("checkbox", { name: /Micro/ }));
    await ready();
    await user.click(save());

    await waitFor(() => expect(ReceiveService.receiveBatch).toHaveBeenCalled());
    const sent = vi.mocked(ReceiveService.receiveBatch).mock.calls[0][0].items ?? [];
    expect(sent.map((i) => i.retentionSectionId)).toEqual([undefined, undefined]);
  }, 60000);

  it("sends the retention laboratory that was chosen", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.receiptLabs).mockResolvedValue(LABS_WITHOUT_FP);
    renderPage();
    await ready();
    await shared(user);
    await product(user);
    await user.type(field("Retained Qty"), "25");
    await choose(user, "Retained quantity unit, sample 1", "g");
    await choose(user, "Sample 1 retention laboratory", "Secondary Laboratory");
    await user.click(save());

    await waitFor(() => expect(ReceiveService.receiveBatch).toHaveBeenCalled());
    expect(vi.mocked(ReceiveService.receiveBatch).mock.calls[0][0].items?.[0].retentionSectionId).toBe(3);
  }, 40000);

  it("waits for the laboratories and grades of a chosen item before Save", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.itemGrades).mockReturnValue(new Promise(() => {}));
    renderPage();
    await ready();
    await choose(user, "Item, sample 1", "Paracetamol 500mg");

    expect((save() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Save waits for the laboratories and grades of the chosen items.")).toBeTruthy();
  }, 30000);

  it("forgets a failed lookup once its item is no longer on the page", async () => {
    const user = userEvent.setup();
    vi.mocked(masterDataOptions.getItems).mockResolvedValue(TWO_PRODUCTS as never);
    vi.mocked(ReceiveService.itemGrades).mockImplementation((id) => (id === 10 ? Promise.reject(new Error("down")) : Promise.resolve([])));
    renderPage();
    await ready();
    await choose(user, "Item, sample 1", "Paracetamol 500mg");
    await screen.findByText("Some lists could not be loaded. What you typed is kept.");
    await user.clear(screen.getByRole("combobox", { name: "Item, sample 1" }));
    await choose(user, "Item, sample 1", "Ibuprofen 200mg");

    await ready();
    expect(screen.queryByText("Some lists could not be loaded. What you typed is kept.")).toBeNull();
  }, 40000);

  it("says why no laboratory is ticked for an item without tests", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.receiptLabs).mockResolvedValue([]);
    renderPage();
    await ready();
    await choose(user, "Item, sample 1", "Paracetamol 500mg");
    expect(await screen.findByText("No tests are assigned to this item, so no laboratory is ticked.")).toBeTruthy();
  }, 30000);

  it("opens and closes a sample's own values and shows them as chips when closed", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();
    await shared(user);
    const toggle = screen.getByRole("button", { name: "Change shared values for sample 1" });
    await user.click(toggle);
    await choose(user, "Cause of testing, sample 1", "Retest");
    await user.click(toggle);

    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("combobox", { name: "Cause of testing, sample 1" })).toBeNull();
    expect(screen.getByText("Cause of testing: Retest")).toBeTruthy();
  }, 30000);

  it("drops the incomplete-date mark when a whole date is pasted", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();
    await shared(user);
    await product(user);
    const mfg = screen.getByRole("group", { name: "Mfg date, sample 1" });
    await user.click(within(mfg).getByRole("spinbutton", { name: "Month" }));
    await user.keyboard("03");
    await user.tab();
    await user.click(within(mfg).getByRole("spinbutton", { name: "Day" }));
    await user.paste("01/03/2026\n02/03/2026");
    await user.click(within(await screen.findByRole("dialog", { name: "Paste preview" })).getByRole("button", { name: "Paste" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(save());
    await screen.findByRole("alert");
    expect(screen.queryByText(/Enter a complete date/i)).toBeNull();
  }, 40000);

  it("withdraws the server's refusal of a pair when the other side is corrected, on both samples", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.receiveBatch).mockRejectedValue(
      refusal([
        { row: 0, field: "controlNumber", message: "Same batch and control number as row 2." },
        { row: 1, field: "controlNumber", message: "Same batch and control number as row 1." }
      ])
    );
    renderPage();
    await ready();
    await shared(user);
    await product(user, 1, "B-1", "C-1");
    await user.click(screen.getByRole("button", { name: "Add Another Sample" }));
    await product(user, 2, "B-1", "C-1");
    await user.click(save());
    await screen.findByRole("alert");
    expect(describedBy(field("Control number", 2))).toContain("Same batch and control number");

    await user.type(field("Batch number", 2), "X");
    expect(field("Control number", 2).getAttribute("aria-describedby")).toBeNull();
    expect(field("Control number", 1).getAttribute("aria-describedby")).toBeNull();
  }, 40000);

  it("shows the first five problems and the rest on request", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();
    await user.click(save());
    const summary = await screen.findByRole("alert");
    expect(within(summary).getAllByRole("button", { name: /^Sample 1/ })).toHaveLength(5);
    await user.click(within(summary).getByRole("button", { name: /^Show all \d+$/ }));
    expect(within(summary).getAllByRole("button", { name: /^Sample 1/ }).length).toBeGreaterThan(5);
  }, 30000);

  it("shows the server's refusal of the customer on its field", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.receiveBatch).mockRejectedValue(
      refusal([{ row: 0, field: "customerId", message: "The customer is not active." }])
    );
    renderPage();
    await ready();
    await shared(user);
    await product(user);
    await user.click(save());
    await screen.findByRole("alert");
    expect(describedBy(screen.getByRole("combobox", { name: "Customer, all samples" }))).toContain("The customer is not active.");
  }, 30000);
});

describe("New samples - phone", () => {
  beforeEach(() => {
    // A narrow screen: every max-width query matches.
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("max-width"), media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false
    }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("folds a finished sample and records only after Check and save", async () => {
    const user = userEvent.setup();
    renderPage();
    const check = () => screen.getByRole("button", { name: "Check and save" }) as HTMLButtonElement;
    await waitFor(() => expect(check().disabled).toBe(false));
    await shared(user);
    await product(user, 1, "B-1", "C-1");
    await user.click(screen.getByRole("button", { name: "Add Another Sample" }));
    await product(user, 2, "B-2", "C-2");

    // The first sample is finished and no longer the last: it is one line with Edit.
    expect(screen.queryByRole("textbox", { name: "Batch number, sample 1" })).toBeNull();
    expect(screen.getByRole("button", { name: "Edit sample 1" })).toBeTruthy();

    await user.click(check());
    const dialog = await screen.findByRole("dialog", { name: "Check and save 2 samples" });
    expect(dialog.textContent).toContain("B-1");
    expect(ReceiveService.receiveBatch).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Save 2 samples" }));
    await waitFor(() => expect(ReceiveService.receiveBatch).toHaveBeenCalledTimes(1));
  }, 40000);

  it("does not change the type after a later save when save-first was refused", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.receiveBatch).mockRejectedValueOnce(
      refusal([{ row: 0, field: "batchNumber", message: "Batch number already exists" }])
    );
    const { router } = renderPage();
    const check = () => screen.getByRole("button", { name: "Check and save" }) as HTMLButtonElement;
    await waitFor(() => expect(check().disabled).toBe(false));
    await shared(user);
    await product(user);
    await user.click(screen.getByRole("button", { name: "Raw Material" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /Save this sample first/ }));
    await screen.findByRole("alert");
    await user.type(field("Batch number"), "X");
    await user.click(check());
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Save 1 sample" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/receiving"));
  }, 40000);

  it("shows both laboratories that will be sent in the check window", async () => {
    const user = userEvent.setup();
    renderPage("/receiving/new?from=micro");
    const check = () => screen.getByRole("button", { name: "Check and save" }) as HTMLButtonElement;
    await waitFor(() => expect(check().disabled).toBe(false));
    await choose(user, await screen.findByRole("combobox", { name: /Sample type/ }), "Water");
    await waitFor(() => expect(check().disabled).toBe(false));
    await shared(user);
    await choose(user, "Department, sample 1", "Purified Water Loop");
    await user.type(field("Quantity"), "500 mL");
    await user.type(field("Control number"), "W-1");
    await user.click(screen.getByRole("checkbox", { name: "Choose later, sample 1" }));
    await user.click(check());

    expect((await screen.findByRole("dialog")).textContent).toContain("Microbiology");
  }, 40000);

  it("does not open the check window while the sampling time is half typed", async () => {
    const user = userEvent.setup();
    renderPage("/receiving/new?from=micro");
    const check = () => screen.getByRole("button", { name: "Check and save" }) as HTMLButtonElement;
    await waitFor(() => expect(check().disabled).toBe(false));
    await choose(user, await screen.findByRole("combobox", { name: /Sample type/ }), "Water");
    await waitFor(() => expect(check().disabled).toBe(false));
    await user.type(screen.getByRole("textbox", { name: /sampled at.*time/i }), "14");
    await shared(user);
    await choose(user, "Department, sample 1", "Purified Water Loop");
    await user.type(field("Quantity"), "500 mL");
    await user.type(field("Control number"), "W-1");
    await user.click(check());

    expect(screen.queryByRole("dialog")).toBeNull();
  }, 40000);

  it("goes to the unknown-result message after the check window, not back to its button", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.receiveBatch).mockRejectedValueOnce(new AxiosError("Network Error", "ERR_NETWORK"));
    renderPage();
    const check = () => screen.getByRole("button", { name: "Check and save" }) as HTMLButtonElement;
    await waitFor(() => expect(check().disabled).toBe(false));
    await shared(user);
    await product(user);
    await user.click(check());
    const dialog = await screen.findByRole("dialog", { name: "Check and save 1 sample" });
    await user.click(within(dialog).getByRole("button", { name: "Save 1 sample" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement?.getAttribute("data-save-message")).toBe("unknown"));
  }, 40000);
});

const answerWith = (status: number) =>
  new AxiosError("Failed", "ERR_BAD_RESPONSE", undefined, undefined, {
    status, statusText: "", headers: new AxiosHeaders(), config: { headers: new AxiosHeaders() }, data: ""
  });

describe("New samples - a save the server did not answer", () => {
  it.each([
    ["no answer", () => new AxiosError("Network Error", "ERR_NETWORK")],
    ["a gateway error", () => answerWith(502)]
  ])("after %s does not claim that nothing was saved, and asks before sending again", async (_name, failure) => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.receiveBatch).mockRejectedValueOnce(failure());
    const { router } = renderPage();
    await ready();
    await shared(user);
    await product(user);
    await user.click(save());

    await screen.findByText(/it is not known whether the samples were recorded/);
    await waitFor(() => expect(document.activeElement?.getAttribute("data-save-message")).toBe("unknown"));
    expect(document.body.textContent).not.toContain("Nothing was saved");
    expect((field("Batch number") as HTMLInputElement).value).toBe("B-1");
    const link = screen.getByRole("link", { name: "Open the sample register (new tab)" });
    expect([link.getAttribute("href"), link.getAttribute("target")]).toEqual(["/receiving", "_blank"]);

    await ready();
    await user.click(save());
    const dialog = await screen.findByRole("dialog", { name: "Send these samples again?" });
    expect(ReceiveService.receiveBatch).toHaveBeenCalledTimes(1);
    await user.click(within(dialog).getByRole("button", { name: "I checked the register, they are not there" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/receiving"));
    expect(ReceiveService.receiveBatch).toHaveBeenCalledTimes(2);
  }, 40000);

  it("keeps a refusal the server answered as a refusal", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.receiveBatch).mockRejectedValueOnce(
      refusal([{ row: 0, field: "batchNumber", message: "Batch number already exists" }])
    );
    renderPage();
    await ready();
    await shared(user);
    await product(user);
    await user.click(save());

    await waitFor(() => expect(document.body.textContent).toContain("Nothing was saved"));
    await waitFor(() => expect(document.activeElement?.getAttribute("data-save-message")).toBe("summary"));
    expect(screen.queryByText(/it is not known whether/)).toBeNull();
  }, 40000);
});

describe("New samples - what is offered is what is sent", () => {
  it("shows a box for every laboratory the server returns", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.receiptLabs).mockResolvedValue([
      { sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology Laboratory", testCount: 1, canWrite: true },
      { sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical Laboratory", testCount: 2, canWrite: true },
      { sectionId: 4, sectionCode: "STAB", sectionName: "Stability Laboratory", testCount: 3, canWrite: true }
    ]);
    const { router } = renderPage();
    await ready();
    await shared(user);
    await product(user);
    const third = await screen.findByRole("checkbox", { name: /Stability/ }) as HTMLInputElement;
    expect(third.checked).toBe(true);
    await user.click(screen.getByRole("checkbox", { name: /Physchem/ }));
    await user.click(save());

    await waitFor(() => expect(router.state.location.pathname).toBe("/receiving"));
    expect(vi.mocked(ReceiveService.receiveBatch).mock.calls[0][0].items?.[0].targetSectionIds).toEqual([1, 4]);
  }, 40000);

  it("empties what a restored draft no longer finds in the lists, says so, and stores no grades", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.itemGrades).mockResolvedValue(["EP", "USP"]);
    const first = renderPage();
    await ready();
    await shared(user);
    await product(user);
    await screen.findByRole("combobox", { name: /Grade.*sample 1/i });
    await waitFor(async () => expect(JSON.stringify(await rawStoredDrafts())).toContain("B-1"), { timeout: 3000 });
    await waitFor(async () => expect(JSON.stringify(await rawStoredDrafts())).toContain("C-1"), { timeout: 3000 });
    expect(JSON.stringify(await rawStoredDrafts())).not.toContain("gradeOptions");
    first.unmount();

    vi.mocked(masterDataOptions.getCausesOfTesting).mockResolvedValue([{ id: 2, name: "Retest" }] as never);
    vi.mocked(masterDataOptions.getItems).mockResolvedValue([] as never);
    renderPage();
    await user.click(await screen.findByRole("button", { name: /Restore entry/i }));

    await waitFor(() => expect(screen.getAllByText(/kept in your draft is no longer available/).length).toBeGreaterThanOrEqual(2));
    await ready();
    await user.click(save());
    expect(ReceiveService.receiveBatch).not.toHaveBeenCalled();
  }, 40000);

  it("does not save while the sampling time is half typed", async () => {
    const user = userEvent.setup();
    renderPage("/receiving/new?from=micro");
    await ready();
    await user.click(await screen.findByRole("button", { name: "Water" }));
    await ready();
    await shared(user);
    await choose(user, "Department, sample 1", "Purified Water Loop");
    await user.type(field("Quantity"), "500 mL");
    await user.type(field("Control number"), "W-1");
    await user.type(screen.getByRole("textbox", { name: /sampled at.*time/i }), "14");
    await user.tab();
    await user.click(save());

    expect(screen.getByRole<HTMLInputElement>("textbox", { name: /sampled at.*time/i }).value).toBe("14");
    expect(screen.getAllByText("Enter a complete date (DD/MM/YYYY) or clear the field.").length).toBeGreaterThan(0);
    expect(ReceiveService.receiveBatch).not.toHaveBeenCalled();
  }, 40000);

  it("clears the duplicate refusal on the sample left when the other one is removed", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.receiveBatch).mockRejectedValueOnce(refusal([
      { row: 0, field: "controlNumber", message: "Same batch and control number as row 2." },
      { row: 1, field: "controlNumber", message: "Same batch and control number as row 1." }
    ]));
    renderPage();
    await ready();
    await shared(user);
    await product(user, 1, "B-1", "C-1");
    await user.click(screen.getByRole("button", { name: "Add Another Sample" }));
    await product(user, 2, "B-1", "C-1");
    await user.click(save());
    await waitFor(() => expect(document.body.textContent).toContain("as row 2."));
    await user.click(screen.getByRole("button", { name: "Remove sample 2" }));

    expect(document.body.textContent).not.toContain("as row 2.");
  }, 40000);
});
