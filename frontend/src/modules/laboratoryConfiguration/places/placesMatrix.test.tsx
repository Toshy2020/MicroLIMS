import { useState } from "react";
import type { AxiosResponse } from "axios";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DraftGuard } from "../../../components/DraftGuard";
import { AuthProvider } from "../../../contexts/AuthContext";
import { LiveProvider } from "../../../contexts/LiveContext";
import { createFakeLiveConnection } from "../../../contexts/testing/fakeLiveConnection";
import type { TestDefinitionOption } from "../../../hooks/useTestDefinitions";
import { PERMISSIONS } from "../../../routes/routes";
import { signInForTest } from "../../../services/drafts/draftTestUtils";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { AcCountTestPanel, AcMachinePanel, AcPartPanel, AcPathogenPanel } from "../afterCleaning/components/AcPanels";
import { AfterCleaningConfigService } from "../afterCleaning/services/AfterCleaningConfigService";
import type { Machine, MachinePart, PartConfig } from "../afterCleaning/acConfigTypes";
import { EmDepartmentPanel, EmRoomPanel, EmTestConfigPanel } from "../environmentalMonitoring/components/EmPanels";
import { EMConfigService } from "../environmentalMonitoring/services/EMConfigService";
import type { EmDepartment, EmRoom, RoomTestConfig } from "../environmentalMonitoring/emConfigTypes";
import { WaterConfigPage } from "../water/WaterConfigPage";
import { EMConfigPage } from "../environmentalMonitoring/EMConfigPage";
import { WaterDepartmentPanel } from "../water/components/WaterDepartmentPanel";
import { WaterLocationPanel } from "../water/components/WaterLocationPanel";
import { WaterConfigService } from "../water/services/WaterConfigService";
import type { SamplingConfig, SamplingPoint, WaterDept } from "../water/waterConfigTypes";

vi.mock("../water/services/WaterConfigService", () => ({
  WaterConfigService: {
    getWaterDepartments: vi.fn(),
    getSamplingPoints: vi.fn(),
    getSamplingConfigurations: vi.fn(),
    updateWaterDepartment: vi.fn(),
    updateSamplingPoint: vi.fn(),
    updateSamplingConfiguration: vi.fn(),
    createSamplingConfiguration: vi.fn(),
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
    updateDepartment: vi.fn(),
    updateRoom: vi.fn(),
    updateRoomTestConfiguration: vi.fn(),
    createRoomsBatch: vi.fn(),
    createRoomTestConfigurationsBatch: vi.fn()
  }
}));
vi.mock("../afterCleaning/services/AfterCleaningConfigService", () => ({
  AfterCleaningConfigService: {
    getMachines: vi.fn(),
    getPartConfigurations: vi.fn(),
    updateMachine: vi.fn(),
    updateMachinePart: vi.fn(),
    updatePartConfiguration: vi.fn(),
    createPartConfiguration: vi.fn(),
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
  { id: 3, code: "PATH-B", displayName: "Pathogen B", isActive: true, workflowType: "Observation", section: { id: 1, name: "Microbiology", code: "MICRO" } }
];
const testDefsProp = { options: TEST_DEFS, error: false, loading: false, reload: vi.fn().mockResolvedValue(undefined) };

const waterDept: WaterDept = { id: 1, version: 1, name: "Purified", samplingPoints: [] };
const waterPoint: SamplingPoint = { id: 10, version: 1, code: "PW-01", location: "Loop A", testingFrequency: "Weekly", assignedTestCodes: ["TAMC"], waterDepartmentId: 1 };
const waterCfg: SamplingConfig = { id: 101, version: 1, waterSamplingPointId: 10, testCode: "TAMC", alertLimit: "10", actionLimit: "20", specLimit: "30", unit: "CFU/mL" };
const emDept: EmDepartment = { id: 2, version: 1, name: "Suite A", class: "A", testingFrequency: "Daily", rooms: [] };
const emRoom: EmRoom = { id: 20, version: 1, name: "Fill 1", departmentId: 2, gradeClassification: "Grade A", gradeId: 1, kind: "Room" };
const emDeptWithRooms: EmDepartment = { ...emDept, rooms: [emRoom, { id: 21, version: 1, name: "Corridor", departmentId: 2, gradeClassification: "Grade B", gradeId: 2, kind: "Room" }] };
const emCfg: RoomTestConfig = { id: 30, version: 1, roomId: 20, testType: "PassiveAirSample", testCode: "TAMC", alertLimit: "1", actionLimit: "2", specLimit: "5", unit: "CFU/plate" };
const acMachine: Machine = { id: 3, version: 1, name: "Filler 1", parts: [] };
const acPart: MachinePart = { id: 50, version: 1, name: "Needles", machineId: 3 };
const acMachines: Machine[] = [{ ...acMachine, parts: [acPart] }, { id: 4, version: 1, name: "Capper 2", parts: [] }];
const acCountCfg: PartConfig = { id: 60, version: 1, machinePartId: 50, testType: "Swab", testCode: "TAMC", alertLimit: "5", actionLimit: "10", specLimit: "20", isPathogenTest: false, unit: "CFU/25 cm2" };
const acPathCfg: PartConfig = { id: 70, version: 1, machinePartId: 50, testType: "PathogenPresenceAbsence", testCode: "PATH-A", alertLimit: "", actionLimit: "", specLimit: "", isPathogenTest: true, unit: "" };

function mountPanel(ui: React.ReactElement, path = "/") {
  localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.MASTER_DATA_MANAGE, PERMISSIONS.AUDIT_VIEW]));
  const connection = createFakeLiveConnection();
  const router = createMemoryRouter(
    [
      { path: path.split("?")[0], element: <><Link to="/other">Leave</Link>{ui}</> },
      { path: "/other", element: <div>Other page</div> }
    ],
    { initialEntries: [path] }
  );
  const res = render(
    <PinnedLightTheme>
      <AuthProvider>
        <LiveProvider connection={connection}>
          <RouterProvider router={router} />
        </LiveProvider>
      </AuthProvider>
    </PinnedLightTheme>
  );
  return { ...res, router, connection };
}

beforeEach(() => {
  localStorage.clear();
  signInForTest(7);
  localStorage.setItem("microlims_token", "h.e30=.s");
  localStorage.setItem("microlims_user_id", "7");
  vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue(TEST_DEFS);
  vi.mocked(masterDataOptions.getEditableTestCodes).mockResolvedValue(["TAMC", "PATH-A", "PATH-B"]);
  vi.mocked(EMConfigService.getEmGradeOptions).mockResolvedValue({ isMappingComplete: true, grades: [{ id: 1, name: "Grade A", order: 1 }, { id: 2, name: "Grade B", order: 2 }] });
  vi.mocked(WaterConfigService.getWaterDepartments).mockResolvedValue([{ ...waterDept, samplingPoints: [waterPoint] }, { id: 9, version: 1, name: "WFI", samplingPoints: [] }]);
  vi.mocked(WaterConfigService.getSamplingConfigurations).mockResolvedValue([waterCfg]);
  vi.mocked(EMConfigService.getDepartments).mockResolvedValue([emDeptWithRooms, { id: 8, version: 1, name: "Suite B", class: "B", testingFrequency: "Weekly", rooms: [] }]);
  vi.mocked(EMConfigService.getRoomTestConfigurations).mockResolvedValue([emCfg]);
  vi.mocked(WaterConfigService.updateWaterDepartment).mockResolvedValue({ ...waterDept, version: 2 });
  vi.mocked(WaterConfigService.updateSamplingPoint).mockResolvedValue({ ...waterPoint, version: 2 });
  vi.mocked(EMConfigService.updateDepartment).mockResolvedValue({ ...emDept, version: 2 });
  vi.mocked(EMConfigService.updateRoom).mockResolvedValue({ ...emRoom, version: 2 });
  vi.mocked(EMConfigService.updateRoomTestConfiguration).mockResolvedValue({ ...emCfg, version: 2 });
  vi.mocked(AfterCleaningConfigService.updateMachine).mockResolvedValue({ ...acMachine, version: 2 });
  vi.mocked(AfterCleaningConfigService.updateMachinePart).mockResolvedValue({ ...acPart, version: 2 });
  vi.mocked(AfterCleaningConfigService.updatePartConfiguration).mockResolvedValue({ ...acCountCfg, version: 2 });
  vi.mocked(AfterCleaningConfigService.createPartConfiguration).mockResolvedValue({ id: 71, version: 1 });
  vi.mocked(AfterCleaningConfigService.deletePartConfiguration).mockResolvedValue({ data: undefined } as AxiosResponse);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

const VERSION_WINDOWS: Array<{
  name: string;
  renderOpen: (version: number) => React.ReactElement;
  assertSentVersion: (version: number) => void;
  ready?: () => Promise<void>;
}> = [
  {
    name: "WaterDepartmentPanel",
    renderOpen: (version) => <WaterDepartmentPanel open dept={{ ...waterDept, version }} onClose={vi.fn()} onSaved={vi.fn()} />,
    assertSentVersion: (v) => expect(WaterConfigService.updateWaterDepartment).toHaveBeenCalledWith(1, "Purified", v)
  },
  {
    name: "WaterLocationPanel",
    renderOpen: (version) => (
      <WaterLocationPanel
        open point={{ ...waterPoint, version }} defaultDepartmentId={1} departments={[waterDept]} configs={[waterCfg]}
        isCountTest={(c) => c === "TAMC"} editableCodes={new Set(["TAMC"])} editableCodesStatus="loaded" testDefs={testDefsProp}
        onClose={vi.fn()} onSaved={vi.fn()}
      />
    ),
    assertSentVersion: (v) => expect(WaterConfigService.updateSamplingPoint).toHaveBeenCalledWith(10, "PW-01", "Loop A", expect.anything(), ["TAMC"], 1, v, expect.anything())
  },
  {
    name: "EmDepartmentPanel",
    renderOpen: (version) => <EmDepartmentPanel open dept={{ ...emDept, version }} onClose={vi.fn()} onSaved={vi.fn()} />,
    assertSentVersion: (v) => expect(EMConfigService.updateDepartment).toHaveBeenCalledWith(2, "Suite A", "A", expect.anything(), v, expect.anything())
  },
  {
    name: "EmRoomPanel",
    renderOpen: (version) => <EmRoomPanel open room={{ ...emRoom, version }} defaultDepartmentId={2} departments={[emDeptWithRooms]} onClose={vi.fn()} onSaved={vi.fn()} />,
    ready: async () => { await waitFor(() => expect(EMConfigService.getEmGradeOptions).toHaveBeenCalled()); },
    assertSentVersion: (v) => expect(EMConfigService.updateRoom).toHaveBeenCalledWith(20, "Fill 1", 2, "Grade A", v, expect.anything())
  },
  {
    name: "EmTestConfigPanel",
    renderOpen: (version) => <EmTestConfigPanel open room={emRoom} config={{ ...emCfg, version }} testDefs={testDefsProp} onClose={vi.fn()} onSaved={vi.fn()} />,
    assertSentVersion: (v) => expect(EMConfigService.updateRoomTestConfiguration).toHaveBeenCalledWith(30, "PassiveAirSample", "TAMC", "1", "2", "5", "CFU/plate", v)
  },
  {
    name: "AcMachinePanel",
    renderOpen: (version) => <AcMachinePanel open machine={{ ...acMachine, version }} onClose={vi.fn()} onSaved={vi.fn()} />,
    assertSentVersion: (v) => expect(AfterCleaningConfigService.updateMachine).toHaveBeenCalledWith(3, "Filler 1", v)
  },
  {
    name: "AcPartPanel",
    renderOpen: (version) => <AcPartPanel open part={{ ...acPart, version }} defaultMachineId={3} machines={acMachines} onClose={vi.fn()} onSaved={vi.fn()} />,
    assertSentVersion: (v) => expect(AfterCleaningConfigService.updateMachinePart).toHaveBeenCalledWith(50, "Needles", 3, v)
  },
  {
    name: "AcCountTestPanel",
    renderOpen: (version) => (
      <AcCountTestPanel
        open part={acPart} config={{ ...acCountCfg, version }} editableCodes={new Set(["TAMC"])} editableCodesStatus="loaded" testDefs={testDefsProp}
        onClose={vi.fn()} onSaved={vi.fn()}
      />
    ),
    assertSentVersion: (v) => expect(AfterCleaningConfigService.updatePartConfiguration).toHaveBeenCalledWith(60, "Swab", "TAMC", "5", "10", "20", false, "CFU/25 cm2", v, undefined)
  }
];

describe("Point 15a: opened version kept across real refresh under open window (all 9 windows)", () => {
  it.each(VERSION_WINDOWS)("$name keeps opened version 1 after parent prop refreshes to version 99", async ({ renderOpen, assertSentVersion, ready }) => {
    const user = userEvent.setup();
    let triggerRefresh!: () => void;
    function VersionRefreshHost() {
      const [ver, setVer] = useState(1);
      triggerRefresh = () => setVer(99);
      return renderOpen(ver);
    }
    mountPanel(<VersionRefreshHost />);
    if (ready) await ready();
    // Simulate a real background refresh replacing the opened prop with version 99 while panel stays open (same router instance!).
    act(() => { triggerRefresh(); });
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => assertSentVersion(1));
  });

  it("AcPathogenPanel keeps user selection across background configs prop refresh", async () => {
    const user = userEvent.setup();
    let triggerRefresh!: () => void;
    function PathogenRefreshHost() {
      const [cfgs, setCfgs] = useState<PartConfig[]>([acPathCfg]);
      triggerRefresh = () => setCfgs([]);
      return (
        <AcPathogenPanel open part={acPart} configs={cfgs} editableCodes={new Set(["PATH-A", "PATH-B"])} editableCodesStatus="loaded" testDefs={testDefsProp} onClose={vi.fn()} onSaved={vi.fn()} />
      );
    }
    mountPanel(<PathogenRefreshHost />);
    const combo = screen.getByRole("combobox");
    await user.click(combo);
    await user.click(await screen.findByRole("option", { name: /Pathogen B/i }));
    act(() => { triggerRefresh(); });
    await user.click(screen.getByRole("button", { name: "Save pathogen tests" }));
    await waitFor(() => expect(AfterCleaningConfigService.createPartConfiguration).toHaveBeenCalledWith(50, "Pathogen", "PATH-B", "", "", "", true, ""));
    expect(AfterCleaningConfigService.createPartConfiguration).not.toHaveBeenCalledWith(50, "Pathogen", "PATH-A", "", "", "", true, "");
  });
});

describe("Point 15b: reload merges server-only changes, shows conflict & keeps own value, sends fresh version", () => {
  it.each([
    {
      name: "WaterDepartmentPanel",
      signalKey: "waterDepartment:1",
      setup: () => vi.mocked(WaterConfigService.getWaterDepartments).mockResolvedValue([{ ...waterDept, version: 2, name: "Purified Server" }]),
      ui: () => <WaterDepartmentPanel open dept={waterDept} onClose={vi.fn()} onSaved={vi.fn()} />,
      edit: async (u: ReturnType<typeof userEvent.setup>) => { await u.type(screen.getByLabelText(/^Name/i), " Mine"); },
      check: () => { expect(screen.getByText(/Saved value: Purified Server/i)).toBeTruthy(); expect((screen.getByLabelText(/^Name/i) as HTMLInputElement).value).toBe("Purified Mine"); },
      verifySave: () => expect(WaterConfigService.updateWaterDepartment).toHaveBeenCalledWith(1, "Purified Mine", 2)
    },
    {
      name: "EmDepartmentPanel",
      signalKey: "department:2",
      setup: () => vi.mocked(EMConfigService.getDepartments).mockResolvedValue([{ ...emDept, version: 2, name: "Suite Server", class: "B" }]),
      ui: () => <EmDepartmentPanel open dept={emDept} onClose={vi.fn()} onSaved={vi.fn()} />,
      edit: async (u: ReturnType<typeof userEvent.setup>) => { await u.type(screen.getByLabelText(/^Name/i), " Mine"); },
      check: () => { expect(screen.getByText(/Saved value: Suite Server/i)).toBeTruthy(); expect((screen.getByLabelText(/^Class/i) as HTMLInputElement).value).toBe("B"); },
      verifySave: () => expect(EMConfigService.updateDepartment).toHaveBeenCalledWith(2, "Suite A Mine", "B", expect.anything(), 2, expect.anything())
    },
    {
      name: "EmTestConfigPanel",
      signalKey: "roomTestConfiguration:30",
      setup: () => vi.mocked(EMConfigService.getRoomTestConfigurations).mockResolvedValue([{ ...emCfg, version: 2, alertLimit: "9", unit: "CFU/m3" }]),
      ui: () => <EmTestConfigPanel open room={emRoom} config={emCfg} testDefs={testDefsProp} onClose={vi.fn()} onSaved={vi.fn()} />,
      edit: async (u: ReturnType<typeof userEvent.setup>) => { const a = document.getElementById("em-limit-alert")!; await u.clear(a); await u.type(a, "4"); },
      // Point 1 (fixes-3): limits are ONE atomic group — own group stays whole (4 / 2 / 5 CFU/plate), saved group shown as conflict.
      check: () => {
        expect((document.getElementById("em-limit-alert") as HTMLInputElement).value).toBe("4");
        expect((document.getElementById("em-limit-unit") as HTMLInputElement).value).toBe("CFU/plate");
        expect(screen.getByText(/9 \/ 2 \/ 5 CFU\/m3/i)).toBeTruthy();
      },
      verifySave: () => expect(EMConfigService.updateRoomTestConfiguration).toHaveBeenCalledWith(30, "PassiveAirSample", "TAMC", "4", "2", "5", "CFU/plate", 2)
    },
    {
      name: "AcMachinePanel",
      signalKey: "machine:3",
      setup: () => vi.mocked(AfterCleaningConfigService.getMachines).mockResolvedValue([{ ...acMachine, version: 2, name: "Filler Server" }]),
      ui: () => <AcMachinePanel open machine={acMachine} onClose={vi.fn()} onSaved={vi.fn()} />,
      edit: async (u: ReturnType<typeof userEvent.setup>) => { await u.type(screen.getByLabelText(/^Machine name/i), " Mine"); },
      check: () => { expect(screen.getByText(/Saved value: Filler Server/i)).toBeTruthy(); expect((screen.getByLabelText(/^Machine name/i) as HTMLInputElement).value).toBe("Filler 1 Mine"); },
      verifySave: () => expect(AfterCleaningConfigService.updateMachine).toHaveBeenCalledWith(3, "Filler 1 Mine", 2)
    },
    {
      name: "AcPartPanel",
      signalKey: "machinePart:50",
      setup: () => vi.mocked(AfterCleaningConfigService.getMachines).mockResolvedValue([{ ...acMachine, parts: [{ ...acPart, version: 2, name: "Needles Server", machineId: 4 }] }, { id: 4, version: 1, name: "Capper 2", parts: [] }]),
      ui: () => <AcPartPanel open part={acPart} defaultMachineId={3} machines={acMachines} onClose={vi.fn()} onSaved={vi.fn()} />,
      edit: async (u: ReturnType<typeof userEvent.setup>) => { await u.type(screen.getByLabelText(/^Part name/i), " Mine"); },
      check: () => { expect(screen.getByText(/Saved value: Needles Server/i)).toBeTruthy(); expect(screen.getByRole("combobox", { name: /Machine/i }).textContent).toMatch(/Capper 2/i); },
      verifySave: () => expect(AfterCleaningConfigService.updateMachinePart).toHaveBeenCalledWith(50, "Needles Mine", 4, 2)
    }
  ])("$name merges untouched fields, flags conflict, keeps own edit, sends fresh version", async ({ signalKey, setup, ui, edit, check, verifySave }) => {
    const user = userEvent.setup();
    setup();
    const { connection } = mountPanel(ui());
    await edit(user);
    act(() => connection.emitSignal({ kind: "record", key: signalKey, actorUserId: 99 }));
    await user.click(await screen.findByRole("button", { name: "Reload" }));
    await waitFor(check);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(verifySave);
  });

  it("EmTestConfigPanel: A changes only action and B changes only alert -> whole group kept, conflict shown", async () => {
    const user = userEvent.setup();
    vi.mocked(EMConfigService.getRoomTestConfigurations).mockResolvedValue([
      { ...emCfg, version: 2, alertLimit: "8" }
    ]);
    const { connection } = mountPanel(
      <EmTestConfigPanel open room={emRoom} config={emCfg} testDefs={testDefsProp} onClose={vi.fn()} onSaved={vi.fn()} />
    );
    const action = document.getElementById("em-limit-action") as HTMLInputElement;
    await user.clear(action);
    await user.type(action, "9");
    act(() => connection.emitSignal({ kind: "record", key: "roomTestConfiguration:30", actorUserId: 99 }));
    await user.click(await screen.findByRole("button", { name: "Reload" }));
    expect((document.getElementById("em-limit-alert") as HTMLInputElement).value).toBe("1");
    expect((document.getElementById("em-limit-action") as HTMLInputElement).value).toBe("9");
    expect(await screen.findByText(/8 \/ 2 \/ 5 CFU\/plate/i)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(EMConfigService.updateRoomTestConfiguration).toHaveBeenCalledWith(30, "PassiveAirSample", "TAMC", "1", "9", "5", "CFU/plate", 2)
    );
  });
});

describe("Point 15c & Point 9: Cancel asks, leaving page asks, Discard closes and clears state (all 9 windows + pasted rows)", () => {
  const dirtyPanels: Array<{ name: string; ui: (onClose: () => void, onDirty: (d: boolean) => void) => React.ReactElement; typeDirty: (u: ReturnType<typeof userEvent.setup>) => Promise<void> }> = [
    { name: "WaterDepartmentPanel", ui: (c, d) => <WaterDepartmentPanel open dept={waterDept} onClose={c} onSaved={vi.fn()} onDirtyChange={d} />, typeDirty: async (u) => { await u.type(screen.getByLabelText(/^Name/i), " X"); } },
    { name: "WaterLocationPanel", ui: (c, d) => <WaterLocationPanel open point={waterPoint} defaultDepartmentId={1} departments={[waterDept]} configs={[waterCfg]} isCountTest={(x) => x === "TAMC"} editableCodes={new Set(["TAMC"])} editableCodesStatus="loaded" testDefs={testDefsProp} onClose={c} onSaved={vi.fn()} onDirtyChange={d} />, typeDirty: async (u) => { await u.type(screen.getByLabelText(/^Point name/i), " X"); } },
    { name: "EmDepartmentPanel", ui: (c, d) => <EmDepartmentPanel open dept={emDept} onClose={c} onSaved={vi.fn()} onDirtyChange={d} />, typeDirty: async (u) => { await u.type(screen.getByLabelText(/^Name/i), " X"); } },
    { name: "EmRoomPanel", ui: (c, d) => <EmRoomPanel open room={emRoom} defaultDepartmentId={2} departments={[emDeptWithRooms]} onClose={c} onSaved={vi.fn()} onDirtyChange={d} />, typeDirty: async (u) => { await waitFor(() => expect(EMConfigService.getEmGradeOptions).toHaveBeenCalled()); await u.type(screen.getByLabelText(/^Room name/i), " X"); } },
    { name: "EmTestConfigPanel", ui: (c, d) => <EmTestConfigPanel open room={emRoom} config={emCfg} testDefs={testDefsProp} onClose={c} onSaved={vi.fn()} onDirtyChange={d} />, typeDirty: async (u) => { await u.type(document.getElementById("em-limit-alert")!, "9"); } },
    { name: "AcMachinePanel", ui: (c, d) => <AcMachinePanel open machine={acMachine} onClose={c} onSaved={vi.fn()} onDirtyChange={d} />, typeDirty: async (u) => { await u.type(screen.getByLabelText(/^Machine name/i), " X"); } },
    { name: "AcPartPanel", ui: (c, d) => <AcPartPanel open part={acPart} defaultMachineId={3} machines={acMachines} onClose={c} onSaved={vi.fn()} onDirtyChange={d} />, typeDirty: async (u) => { await u.type(screen.getByLabelText(/^Part name/i), " X"); } },
    { name: "AcCountTestPanel", ui: (c, d) => <AcCountTestPanel open part={acPart} config={acCountCfg} editableCodes={new Set(["TAMC"])} editableCodesStatus="loaded" testDefs={testDefsProp} onClose={c} onSaved={vi.fn()} onDirtyChange={d} />, typeDirty: async (u) => { await u.type(document.getElementById("ac-limit-alert")!, "9"); } },
    { name: "AcPathogenPanel", ui: (c, d) => <AcPathogenPanel open part={acPart} configs={[acPathCfg]} editableCodes={new Set(["PATH-A", "PATH-B"])} editableCodesStatus="loaded" testDefs={testDefsProp} onClose={c} onSaved={vi.fn()} onDirtyChange={d} />, typeDirty: async (u) => { const cb = screen.getByRole("combobox"); await u.click(cb); await u.click(await screen.findByRole("option", { name: /Pathogen B/i })); } }
  ];

  it.each(dirtyPanels)("$name: Cancel asks before discarding; leaving page asks and Discard calls onDiscard", async ({ ui, typeDirty }) => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onDiscard = vi.fn();
    function DirtyHost() {
      const [dirty, setDirty] = useState(false);
      return (
        <>
          {ui(onClose, setDirty)}
          <DraftGuard dirty={dirty} onDiscard={onDiscard} />
        </>
      );
    }
    const { router } = mountPanel(<DirtyHost />);
    await typeDirty(user);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText(/Discard unsaved changes|Discard entries/i)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).not.toHaveBeenCalled();

    // Leaving page triggers DraftGuard and confirming Discard calls onDiscard.
    await act(async () => { await router.navigate("/other"); });
    expect(await screen.findByText(/Discard unsaved changes/i)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  it("Water pending pasted rows do NOT block switching system, DO ask on Discard and leaving page", async () => {
    const user = userEvent.setup();
    const { router } = mountPanel(<WaterConfigPage />, "/laboratory-configuration/water");
    await screen.findAllByRole("button", { name: /Purified/i });
    await user.click(screen.getByRole("button", { name: "Paste points" }));
    const pasteBox = screen.getByLabelText(/Paste/i);
    await user.click(pasteBox);
    await user.paste("PW-99\tPurified\tSink\tDaily\tTAMC");
    await user.click(await screen.findByRole("button", { name: "Accept" }));

    // Switching water system is NOT blocked by pending pasted rows.
    await user.click(screen.getByRole("button", { name: /WFI/i }));
    expect(screen.queryByText(/Discard unsaved changes|Discard entries/i)).toBeNull();

    // Discard pasted rows asks first.
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(await screen.findByText(/Discard unsaved changes|Discard entries/i)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    // Leaving page asks.
    await act(async () => { await router.navigate("/other"); });
    expect(await screen.findByText(/Discard unsaved changes/i)).toBeTruthy();
  });

  it("EM pending pasted rooms and configs ask on Discard and leaving page, do not block switching department", async () => {
    const user = userEvent.setup();
    const { router } = mountPanel(<EMConfigPage />, "/laboratory-configuration/environmental-monitoring");
    await screen.findAllByRole("button", { name: /Suite A/i });
    await user.click(screen.getByRole("button", { name: "Paste rooms" }));
    const box = screen.getByLabelText(/Paste/i);
    await user.click(box);
    await user.paste("Fill 9\tSuite A\tA\tRoom\t\tDaily");
    await user.click(await screen.findByRole("button", { name: "Accept" }));

    await user.click(screen.getByRole("button", { name: /Suite B/i }));
    expect(screen.queryByText(/Discard unsaved changes|Discard entries/i)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(await screen.findByText(/Discard unsaved changes|Discard entries/i)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await act(async () => { await router.navigate("/other"); });
    expect(await screen.findByText(/Discard unsaved changes/i)).toBeTruthy();
  });

  it("EM pending pasted test configurations ask on Discard and leaving page, do not block switching department", async () => {
    const user = userEvent.setup();
    const { router } = mountPanel(<EMConfigPage />, "/laboratory-configuration/environmental-monitoring");
    await screen.findAllByRole("button", { name: /Suite A/i });
    await user.click(screen.getByRole("button", { name: "Paste test configurations" }));
    const box = screen.getByLabelText(/Paste test configuration rows/i);
    await user.click(box);
    await user.paste("Corridor\tActiveAirSample\tTAMC\t1\t2\t5\tCFU/m3");
    await user.click(await screen.findByRole("button", { name: "Accept" }));

    await user.click(screen.getByRole("button", { name: /Suite B/i }));
    expect(screen.queryByText(/Discard unsaved changes|Discard entries/i)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(await screen.findByText(/Discard unsaved changes|Discard entries/i)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await act(async () => { await router.navigate("/other"); });
    expect(await screen.findByText(/Discard unsaved changes/i)).toBeTruthy();
  });

  it("WaterLocationPanel lab frequency Cancel asks when dirty", async () => {
    const user = userEvent.setup();
    mountPanel(
      <WaterLocationPanel
        open point={waterPoint} defaultDepartmentId={1} departments={[waterDept]} configs={[waterCfg]}
        isCountTest={(x) => x === "TAMC"} editableCodes={new Set(["TAMC"])} editableCodesStatus="loaded" testDefs={testDefsProp}
        onClose={vi.fn()} onSaved={vi.fn()}
      />
    );
    const labRow = within(await screen.findByTestId("lab-freq-row-MICRO"));
    await user.click(labRow.getByRole("button", { name: /^Edit$/i }));
    await user.click(labRow.getByRole("combobox", { name: /Frequency|Repeat|Schedule/i }));
    await user.click(await screen.findByRole("option", { name: /Daily/i }));
    await user.click(labRow.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText(/Discard unsaved changes|Discard entries/i)).toBeTruthy();
  });

  it("WaterLocationPanel point-level reload merges untouched code, flags conflict on location, sends fresh point version", async () => {
    const user = userEvent.setup();
    vi.mocked(WaterConfigService.getSamplingPoints).mockResolvedValue([
      { ...waterPoint, version: 4, code: "PW-01-SRV", location: "Loop Server" }
    ]);
    vi.mocked(WaterConfigService.getSamplingConfigurations).mockResolvedValue([{ ...waterCfg, version: 2 }]);
    vi.mocked(WaterConfigService.updateSamplingPoint).mockResolvedValue({ ...waterPoint, version: 5 });
    const { connection } = mountPanel(
      <WaterLocationPanel
        open point={waterPoint} defaultDepartmentId={1} departments={[waterDept]} configs={[waterCfg]}
        isCountTest={(x) => x === "TAMC"} editableCodes={new Set(["TAMC"])} editableCodesStatus="loaded" testDefs={testDefsProp}
        onClose={vi.fn()} onSaved={vi.fn()}
      />
    );
    const loc = screen.getByLabelText(/^Point name/i);
    await user.clear(loc);
    await user.type(loc, "Loop Mine");
    act(() => connection.emitSignal({ kind: "record", key: "waterSamplingPoint:10", actorUserId: 99 }));
    await user.click(await screen.findByRole("button", { name: "Reload" }));
    await waitFor(() => expect((screen.getByLabelText(/^Point code/i) as HTMLInputElement).value).toBe("PW-01-SRV"));
    expect((screen.getByLabelText(/^Point name/i) as HTMLInputElement).value).toBe("Loop Mine");
    expect(await screen.findByText(/Saved value: Loop Server/i)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(WaterConfigService.updateSamplingPoint).toHaveBeenCalledWith(10, "PW-01-SRV", "Loop Mine", expect.anything(), ["TAMC"], 1, 4, expect.anything())
    );
  });
});
