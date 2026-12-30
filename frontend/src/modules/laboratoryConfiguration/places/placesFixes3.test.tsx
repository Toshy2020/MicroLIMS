import { act, cleanup, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TestCodePickerMulti } from "../../../components/TestCodePickerMulti";
import { AuthProvider } from "../../../contexts/AuthContext";
import { LiveProvider } from "../../../contexts/LiveContext";
import { createFakeLiveConnection } from "../../../contexts/testing/fakeLiveConnection";
import type { TestDefinitionOption } from "../../../hooks/useTestDefinitions";
import { ManualEntryDialog } from "../../monitoringPlan/components/ManualEntryDialog";
import { PERMISSIONS } from "../../../routes/routes";
import { apiClient } from "../../../services/apiClient";
import { signInForTest } from "../../../services/drafts/draftTestUtils";
import { laboratorySectionService } from "../../../services/laboratorySectionService";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { AfterCleaningConfigPage } from "../afterCleaning/AfterCleaningConfigPage";
import { AcCountTestPanel, AcMachinePanel, AcPartPanel, AcPathogenPanel } from "../afterCleaning/components/AcPanels";
import { PathogenPicker } from "../afterCleaning/components/PathogenPicker";
import { AfterCleaningConfigService } from "../afterCleaning/services/AfterCleaningConfigService";
import { EMConfigPage } from "../environmentalMonitoring/EMConfigPage";
import { EmDepartmentPanel, EmRoomPanel, EmTestConfigPanel } from "../environmentalMonitoring/components/EmPanels";
import { EMConfigService } from "../environmentalMonitoring/services/EMConfigService";
import { WaterConfigPage } from "../water/WaterConfigPage";
import { WaterDepartmentPanel } from "../water/components/WaterDepartmentPanel";
import { WaterLocationPanel } from "../water/components/WaterLocationPanel";
import { WaterConfigService } from "../water/services/WaterConfigService";
import type { SamplingConfig, SamplingPoint, WaterDept } from "../water/waterConfigTypes";
import { usePlacesLoader } from "./placesConcurrency";

vi.mock("../water/services/WaterConfigService", () => ({
  WaterConfigService: {
    getWaterDepartments: vi.fn(),
    getSamplingPoints: vi.fn(),
    getSamplingConfigurations: vi.fn(),
    createWaterDepartment: vi.fn(),
    updateWaterDepartment: vi.fn(),
    deleteWaterDepartment: vi.fn(),
    updateSamplingPoint: vi.fn(),
    createSamplingConfiguration: vi.fn(),
    updateSamplingConfiguration: vi.fn(),
    setPointLabFrequency: vi.fn(),
    deletePointLabFrequency: vi.fn(),
    createSamplingPointsBatch: vi.fn()
  }
}));
vi.mock("../environmentalMonitoring/services/EMConfigService", () => ({
  EMConfigService: {
    getDepartments: vi.fn(),
    getRooms: vi.fn(),
    getEmGradeOptions: vi.fn(),
    getRoomTestConfigurations: vi.fn(),
    createDepartment: vi.fn(),
    updateDepartment: vi.fn(),
    deleteDepartment: vi.fn(),
    updateRoom: vi.fn(),
    deleteRoom: vi.fn(),
    createRoomTestConfiguration: vi.fn(),
    updateRoomTestConfiguration: vi.fn(),
    deleteRoomTestConfiguration: vi.fn(),
    createRoomsBatch: vi.fn(),
    createRoomTestConfigurationsBatch: vi.fn()
  }
}));
vi.mock("../afterCleaning/services/AfterCleaningConfigService", () => ({
  AfterCleaningConfigService: {
    getMachines: vi.fn(),
    getPartConfigurations: vi.fn(),
    createMachine: vi.fn(),
    updateMachine: vi.fn(),
    deleteMachine: vi.fn(),
    updateMachinePart: vi.fn(),
    deleteMachinePart: vi.fn(),
    createPartConfiguration: vi.fn(),
    updatePartConfiguration: vi.fn(),
    deletePartConfiguration: vi.fn()
  }
}));
vi.mock("../../../services/masterDataOptions", () => ({
  masterDataOptions: {
    getTestDefinitions: vi.fn(),
    getEditableTestCodes: vi.fn()
  }
}));
vi.mock("../../../services/apiClient", () => ({
  apiClient: { get: vi.fn(), post: vi.fn() }
}));
vi.mock("../../../services/laboratorySectionService", () => ({
  laboratorySectionService: { getSections: vi.fn() }
}));

const TEST_DEFS: TestDefinitionOption[] = [
  { id: 1, code: "TAMC", displayName: "TAMC Count", isActive: true, workflowType: "CountTest", section: { id: 1, name: "Microbiology", code: "MICRO" } },
  { id: 2, code: "HPLC-1", displayName: "HPLC Assay", isActive: true, workflowType: "Measurement", cleaningTechnique: "UV", section: { id: 2, name: "Physicochemical", code: "FP" } },
  { id: 3, code: "HPLC-2", displayName: "HPLC Residual", isActive: true, workflowType: "Measurement", cleaningTechnique: "UV", section: { id: 2, name: "Physicochemical", code: "FP" } },
  { id: 4, code: "UV-1", displayName: "UV Scan", isActive: true, workflowType: "UvSpectrophotometry", cleaningTechnique: "UV", section: { id: 2, name: "Physicochemical", code: "FP" } },
  { id: 5, code: "PATH-A", displayName: "Pathogen A", isActive: true, workflowType: "Observation", section: { id: 1, name: "Microbiology", code: "MICRO" } }
];

const KEY_LIKE = /^[a-z]+(\.[a-zA-Z]+)+$/;

function findKeyLikeText(root: ParentNode): string[] {
  const hits: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const parent = node.parentElement;
    if (!parent) continue;
    const tag = parent.tagName.toLowerCase();
    if (tag === "script" || tag === "style") continue;
    const txt = (node.nodeValue ?? "").trim();
    if (KEY_LIKE.test(txt)) hits.push(txt);
  }
  return hits;
}

function setPhoneViewport(isPhone: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: isPhone && query.includes("max-width"),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn()
  }));
}

function mount(ui: React.ReactElement, path = "/") {
  localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.MASTER_DATA_MANAGE, PERMISSIONS.AUDIT_VIEW]));
  const router = createMemoryRouter([{ path: path.split("?")[0], element: ui }], { initialEntries: [path] });
  const connection = createFakeLiveConnection();
  return {
    router,
    connection,
    ...render(
      <PinnedLightTheme>
        <AuthProvider>
          <LiveProvider connection={connection}>
            <RouterProvider router={router} />
          </LiveProvider>
        </AuthProvider>
      </PinnedLightTheme>
    )
  };
}

beforeEach(() => {
  localStorage.clear();
  signInForTest(7);
  localStorage.setItem("microlims_token", "h.e30=.s");
  localStorage.setItem("microlims_user_id", "7");
  setPhoneViewport(false);
  vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue(TEST_DEFS);
  vi.mocked(masterDataOptions.getEditableTestCodes).mockResolvedValue(["TAMC", "HPLC-1", "HPLC-2", "UV-1", "PATH-A"]);
  vi.mocked(EMConfigService.getEmGradeOptions).mockResolvedValue({
    isMappingComplete: true,
    grades: [{ id: 1, name: "Grade A", order: 1 }]
  });
  vi.mocked(apiClient.get).mockResolvedValue({ data: { data: [] } });
  vi.mocked(laboratorySectionService.getSections).mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

describe("Batch 4 third corrections (Points 2, 3, 4, 5, 6, 8, 9, 10, 11, 12)", () => {
  it("Point 2: WaterLocationPanel compares unknown test with limitType == null as count group; Save sends nothing for untouched limits", async () => {
    const user = userEvent.setup();
    const dept: WaterDept = { id: 1, version: 1, name: "Purified", samplingPoints: [] };
    const point: SamplingPoint = { id: 10, version: 1, code: "PW-01", location: "Loop A", testingFrequency: "Weekly", assignedTestCodes: ["TAMC"], waterDepartmentId: 1 };
    const cfg: SamplingConfig = { id: 101, version: 1, waterSamplingPointId: 10, testCode: "TAMC", alertLimit: "10", actionLimit: "20", specLimit: "30", unit: "CFU/mL", limitType: null };

    vi.mocked(WaterConfigService.getSamplingPoints).mockResolvedValue([{ ...point, version: 2 }]);
    vi.mocked(WaterConfigService.getSamplingConfigurations).mockResolvedValue([{ ...cfg, version: 2 }]);
    vi.mocked(WaterConfigService.updateSamplingPoint).mockResolvedValue({ ...point, version: 3 });

    const failedDefs = { options: [], error: true, loading: false, reload: vi.fn() };
    const okDefs = { options: TEST_DEFS, error: false, loading: false, reload: vi.fn() };

    function Host() {
      return (
        <WaterLocationPanel
          open point={point} defaultDepartmentId={1} departments={[dept]} configs={[cfg]}
          isCountTest={() => false} editableCodes={new Set(["TAMC"])} editableCodesStatus="loaded"
          testDefs={failedDefs} onClose={vi.fn()} onSaved={vi.fn()}
        />
      );
    }

    const { connection, rerender } = mount(<Host />);
    act(() => connection.emitSignal({ kind: "record", key: "waterSamplingPoint:10", actorUserId: 99 }));
    await user.click(await screen.findByRole("button", { name: "Reload" }));
    await waitFor(() => expect(WaterConfigService.getSamplingConfigurations).toHaveBeenCalledWith(10));
    expect(screen.queryByText(/Saved value:/i)).toBeNull();

    // Test list recovers; Save must NOT send anything for the untouched count limit.
    rerender(
      <PinnedLightTheme>
        <AuthProvider>
          <LiveProvider connection={connection}>
            <RouterProvider router={createMemoryRouter([{
              path: "/",
              element: (
                <WaterLocationPanel
                  open point={point} defaultDepartmentId={1} departments={[dept]} configs={[cfg]}
                  isCountTest={(c) => c === "TAMC"} editableCodes={new Set(["TAMC"])} editableCodesStatus="loaded"
                  testDefs={okDefs} onClose={vi.fn()} onSaved={vi.fn()}
                />
              )
            }])} />
          </LiveProvider>
        </AuthProvider>
      </PinnedLightTheme>
    );
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(WaterConfigService.updateSamplingPoint).toHaveBeenCalled());
    expect(WaterConfigService.updateSamplingConfiguration).not.toHaveBeenCalled();
  });

  it("Point 3: AcCountTestPanel.handleTestCodeChange clears NaN bounds and clears both bounds when switching to Qualitative", async () => {
    const user = userEvent.setup();
    const part = { id: 50, name: "Needles", machineId: 1 };
    const opened = {
      id: 70, version: 1, machinePartId: 50, testType: "Swab", testCode: "HPLC-1",
      alertLimit: "", actionLimit: "", specLimit: "1-10", unit: "ppm", isPathogenTest: false,
      limitType: "Range" as const, lowerLimit: 1, upperLimit: 10, lowerInclusive: true, upperInclusive: true, expectedResultText: ""
    };
    vi.mocked(AfterCleaningConfigService.updatePartConfiguration).mockResolvedValue({ ...opened, version: 2 });

    // Test A: typing invalid "abc" (NaN lowerLimit) then switching test clears NaN and both bounds (Qualitative).
    mount(
      <AcCountTestPanel
        open part={part} config={opened} editableCodes={new Set(["HPLC-1", "HPLC-2", "UV-1"])} editableCodesStatus="loaded"
        testDefs={{ options: TEST_DEFS, error: false, loading: false, reload: vi.fn() }} onClose={vi.fn()} onSaved={vi.fn()}
      />
    );
    const lower = document.getElementById("ac-limit-lower") as HTMLInputElement;
    await user.clear(lower);
    await user.type(lower, "abc");
    await user.click(screen.getByRole("combobox", { name: /^Test$/i }));
    await user.click(await screen.findByRole("option", { name: /HPLC Residual/i }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(AfterCleaningConfigService.updatePartConfiguration).toHaveBeenCalledWith(
        70, "Swab", "HPLC-2", "", "", "No peaks", false, "ppm", 1,
        expect.objectContaining({ limitType: "Qualitative", lowerLimit: null, upperLimit: null, expectedResultText: "No peaks" })
      )
    );
    cleanup();

    // Test B: switching to UV (Qualitative) clears both lowerLimit and upperLimit.
    vi.mocked(AfterCleaningConfigService.updatePartConfiguration).mockClear();
    mount(
      <AcCountTestPanel
        open part={part} config={opened} editableCodes={new Set(["HPLC-1", "HPLC-2", "UV-1"])} editableCodesStatus="loaded"
        testDefs={{ options: TEST_DEFS, error: false, loading: false, reload: vi.fn() }} onClose={vi.fn()} onSaved={vi.fn()}
      />
    );
    await user.click(screen.getByRole("combobox", { name: /^Test$/i }));
    await user.click(await screen.findByRole("option", { name: /UV Scan/i }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(AfterCleaningConfigService.updatePartConfiguration).toHaveBeenCalledWith(
        70, "Swab", "UV-1", "", "", "No peaks", false, "ppm", 1,
        expect.objectContaining({ limitType: "Qualitative", lowerLimit: null, upperLimit: null, expectedResultText: "No peaks" })
      )
    );
  });

  it("Point 4: refreshParents ends loading in both success and failure when replacing reloadAll (and sets loadError on initial failure)", async () => {
    let rejectRefresh!: (e: Error) => void;
    let resolveReload!: (v: Array<{ id: number; places: number[] }>) => void;
    const fetchParents = vi.fn()
      .mockImplementationOnce(() => new Promise((r) => { resolveReload = r; }))
      .mockImplementationOnce(() => new Promise((_, rej) => { rejectRefresh = rej; }));

    const { result } = renderHook(() =>
      usePlacesLoader<{ id: number; places: number[] }, number, { id: number }>({
        fetchParents,
        getPlaces: (p) => p.places,
        getPlaceId: (id) => id,
        fetchPlaceConfigs: vi.fn().mockResolvedValue([]),
        loadErrorFallback: "Failed to load",
        placeErrorFallback: "Place failed"
      })
    );

    let p1!: Promise<unknown>;
    let p2!: Promise<unknown>;
    act(() => {
      p1 = result.current.reloadAll();
      p2 = result.current.refreshParents();
    });
    expect(result.current.loading).toBe(true);
    await act(async () => {
      rejectRefresh(new Error("boom"));
      await p2;
    });
    await act(async () => {
      resolveReload([]);
      await p1;
    });
    expect(result.current.loading).toBe(false);
    expect(result.current.hasLoadedParents).toBe(false);
    expect(result.current.loadError).toBeTruthy();

    // Success branch also ends loading.
    fetchParents
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce([{ id: 1, places: [] }]);
    act(() => {
      void result.current.reloadAll();
    });
    expect(result.current.loading).toBe(true);
    await act(async () => {
      await result.current.refreshParents();
    });
    expect(result.current.loading).toBe(false);
    expect(result.current.hasLoadedParents).toBe(true);
    expect(result.current.loadError).toBeNull();
  });

  it("Point 5: Retry clicked separately on TestCodePickerMulti, PathogenPicker, EmTestConfigPanel, and ManualEntryDialog", async () => {
    const user = userEvent.setup();

    const r1 = vi.fn().mockResolvedValue(undefined);
    mount(<TestCodePickerMulti value={[]} onChange={vi.fn()} testDefs={{ options: [], error: true, loading: false, reload: r1 }} />);
    await user.click(await screen.findByRole("button", { name: "Retry" }));
    expect(r1).toHaveBeenCalledTimes(1);
    cleanup();

    const r2 = vi.fn().mockResolvedValue(undefined);
    mount(<PathogenPicker value={[]} onChange={vi.fn()} testDefs={{ options: [], error: true, loading: false, reload: r2 }} />);
    await user.click(await screen.findByRole("button", { name: "Retry" }));
    expect(r2).toHaveBeenCalledTimes(1);
    cleanup();

    const r3 = vi.fn().mockResolvedValue(undefined);
    mount(
      <EmTestConfigPanel
        open room={{ id: 20, name: "Fill 1", departmentId: 1, gradeClassification: "A", kind: "Room" }}
        config={null} testDefs={{ options: [], error: true, loading: false, reload: r3 }}
        onClose={vi.fn()} onSaved={vi.fn()}
      />
    );
    await user.click(await screen.findByRole("button", { name: "Retry" }));
    expect(r3).toHaveBeenCalledTimes(1);
    cleanup();

    vi.mocked(masterDataOptions.getTestDefinitions).mockClear().mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce(TEST_DEFS);
    mount(<ManualEntryDialog open onClose={vi.fn()} onCreated={vi.fn()} />);
    await user.click(screen.getByRole("combobox", { name: /Target type|Kind|Type/i }));
    await user.click(await screen.findByRole("option", { name: /Water/i }));
    await user.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(masterDataOptions.getTestDefinitions).toHaveBeenCalledTimes(2));
  });

  it("Point 6: failed refresh with earlier rows still visible shows tile, master badge, card badge, and disables Edit/Delete/Add on EM and AC", async () => {
    const user = userEvent.setup();

    // EM: initial load succeeds, live refresh fails.
    vi.mocked(EMConfigService.getDepartments).mockResolvedValue([
      { id: 1, name: "Sterile", class: "A", testingFrequency: "Daily", rooms: [{ id: 20, name: "Fill 1", departmentId: 1, gradeClassification: "A", kind: "Room" }] }
    ]);
    vi.mocked(EMConfigService.getRoomTestConfigurations)
      .mockResolvedValueOnce([{ id: 30, version: 1, roomId: 20, testType: "PassiveAirSample", testCode: "TAMC", alertLimit: "1", actionLimit: "2", specLimit: "5", unit: "CFU" }])
      .mockRejectedValueOnce(new Error("refresh failed"));

    const em = mount(<EMConfigPage />, "/laboratory-configuration/environmental-monitoring");
    expect(await screen.findByText("TAMC")).toBeTruthy();
    act(() => em.connection.emitSignal({ kind: "record", key: "roomTestConfiguration:30", actorUserId: 99 }));
    // Trigger reload by deleting/cancelling? No — trigger page refresh via room edit? No, EMConfigPage listens via usePlacesLoader reloadPlace on Retry or we simulate fresh save.
    // Directly exercise reloadPlace by checking failed state on card after clicking Retry on a failed second load:
    await user.click(await screen.findByRole("button", { name: "Edit Fill 1" }));
    vi.mocked(EMConfigService.updateRoom).mockResolvedValueOnce({ id: 20, name: "Fill 1", departmentId: 1, gradeClassification: "Grade A", gradeId: 1, kind: "Room", version: 2 });
    await waitFor(() => expect(EMConfigService.getEmGradeOptions).toHaveBeenCalled());
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(screen.getAllByText("Failed to load").length).toBeGreaterThanOrEqual(3));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const emCard = within(screen.getByTestId("place-card-20"));
    expect(emCard.getByText("TAMC")).toBeTruthy();
    expect(emCard.getByText("Failed to load")).toBeTruthy();
    expect(emCard.getByText(/Showing previously loaded values/i)).toBeTruthy();
    expect((emCard.getByRole("button", { name: "Edit Fill 1" }) as HTMLButtonElement).disabled).toBe(true);
    expect((emCard.getByRole("button", { name: "Delete Fill 1" }) as HTMLButtonElement).disabled).toBe(true);
    expect((emCard.getByRole("button", { name: /Add test/i }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();

    // After Cleaning: initial load succeeds, refresh after part save fails with earlier row visible.
    vi.mocked(AfterCleaningConfigService.getMachines).mockResolvedValue([
      { id: 1, name: "Filler 1", parts: [{ id: 50, name: "Needles", machineId: 1, version: 1 }] }
    ]);
    vi.mocked(AfterCleaningConfigService.getPartConfigurations)
      .mockResolvedValueOnce([{ id: 60, version: 1, machinePartId: 50, testType: "Swab", testCode: "TAMC", alertLimit: "1", actionLimit: "2", specLimit: "5", isPathogenTest: false, unit: "CFU" }])
      .mockRejectedValueOnce(new Error("refresh failed"));
    vi.mocked(AfterCleaningConfigService.updateMachinePart).mockResolvedValueOnce({ id: 50, name: "Needles", machineId: 1, version: 2 });

    mount(<AfterCleaningConfigPage />, "/laboratory-configuration/after-cleaning");
    expect(await screen.findByText("TAMC")).toBeTruthy();
    await user.click(await screen.findByRole("button", { name: "Edit Needles" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(screen.getAllByText("Failed to load").length).toBeGreaterThanOrEqual(3));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const acCard = within(screen.getByTestId("place-card-50"));
    expect(acCard.getByText("TAMC")).toBeTruthy();
    expect(acCard.getByText("Failed to load")).toBeTruthy();
    expect(acCard.getByText(/Showing previously loaded values/i)).toBeTruthy();
    expect((acCard.getByRole("button", { name: "Edit Needles" }) as HTMLButtonElement).disabled).toBe(true);
    expect((acCard.getByRole("button", { name: "Delete Needles" }) as HTMLButtonElement).disabled).toBe(true);
    expect((acCard.getByRole("button", { name: "Add count test to Needles" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("Point 8, 9, 10, 11, 12: no duplicate breadcrumb, no raw i18n keys on phone + More menu + all 9 windows, water wording, EM capital weekday, Back arrow >= 44px", async () => {
    setPhoneViewport(true);
    const user = userEvent.setup();
    const dept: WaterDept = { id: 1, version: 1, name: "Purified", samplingPoints: [{ id: 10, version: 1, code: "PW-01", location: "Loop A", testingFrequency: "Weekly", assignedTestCodes: ["TAMC"], waterDepartmentId: 1 }] };
    const emDept = { id: 2, version: 1, name: "Suite A", class: "A", frequencyType: "Weekly" as const, frequencyInterval: 1, samplingWeekday: "Monday", testingFrequency: "Weekly", rooms: [{ id: 20, version: 1, name: "Fill 1", departmentId: 2, gradeClassification: "A", kind: "Room" as const }] };
    const acMachine = { id: 3, version: 1, name: "Filler 1", parts: [{ id: 50, version: 1, name: "Needles", machineId: 3 }] };

    vi.mocked(WaterConfigService.getWaterDepartments).mockResolvedValue([dept]);
    vi.mocked(WaterConfigService.getSamplingConfigurations).mockResolvedValue([]);
    vi.mocked(EMConfigService.getDepartments).mockResolvedValue([emDept]);
    vi.mocked(EMConfigService.getRoomTestConfigurations).mockResolvedValue([]);
    vi.mocked(AfterCleaningConfigService.getMachines).mockResolvedValue([acMachine]);
    vi.mocked(AfterCleaningConfigService.getPartConfigurations).mockResolvedValue([]);

    // Water page phone: no duplicate breadcrumb, no key-like text, More menu clean, wording updated, back button arrow + 44px.
    mount(<WaterConfigPage />, "/laboratory-configuration/water");
    await screen.findByText("Purified");
    expect(screen.queryAllByRole("navigation", { name: /breadcrumb/i })).toHaveLength(0);
    expect(findKeyLikeText(document.body)).toEqual([]);
    expect(screen.getByPlaceholderText("Search systems or points")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add sampling point" })).toBeTruthy();
    expect(screen.getByText("1 sampling point")).toBeTruthy();
    const moreWater = screen.getByRole("button", { name: "More" });
    await user.click(moreWater);
    expect(await screen.findByRole("menuitem", { name: "Paste points" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Add system" })).toBeTruthy();
    expect(findKeyLikeText(document.body)).toEqual([]);
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: /Purified/i }));
    const backBtn = await screen.findByRole("button", { name: "Back to systems" });
    expect(backBtn.querySelector("svg")).toBeTruthy();
    expect(window.getComputedStyle(backBtn).minHeight).toBe("44px");
    cleanup();

    // EM page phone: capital weekday ("Tested weekly on Monday"), search placeholder, no key-like text.
    mount(<EMConfigPage />, "/laboratory-configuration/environmental-monitoring");
    await screen.findByText("Suite A");
    expect(screen.getByPlaceholderText("Search departments or rooms")).toBeTruthy();
    expect(findKeyLikeText(document.body)).toEqual([]);
    await user.click(screen.getByRole("button", { name: "More" }));
    expect(findKeyLikeText(document.body)).toEqual([]);
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: /Suite A/i }));
    expect(await screen.findByText("Tested weekly on Monday")).toBeTruthy();
    cleanup();

    // After Cleaning page phone: search placeholder, no key-like text.
    mount(<AfterCleaningConfigPage />, "/laboratory-configuration/after-cleaning");
    await screen.findByText("Filler 1");
    expect(screen.getByPlaceholderText("Search machines or parts")).toBeTruthy();
    expect(findKeyLikeText(document.body)).toEqual([]);
    await user.click(screen.getByRole("button", { name: "More" }));
    expect(findKeyLikeText(document.body)).toEqual([]);
    cleanup();

    // All 9 windows: zero raw key-like text nodes.
    const testDefs = { options: TEST_DEFS, error: false, loading: false, reload: vi.fn() };
    const windows: React.ReactElement[] = [
      <WaterDepartmentPanel open dept={dept} onClose={vi.fn()} onSaved={vi.fn()} />,
      <WaterLocationPanel open point={dept.samplingPoints[0]} defaultDepartmentId={1} departments={[dept]} configs={[]} isCountTest={(c) => c === "TAMC"} editableCodes={new Set(["TAMC"])} editableCodesStatus="loaded" testDefs={testDefs} onClose={vi.fn()} onSaved={vi.fn()} />,
      <EmDepartmentPanel open dept={emDept} onClose={vi.fn()} onSaved={vi.fn()} />,
      <EmRoomPanel open room={emDept.rooms[0]} defaultDepartmentId={2} departments={[emDept]} onClose={vi.fn()} onSaved={vi.fn()} />,
      <EmTestConfigPanel open room={emDept.rooms[0]} config={null} testDefs={testDefs} onClose={vi.fn()} onSaved={vi.fn()} />,
      <AcMachinePanel open machine={acMachine} onClose={vi.fn()} onSaved={vi.fn()} />,
      <AcPartPanel open part={acMachine.parts[0]} defaultMachineId={3} machines={[acMachine]} onClose={vi.fn()} onSaved={vi.fn()} />,
      <AcCountTestPanel open part={acMachine.parts[0]} config={null} editableCodes={new Set(["TAMC"])} editableCodesStatus="loaded" testDefs={testDefs} onClose={vi.fn()} onSaved={vi.fn()} />,
      <AcPathogenPanel open part={acMachine.parts[0]} configs={[]} editableCodes={new Set(["PATH-A"])} editableCodesStatus="loaded" testDefs={testDefs} onClose={vi.fn()} onSaved={vi.fn()} />
    ];
    for (const w of windows) {
      mount(w);
      expect(findKeyLikeText(document.body)).toEqual([]);
      cleanup();
    }
  });
});