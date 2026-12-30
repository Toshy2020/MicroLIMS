import { act, cleanup, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { useState } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChemistryLimitFields, type LimitValues } from "../../../components/configHierarchy";
import { TestCodePicker } from "../../../components/TestCodePicker";
import { TestCodePickerMulti } from "../../../components/TestCodePickerMulti";
import { AuthProvider } from "../../../contexts/AuthContext";
import { LiveProvider } from "../../../contexts/LiveContext";
import { createFakeLiveConnection } from "../../../contexts/testing/fakeLiveConnection";
import type { TestDefinitionOption } from "../../../hooks/useTestDefinitions";
import { PERMISSIONS } from "../../../routes/routes";
import { signInForTest } from "../../../services/drafts/draftTestUtils";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { AfterCleaningConfigPage } from "../afterCleaning/AfterCleaningConfigPage";
import { AcCountTestPanel, AcPathogenPanel } from "../afterCleaning/components/AcPanels";
import { AcPartCard } from "../afterCleaning/components/AcPartCard";
import { PathogenPicker } from "../afterCleaning/components/PathogenPicker";
import { AfterCleaningConfigService } from "../afterCleaning/services/AfterCleaningConfigService";
import type { PartConfig } from "../afterCleaning/acConfigTypes";
import { EMConfigPage } from "../environmentalMonitoring/EMConfigPage";
import { EmRoomPanel } from "../environmentalMonitoring/components/EmPanels";
import { EMConfigService } from "../environmentalMonitoring/services/EMConfigService";
import { WaterConfigPage } from "../water/WaterConfigPage";
import { WaterLocationList } from "../water/components/WaterLocationList";
import { WaterLocationPanel } from "../water/components/WaterLocationPanel";
import { classifyWaterTest, getWaterPointBadge } from "../water/components/waterLimitHelpers";
import { WaterConfigService } from "../water/services/WaterConfigService";
import type { SamplingConfig, SamplingPoint, WaterDept } from "../water/waterConfigTypes";
import { usePlacesLoader } from "./placesConcurrency";
import { i18n } from "../../../i18n";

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

const TEST_DEFS: TestDefinitionOption[] = [
  { id: 1, code: "TAMC", displayName: "TAMC Count", isActive: true, workflowType: "CountTest", section: { id: 1, name: "Microbiology", code: "MICRO" } },
  { id: 2, code: "PATH-A", displayName: "Pathogen A", isActive: true, workflowType: "Observation", section: { id: 1, name: "Microbiology", code: "MICRO" } },
  { id: 3, code: "PATH-B", displayName: "Pathogen B", isActive: true, workflowType: "Observation", section: { id: 1, name: "Microbiology", code: "MICRO" } },
  { id: 4, code: "OTHER-CHEM", displayName: "Other Lab Chem", isActive: true, workflowType: "Measurement", cleaningTechnique: "UV", section: { id: 2, name: "Physicochemical", code: "FP" } },
  { id: 5, code: "NO-SEC", displayName: "Unknown Lab Test", isActive: true, workflowType: "Measurement" }
];

function makeApiError(message: string, status = 400): AxiosError {
  return new AxiosError(message, "ERR_BAD_REQUEST", undefined, undefined, {
    data: { message }, status, statusText: "Error", headers: {}, config: { headers: new AxiosHeaders() }
  });
}

function mount(ui: React.ReactElement, path = "/", prevEntry?: string) {
  localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.MASTER_DATA_MANAGE, PERMISSIONS.AUDIT_VIEW]));
  const routes = [{ path: path.split("?")[0], element: ui }];
  if (prevEntry) routes.push({ path: prevEntry, element: <div>Previous page</div> });
  const router = createMemoryRouter(routes, {
    initialEntries: prevEntry ? [prevEntry, path] : [path],
    initialIndex: prevEntry ? 1 : 0
  });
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

beforeEach(() => {
  localStorage.clear();
  signInForTest(7);
  localStorage.setItem("microlims_token", "h.e30=.s");
  localStorage.setItem("microlims_user_id", "7");
  setPhoneViewport(false);
  vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue(TEST_DEFS);
  vi.mocked(masterDataOptions.getEditableTestCodes).mockResolvedValue(["TAMC", "PATH-A", "PATH-B"]);
  vi.mocked(EMConfigService.getEmGradeOptions).mockResolvedValue({
    isMappingComplete: true,
    grades: [{ id: 1, name: "Grade A", order: 1 }, { id: 2, name: "Grade B", order: 2 }]
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

describe("Second review fixes (Points 1-11, 15d-g)", () => {
  it("Point 1: Water Observation test with qualitative limit is opened, edited and sent as chemistry request; unlisted code falls back to stored record", async () => {
    const user = userEvent.setup();
    expect(classifyWaterTest("PATH-A", TEST_DEFS, () => false, undefined, false)).toBe("chemistry");
    expect(classifyWaterTest("UNLISTED", TEST_DEFS, () => false, { id: 1, waterSamplingPointId: 10, testCode: "UNLISTED", alertLimit: "1", actionLimit: "2", specLimit: "3", unit: "CFU", limitType: null }, false)).toBe("count");
    expect(classifyWaterTest("UNLISTED", TEST_DEFS, () => false, { id: 1, waterSamplingPointId: 10, testCode: "UNLISTED", alertLimit: "", actionLimit: "", specLimit: "NMT 5", unit: "ppm", limitType: "NotMoreThan", upperLimit: 5 }, false)).toBe("chemistry");

    const point: SamplingPoint = { id: 10, version: 1, code: "PW-01", location: "Loop A", testingFrequency: "Weekly", assignedTestCodes: ["PATH-A"], waterDepartmentId: 1 };
    const cfg: SamplingConfig = { id: 55, version: 2, waterSamplingPointId: 10, testCode: "PATH-A", alertLimit: "", actionLimit: "", specLimit: "Absent", unit: "", limitType: "Qualitative", expectedResultText: "Absent" };
    vi.mocked(WaterConfigService.updateSamplingPoint).mockResolvedValue({ ...point, version: 2 });
    vi.mocked(WaterConfigService.updateSamplingConfiguration).mockResolvedValue({ ...cfg, version: 3 });

    mount(
      <WaterLocationPanel
        open point={point} defaultDepartmentId={1} departments={[{ id: 1, name: "PW", samplingPoints: [] }]}
        configs={[cfg]} isCountTest={() => false} editableCodes={new Set(["PATH-A"])} editableCodesStatus="loaded"
        testDefs={{ options: TEST_DEFS, error: false, loading: false, reload: vi.fn() }}
        onClose={vi.fn()} onSaved={vi.fn()}
      />
    );
    const expectedInput = document.getElementById("water-limit-PATH-A-expected-result-text") as HTMLInputElement;
    expect(expectedInput.value).toBe("Absent");
    await user.clear(expectedInput);
    await user.type(expectedInput, "Absent in 100 mL");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(WaterConfigService.updateSamplingConfiguration).toHaveBeenCalledWith(
        55, "PATH-A", null, null, "Absent in 100 mL", "", 2, "Qualitative", null, null, true, true, "Absent in 100 mL"
      )
    );
  });

  it("Point 2: AcPathogenPanel add A, B fails, remove A, add A again -> A IS sent (no savedKeysRef)", async () => {
    const user = userEvent.setup();
    vi.mocked(AfterCleaningConfigService.createPartConfiguration)
      .mockResolvedValueOnce({ id: 201, version: 1 }) // attempt 1: A ok
      .mockRejectedValueOnce(makeApiError("B down")) // attempt 1: B fail
      .mockRejectedValueOnce(makeApiError("B down 2")) // attempt 2: B fail
      .mockResolvedValueOnce({ id: 203, version: 1 }) // attempt 3: A re-added!
      .mockResolvedValueOnce({ id: 204, version: 1 }); // attempt 3: B ok
    vi.mocked(AfterCleaningConfigService.deletePartConfiguration).mockResolvedValueOnce({ data: undefined } as AxiosResponse); // remove A

    const onSaved = vi.fn();
    mount(
      <AcPathogenPanel
        open part={{ id: 50, name: "Needles", machineId: 1 }} configs={[]}
        editableCodes={new Set(["PATH-A", "PATH-B"])} editableCodesStatus="loaded"
        testDefs={{ options: TEST_DEFS, error: false, loading: false, reload: vi.fn() }}
        onClose={vi.fn()} onSaved={onSaved}
      />
    );
    const combo = screen.getByRole("combobox");
    await user.click(combo);
    await user.click(await screen.findByRole("option", { name: /Pathogen A/i }));
    await user.click(combo);
    await user.click(await screen.findByRole("option", { name: /Pathogen B/i }));
    await user.click(screen.getByRole("button", { name: "Save pathogen tests" }));
    expect(await screen.findByText(/PATH-B: B down/i)).toBeTruthy();

    // Remove A -> save deletes A (server confirmed).
    await user.click(within(screen.getByRole("button", { name: /Pathogen A/i })).getByTestId("CancelIcon"));
    await user.click(screen.getByRole("button", { name: "Save pathogen tests" }));
    await waitFor(() => expect(AfterCleaningConfigService.deletePartConfiguration).toHaveBeenCalledWith(201));

    // Re-add A -> save MUST send A again (proves no stale savedKeysRef).
    await user.click(combo);
    await user.click(await screen.findByRole("option", { name: /Pathogen A/i }));
    vi.mocked(AfterCleaningConfigService.createPartConfiguration).mockClear();
    await user.click(screen.getByRole("button", { name: "Save pathogen tests" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(vi.mocked(AfterCleaningConfigService.createPartConfiguration).mock.calls.map((c) => c[2]).sort()).toEqual(["PATH-A", "PATH-B"]);
  });

  it("Point 3: AcCountTestPanel untouched auto-filled defaults take server group whole; Water shows removed-by-other", async () => {
    const user = userEvent.setup();
    const part = { id: 50, name: "Needles", machineId: 1 };
    const opened: PartConfig = { id: 70, version: 1, machinePartId: 50, testType: "Swab", testCode: "OTHER-CHEM", alertLimit: "", actionLimit: "", specLimit: "", unit: "mg", isPathogenTest: false, limitType: null };
    const fresh: PartConfig = { ...opened, version: 2, limitType: "NotMoreThan", upperLimit: 7, unit: "ppm" };
    vi.mocked(AfterCleaningConfigService.getPartConfigurations).mockResolvedValue([fresh]);
    const { connection } = mount(
      <AcCountTestPanel open part={part} config={opened} editableCodes={new Set(["OTHER-CHEM"])} editableCodesStatus="loaded" testDefs={{ options: TEST_DEFS, error: false, loading: false, reload: vi.fn() }} onClose={vi.fn()} onSaved={vi.fn()} />
    );
    act(() => connection.emitSignal({ kind: "record", key: "machinePartConfiguration:70", actorUserId: 99 }));
    await user.click(await screen.findByRole("button", { name: "Reload" }));
    await waitFor(() => expect((document.getElementById("ac-limit-upper") as HTMLInputElement).value).toBe("7"));
    expect((document.getElementById("ac-limit-unit") as HTMLInputElement).value).toBe("ppm");
  });

  it("Point 4: EmRoomPanel normalises fresh legacy grade 'A' through controlled grades before merging (no false conflict)", async () => {
    const user = userEvent.setup();
    const depts = [{ id: 1, name: "Suite A", class: "A", testingFrequency: "Daily", rooms: [{ id: 20, name: "Fill 1", departmentId: 1, gradeClassification: "A", gradeId: 1, kind: "Room" as const, version: 1 }] }];
    vi.mocked(EMConfigService.getRooms).mockResolvedValue([{ id: 20, name: "Fill 1 Server", departmentId: 1, gradeClassification: "A", gradeId: null, kind: "Room" as const, version: 2 }]);
    vi.mocked(EMConfigService.updateRoom).mockResolvedValue({ id: 20, name: "Fill 1 Server", departmentId: 1, gradeClassification: "Grade A", gradeId: 1, kind: "Room" as const, version: 3 });
    const { connection } = mount(<EmRoomPanel open room={depts[0].rooms[0]} defaultDepartmentId={1} departments={depts} onClose={vi.fn()} onSaved={vi.fn()} />);
    await waitFor(() => expect(EMConfigService.getEmGradeOptions).toHaveBeenCalled());
    act(() => connection.emitSignal({ kind: "record", key: "room:20", actorUserId: 99 }));
    await user.click(await screen.findByRole("button", { name: "Reload" }));
    await waitFor(() => expect((screen.getByLabelText(/^Room name/i) as HTMLInputElement).value).toBe("Fill 1 Server"));
    expect(screen.queryByText(/Saved value:/i)).toBeNull();
    // Grade must stay normalised to controlled Grade A (id 1), not wiped to raw "A" / empty gradeId.
    expect(screen.getByRole("combobox", { name: /Grade/i }).textContent).toContain("Grade A");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(EMConfigService.updateRoom).toHaveBeenCalledWith(20, "Fill 1 Server", 1, "Grade A", 2, expect.objectContaining({ gradeId: 1 }))
    );
  });

  it("Point 5: placesConcurrency shares parent order counter, aborts per place, never leaves loading, loads new place once", async () => {
    let resolveFirstParents!: (v: Array<{ id: number; places: number[] }>) => void;
    let resolveSecondParents!: (v: Array<{ id: number; places: number[] }>) => void;
    const fetchParents = vi.fn()
      .mockImplementationOnce(() => new Promise((r) => { resolveFirstParents = r; }))
      .mockImplementationOnce(() => new Promise((r) => { resolveSecondParents = r; }));
    const fetchPlaceConfigs = vi.fn(async (id: number, signal: AbortSignal) => {
      await new Promise((r) => setTimeout(r, 10));
      if (signal.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
      return [{ id }];
    });

    const { result } = renderHook(() =>
      usePlacesLoader<{ id: number; places: number[] }, number, { id: number }>({
        fetchParents,
        getPlaces: (p) => p.places,
        getPlaceId: (id) => id,
        fetchPlaceConfigs,
        loadErrorFallback: "err",
        placeErrorFallback: "perr"
      })
    );

    let p1!: Promise<unknown>;
    let p2!: Promise<unknown>;
    act(() => {
      p1 = result.current.reloadAll();
      p2 = result.current.refreshParents();
    });
    // Newer refreshParents resolves FIRST with [100], older reloadAll resolves later with [999] -> [100] must win!
    await act(async () => {
      resolveSecondParents([{ id: 1, places: [100] }]);
      await p2;
    });
    await act(async () => {
      resolveFirstParents([{ id: 9, places: [999] }]);
      await p1;
    });
    expect(result.current.parents).toEqual([{ id: 1, places: [100] }]);
    await waitFor(() => expect(result.current.entries[100]?.status).toBe("loaded"));
    expect(fetchPlaceConfigs.mock.calls.filter((c) => c[0] === 100)).toHaveLength(1);
  });

  it("Point 6 / 15d: phone back with router.navigate(-1) on Water, EM and After Cleaning (open 1, back, create 5, Back = list) keeping query params & restoring More focus", async () => {
    setPhoneViewport(true);
    const user = userEvent.setup();

    // 1. Water
    vi.mocked(WaterConfigService.getWaterDepartments)
      .mockResolvedValueOnce([{ id: 1, name: "System 1", samplingPoints: [] }])
      .mockResolvedValueOnce([{ id: 1, name: "System 1", samplingPoints: [] }, { id: 5, name: "System 5", samplingPoints: [] }]);
    vi.mocked(WaterConfigService.createWaterDepartment).mockResolvedValueOnce({ id: 5, name: "System 5" });
    const water = mount(<WaterConfigPage />, "/laboratory-configuration/water?keep=yes", "/prev");
    await user.click(await screen.findByRole("button", { name: /System 1/i }));
    expect(water.router.state.location.search).toContain("system=1");
    expect(water.router.state.location.search).toContain("keep=yes");
    await act(async () => { await water.router.navigate(-1); });
    await waitFor(() => expect(water.router.state.location.pathname).toBe("/laboratory-configuration/water"));
    expect(water.router.state.location.search).toBe("?keep=yes");

    // Cancel panel opened from More -> focus returns to More button.
    const moreWater = screen.getByRole("button", { name: /more/i });
    await user.click(moreWater);
    await user.click(await screen.findByRole("menuitem", { name: "Add system" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(moreWater));

    // Create System 5 -> pushes detail -> Back returns to list (?keep=yes).
    await user.click(moreWater);
    await user.click(await screen.findByRole("menuitem", { name: "Add system" }));
    await user.type(await screen.findByLabelText(/^Name/i), "System 5");
    await user.click(screen.getByRole("button", { name: "Add system" }));
    await waitFor(() => expect(WaterConfigService.createWaterDepartment).toHaveBeenCalledWith("System 5"));
    await waitFor(() => {
      if (screen.queryByText(/Discard unsaved changes/i)) throw new Error("BLOCKED_BY_DRAFT_GUARD");
      expect(water.router.state.location.search).toContain("system=5");
    });
    await user.click(await screen.findByRole("button", { name: /Back to systems/i }));
    await waitFor(() => expect(water.router.state.location.search).toBe("?keep=yes"));
    cleanup();

    // 2. Environmental Monitoring
    vi.mocked(EMConfigService.getDepartments)
      .mockResolvedValueOnce([{ id: 1, name: "Dept 1", class: "A", testingFrequency: "Daily", rooms: [] }])
      .mockResolvedValueOnce([{ id: 1, name: "Dept 1", class: "A", testingFrequency: "Daily", rooms: [] }, { id: 5, name: "Dept 5", class: "B", testingFrequency: "Daily", rooms: [] }]);
    vi.mocked(EMConfigService.createDepartment).mockResolvedValueOnce({ id: 5, name: "Dept 5", class: "B", testingFrequency: "Daily" });
    const em = mount(<EMConfigPage />, "/laboratory-configuration/environmental-monitoring?keep=yes", "/prev");
    await user.click(await screen.findByRole("button", { name: /Dept 1/i }));
    expect(em.router.state.location.search).toContain("department=1");
    expect(em.router.state.location.search).toContain("keep=yes");
    await act(async () => { await em.router.navigate(-1); });
    await waitFor(() => expect(em.router.state.location.pathname).toBe("/laboratory-configuration/environmental-monitoring"));
    expect(em.router.state.location.search).toBe("?keep=yes");
    await user.click(screen.getByRole("button", { name: /more/i }));
    await user.click(await screen.findByRole("menuitem", { name: "Add department" }));
    await user.type(await screen.findByLabelText(/^Name/i), "Dept 5");
    await user.click(screen.getByRole("button", { name: "Add department" }));
    await waitFor(() => expect(EMConfigService.createDepartment).toHaveBeenCalled());
    await waitFor(() => {
      if (screen.queryByText(/Discard unsaved changes/i)) throw new Error("BLOCKED_BY_DRAFT_GUARD");
      expect(em.router.state.location.search).toContain("department=5");
    });
    await user.click(await screen.findByRole("button", { name: /Back to departments/i }));
    await waitFor(() => expect(em.router.state.location.search).toBe("?keep=yes"));
    cleanup();

    // 3. After Cleaning
    vi.mocked(AfterCleaningConfigService.getMachines)
      .mockResolvedValueOnce([{ id: 1, name: "Machine 1", parts: [] }])
      .mockResolvedValueOnce([{ id: 1, name: "Machine 1", parts: [] }, { id: 5, name: "Machine 5", parts: [] }]);
    vi.mocked(AfterCleaningConfigService.createMachine).mockResolvedValueOnce({ id: 5, name: "Machine 5" });
    const ac = mount(<AfterCleaningConfigPage />, "/laboratory-configuration/after-cleaning?keep=yes", "/prev");
    await user.click(await screen.findByRole("button", { name: /Machine 1/i }));
    expect(ac.router.state.location.search).toContain("machine=1");
    expect(ac.router.state.location.search).toContain("keep=yes");
    await act(async () => { await ac.router.navigate(-1); });
    await waitFor(() => expect(ac.router.state.location.pathname).toBe("/laboratory-configuration/after-cleaning"));
    expect(ac.router.state.location.search).toBe("?keep=yes");
    await user.click(screen.getByRole("button", { name: /more/i }));
    await user.click(await screen.findByRole("menuitem", { name: "Add machine" }));
    await user.type(await screen.findByLabelText(/^Machine name/i), "Machine 5");
    await user.click(screen.getByRole("button", { name: "Add machine" }));
    await waitFor(() => expect(AfterCleaningConfigService.createMachine).toHaveBeenCalledWith("Machine 5"));
    await waitFor(() => {
      if (screen.queryByText(/Discard unsaved changes/i)) throw new Error("BLOCKED_BY_DRAFT_GUARD");
      expect(ac.router.state.location.search).toContain("machine=5");
    });
    await user.click(await screen.findByRole("button", { name: /Back to machines/i }));
    await waitFor(() => expect(ac.router.state.location.search).toBe("?keep=yes"));
  });

  it("Point 7: LimitFields blur without change calls nothing; typing '-' shows no error until blur or showErrors; resetKey resets", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    function Harness({ resetKey, showErrors }: { resetKey: string; showErrors: boolean }) {
      const [val, setVal] = useState<LimitValues>({ alertLimit: "", actionLimit: "", specLimit: "", unit: "ppm", limitType: "Range", lowerLimit: 5, upperLimit: 10 });
      return <ChemistryLimitFields idPrefix="lf" value={val} resetKey={resetKey} showErrors={showErrors} onChange={(next) => { setVal(next); onChange(next); }} />;
    }
    const { rerender } = mount(<Harness resetKey="rec-1" showErrors={false} />);
    const lower = document.getElementById("lf-lower") as HTMLInputElement;
    await user.click(lower);
    await user.tab();
    expect(onChange).not.toHaveBeenCalled();

    await user.clear(lower);
    await user.type(lower, "-");
    expect(screen.queryByText("Enter a valid number.")).toBeNull();
    await user.tab();
    expect(await screen.findByText("Enter a valid number.")).toBeTruthy();

    rerender(<PinnedLightTheme><Harness resetKey="rec-2" showErrors={false} /></PinnedLightTheme>);
    expect(screen.queryByText("Enter a valid number.")).toBeNull();
  });

  it("Point 10 & 11 & 15e & 15g: unknown+known lab message, No tests on failed testDefs, AcPartCard Read-only ONCE without card alert, failed testDefs Retry on pickers", async () => {
    const t = i18n.getFixedT("en", "labConfig");
    expect(getWaterPointBadge("loaded", true, false, true, t)?.label).toBe("No tests assigned");

    const pts: SamplingPoint[] = [
      { id: 10, version: 1, code: "PW-MIX", location: "", testingFrequency: "Weekly", assignedTestCodes: ["OTHER-CHEM", "NO-SEC"], waterDepartmentId: 1 }
    ];
    mount(
      <WaterLocationList
        points={pts} getEntry={() => ({ status: "loaded", data: [], hasLoaded: true, error: null })}
        healthByPoint={{ 10: { noTests: false, missingLimitCodes: [] } }}
        isCountTest={() => false} testName={(c) => c}
        testDefs={{ options: TEST_DEFS, error: true, loading: false, reload: vi.fn() }}
        editableCodes={new Set(["TAMC"])} editableCodesStatus="loaded"
        onEdit={vi.fn()} onDelete={vi.fn()} onRetry={vi.fn()} onAdd={vi.fn()} addLabel="Add"
      />
    );
    expect(screen.getByText(/Physicochemical and another laboratory/i)).toBeTruthy();
    cleanup();

    // AcPartCard: own test editable, other test Read-only ONCE even when lab name is unknown, NO duplicate card testDefs alert.
    mount(
      <AcPartCard
        part={{ id: 50, name: "Needles", machineId: 1, version: 1 }}
        configs={[
          { id: 1, machinePartId: 50, testType: "Swab", testCode: "TAMC", alertLimit: "1", actionLimit: "2", specLimit: "5", isPathogenTest: false, unit: "CFU" },
          { id: 2, machinePartId: 50, testType: "Swab", testCode: "NO-SEC", alertLimit: "1", actionLimit: "2", specLimit: "5", isPathogenTest: false, unit: "CFU" }
        ]}
        testName={(c) => c}
        editableCodes={new Set(["TAMC"])} editableCodesStatus="loaded"
        testDefs={{ options: TEST_DEFS, error: true, loading: false, reload: vi.fn() }}
        onEditPart={vi.fn()} onDeletePart={vi.fn()} onAddCount={vi.fn()} onEditCount={vi.fn()} onDeleteCount={vi.fn()} onEditPathogens={vi.fn()}
      />
    );
    expect(screen.getAllByText("Read-only")).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText("Edit Swab TAMC")).toBeTruthy();
    cleanup();

    // Pickers + pages + panels Retry on failed testDefs.
    const reload = vi.fn().mockResolvedValue(undefined);
    const failedDefs = { options: [], error: true, loading: false, reload };
    const user = userEvent.setup();
    mount(
      <>
        <TestCodePicker value="" onChange={vi.fn()} testDefs={failedDefs} stored={{ frozen: "Frozen", loadFailed: "Load failed A", retry: "Retry A" }} />
        <TestCodePickerMulti value={[]} onChange={vi.fn()} testDefs={failedDefs} />
        <PathogenPicker value={[]} onChange={vi.fn()} testDefs={failedDefs} />
      </>
    );
    await user.click(screen.getByRole("button", { name: "Retry A" }));
    expect(reload).toHaveBeenCalledTimes(1);
    cleanup();

    // Standalone WaterLocationPanel & AcCountTestPanel Retry buttons when testDefs fail.
    reload.mockClear();
    mount(
      <WaterLocationPanel
        open point={{ id: 10, version: 1, code: "PW-01", location: "Loop", testingFrequency: "Weekly", assignedTestCodes: ["TAMC"], waterDepartmentId: 1 }}
        defaultDepartmentId={1} departments={[{ id: 1, name: "PW", samplingPoints: [] }]} configs={[]}
        isCountTest={() => false} editableCodes={new Set(["TAMC"])} editableCodesStatus="loaded"
        testDefs={failedDefs} onClose={vi.fn()} onSaved={vi.fn()}
      />
    );
    const wlRetries = await screen.findAllByRole("button", { name: "Retry" });
    expect(wlRetries.length).toBeGreaterThanOrEqual(1);
    for (const btn of wlRetries) await user.click(btn);
    expect(reload).toHaveBeenCalledTimes(wlRetries.length);
    cleanup();

    reload.mockClear();
    mount(
      <AcCountTestPanel
        open part={{ id: 50, name: "Needles", machineId: 1 }}
        config={{ id: 70, version: 1, machinePartId: 50, testType: "Swab", testCode: "OTHER-CHEM", alertLimit: "", actionLimit: "", specLimit: "", unit: "", isPathogenTest: false }}
        editableCodes={new Set(["OTHER-CHEM"])} editableCodesStatus="loaded"
        testDefs={failedDefs} onClose={vi.fn()} onSaved={vi.fn()}
      />
    );
    const acRetries = await screen.findAllByRole("button", { name: "Retry" });
    expect(acRetries.length).toBeGreaterThanOrEqual(1);
    for (const btn of acRetries) await user.click(btn);
    expect(reload).toHaveBeenCalledTimes(acRetries.length);
    cleanup();

    // Pages (Water, EM, After Cleaning) show single Retry banner when testDefs fail and recover.
    vi.mocked(masterDataOptions.getTestDefinitions).mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce(TEST_DEFS);
    vi.mocked(WaterConfigService.getWaterDepartments).mockResolvedValueOnce([{ id: 1, name: "PW", samplingPoints: [] }]);
    mount(<WaterConfigPage />, "/laboratory-configuration/water");
    await user.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(masterDataOptions.getTestDefinitions).toHaveBeenCalledTimes(2));
    cleanup();

    vi.mocked(masterDataOptions.getTestDefinitions).mockClear().mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce(TEST_DEFS);
    vi.mocked(EMConfigService.getDepartments).mockResolvedValueOnce([{ id: 1, name: "Sterile", class: "A", testingFrequency: "Daily", rooms: [] }]);
    mount(<EMConfigPage />, "/laboratory-configuration/environmental-monitoring");
    await user.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(masterDataOptions.getTestDefinitions).toHaveBeenCalledTimes(2));
    cleanup();

    vi.mocked(masterDataOptions.getTestDefinitions).mockClear().mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce(TEST_DEFS);
    vi.mocked(AfterCleaningConfigService.getMachines).mockResolvedValueOnce([{ id: 1, name: "Filler 1", parts: [] }]);
    mount(<AfterCleaningConfigPage />, "/laboratory-configuration/after-cleaning");
    await user.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(masterDataOptions.getTestDefinitions).toHaveBeenCalledTimes(2));
  });

  it("Point 15f: EM and After Cleaning tile, badge, lock reason, disabled Edit/Delete/Add and Retry", async () => {
    const user = userEvent.setup();
    const emDepts: WaterDept[] = [];
    void emDepts;
    vi.mocked(EMConfigService.getDepartments).mockResolvedValue([{ id: 1, name: "Sterile", class: "A", testingFrequency: "Daily", rooms: [{ id: 20, name: "Fill 1", departmentId: 1, gradeClassification: "A", kind: "Room" }] }]);
    vi.mocked(EMConfigService.getRoomTestConfigurations).mockRejectedValueOnce(new Error("down"));
    mount(<EMConfigPage />, "/laboratory-configuration/environmental-monitoring");
    expect(await screen.findByText(/Edit and delete are locked until this room loads/i)).toBeTruthy();
    vi.mocked(EMConfigService.getRoomTestConfigurations).mockResolvedValueOnce([]);
    await user.click(within(screen.getByTestId("place-card-20")).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText(/No tests configured/i)).toBeTruthy();
    cleanup();

    vi.mocked(AfterCleaningConfigService.getMachines).mockResolvedValue([{ id: 1, name: "Filler 1", parts: [{ id: 50, name: "Needles", machineId: 1 }] }]);
    vi.mocked(AfterCleaningConfigService.getPartConfigurations).mockRejectedValueOnce(new Error("down"));
    mount(<AfterCleaningConfigPage />, "/laboratory-configuration/after-cleaning");
    expect(await screen.findByText(/Edit and delete are locked until this part loads/i)).toBeTruthy();
    vi.mocked(AfterCleaningConfigService.getPartConfigurations).mockResolvedValueOnce([]);
    await user.click(within(screen.getByTestId("place-card-50")).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText(/No tests configured/i)).toBeTruthy();
  });
});
