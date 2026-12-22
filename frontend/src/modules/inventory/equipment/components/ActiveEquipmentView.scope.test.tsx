import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import { EquipmentInventoryService, type ActiveEquipmentDto, type EquipmentActivityDto, type WhereIsItResultDto } from "../services/EquipmentInventoryService";
import { ActiveEquipmentView } from "./ActiveEquipmentView";

vi.mock("../services/EquipmentInventoryService", () => ({
  EquipmentInventoryService: {
    getActiveEquipment: vi.fn(),
    getActiveActivities: vi.fn(),
    getHistory: vi.fn(),
    whereIsIt: vi.fn()
  }
}));

const EQ_MICRO: ActiveEquipmentDto = {
  id: 1,
  instrumentType: "Incubator",
  manufacturerName: "Memmert",
  code: "INC-1",
  location: "Room 1",
  status: "InService",
  calibrationDueDate: "2027-01-01T00:00:00Z",
  setPointTemperature: 35,
  activeItemCount: 1,
  primaryActivityCategory: "Incubation",
  sectionId: 1
};
const EQ_FP: ActiveEquipmentDto = {
  id: 2,
  instrumentType: "HPLC",
  manufacturerName: "Agilent",
  code: "HPLC-2",
  location: "Room 2",
  status: "InService",
  calibrationDueDate: "2027-01-01T00:00:00Z",
  setPointTemperature: null,
  activeItemCount: 0,
  primaryActivityCategory: "Analysis",
  sectionId: 2
};

const makeActivity = (activityId: number, itemName: string): EquipmentActivityDto => ({
  activityId,
  itemName,
  itemCode: `IC-${activityId}`,
  activityType: "Incubation",
  mediaDescription: "TSB",
  entityId: activityId,
  entityType: "Sample",
  startedOn: "2026-10-01T10:00:00Z",
  startedBy: "Alice",
  expectedCompletion: null,
  completedOn: null,
  isActive: true,
  completedBy: null
});

const WHERE_RESULT: WhereIsItResultDto = {
  searchTerm: "SMP-100",
  currentEquipmentCode: "INC-1",
  currentEquipmentName: "Incubator",
  currentActivity: makeActivity(99, "Found Sample"),
  history: []
};

function renderView(labSectionId: number | null) {
  return render(
    <PinnedLightTheme>
      <MemoryRouter>
        <ActiveEquipmentView onOpenDetails={vi.fn()} labSectionId={labSectionId} />
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(EquipmentInventoryService.getActiveEquipment).mockResolvedValue([EQ_MICRO, EQ_FP]);
  vi.mocked(EquipmentInventoryService.getActiveActivities).mockResolvedValue([]);
  vi.mocked(EquipmentInventoryService.getHistory).mockResolvedValue([]);
  vi.mocked(EquipmentInventoryService.whereIsIt).mockResolvedValue(WHERE_RESULT);
});

afterEach(() => {
  cleanup();
});

describe("ActiveEquipmentView scope safety (items 10, 16, 21)", () => {
  it("discards late manual history search answers", async () => {
    const user = userEvent.setup();
    let resolveOld!: (v: EquipmentActivityDto[]) => void;
    let resolveNew!: (v: EquipmentActivityDto[]) => void;

    vi.mocked(EquipmentInventoryService.getHistory)
      .mockResolvedValueOnce([]) // initial auto load
      .mockImplementationOnce(() => new Promise((r) => { resolveOld = r; }))
      .mockImplementationOnce(() => new Promise((r) => { resolveNew = r; }));

    renderView(1);
    expect(await screen.findByRole("heading", { name: /INC-1:\s*Incubator/i })).toBeTruthy();

    const searchBtn = await screen.findByRole("button", { name: /^search$/i });
    const itemCodeInput = screen.getByLabelText(/item code/i);

    await user.type(itemCodeInput, "OLD");
    await user.click(searchBtn);
    await waitFor(() => expect(EquipmentInventoryService.getHistory).toHaveBeenCalledTimes(2));

    await user.clear(itemCodeInput);
    await user.type(itemCodeInput, "NEW");
    await user.click(screen.getByRole("button", { name: /searching|search/i }));
    await waitFor(() => expect(EquipmentInventoryService.getHistory).toHaveBeenCalledTimes(3));

    resolveNew([makeActivity(2, "Fresh History Row")]);
    expect(await screen.findByText("Fresh History Row")).toBeTruthy();

    resolveOld([makeActivity(1, "Stale History Row")]);
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText("Stale History Row")).toBeNull();
    expect(screen.getByText("Fresh History Row")).toBeTruthy();
  });

  it("clears 'Where is it?' results when laboratory scope changes", async () => {
    const user = userEvent.setup();
    const { rerender } = renderView(1);
    expect(await screen.findByRole("heading", { name: /INC-1:\s*Incubator/i })).toBeTruthy();

    const whereInput = screen.getByPlaceholderText(/sample|lot|batch|code/i);
    await user.type(whereInput, "SMP-100");
    await user.click(screen.getByRole("button", { name: /where is it|find/i }));
    expect(await screen.findByText(/Found Sample/i)).toBeTruthy();

    rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <ActiveEquipmentView onOpenDetails={vi.fn()} labSectionId={2} />
        </MemoryRouter>
      </PinnedLightTheme>
    );

    await waitFor(() => expect(screen.queryByText(/Found Sample/i)).toBeNull());
  });

  it("ends loading flags when the selected instrument becomes null (item 16)", async () => {
    let resolveActs!: (v: EquipmentActivityDto[]) => void;
    let resolveHist!: (v: EquipmentActivityDto[]) => void;
    vi.mocked(EquipmentInventoryService.getActiveActivities).mockReturnValueOnce(new Promise((r) => { resolveActs = r; }));
    vi.mocked(EquipmentInventoryService.getHistory).mockReturnValueOnce(new Promise((r) => { resolveHist = r; }));

    const { rerender } = renderView(1);
    expect(await screen.findByRole("heading", { name: /INC-1:\s*Incubator/i })).toBeTruthy();

    // Switch to a lab with zero active equipment -> selectedEqId becomes null
    rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <ActiveEquipmentView onOpenDetails={vi.fn()} labSectionId={99} />
        </MemoryRouter>
      </PinnedLightTheme>
    );

    await waitFor(() => expect(screen.getByText(/Select an active equipment record/i)).toBeTruthy());

    // Now switch back to lab 2 (which has HPLC-2) — Search button must NOT stay stuck on "Searching..."
    vi.mocked(EquipmentInventoryService.getActiveActivities).mockResolvedValueOnce([]);
    vi.mocked(EquipmentInventoryService.getHistory).mockResolvedValueOnce([]);
    rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <ActiveEquipmentView onOpenDetails={vi.fn()} labSectionId={2} />
        </MemoryRouter>
      </PinnedLightTheme>
    );

    expect(await screen.findByRole("heading", { name: /HPLC-2:\s*HPLC/i })).toBeTruthy();
    const searchBtn = await screen.findByRole("button", { name: /^search$/i });
    expect(searchBtn.hasAttribute("disabled")).toBe(false);

    // Cleanup pending promises
    resolveActs([]);
    resolveHist([]);
  });
});
