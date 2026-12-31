import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { rawStoredDrafts, resetDraftDb } from "../../../services/drafts/draftTestUtils";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { entryDefaultsService } from "../../../services/entryDefaultsService";
import { publicApiService } from "../../../services/publicApiService";
import { laboratorySectionService } from "../../../services/laboratorySectionService";
import { resetSharedMyLabsRequests } from "../../../hooks/useMyLabs";
import { clearCachedLabs } from "../../../hooks/myLabsCache";
import { PERMISSIONS } from "../../../routes/routes";
import type { MonitoringChecklist } from "../../monitoringPlan/types";
import { ReceiveService } from "../services/ReceiveService";
import type { PreparationChoice } from "../types/receivingTypes";
import { choose, field, renderPage, signIn } from "./newSamplesTestUtils";

vi.mock("../services/ReceiveService", () => ({
  ReceiveService: {
    receiveBatch: vi.fn(), receiptLabs: vi.fn(), itemGrades: vi.fn(), uploadSampleDocument: vi.fn(),
    getPreparationChoices: vi.fn(), getReceiptPlan: vi.fn()
  }
}));
vi.mock("../../../services/entryDefaultsService", () => ({ entryDefaultsService: { get: vi.fn() } }));
vi.mock("../../../services/publicApiService", () => ({ publicApiService: { activeCustomers: vi.fn() } }));
vi.mock("../../../services/laboratorySectionService", () => ({
  laboratorySectionService: { getMySections: vi.fn(), getSections: vi.fn() }
}));
vi.mock("../../../services/masterDataOptions", () => ({
  masterDataOptions: {
    getCausesOfTesting: vi.fn(), getSamplers: vi.fn(), getProductionStages: vi.fn(), getWaterDepartments: vi.fn(),
    getDepartments: vi.fn(), getMachines: vi.fn(), getItems: vi.fn()
  }
}));

const SECTIONS = [{ sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology Laboratory" }];

// One water point as GET /samples/preparation-choices sends it.
const point = (id: number, title: string): PreparationChoice => ({
  id, title, subtitle: "Loop", choiceIds: [id], tests: [{ testCode: "TAMC", technique: null, blocked: null }], blocked: null
});

const PLAN: MonitoringChecklist = {
  sampleId: 0,
  category: "Water",
  sections: [{
    key: "dueNow",
    title: "Due now",
    occurrences: [{
      occurrenceId: 900, target: "WP-01", periodKey: "2026-12", targetDate: null, windowStart: "2026-12-01",
      windowEnd: "2026-12-31", status: "Open", preTicked: true,
      remainingItems: [{ itemId: 1, label: "TAMC", choiceIds: [61] }]
    }]
  }]
};

beforeEach(async () => {
  vi.resetAllMocks();
  await resetDraftDb();
  localStorage.clear();
  sessionStorage.clear();
  resetSharedMyLabsRequests();
  clearCachedLabs();
  signIn([PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB, PERMISSIONS.MONITORING_PLAN_VIEW]);
  vi.mocked(entryDefaultsService.get).mockResolvedValue({ defaults: [] });
  vi.mocked(publicApiService.activeCustomers).mockResolvedValue([]);
  vi.mocked(laboratorySectionService.getMySections).mockResolvedValue(SECTIONS as never);
  vi.mocked(laboratorySectionService.getSections).mockResolvedValue(SECTIONS as never);
  vi.mocked(masterDataOptions.getCausesOfTesting).mockResolvedValue([{ id: 1, name: "Routine" }] as never);
  vi.mocked(masterDataOptions.getSamplers).mockResolvedValue([] as never);
  vi.mocked(masterDataOptions.getWaterDepartments)
    .mockResolvedValue([{ id: 30, name: "Purified Water Loop" }, { id: 31, name: "Soft Water" }] as never);
  vi.mocked(masterDataOptions.getItems).mockResolvedValue([] as never);
  vi.mocked(masterDataOptions.getMachines).mockResolvedValue([] as never);
  vi.mocked(masterDataOptions.getDepartments).mockResolvedValue([] as never);
  vi.mocked(masterDataOptions.getProductionStages).mockResolvedValue([] as never);
  vi.mocked(ReceiveService.getPreparationChoices).mockResolvedValue([point(61, "WP-01"), point(62, "WP-02")]);
  vi.mocked(ReceiveService.getReceiptPlan).mockResolvedValue(PLAN);
  vi.mocked(ReceiveService.receiveBatch).mockResolvedValue({
    samples: [{ row: 0, sampleId: 101, referenceNumber: "WT-2612-001", preparationStatus: "Ready" }]
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const save = () => screen.getByRole("button", { name: "Save All Samples" });
const later = (number = 1) => screen.getByRole("checkbox", { name: `Choose later, sample ${number}` }) as HTMLInputElement;
const chooseButton = (number = 1) =>
  screen.getByRole("button", { name: new RegExp(`^(Choose|Change) water points, sample ${number}$`) }) as HTMLButtonElement;

async function openWater(user: UserEvent) {
  renderPage("/receiving/new?from=micro");
  await user.click(await screen.findByRole("button", { name: "Water" }));
  await waitFor(() => expect((save() as HTMLButtonElement).disabled).toBe(false));
  await choose(user, "Cause of testing, all samples", "Routine");
  await user.type(screen.getByRole("combobox", { name: "Sampled by, all samples" }), "Alice");
  await user.tab();
}

async function pick(user: UserEvent, number: number, ...titles: string[]) {
  await user.click(chooseButton(number));
  const dialog = await screen.findByRole("dialog");
  for (const title of titles) await user.click(await within(dialog).findByRole("button", { name: new RegExp(title) }));
  return dialog;
}

const useButton = (dialog: HTMLElement) => within(dialog).getByRole("button", { name: /^Use \d+ points?$/ }) as HTMLButtonElement;

describe("New samples - locations chosen at receipt", () => {
  it("sends the chosen points, storage and the pre-ticked plan entry", async () => {
    const user = userEvent.setup();
    await openWater(user);
    expect(chooseButton().disabled).toBe(true);
    await choose(user, "Department, sample 1", "Purified Water Loop");

    const dialog = await pick(user, 1, "WP-01", "WP-02");
    const entry = within(dialog).getByRole("checkbox", { name: /WP-01 · .*TAMC/ }) as HTMLInputElement;
    await waitFor(() => expect(entry.checked).toBe(true));
    await user.click(useButton(dialog));

    await choose(user, "Storage condition, sample 1", "Refrigerator");
    await user.type(field("Storage (hours)"), "4");
    expect(screen.getByText(/Water points: 2 of 2 chosen · TAMC · 1 planned monitoring point ticked/)).toBeTruthy();
    expect(screen.getByText(/1 ready, 0 later, 0 to complete/)).toBeTruthy();
    await user.click(save());

    await waitFor(() => expect(ReceiveService.receiveBatch).toHaveBeenCalledWith({
      category: "Water",
      water: [{
        waterDepartmentId: 30, causeOfTestingId: 1, sampleQuantity: "", sampledBy: "Alice", controlNumber: "",
        sampledAt: null, labSectionId: 1,
        preparation: {
          waterSamplingPointIds: [61, 62], storageCondition: "Refrigerator", storageTimeHours: 4,
          monitoringOccurrenceIds: [900]
        }
      }]
    }));
  }, 40000);

  it("saves nothing while a sample has neither locations nor Choose later", async () => {
    const user = userEvent.setup();
    await openWater(user);
    await choose(user, "Department, sample 1", "Purified Water Loop");
    await user.click(save());

    expect((await screen.findAllByText("Choose the locations, or tick \"Choose later\"")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Storage condition is required").length).toBeGreaterThan(0);
    expect(ReceiveService.receiveBatch).not.toHaveBeenCalled();
  }, 40000);

  it("Choose later empties the choice and storage, offers them back, and sends no preparation", async () => {
    const user = userEvent.setup();
    await openWater(user);
    await choose(user, "Department, sample 1", "Purified Water Loop");
    await user.click(useButton(await pick(user, 1, "WP-02")));
    await choose(user, "Storage condition, sample 1", "Room temperature");

    await user.click(later());
    expect(screen.getByText("Water points: none chosen")).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Storage condition, sample 1" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Undo \"Choose later\" for sample 1" }));
    expect(later().checked).toBe(false);
    expect(screen.getByText(/Water points: 1 of 2 chosen/)).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Storage condition, sample 1" }).textContent).toBe("Room temperature");

    await user.click(later());
    await user.click(save());
    await waitFor(() => expect(ReceiveService.receiveBatch).toHaveBeenCalled());
    expect(vi.mocked(ReceiveService.receiveBatch).mock.calls[0][0].water?.[0]).not.toHaveProperty("preparation");
  }, 40000);

  it("clears the choice when the department changes and says why", async () => {
    const user = userEvent.setup();
    await openWater(user);
    await choose(user, "Department, sample 1", "Purified Water Loop");
    await user.click(useButton(await pick(user, 1, "WP-02")));
    await choose(user, "Department, sample 1", "Soft Water");

    expect(screen.getByText("Water points: none chosen")).toBeTruthy();
    expect(screen.getByText("Choice cleared because the department changed.")).toBeTruthy();
  }, 40000);

  it("gives the same points to matching samples without the plan entry, which stays with one sample", async () => {
    const user = userEvent.setup();
    await openWater(user);
    await choose(user, "Department, sample 1", "Purified Water Loop");
    await user.click(screen.getByRole("button", { name: "Add Another Sample" }));
    await choose(user, "Department, sample 2", "Purified Water Loop");

    const first = await pick(user, 1, "WP-01");
    await waitFor(() => expect(useButton(first).disabled).toBe(false));
    await user.click(within(first).getByRole("checkbox", { name: "Use the same points for the 1 other sample of this department" }));
    await user.click(useButton(first));
    expect(screen.getAllByText(/Water points: 1 of 2 chosen/)).toHaveLength(2);
    expect(screen.getAllByText("Planned: WP-01 (December 2026)")).toHaveLength(1);

    await user.click(chooseButton(2));
    const second = await screen.findByRole("dialog");
    const taken = await within(second).findByRole("checkbox", { name: /Already ticked for sample 1/ }) as HTMLInputElement;
    expect(taken.disabled).toBe(true);
    expect(taken.checked).toBe(false);
  }, 60000);

  it("shows why a part cannot be chosen and names a ticked plan entry nothing fulfils", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.getPreparationChoices).mockResolvedValue([
      point(62, "WP-02"),
      {
        id: 70, title: "Closed point", subtitle: null, choiceIds: [],
        tests: [{ testCode: "TYMC", technique: null, blocked: { code: "Monitoring.NoCleaningHplcMethod", message: "No method." } }],
        blocked: { code: "Monitoring.NoCleaningHplcMethod", message: "No method." }
      }
    ]);
    await openWater(user);
    await choose(user, "Department, sample 1", "Purified Water Loop");
    const dialog = await pick(user, 1, "WP-02");

    expect((within(dialog).getByRole("button", { name: /Closed point/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(dialog).getByText(/This part must wait:/)).toBeTruthy();
    expect(await within(dialog).findByText(/Nothing chosen fulfils: WP-01/)).toBeTruthy();
  }, 40000);

  it("removes from a restored draft the points no longer offered, and names them", async () => {
    const user = userEvent.setup();
    await openWater(user);
    await choose(user, "Department, sample 1", "Purified Water Loop");
    await user.click(useButton(await pick(user, 1, "WP-01", "WP-02")));
    await waitFor(async () => expect(JSON.stringify(await rawStoredDrafts())).toContain("WP-02"), { timeout: 5000 });
    cleanup();

    vi.mocked(ReceiveService.getPreparationChoices).mockResolvedValue([point(61, "WP-01")]);
    renderPage("/receiving/new?from=micro");
    await user.click(await screen.findByRole("button", { name: "Water" }));
    await user.click(await screen.findByRole("button", { name: /Restore entry/i }));

    expect(await screen.findByText("No longer offered and removed: WP-02")).toBeTruthy();
    expect(screen.getByText(/Water points: 1 of 1 chosen/)).toBeTruthy();
  }, 40000);
});

describe("New samples - locations on the other screens", () => {
  it("says where the points are chosen", async () => {
    const user = userEvent.setup();
    await openWater(user);

    expect(screen.getByText(
      "Choose the water points of each sample below, or tick \"Choose later\" and use \"Prepare\" in the list."
    )).toBeTruthy();
    expect(screen.queryByText(/configured in the Preparation step/)).toBeNull();
  }, 40000);

  it("chooses machine parts in a chemistry laboratory and says which technique is not ticked", async () => {
    const user = userEvent.setup();
    const chemistry = [{ sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical Laboratory", physchemAreas: ["fp", "rmpm"] }];
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue(chemistry as never);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue(chemistry as never);
    vi.mocked(masterDataOptions.getMachines).mockResolvedValue([{ id: 50, name: "Blender 01" }] as never);
    vi.mocked(masterDataOptions.getItems).mockResolvedValue([{ id: 10, name: "Paracetamol 500mg" }] as never);
    vi.mocked(ReceiveService.getReceiptPlan).mockResolvedValue({ sampleId: 0, category: "AfterCleaning", sections: [] });
    vi.mocked(ReceiveService.getPreparationChoices).mockResolvedValue([{
      id: 80, title: "Blade", subtitle: "Product contact", choiceIds: [81], blocked: null,
      tests: [
        { testCode: "ASSAY", technique: "UV", blocked: null },
        { testCode: "RESIDUE", technique: "HPLC", blocked: { code: "Monitoring.PartTestTechniqueNotChosen", message: "Server words." } }
      ]
    }]);
    renderPage("/receiving/new?from=fp");
    await user.click(await screen.findByRole("button", { name: "After Cleaning" }));
    await waitFor(() => expect((save() as HTMLButtonElement).disabled).toBe(false));
    await choose(user, "Cause of testing, all samples", "Routine");
    await user.type(screen.getByRole("combobox", { name: "Sampled by, all samples" }), "Alice");
    await user.tab();
    await choose(user, "Previous Product, sample 1", "Paracetamol 500mg");
    await user.click(within(screen.getByRole("group", { name: "Techniques, sample 1" })).getByRole("checkbox", { name: "UV" }));
    await user.type(field("Previous batch number"), "PB-1");
    await choose(user, "Machine, sample 1", "Blender 01");

    await user.click(screen.getByRole("button", { name: "Choose machine parts, sample 1" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Ticked at receipt:")).toBeTruthy();
    expect(await within(dialog).findByText("\"HPLC\" is not ticked for this sample.")).toBeTruthy();
    expect(within(dialog).queryByText("Server words.")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: /Blade/ }));
    await user.click(within(dialog).getByRole("button", { name: "Use 1 part" }));
    await user.click(save());

    await waitFor(() => expect(ReceiveService.receiveBatch).toHaveBeenCalled());
    expect(vi.mocked(ReceiveService.receiveBatch).mock.calls[0][0].afterCleaning?.[0].preparation)
      .toEqual({ machinePartConfigurationIds: [81], monitoringOccurrenceIds: [] });
  }, 60000);

  it("shows the storage hours with their unit in the phone check window", async () => {
    // A narrow screen: every max-width query matches.
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("max-width"), media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false
    }));
    try {
      const user = userEvent.setup();
      renderPage("/receiving/new?from=micro");
      const check = () => screen.getByRole("button", { name: "Check and save" }) as HTMLButtonElement;
      await waitFor(() => expect(check().disabled).toBe(false));
      await choose(user, await screen.findByRole("combobox", { name: /Sample type/ }), "Water");
      await waitFor(() => expect(check().disabled).toBe(false));
      await choose(user, "Cause of testing, all samples", "Routine");
      await user.type(screen.getByRole("combobox", { name: "Sampled by, all samples" }), "Alice");
      await user.tab();
      await choose(user, "Department, sample 1", "Purified Water Loop");
      await user.click(useButton(await pick(user, 1, "WP-02")));
      await choose(user, "Storage condition, sample 1", "Refrigerator");
      await user.type(field("Storage (hours)"), "4");
      await user.click(check());

      const window = await screen.findByRole("dialog", { name: "Check and save 1 sample" });
      expect(window.textContent).toContain("Refrigerator, 4 hours");
      expect(window.textContent).toContain("WP-02");
      expect(ReceiveService.receiveBatch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  }, 60000);
});
