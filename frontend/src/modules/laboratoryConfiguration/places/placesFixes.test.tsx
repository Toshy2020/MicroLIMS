import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, AxiosHeaders } from "axios";
import { useState } from "react";
import { createMemoryRouter, Link, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChemistryLimitFields, type LimitValues } from "../../../components/configHierarchy";
import { AuthProvider } from "../../../contexts/AuthContext";
import { LiveProvider } from "../../../contexts/LiveContext";
import { createFakeLiveConnection } from "../../../contexts/testing/fakeLiveConnection";
import type { TestDefinitionOption } from "../../../hooks/useTestDefinitions";
import { PERMISSIONS } from "../../../routes/routes";
import { signInForTest } from "../../../services/drafts/draftTestUtils";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { AfterCleaningConfigPage } from "../afterCleaning/AfterCleaningConfigPage";
import { AcCountTestPanel, AcMachinePanel, AcPartPanel, AcPathogenPanel } from "../afterCleaning/components/AcPanels";
import { AcPartCard } from "../afterCleaning/components/AcPartCard";
import { AfterCleaningConfigService } from "../afterCleaning/services/AfterCleaningConfigService";
import { EMConfigPage } from "../environmentalMonitoring/EMConfigPage";
import { EmDepartmentPanel, EmRoomPanel, EmTestConfigPanel } from "../environmentalMonitoring/components/EmPanels";
import { EMConfigService } from "../environmentalMonitoring/services/EMConfigService";
import { WaterConfigPage } from "../water/WaterConfigPage";
import { WaterDepartmentPanel } from "../water/components/WaterDepartmentPanel";
import { WaterLocationList } from "../water/components/WaterLocationList";
import { WaterLocationPanel } from "../water/components/WaterLocationPanel";
import { WaterConfigService } from "../water/services/WaterConfigService";
import type { SamplingConfig, SamplingPoint, WaterDept } from "../water/waterConfigTypes";

vi.mock("../water/services/WaterConfigService", () => ({
  WaterConfigService: {
    getWaterDepartments: vi.fn(),
    getSamplingPoints: vi.fn(),
    getSamplingConfigurations: vi.fn(),
    createWaterDepartment: vi.fn(),
    updateWaterDepartment: vi.fn(),
    deleteWaterDepartment: vi.fn(),
    createSamplingPoint: vi.fn(),
    updateSamplingPoint: vi.fn(),
    deleteSamplingPoint: vi.fn(),
    createSamplingConfiguration: vi.fn(),
    updateSamplingConfiguration: vi.fn(),
    deleteSamplingConfiguration: vi.fn(),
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
    createRoom: vi.fn(),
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
    createMachinePart: vi.fn(),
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
  { id: 2, code: "UV-CHEM", displayName: "UV Chem", isActive: true, workflowType: "Measurement", cleaningTechnique: "UV", section: { id: 2, name: "Physicochemical", code: "FP" } },
  { id: 3, code: "COND", displayName: "Conductivity", isActive: true, workflowType: "Measurement", cleaningTechnique: "UV", section: { id: 2, name: "Physicochemical", code: "FP" } },
  { id: 4, code: "PH", displayName: "pH", isActive: true, workflowType: "Measurement", cleaningTechnique: "UV", section: { id: 2, name: "Physicochemical", code: "FP" } },
  { id: 5, code: "PATH-A", displayName: "Pathogen A", isActive: true, workflowType: "Observation", section: { id: 1, name: "Microbiology", code: "MICRO" } },
  { id: 6, code: "PATH-B", displayName: "Pathogen B", isActive: true, workflowType: "Observation", section: { id: 1, name: "Microbiology", code: "MICRO" } }
];

const WATER_DEPTS: WaterDept[] = [
  {
    id: 1,
    version: 2,
    name: "Purified water loop A",
    samplingPoints: [
      { id: 10, version: 5, code: "PW-01", location: "Filling line 1", testingFrequency: "Weekly", assignedTestCodes: ["TAMC", "COND"], waterDepartmentId: 1 },
      { id: 11, version: 3, code: "PW-02", location: "Tank return", testingFrequency: "Weekly", assignedTestCodes: ["TAMC"], waterDepartmentId: 1 }
    ]
  }
];

function makeApiError(message: string, status = 400): AxiosError {
  return new AxiosError(message, "ERR_BAD_REQUEST", undefined, undefined, {
    data: { message },
    status,
    statusText: status === 409 ? "Conflict" : "Bad Request",
    headers: {},
    config: { headers: new AxiosHeaders() }
  });
}

function renderWithHost(node: React.ReactElement, path = "/") {
  localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.MASTER_DATA_MANAGE, PERMISSIONS.AUDIT_VIEW]));
  const connection = createFakeLiveConnection();
  const router = createMemoryRouter(
    [
      { path: path.split("?")[0], element: <><Link to="/other">Leave</Link>{node}</> },
      { path: "/other", element: <div data-testid="other-page">Other page</div> }
    ],
    { initialEntries: [path] }
  );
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

function ChemLimitHarness({ initial, onChange }: { initial: LimitValues; onChange: (v: LimitValues) => void }) {
  const [val, setVal] = useState<LimitValues>(initial);
  return (
    <ChemistryLimitFields
      idPrefix="chem"
      value={val}
      onChange={(next) => {
        setVal(next);
        onChange(next);
      }}
    />
  );
}

beforeEach(() => {
  localStorage.clear();
  signInForTest(7);
  localStorage.setItem("microlims_token", "h.e30=.s");
  localStorage.setItem("microlims_user_id", "7");
  vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue(TEST_DEFS);
  vi.mocked(masterDataOptions.getEditableTestCodes).mockResolvedValue(["TAMC", "UV-CHEM", "COND", "PH", "PATH-A", "PATH-B"]);
  vi.mocked(WaterConfigService.getWaterDepartments).mockResolvedValue(WATER_DEPTS);
  vi.mocked(WaterConfigService.getSamplingConfigurations).mockResolvedValue([]);
  vi.mocked(EMConfigService.getEmGradeOptions).mockResolvedValue({
    isMappingComplete: true,
    grades: [
      { id: 1, name: "Grade A", order: 1 },
      { id: 2, name: "Grade B", order: 2 }
    ]
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

describe("Batch 4 review fixes (Points 1, 2, 4, 5, 6, 7, 9, 10, 14)", () => {
  it("Point 1: AcCountTestPanel merges ALL chemistry limit fields and shows readable conflict", async () => {
    const user = userEvent.setup();
    const part = { id: 50, name: "Needles", machineId: 1, version: 1 };
    const opened = {
      id: 70,
      version: 1,
      machinePartId: 50,
      testType: "Swab",
      testCode: "UV-CHEM",
      alertLimit: "",
      actionLimit: "",
      specLimit: "1-10",
      unit: "mg/L",
      isPathogenTest: false,
      limitType: "Range" as const,
      lowerLimit: 1,
      upperLimit: 10,
      lowerInclusive: true,
      upperInclusive: true,
      expectedResultText: ""
    };
    const fresh = {
      ...opened,
      version: 2,
      testType: "Rinse",
      unit: "ppm",
      limitType: "NotMoreThan" as const,
      lowerLimit: null,
      upperLimit: 15,
      lowerInclusive: false,
      upperInclusive: false,
      expectedResultText: "No peaks"
    };
    vi.mocked(AfterCleaningConfigService.getPartConfigurations).mockResolvedValue([fresh]);
    vi.mocked(AfterCleaningConfigService.updatePartConfiguration).mockResolvedValue({ ...fresh, version: 3 });

    const { connection } = renderWithHost(
      <AcCountTestPanel
        open
        part={part}
        config={opened}
        editableCodes={new Set(["UV-CHEM"])}
        editableCodesStatus="loaded"
        testDefs={{ options: TEST_DEFS, error: false, loading: false, reload: vi.fn() }}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );

    const upper = document.getElementById("ac-limit-upper") as HTMLInputElement;
    await user.clear(upper);
    await user.type(upper, "20");

    act(() => connection.emitSignal({ kind: "record", key: "machinePartConfiguration:70", actorUserId: 99 }));
    await user.click(await screen.findByRole("button", { name: "Reload" }));

    // Point 3: limit group is atomic — user's whole group stays visible, saved group shown as one conflict (never mixed).
    expect(await screen.findByText(/Not more than 15 ppm/i)).toBeTruthy();
    expect((document.getElementById("ac-limit-upper") as HTMLInputElement).value).toBe("20");
    expect((document.getElementById("ac-limit-unit") as HTMLInputElement).value).toBe("mg/L");

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(AfterCleaningConfigService.updatePartConfiguration).toHaveBeenCalledWith(
        70,
        "Rinse",
        "UV-CHEM",
        "",
        "",
        expect.anything(),
        false,
        "mg/L",
        2,
        expect.objectContaining({ limitType: "Range", lowerLimit: 1, upperLimit: 20 })
      )
    );
  });

  it("Point 2: WaterDepartmentPanel 409 offers Reload the latest version; EmDepartmentPanel deleted locks Save", async () => {
    const user = userEvent.setup();
    const dept: WaterDept = { id: 3, version: 1, name: "Purified", samplingPoints: [] };
    vi.mocked(WaterConfigService.updateWaterDepartment)
      .mockRejectedValueOnce(makeApiError("Changed by another user", 409))
      .mockResolvedValueOnce({ ...dept, version: 3 });
    vi.mocked(WaterConfigService.getWaterDepartments).mockResolvedValue([{ ...dept, version: 2, name: "Purified v2" }]);

    const onSaved = vi.fn();
    renderWithHost(<WaterDepartmentPanel open dept={dept} onClose={vi.fn()} onSaved={onSaved} />);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    const reloadBtn = await screen.findByRole("button", { name: "Reload the latest version" });
    await user.click(reloadBtn);
    await waitFor(() => expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe("Purified v2"));

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(WaterConfigService.updateWaterDepartment).toHaveBeenLastCalledWith(3, "Purified v2", 2));

    cleanup();
    vi.mocked(EMConfigService.getDepartments).mockResolvedValue([]);
    renderWithHost(
      <EmDepartmentPanel open dept={{ id: 7, version: 1, name: "Sterile", class: "A", testingFrequency: "Daily", rooms: [] }} onClose={vi.fn()} onSaved={vi.fn()} />
    );
    const emName = screen.getByLabelText(/^Name/) as HTMLInputElement;
    await user.type(emName, " Draft");
    vi.mocked(EMConfigService.updateDepartment).mockRejectedValueOnce(makeApiError("Conflict", 409));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await user.click(await screen.findByRole("button", { name: "Reload the latest version" }));

    expect(await screen.findByText(/deleted by someone else/i)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement).disabled).toBe(true);
    expect(emName.value).toBe("Sterile Draft");
  });

  it("Point 2: AcMachinePanel, AcPartPanel, EmTestConfigPanel 409 show Reload the latest version", async () => {
    const user = userEvent.setup();
    vi.mocked(AfterCleaningConfigService.updateMachine).mockRejectedValueOnce(makeApiError("Conflict", 409));
    renderWithHost(<AcMachinePanel open machine={{ id: 1, version: 1, name: "Filler", parts: [] }} onClose={vi.fn()} onSaved={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("button", { name: "Reload the latest version" })).toBeTruthy();
    cleanup();

    vi.mocked(AfterCleaningConfigService.updateMachinePart).mockRejectedValueOnce(makeApiError("Conflict", 409));
    renderWithHost(
      <AcPartPanel open part={{ id: 2, version: 1, name: "Hopper", machineId: 1 }} defaultMachineId={1} machines={[{ id: 1, name: "Filler", parts: [] }]} onClose={vi.fn()} onSaved={vi.fn()} />
    );
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("button", { name: "Reload the latest version" })).toBeTruthy();
    cleanup();

    vi.mocked(EMConfigService.updateRoomTestConfiguration).mockRejectedValueOnce(makeApiError("Conflict", 409));
    renderWithHost(
      <EmTestConfigPanel
        open
        room={{ id: 20, name: "Fill 1", departmentId: 1, gradeClassification: "A", kind: "Room" }}
        config={{ id: 30, version: 1, roomId: 20, testType: "PassiveAirSample", testCode: "TAMC", alertLimit: "1", actionLimit: "2", specLimit: "5", unit: "" }}
        testDefs={{ options: TEST_DEFS, error: false, loading: false, reload: vi.fn() }}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("button", { name: "Reload the latest version" })).toBeTruthy();
  });

  it("Point 2: EmRoomPanel normalised grade is not dirty and parent room conflict shows name not ID", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const depts = [
      {
        id: 1,
        name: "Suite A",
        class: "A",
        testingFrequency: "Daily",
        rooms: [
          { id: 99, name: "Sterile Corridor", departmentId: 1, gradeClassification: "A", kind: "Room" as const },
          { id: 20, name: "LAF Hood 1", departmentId: 1, gradeClassification: "A", kind: "LAF" as const, parentRoomId: 99, version: 1 }
        ]
      }
    ];
    vi.mocked(EMConfigService.getRooms).mockResolvedValue([
      { id: 98, name: "Backup Room", departmentId: 1, gradeClassification: "A", kind: "Room" as const },
      { id: 20, name: "LAF Hood 1", departmentId: 1, gradeClassification: "A", kind: "LAF" as const, parentRoomId: 98, version: 2 }
    ]);

    const { connection } = renderWithHost(
      <EmRoomPanel open room={depts[0].rooms[1]} defaultDepartmentId={1} departments={depts} onClose={onClose} onSaved={vi.fn()} />
    );
    await waitFor(() => expect(EMConfigService.getEmGradeOptions).toHaveBeenCalled());

    // Grade normalised from "A" to "Grade A" must NOT mark form dirty.
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText(/Discard your unsaved changes/i)).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);

    // Parent room conflict shows room name ("Room Gamma"), not "97".
    cleanup();
    const { connection: conn2 } = renderWithHost(
      <EmRoomPanel
        open
        room={depts[0].rooms[1]}
        defaultDepartmentId={1}
        departments={[{ ...depts[0], rooms: [...depts[0].rooms, { id: 98, name: "Backup Room", departmentId: 1, gradeClassification: "A", kind: "Room" as const }] }]}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );
    await waitFor(() => expect(EMConfigService.getEmGradeOptions).toHaveBeenCalledTimes(2));
    await user.click(screen.getByRole("combobox", { name: /Sits in/i }));
    await user.click(screen.getByRole("option", { name: "Backup Room" }));
    // Server meanwhile moved the room to a different parent room (id 99 "Sterile Corridor").
    vi.mocked(EMConfigService.getRooms).mockResolvedValueOnce([
      { id: 99, name: "Sterile Corridor", departmentId: 1, gradeClassification: "A", kind: "Room" as const },
      { id: 20, name: "LAF Hood 1", departmentId: 1, gradeClassification: "A", kind: "LAF" as const, parentRoomId: 99, version: 2 }
    ]);
    await user.clear(screen.getByLabelText(/^Room name/i));
    await user.type(screen.getByLabelText(/^Room name/i), "LAF Hood 1");
    // Switch local parentRoomId to 98 and server has 97 ("Room Gamma") -> conflict shows "Room Gamma".
    vi.mocked(EMConfigService.getRooms).mockReset();
    vi.mocked(EMConfigService.getRooms).mockResolvedValue([
      { id: 97, name: "Room Gamma", departmentId: 1, gradeClassification: "A", kind: "Room" as const },
      { id: 20, name: "LAF Hood 1", departmentId: 1, gradeClassification: "A", kind: "LAF" as const, parentRoomId: 97, version: 2 }
    ]);
    act(() => conn2.emitSignal({ kind: "record", key: "room:20", actorUserId: 99 }));
    await user.click(await screen.findByRole("button", { name: "Reload" }));
    expect(await screen.findByText(/Saved value: Room Gamma/i)).toBeTruthy();
    expect(screen.queryByText(/Saved value: 97/)).toBeNull();
    void connection;
  });

  it("Point 2: WaterLocationPanel reloads limits with their versions and keeps typed value", async () => {
    const user = userEvent.setup();
    const point: SamplingPoint = { id: 10, version: 5, code: "PW-01", location: "Loop A", testingFrequency: "Weekly", assignedTestCodes: ["TAMC"], waterDepartmentId: 1 };
    const openedCfg: SamplingConfig = { id: 101, version: 1, waterSamplingPointId: 10, testCode: "TAMC", alertLimit: "50", actionLimit: "80", specLimit: "100", unit: "CFU/mL" };
    const freshCfg: SamplingConfig = { ...openedCfg, version: 4, alertLimit: "60", actionLimit: "90" };

    vi.mocked(WaterConfigService.getSamplingPoints).mockResolvedValue([{ ...point, version: 6 }]);
    vi.mocked(WaterConfigService.getSamplingConfigurations).mockResolvedValue([freshCfg]);
    vi.mocked(WaterConfigService.updateSamplingPoint).mockResolvedValue({ ...point, version: 7 });
    vi.mocked(WaterConfigService.updateSamplingConfiguration).mockResolvedValue({ ...freshCfg, version: 5, alertLimit: "45" });

    const { connection } = renderWithHost(
      <WaterLocationPanel
        open
        point={point}
        defaultDepartmentId={1}
        departments={WATER_DEPTS}
        configs={[openedCfg]}
        isCountTest={(c) => c === "TAMC"}
        editableCodes={new Set(["TAMC"])}
        editableCodesStatus="loaded"
        testDefs={{ options: TEST_DEFS, error: false, loading: false, reload: vi.fn() }}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );

    const alertInput = document.getElementById("water-limit-TAMC-alert") as HTMLInputElement;
    await user.clear(alertInput);
    await user.type(alertInput, "45");

    act(() => connection.emitSignal({ kind: "record", key: "waterSamplingPoint:10", actorUserId: 99 }));
    await user.click(await screen.findByRole("button", { name: "Reload" }));

    // Point 3: atomic limit group — user's whole group stays (45 / 80 / 100), saved group shown as conflict (60 / 90 / 100).
    await waitFor(() => expect(WaterConfigService.getSamplingConfigurations).toHaveBeenCalledWith(10));
    expect(alertInput.value).toBe("45");
    expect((document.getElementById("water-limit-TAMC-action") as HTMLInputElement).value).toBe("80");
    expect(await screen.findByText(/60 \/ 90 \/ 100 CFU\/mL/i)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(WaterConfigService.updateSamplingConfiguration).toHaveBeenCalledWith(
        101,
        "TAMC",
        "45",
        "80",
        "100",
        "CFU/mL",
        4
      )
    );
  });

  it("Point 4: unknown editableCodes locks actions without calling own tests Read-only, Retry recovers", async () => {
    const user = userEvent.setup();
    vi.mocked(masterDataOptions.getEditableTestCodes).mockRejectedValueOnce(new Error("down"));
    vi.mocked(WaterConfigService.getSamplingConfigurations).mockResolvedValue([
      { id: 101, version: 1, waterSamplingPointId: 10, testCode: "TAMC", alertLimit: "50", actionLimit: "80", specLimit: "100", unit: "CFU/mL" }
    ]);

    renderWithHost(<WaterConfigPage />, "/laboratory-configuration/water");
    expect((await screen.findAllByText(/Could not check which tests you may change/i)).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("Read-only")).toBeNull();
    expect((screen.getByRole("button", { name: "Delete PW-01" }) as HTMLButtonElement).disabled).toBe(true);

    vi.mocked(masterDataOptions.getEditableTestCodes).mockResolvedValueOnce(["TAMC"]);
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByText(/Could not check which tests you may change/i)).toBeNull());
    // PW-01 has COND (other lab) so Delete stays disabled, and COND row now shows Read-only.
    expect(screen.getByText("Read-only")).toBeTruthy();
  });

  it("Point 5: Water locks unknown test type limits on failed testDefs while allowing point save; AC locks method check", async () => {
    const user = userEvent.setup();
    vi.mocked(WaterConfigService.updateSamplingPoint).mockResolvedValue({ ...WATER_DEPTS[0].samplingPoints[0], version: 6 });

    renderWithHost(
      <WaterLocationPanel
        open
        point={{ id: 10, version: 5, code: "PW-01", location: "Loop A", testingFrequency: "Weekly", assignedTestCodes: ["COND"], waterDepartmentId: 1 }}
        defaultDepartmentId={1}
        departments={WATER_DEPTS}
        configs={[]}
        isCountTest={() => false}
        editableCodes={new Set(["COND"])}
        editableCodesStatus="loaded"
        testDefs={{ options: [], error: true, loading: false, reload: vi.fn() }}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );

    expect(await screen.findByText(/Limits are locked until the test list loads\./i)).toBeTruthy();
    expect(document.getElementById("water-limit-COND-alert")).toBeNull();
    expect(document.getElementById("water-limit-COND-upper")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(WaterConfigService.updateSamplingPoint).toHaveBeenCalledTimes(1));
    expect(WaterConfigService.updateSamplingConfiguration).not.toHaveBeenCalled();

    cleanup();
    renderWithHost(
      <AcCountTestPanel
        open
        part={{ id: 50, name: "Needles", machineId: 1, version: 1 }}
        config={{ id: 70, version: 1, machinePartId: 50, testType: "Swab", testCode: "HPLC-X", alertLimit: "", actionLimit: "", specLimit: "", unit: "", isPathogenTest: false }}
        editableCodes={new Set(["HPLC-X"])}
        editableCodesStatus="loaded"
        testDefs={{ options: [], error: true, loading: false, reload: vi.fn() }}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );
    expect(await screen.findByText(/confirm whether this test uses a method limit/i)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("Point 6: initial load error shows — in all 4 tiles and error in list, never No ... yet", async () => {
    vi.mocked(WaterConfigService.getWaterDepartments).mockRejectedValueOnce(new Error("Network error"));
    renderWithHost(<WaterConfigPage />, "/laboratory-configuration/water");
    await waitFor(() => expect(screen.getAllByText("—")).toHaveLength(4));
    expect(screen.queryByText(/No water systems yet/i)).toBeNull();
    cleanup();

    vi.mocked(EMConfigService.getDepartments).mockRejectedValueOnce(new Error("Network error"));
    renderWithHost(<EMConfigPage />, "/laboratory-configuration/environmental-monitoring");
    await waitFor(() => expect(screen.getAllByText("—")).toHaveLength(4));
    expect(screen.queryByText(/No departments yet/i)).toBeNull();
    cleanup();

    vi.mocked(AfterCleaningConfigService.getMachines).mockRejectedValueOnce(new Error("Network error"));
    renderWithHost(<AfterCleaningConfigPage />, "/laboratory-configuration/after-cleaning");
    await waitFor(() => expect(screen.getAllByText("—")).toHaveLength(4));
    expect(screen.queryByText(/No machines yet/i)).toBeNull();
  });

  it("Point 7: Water 3-attempt partial save sends only still-missing limit and keeps known version", async () => {
    const user = userEvent.setup();
    const point: SamplingPoint = { id: 10, version: 5, code: "PW-01", location: "Loop A", testingFrequency: "Weekly", assignedTestCodes: ["TAMC", "COND", "PH"], waterDepartmentId: 1 };
    const configs: SamplingConfig[] = [
      { id: 101, version: 1, waterSamplingPointId: 10, testCode: "TAMC", alertLimit: "50", actionLimit: "80", specLimit: "100", unit: "CFU/mL" },
      { id: 102, version: 2, waterSamplingPointId: 10, testCode: "COND", alertLimit: "", actionLimit: "", specLimit: "NMT 1.3", unit: "µS/cm", limitType: "NotMoreThan", upperLimit: 1.3 },
      { id: 103, version: 3, waterSamplingPointId: 10, testCode: "PH", alertLimit: "", actionLimit: "", specLimit: "5-7", unit: "pH", limitType: "Range", lowerLimit: 5, upperLimit: 7 }
    ];
    vi.mocked(WaterConfigService.updateSamplingPoint).mockResolvedValue({ ...point, version: undefined });
    vi.mocked(WaterConfigService.updateSamplingConfiguration)
      .mockResolvedValueOnce({ ...configs[0], version: 2, alertLimit: "40" }) // TAMC ok
      .mockRejectedValueOnce(makeApiError("COND busy"))     // COND fail
      .mockRejectedValueOnce(makeApiError("PH busy"))       // PH fail
      .mockRejectedValueOnce(makeApiError("COND busy 2"))   // COND fail again
      .mockResolvedValueOnce({ ...configs[2], version: 4, upperLimit: 8 }) // PH ok
      .mockResolvedValueOnce({ ...configs[1], version: 3, upperLimit: 1.1 }); // COND ok

    const onClose = vi.fn();
    const onSaved = vi.fn();
    renderWithHost(
      <WaterLocationPanel
        open point={point} defaultDepartmentId={1} departments={WATER_DEPTS} configs={configs}
        isCountTest={(c) => c === "TAMC"} editableCodes={new Set(["TAMC", "COND", "PH"])} editableCodesStatus="loaded"
        testDefs={{ options: TEST_DEFS, error: false, loading: false, reload: vi.fn() }}
        onClose={onClose} onSaved={onSaved}
      />
    );

    await user.clear(document.getElementById("water-limit-TAMC-alert")!);
    await user.type(document.getElementById("water-limit-TAMC-alert")!, "40");
    await user.clear(document.getElementById("water-limit-COND-upper")!);
    await user.type(document.getElementById("water-limit-COND-upper")!, "1.1");
    await user.clear(document.getElementById("water-limit-PH-upper")!);
    await user.type(document.getElementById("water-limit-PH-upper")!, "8");

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(/COND: COND busy/i)).toBeTruthy();

    vi.mocked(WaterConfigService.updateSamplingPoint).mockClear();
    vi.mocked(WaterConfigService.updateSamplingConfiguration).mockClear();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(/COND: COND busy 2/i)).toBeTruthy();
    expect(WaterConfigService.updateSamplingPoint).not.toHaveBeenCalled();
    expect(vi.mocked(WaterConfigService.updateSamplingConfiguration).mock.calls.map((c) => c[1])).toEqual(["COND", "PH"]);

    vi.mocked(WaterConfigService.updateSamplingConfiguration).mockClear();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(vi.mocked(WaterConfigService.updateSamplingConfiguration).mock.calls.map((c) => c[1])).toEqual(["COND"]);

    // Closing after partial save passes the point ID; check AcPathogenPanel too.
    cleanup();
    const acClose = vi.fn();
    vi.mocked(AfterCleaningConfigService.createPartConfiguration)
      .mockResolvedValueOnce({ id: 201, version: 1 })
      .mockRejectedValueOnce(makeApiError("busy"));
    renderWithHost(
      <AcPathogenPanel
        open part={{ id: 50, name: "Needles", machineId: 1 }} configs={[]}
        editableCodes={new Set(["PATH-A", "PATH-B"])} editableCodesStatus="loaded"
        testDefs={{ options: TEST_DEFS, error: false, loading: false, reload: vi.fn() }}
        onClose={acClose} onSaved={vi.fn()}
      />
    );
    const acInput = screen.getByRole("combobox");
    await user.click(acInput);
    await user.click(await screen.findByRole("option", { name: /Pathogen A/i }));
    await user.click(acInput);
    await user.click(await screen.findByRole("option", { name: /Pathogen B/i }));
    await user.click(screen.getByRole("button", { name: "Save pathogen tests" }));
    expect(await screen.findByText(/PATH-B: busy/i)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    expect(acClose).toHaveBeenCalledWith(50);
  });

  it("Point 9: ChemistryLimitFields keeps raw text ('-', '1.', '1e'), flags invalid on blur, clears hidden bounds on type change", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithHost(
      <ChemLimitHarness
        initial={{ alertLimit: "", actionLimit: "", specLimit: "", unit: "ppm", limitType: "Range", lowerLimit: 5, upperLimit: 10 }}
        onChange={onChange}
      />
    );

    const lower = document.getElementById("chem-lower") as HTMLInputElement;
    await user.clear(lower);
    await user.type(lower, "1e");
    expect(lower.value).toBe("1e");
    await user.tab();
    expect(await screen.findByText("Enter a valid number.")).toBeTruthy();

    // Switching to NotMoreThan clears hidden lowerLimit.
    onChange.mockClear();
    await user.click(screen.getByRole("combobox", { name: /Limit type/i }));
    await user.click(screen.getByRole("option", { name: /Not more than/i }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ limitType: "NotMoreThan", lowerLimit: null }));
    expect(screen.queryByText("Enter a valid number.")).toBeNull();
  });

  it("Point 14: Observation tests without stored limit show Presence / absence and —, never Absent", () => {
    renderWithHost(
      <WaterLocationList
        points={[{ id: 10, code: "PW-01", location: "Loop", waterDepartmentId: 1, testingFrequency: "Weekly", assignedTestCodes: ["PATH-A"], version: 1 }]}
        getEntry={() => ({ status: "loaded", data: [], hasLoaded: true, error: null })}
        healthByPoint={{ 10: { noTests: false, missingLimitCodes: [] } }}
        isCountTest={() => false}
        testName={() => "Pathogen A"}
        testDefs={{ options: TEST_DEFS, error: false, loading: false, reload: vi.fn() }}
        onEdit={vi.fn()} onDelete={vi.fn()} onRetry={vi.fn()} onAdd={vi.fn()} addLabel="Add"
        editableCodes={new Set(["PATH-A"])} editableCodesStatus="loaded"
      />
    );
    expect(screen.getByText("Presence / absence")).toBeTruthy();
    expect(screen.queryByText("Absent")).toBeNull();
    cleanup();

    renderWithHost(
      <AcPartCard
        part={{ id: 50, name: "Needles", machineId: 1, version: 1 }}
        configs={[{ id: 1, machinePartId: 50, testType: "PathogenPresenceAbsence", testCode: "PATH-A", alertLimit: "", actionLimit: "", specLimit: "", isPathogenTest: true, unit: "" }]}
        testName={() => "Pathogen A"}
        editableCodes={new Set(["PATH-A"])} editableCodesStatus="loaded"
        testDefs={{ options: TEST_DEFS, error: false, loading: false, reload: vi.fn() }}
        onEditPart={vi.fn()} onDeletePart={vi.fn()} onAddCount={vi.fn()} onEditCount={vi.fn()} onDeleteCount={vi.fn()} onEditPathogens={vi.fn()}
      />
    );
    expect(screen.queryByText("Absent")).toBeNull();
    expect(within(screen.getByText("PATH-A").closest("tr")!).getAllByText("—").length).toBeGreaterThanOrEqual(1);
  });
});
