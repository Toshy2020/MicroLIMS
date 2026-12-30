import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import {
  emAnalyticsService,
  type EmAreaDto,
  type EmAreaState,
  type EmDrawingDto,
  type EmFloraReport,
  type EmGradeDto,
  type EmGradeMappingStatus,
  type EmRoomPanel,
  type EmTargetsDto
} from "../../services/emAnalyticsService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { EmAnalyticsPage } from "./EmAnalyticsPage";
import { FloorPlanPage } from "./FloorPlanPage";

vi.mock("../../services/emAnalyticsService", () => ({
  emAnalyticsService: {
    listGrades: vi.fn(),
    createGrade: vi.fn(),
    updateGrade: vi.fn(),
    deleteGrade: vi.fn(),
    getGradeMapping: vi.fn(),
    mapGrades: vi.fn(),
    getTargets: vi.fn(),
    listAreas: vi.fn(),
    createArea: vi.fn(),
    listDrawings: vi.fn(),
    readDrawing: vi.fn(),
    uploadDrawing: vi.fn(),
    createMarker: vi.fn(),
    updateMarker: vi.fn(),
    confirmMarkers: vi.fn(),
    getAreaState: vi.fn(),
    getRoomPanel: vi.fn(),
    getTrends: vi.fn(),
    exportTrends: vi.fn(),
    getFlora: vi.fn(),
    exportFlora: vi.fn(),
    listSeasons: vi.fn(),
    createSeason: vi.fn(),
    updateSeason: vi.fn(),
    deleteSeason: vi.fn(),
    listRules: vi.fn(),
    listRuleVersions: vi.fn(),
    createRule: vi.fn(),
    editRule: vi.fn(),
    retireRule: vi.fn()
  }
}));

const gradesFixture: EmGradeDto[] = [
  { id: 1, name: "Grade A", order: 1, isActive: true, version: 10 },
  { id: 2, name: "Grade B", order: 2, isActive: true, version: 11 }
];

const targetsFixture: EmTargetsDto = {
  rooms: [
    { id: 101, name: "Filling Suite", gradeId: 1, gradeName: "Grade A", sectionIds: [1] },
    { id: 102, name: "Airlock 2", gradeId: 2, gradeName: "Grade B", sectionIds: [1] },
    { id: 103, name: "Unplaced Prep Room", gradeId: 2, gradeName: "Grade B", sectionIds: [1] }
  ],
  waterPoints: [],
  sections: [{ id: 1, name: "Microbiology", code: "MICRO" }]
};

const areaFixture: EmAreaDto = {
  id: 5,
  name: "Sterile Block",
  sectionId: 1,
  confirmMarkers: true,
  version: 3
};

const drawingsFixture: EmDrawingDto[] = [
  {
    versionNo: 2,
    contentType: "image/png",
    width: 1200,
    height: 800,
    sha256: "ABC",
    uploadedByUserId: 12,
    uploadedAtUtc: "2026-12-01T10:00:00Z"
  }
];

const areaStateFixture: EmAreaState = {
  area: areaFixture,
  markers: [
    {
      marker: { id: 201, roomId: 101, waterSamplingPointId: null, x: 0.25, y: 0.4, version: 7 },
      state: "NeedsReview",
      counts: [{ status: "RequiresReview", count: 2 }],
      lastSampledAt: "2026-12-05T08:00:00Z"
    },
    {
      marker: { id: 202, roomId: 102, waterSamplingPointId: null, x: 0.6, y: 0.5, version: 8 },
      state: "AdverseTrend",
      counts: [{ status: "AlertLimitExceeded", count: 3 }],
      lastSampledAt: "2026-12-06T09:30:00Z"
    }
  ]
};

const roomPanelFixture: EmRoomPanel = {
  roomId: 101,
  name: "Filling Suite",
  gradeId: 1,
  latestResults: [
    {
      id: 901,
      testCode: "EM-AIR",
      sampledAt: "2026-12-05T08:00:00Z",
      status: "RequiresReview",
      reportedResult: "2 CFU",
      state: "NeedsReview"
    }
  ],
  openExcursions: [{ id: 55, number: "EXC-2026-0055" }],
  deviations: [77]
};

const roomFloraFixture: EmFloraReport = {
  note: "Only identified plates appear.",
  groups: [
    {
      level: "Organism",
      name: "Staphylococcus epidermidis",
      count: 2,
      links: [{ isolateId: 301, sampleId: 401 }]
    }
  ]
};

function renderWithAuth(ui: React.ReactNode, permissions: string[], path = "/em-analytics") {
  localStorage.setItem("microlims_user_id", "12");
  localStorage.setItem("microlims_full_name", "Sam Section");
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="*" element={ui} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

describe("FloorPlanPage & EmAnalyticsPage", () => {
  let createObjectUrlSpy: ReturnType<typeof vi.spyOn>;
  let revokeObjectUrlSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    createObjectUrlSpy = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:floor-plan-1");
    revokeObjectUrlSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    vi.mocked(emAnalyticsService.listAreas).mockResolvedValue([areaFixture]);
    vi.mocked(emAnalyticsService.getTargets).mockResolvedValue(targetsFixture);
    vi.mocked(emAnalyticsService.listGrades).mockResolvedValue(gradesFixture);
    vi.mocked(emAnalyticsService.listDrawings).mockResolvedValue(drawingsFixture);
    vi.mocked(emAnalyticsService.readDrawing).mockResolvedValue(new Blob(["png"], { type: "image/png" }));
    vi.mocked(emAnalyticsService.getAreaState).mockResolvedValue(areaStateFixture);
    vi.mocked(emAnalyticsService.getRoomPanel).mockResolvedValue(roomPanelFixture);
    vi.mocked(emAnalyticsService.getFlora).mockResolvedValue(roomFloraFixture);
    vi.mocked(emAnalyticsService.confirmMarkers).mockResolvedValue(undefined);
    vi.mocked(emAnalyticsService.uploadDrawing).mockResolvedValue(drawingsFixture[0]);
    vi.mocked(emAnalyticsService.createMarker).mockImplementation(async (_areaId, input) => ({
      id: 299,
      roomId: input.roomId,
      waterSamplingPointId: input.waterSamplingPointId,
      x: input.x,
      y: input.y,
      version: 1
    }));
    vi.mocked(emAnalyticsService.updateMarker).mockImplementation(async (_areaId, id, input) => ({
      id,
      roomId: input.roomId,
      waterSamplingPointId: input.waterSamplingPointId,
      x: input.x,
      y: input.y,
      version: (input.version ?? 0) + 1
    }));
    const mapping: EmGradeMappingStatus = {
      isComplete: false,
      unmappedTexts: ["Class 100"],
      mappings: []
    };
    vi.mocked(emAnalyticsService.getGradeMapping).mockResolvedValue(mapping);
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("hides configure-only tabs for viewers and shows incomplete-mapping banner that opens Grades mapping for configurators", async () => {
    const user = userEvent.setup();
    const { unmount } = renderWithAuth(<EmAnalyticsPage />, [PERMISSIONS.EM_ANALYTICS_VIEW]);

    expect(await screen.findByRole("tab", { name: "Floor Plans" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Trends" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Flora" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Rules & Seasons" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Grades" })).toBeNull();
    unmount();

    renderWithAuth(<EmAnalyticsPage />, [PERMISSIONS.EM_ANALYTICS_VIEW, PERMISSIONS.EM_ANALYTICS_CONFIGURE]);
    const bannerBtn = await screen.findByRole("button", { name: "Map existing grades" });
    await user.click(bannerBtn);

    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(screen.getByText("Map Existing Room Grades")).toBeTruthy();
  });

  it("renders markers with icon and text label, lists unplaced rooms, opens RoomPanel via keyboard, and revokes drawing blob URL", async () => {
    const user = userEvent.setup();
    const { unmount } = renderWithAuth(<FloorPlanPage />, [PERMISSIONS.EM_ANALYTICS_VIEW]);

    const marker1 = await screen.findByTestId("em-marker-201");
    expect(within(marker1).getByTestId("em-state-icon-needsReview")).toBeTruthy();
    expect(within(marker1).getByText("Needs review")).toBeTruthy();

    const marker2 = screen.getByTestId("em-marker-202");
    expect(within(marker2).getByTestId("em-state-icon-adverseTrend")).toBeTruthy();
    expect(within(marker2).getByText("Adverse trend")).toBeTruthy();

    // Unplaced room appears under "Not placed"
    const notPlacedList = screen.getByRole("list", { name: "Not placed" });
    expect(within(notPlacedList).getByText("Unplaced Prep Room")).toBeTruthy();
    expect(within(notPlacedList).queryByText("Filling Suite")).toBeNull();

    await waitFor(() => expect(createObjectUrlSpy).toHaveBeenCalledTimes(1));

    // Keyboard focus + Enter opens RoomPanel with NeedsReview, excursion link, deviation link, and flora
    marker1.focus();
    await user.keyboard("{Enter}");

    const drawer = await screen.findByRole("presentation");
    expect(await within(drawer).findByText("EM-AIR")).toBeTruthy();
    expect(within(drawer).getByText("Needs review")).toBeTruthy();
    expect(within(drawer).getByTestId("em-state-icon-needsReview")).toBeTruthy();
    expect(within(drawer).getByRole("link", { name: "EXC-2026-0055" }).getAttribute("href")).toBe("/oos-tracking/55");
    expect(within(drawer).getByRole("link", { name: "Deviation #77" }).getAttribute("href")).toBe("/monitoring-plan");
    expect(within(drawer).getByText(/Staphylococcus epidermidis/)).toBeTruthy();

    unmount();
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith("blob:floor-plan-1");
  });

  it("moves markers by 1% on Arrow and 5% on Shift+Arrow in edit mode and confirms markers", async () => {
    const user = userEvent.setup();
    renderWithAuth(<FloorPlanPage />, [PERMISSIONS.EM_ANALYTICS_VIEW, PERMISSIONS.EM_ANALYTICS_CONFIGURE]);

    await screen.findByTestId("em-marker-201");

    // Confirm markers banner action
    await user.click(screen.getByRole("button", { name: "Confirm marker positions" }));
    expect(emAnalyticsService.confirmMarkers).toHaveBeenCalledWith(5, 2);

    // Enable edit mode
    await user.click(screen.getByRole("switch", { name: "Edit mode" }));

    const marker1 = screen.getByTestId("em-marker-201");
    marker1.focus();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => {
      expect(emAnalyticsService.updateMarker).toHaveBeenLastCalledWith(5, 201, {
        roomId: 101,
        waterSamplingPointId: null,
        x: 0.26,
        y: 0.4,
        version: 7
      });
    });

    await user.keyboard("{Shift>}{ArrowUp}{/Shift}");
    await waitFor(() => {
      expect(emAnalyticsService.updateMarker).toHaveBeenLastCalledWith(5, 201, {
        roomId: 101,
        waterSamplingPointId: null,
        x: 0.26,
        y: 0.35,
        version: 8
      });
    });
  });

  it("renders matching marker state and counts in FloorPlanListView and opens RoomPanel on room selection", async () => {
    const user = userEvent.setup();
    renderWithAuth(<FloorPlanPage />, [PERMISSIONS.EM_ANALYTICS_VIEW]);

    await screen.findByTestId("em-marker-201");
    await user.click(screen.getByRole("button", { name: "List" }));

    const table = await screen.findByRole("table", { name: "Floor plan markers" });
    expect(within(table).getByText("Needs review")).toBeTruthy();
    expect(within(table).getByText("Adverse trend")).toBeTruthy();
    expect(within(table).getByText("RequiresReview: 2")).toBeTruthy();
    expect(within(table).getByText("Alert Limit Exceeded: 3")).toBeTruthy();

    await user.click(within(table).getByRole("button", { name: "Filling Suite" }));
    expect(await screen.findByRole("link", { name: "EXC-2026-0055" })).toBeTruthy();
  });

  it("drags marker in edit mode with normalized coordinates without opening Edit Marker dialog, while click without drag opens it", async () => {
    const user = userEvent.setup();
    renderWithAuth(<FloorPlanPage />, [PERMISSIONS.EM_ANALYTICS_VIEW, PERMISSIONS.EM_ANALYTICS_CONFIGURE]);

    const marker1 = await screen.findByTestId("em-marker-201");
    const canvas = screen.getByTestId("floor-plan-canvas");
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
      left: 100,
      top: 50,
      width: 400,
      height: 200,
      right: 500,
      bottom: 250,
      x: 100,
      y: 50,
      toJSON: () => ({})
    });

    await user.click(screen.getByRole("switch", { name: "Edit mode" }));

    // Drag >= 4px moves marker and suppresses the trailing click so Edit Marker dialog does not open
    await user.pointer([
      { keys: "[MouseLeft>]", target: marker1, coords: { x: 200, y: 130 } },
      { coords: { x: 300, y: 150 } },
      { keys: "[/MouseLeft]", target: marker1, coords: { x: 300, y: 150 } }
    ]);

    await waitFor(() => {
      expect(emAnalyticsService.updateMarker).toHaveBeenCalledWith(5, 201, {
        roomId: 101,
        waterSamplingPointId: null,
        x: 0.5,
        y: 0.5,
        version: 7
      });
    });
    expect(screen.queryByRole("dialog")).toBeNull();

    // Small < 4px click in edit mode opens Edit Marker dialog without calling updateMarker again
    const callsBeforeClick = vi.mocked(emAnalyticsService.updateMarker).mock.calls.length;
    await user.pointer([
      { keys: "[MouseLeft>]", target: marker1, coords: { x: 200, y: 130 } },
      { coords: { x: 201, y: 131 } },
      { keys: "[/MouseLeft]", target: marker1, coords: { x: 201, y: 131 } }
    ]);

    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(screen.getByText("Edit marker")).toBeTruthy();
    expect(vi.mocked(emAnalyticsService.updateMarker).mock.calls.length).toBe(callsBeforeClick);
  });

  it("refuses drawing uploads over 20 MB client-side and uploads valid drawings", async () => {
    const user = userEvent.setup();
    renderWithAuth(<FloorPlanPage />, [PERMISSIONS.EM_ANALYTICS_VIEW, PERMISSIONS.EM_ANALYTICS_CONFIGURE]);

    await screen.findByTestId("em-marker-201");
    await user.click(screen.getByRole("switch", { name: "Edit mode" }));

    const fileInput = screen.getByLabelText("Upload drawing") as HTMLInputElement;
    const oversized = new File(["x"], "too-big.png", { type: "image/png" });
    Object.defineProperty(oversized, "size", { value: 20 * 1024 * 1024 + 1 });
    await user.upload(fileInput, oversized);

    expect(await screen.findByText("The drawing must be no larger than 20 MB.")).toBeTruthy();
    expect(emAnalyticsService.uploadDrawing).not.toHaveBeenCalled();

    const listCallsBefore = vi.mocked(emAnalyticsService.listDrawings).mock.calls.length;
    const validFile = new File(["pngbytes"], "floor.png", { type: "image/png" });
    await user.upload(fileInput, validFile);

    await waitFor(() => {
      expect(emAnalyticsService.uploadDrawing).toHaveBeenCalledWith(5, validFile);
      expect(vi.mocked(emAnalyticsService.listDrawings).mock.calls.length).toBeGreaterThan(listCallsBefore);
    });
  });

  it("places an unplaced room and creates a marker via createMarker", async () => {
    const user = userEvent.setup();
    renderWithAuth(<FloorPlanPage />, [PERMISSIONS.EM_ANALYTICS_VIEW, PERMISSIONS.EM_ANALYTICS_CONFIGURE]);

    await screen.findByTestId("em-marker-201");
    await user.click(screen.getByRole("switch", { name: "Edit mode" }));

    const notPlacedList = screen.getByRole("list", { name: "Not placed" });
    await user.click(within(notPlacedList).getByRole("button", { name: "Place" }));

    const dialog = await screen.findByRole("dialog");
    const xInput = within(dialog).getByLabelText(/X \(0–1\)/i);
    const yInput = within(dialog).getByLabelText(/Y \(0–1\)/i);
    await user.clear(xInput);
    await user.type(xInput, "0.35");
    await user.clear(yInput);
    await user.type(yInput, "0.75");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(emAnalyticsService.createMarker).toHaveBeenCalledWith(5, {
        roomId: 103,
        waterSamplingPointId: null,
        x: 0.35,
        y: 0.75,
        version: null
      });
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("surfaces load failure with retry recovery and clears stale date-range error when dates become valid", async () => {
    const user = userEvent.setup();
    vi.mocked(emAnalyticsService.listAreas).mockRejectedValueOnce(new Error("Network down"));
    renderWithAuth(<FloorPlanPage />, [PERMISSIONS.EM_ANALYTICS_VIEW]);

    expect(await screen.findByText("Could not load floor plan data.")).toBeTruthy();

    vi.mocked(emAnalyticsService.listAreas).mockResolvedValue([areaFixture]);
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByTestId("em-marker-201")).toBeTruthy();

    // Trigger invalid date range error from getAreaState, then recover with valid date
    vi.mocked(emAnalyticsService.getAreaState).mockImplementation(async (_areaId, fromDate, toDate) => {
      if (fromDate > toDate) {
        throw {
          isAxiosError: true,
          response: { data: { message: "From date must be on or before To date." } }
        };
      }
      return areaStateFixture;
    });
    const fromInput = screen.getByLabelText("From");
    await user.clear(fromInput);
    await user.type(fromInput, "2999-12-30"); // after every possible "today" (To date)
    expect(await screen.findByText("From date must be on or before To date.")).toBeTruthy();

    await user.clear(fromInput);
    await user.type(fromInput, "2026-12-01");
    await waitFor(() => {
      expect(screen.queryByText("From date must be on or before To date.")).toBeNull();
    });
  });

  it("shows a warning alert in RoomPanel when identified flora fails to load", async () => {
    const user = userEvent.setup();
    vi.mocked(emAnalyticsService.getFlora).mockRejectedValueOnce({
      isAxiosError: true,
      response: { data: { message: "Flora query timed out." } }
    });
    renderWithAuth(<FloorPlanPage />, [PERMISSIONS.EM_ANALYTICS_VIEW]);

    const marker1 = await screen.findByTestId("em-marker-201");
    marker1.focus();
    await user.keyboard("{Enter}");

    const drawer = await screen.findByRole("presentation");
    expect(await within(drawer).findByText("Flora query timed out.")).toBeTruthy();
    expect(within(drawer).queryByText("No identified isolates in the selected period.")).toBeNull();
  });
});
