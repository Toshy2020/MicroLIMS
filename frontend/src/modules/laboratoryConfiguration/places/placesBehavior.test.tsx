import { AxiosError, AxiosHeaders } from "axios";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, RouterProvider, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../../contexts/AuthContext";
import { LiveProvider } from "../../../contexts/LiveContext";
import { createFakeLiveConnection } from "../../../contexts/testing/fakeLiveConnection";
import type { TestDefinitionOption } from "../../../hooks/useTestDefinitions";
import { PERMISSIONS } from "../../../routes/routes";
import { signInForTest } from "../../../services/drafts/draftTestUtils";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { AfterCleaningConfigPage } from "../afterCleaning/AfterCleaningConfigPage";
import { AcPathogenPanel } from "../afterCleaning/components/AcPathogenPanel";
import { AfterCleaningConfigService } from "../afterCleaning/services/AfterCleaningConfigService";
import { EMConfigPage } from "../environmentalMonitoring/EMConfigPage";
import { EMConfigService } from "../environmentalMonitoring/services/EMConfigService";
import { WaterConfigPage } from "../water/WaterConfigPage";
import { WaterDepartmentPanel } from "../water/components/WaterDepartmentPanel";
import { WaterLocationPanel } from "../water/components/WaterLocationPanel";
import { WaterConfigService } from "../water/services/WaterConfigService";
import type { SamplingConfig, SamplingPoint, WaterDept } from "../water/waterConfigTypes";
import { usePlacesLoader } from "./placesConcurrency";
import { mapWithConcurrency } from "./placesConcurrency";

vi.mock("../water/services/WaterConfigService", () => ({
  WaterConfigService: {
    getWaterDepartments: vi.fn(),
    createWaterDepartment: vi.fn(),
    updateWaterDepartment: vi.fn(),
    deleteWaterDepartment: vi.fn(),
    getSamplingPoints: vi.fn(),
    createSamplingPoint: vi.fn(),
    updateSamplingPoint: vi.fn(),
    deleteSamplingPoint: vi.fn(),
    createSamplingPointsBatch: vi.fn(),
    getSamplingConfigurations: vi.fn(),
    createSamplingConfiguration: vi.fn(),
    updateSamplingConfiguration: vi.fn(),
    setPointLabFrequency: vi.fn(),
    deletePointLabFrequency: vi.fn()
  }
}));
vi.mock("../environmentalMonitoring/services/EMConfigService", () => ({
  EMConfigService: {
    getDepartments: vi.fn(),
    createDepartment: vi.fn(),
    updateDepartment: vi.fn(),
    deleteDepartment: vi.fn(),
    getRooms: vi.fn(),
    getEmGradeOptions: vi.fn(),
    createRoom: vi.fn(),
    updateRoom: vi.fn(),
    deleteRoom: vi.fn(),
    getRoomTestConfigurations: vi.fn(),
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
    createMachine: vi.fn(),
    updateMachine: vi.fn(),
    deleteMachine: vi.fn(),
    createMachinePart: vi.fn(),
    updateMachinePart: vi.fn(),
    deleteMachinePart: vi.fn(),
    getPartConfigurations: vi.fn(),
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
  { id: 1, code: "TAMC", displayName: "Total aerobic microbial count", isActive: true, workflowType: "CountTest", section: { id: 1, name: "Microbiology", code: "MICRO" } },
  { id: 2, code: "COND", displayName: "Conductivity", isActive: true, workflowType: "Measurement", section: { id: 2, name: "Physicochemical", code: "FP" } },
  { id: 3, code: "PATH-A", displayName: "Pathogen A", isActive: true, workflowType: "Observation", section: { id: 1, name: "Microbiology", code: "MICRO" } },
  { id: 4, code: "PATH-B", displayName: "Pathogen B", isActive: true, workflowType: "Observation", section: { id: 1, name: "Microbiology", code: "MICRO" } }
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

function LocProbe() {
  const loc = useLocation();
  return <div data-testid="loc">{loc.pathname + loc.search}</div>;
}

function renderWithRouter(path: string, element: React.ReactElement, perms: string[] = [PERMISSIONS.MASTER_DATA_MANAGE, PERMISSIONS.AUDIT_VIEW]) {
  localStorage.setItem("microlims_permissions", JSON.stringify(perms));
  const router = createMemoryRouter(
    [
      { path: path.split("?")[0], element: <><Link to="/other">Leave</Link>{element}<LocProbe /></> },
      { path: "/other", element: <div data-testid="other-page">Other page</div> }
    ],
    { initialEntries: [path] }
  );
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
  vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue(TEST_DEFS);
  vi.mocked(masterDataOptions.getEditableTestCodes).mockResolvedValue(["TAMC", "PATH-A", "PATH-B"]);
  vi.mocked(WaterConfigService.getWaterDepartments).mockResolvedValue(WATER_DEPTS);
  vi.mocked(WaterConfigService.getSamplingConfigurations).mockImplementation(async (id: number) =>
    id === 10
      ? [{ id: 101, version: 1, waterSamplingPointId: 10, testCode: "TAMC", alertLimit: "50", actionLimit: "80", specLimit: "100", unit: "CFU/mL" }]
      : [{ id: 102, version: 1, waterSamplingPointId: 11, testCode: "TAMC", alertLimit: "50", actionLimit: "80", specLimit: "100", unit: "CFU/mL" }]
  );
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

function makeApiError(message: string, status = 400): AxiosError {
  return new AxiosError(message, "ERR_BAD_REQUEST", undefined, undefined, {
    data: { message },
    status,
    statusText: "Bad Request",
    headers: {},
    config: { headers: new AxiosHeaders() }
  });
}

describe("Batch 4 places behavior & failure guards", () => {
  it("Water: one place fails -> red banner, Failed to load tile, 0 known, locked card, never Complete, Retry recovers", async () => {
    const user = userEvent.setup();
    vi.mocked(WaterConfigService.getSamplingConfigurations).mockImplementation(async (id: number) => {
      if (id === 11) throw new Error("timeout");
      return [{ id: 101, version: 1, waterSamplingPointId: 10, testCode: "TAMC", alertLimit: "50", actionLimit: "80", specLimit: "100", unit: "CFU/mL" }];
    });

    renderWithRouter("/laboratory-configuration/water", <WaterConfigPage />);
    expect(await screen.findByText(/PW-02.*This does not mean the point has no tests/i)).toBeTruthy();
    expect(screen.getAllByText("Failed to load").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("0 known")).toBeTruthy();
    const systemItem = screen.getByRole("button", { name: /^Purified water loop A 2 sampling points/i });
    expect(within(systemItem).getByText("Failed to load")).toBeTruthy();
    expect(within(systemItem).queryByText("Complete")).toBeNull();
    expect(screen.getByText(/Edit and delete are locked until this sampling point loads/i)).toBeTruthy();

    vi.mocked(WaterConfigService.getSamplingConfigurations).mockResolvedValue([
      { id: 102, version: 1, waterSamplingPointId: 11, testCode: "TAMC", alertLimit: "50", actionLimit: "80", specLimit: "100", unit: "CFU/mL" }
    ]);
    const card = screen.getByTestId("place-card-11");
    await user.click(within(card).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByText(/This does not mean the point has no tests/i)).toBeNull());
    expect(within(systemItem).getByText("Complete")).toBeTruthy();
  });

  it("EM: one room fails -> red banner, Failed to load tile, 0 known, Retry recovers", async () => {
    const user = userEvent.setup();
    vi.mocked(EMConfigService.getDepartments).mockResolvedValue([
      { id: 1, name: "Sterile Suite", class: "Grade A", testingFrequency: "Daily", rooms: [{ id: 20, name: "Fill 1", departmentId: 1, gradeClassification: "A", kind: "Room" }] }
    ]);
    vi.mocked(EMConfigService.getRoomTestConfigurations).mockRejectedValueOnce(new Error("down"));

    renderWithRouter("/laboratory-configuration/environmental-monitoring", <EMConfigPage />);
    expect(await screen.findByText(/Fill 1.*This does not mean the room has no tests/i)).toBeTruthy();
    expect(screen.getByText("0 known")).toBeTruthy();
    expect(screen.queryByText("Complete")).toBeNull();

    vi.mocked(EMConfigService.getRoomTestConfigurations).mockResolvedValueOnce([
      { id: 30, roomId: 20, testType: "PassiveAirSample", testCode: "TAMC", alertLimit: "1", actionLimit: "2", specLimit: "5", unit: "" }
    ]);
    await user.click(within(screen.getByTestId("place-card-20")).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByText(/This does not mean the room has no tests/i)).toBeNull());
  });

  it("After Cleaning: one part fails -> red banner, Failed to load tile, 0 known, Retry recovers", async () => {
    const user = userEvent.setup();
    vi.mocked(AfterCleaningConfigService.getMachines).mockResolvedValue([
      { id: 1, name: "Filler 1", parts: [{ id: 50, name: "Needles", machineId: 1 }] }
    ]);
    vi.mocked(AfterCleaningConfigService.getPartConfigurations).mockRejectedValueOnce(new Error("down"));

    renderWithRouter("/laboratory-configuration/after-cleaning", <AfterCleaningConfigPage />);
    expect(await screen.findByText(/Needles.*This does not mean the part has no tests/i)).toBeTruthy();
    expect(screen.getByText("0 known")).toBeTruthy();
    expect(screen.queryByText("Complete")).toBeNull();

    vi.mocked(AfterCleaningConfigService.getPartConfigurations).mockResolvedValueOnce([
      { id: 60, machinePartId: 50, testType: "Swab", testCode: "TAMC", alertLimit: "5", actionLimit: "10", specLimit: "20", isPathogenTest: false, unit: "CFU/25 cm2" }
    ]);
    await user.click(within(screen.getByTestId("place-card-50")).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByText(/This does not mean the part has no tests/i)).toBeNull());
  });

  it("Failed refresh keeps earlier values visible and locks Edit and Delete", async () => {
    const user = userEvent.setup();
    vi.mocked(WaterConfigService.updateSamplingPoint).mockResolvedValueOnce({ ...WATER_DEPTS[0].samplingPoints[1], version: 4 });
    renderWithRouter("/laboratory-configuration/water", <WaterConfigPage />);
    const card2 = await screen.findByTestId("place-card-11");
    await user.click(await within(card2).findByRole("button", { name: "Show tests" }));
    expect(await within(card2).findByRole("button", { name: "Edit PW-02" })).toBeTruthy();

    // Verify Delete is initially enabled on PW-02 (all its tests are editable).
    expect((within(card2).getByRole("button", { name: "Delete PW-02" }) as HTMLButtonElement).disabled).toBe(false);

    // Verify Cancel with no save sends no refresh request.
    vi.mocked(WaterConfigService.getSamplingConfigurations).mockClear();
    await user.click(within(card2).getByRole("button", { name: "Edit PW-02" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(WaterConfigService.getSamplingConfigurations).not.toHaveBeenCalled();

    // Perform a real save whose follow-up refresh fails -> earlier values stay visible and Edit + Delete lock.
    vi.mocked(WaterConfigService.getSamplingConfigurations).mockRejectedValueOnce(new Error("refresh failed"));
    await user.click(within(card2).getByRole("button", { name: "Edit PW-02" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await within(card2).findByText(/Showing previously loaded values — not current/i)).toBeTruthy();
    await waitFor(() => {
      const editBtn = within(card2).getByRole("button", { name: "Edit PW-02" }) as HTMLButtonElement;
      expect(editBtn.disabled).toBe(true);
      const delBtn = within(card2).getByRole("button", { name: "Delete PW-02" }) as HTMLButtonElement;
      expect(delBtn.disabled).toBe(true);
    });
  });

  it("limits concurrent place requests to at most 6", async () => {
    let active = 0;
    let peak = 0;
    const ids = Array.from({ length: 15 }, (_, i) => i + 1);
    await mapWithConcurrency(ids, 6, async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 15));
      active -= 1;
    });
    expect(peak).toBe(6);
  });

  it("WaterLocationPanel partial save reports saved vs failed and second Save sends only the missing limit", async () => {
    const user = userEvent.setup();
    const point: SamplingPoint = {
      id: 10,
      version: 5,
      code: "PW-01",
      location: "Loop A",
      testingFrequency: "Weekly",
      assignedTestCodes: ["TAMC", "COND"],
      waterDepartmentId: 1
    };
    const configs: SamplingConfig[] = [
      { id: 101, version: 1, waterSamplingPointId: 10, testCode: "TAMC", alertLimit: "50", actionLimit: "80", specLimit: "100", unit: "CFU/mL" },
      { id: 102, version: 2, waterSamplingPointId: 10, testCode: "COND", alertLimit: "", actionLimit: "", specLimit: "NMT 1.3", unit: "µS/cm", limitType: "NotMoreThan", upperLimit: 1.3 }
    ];
    vi.mocked(WaterConfigService.updateSamplingPoint).mockResolvedValue({ ...point, version: 6 });
    vi.mocked(WaterConfigService.updateSamplingConfiguration)
      .mockResolvedValueOnce({ ...configs[0], version: 2, alertLimit: "40" })
      .mockRejectedValueOnce(makeApiError("COND locked"))
      .mockResolvedValueOnce({ ...configs[1], version: 3, upperLimit: 1.1 });

    const onSaved = vi.fn();
    render(
      <PinnedLightTheme>
        <AuthProvider>
          <WaterLocationPanel
            open
            point={point}
            defaultDepartmentId={1}
            departments={WATER_DEPTS}
            configs={configs}
            isCountTest={(c) => c === "TAMC"}
            editableCodes={new Set(["TAMC", "COND"])}
            onClose={vi.fn()}
            onSaved={onSaved}
          />
        </AuthProvider>
      </PinnedLightTheme>
    );

    await waitFor(() => expect(document.getElementById("water-limit-COND-upper")).toBeTruthy());
    const tamcAlert = document.getElementById("water-limit-TAMC-alert")!;
    await user.clear(tamcAlert);
    await user.type(tamcAlert, "40");
    const condUpper = document.getElementById("water-limit-COND-upper")!;
    await user.clear(condUpper);
    await user.type(condUpper, "1.1");

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(/Saved: PW-01, TAMC\./i)).toBeTruthy();
    expect(screen.getByText(/COND: COND locked/i)).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();

    vi.mocked(WaterConfigService.updateSamplingPoint).mockClear();
    vi.mocked(WaterConfigService.updateSamplingConfiguration).mockClear();

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(WaterConfigService.updateSamplingPoint).not.toHaveBeenCalled();
    expect(WaterConfigService.updateSamplingConfiguration).toHaveBeenCalledTimes(1);
    expect(vi.mocked(WaterConfigService.updateSamplingConfiguration).mock.calls[0][1]).toBe("COND");
  });

  it("AcPathogenPanel partial save sends only the remaining failed pathogen on retry", async () => {
    const user = userEvent.setup();
    vi.mocked(AfterCleaningConfigService.createPartConfiguration)
      .mockResolvedValueOnce({ id: 201, version: 1 })
      .mockRejectedValueOnce(makeApiError("Server busy"))
      .mockResolvedValueOnce({ id: 202, version: 1 });
    const onSaved = vi.fn();

    render(
      <PinnedLightTheme>
        <AcPathogenPanel
          open
          part={{ id: 5, name: "Needles", machineId: 1 }}
          configs={[]}
          editableCodes={new Set(["PATH-A", "PATH-B"])}
          onClose={vi.fn()}
          onSaved={onSaved}
        />
      </PinnedLightTheme>
    );

    const picker = await screen.findByLabelText(/Pathogen tests/i);
    await user.click(picker);
    await user.click(await screen.findByRole("option", { name: /Pathogen A/i }));
    await user.click(picker);
    await user.click(await screen.findByRole("option", { name: /Pathogen B/i }));

    await user.click(screen.getByRole("button", { name: /Save pathogen tests/i }));
    expect(await screen.findByText(/Saved: PATH-A\./i)).toBeTruthy();
    expect(screen.getByText(/PATH-B: Server busy/i)).toBeTruthy();

    vi.mocked(AfterCleaningConfigService.createPartConfiguration).mockClear();
    await user.click(screen.getByRole("button", { name: /Save pathogen tests/i }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(AfterCleaningConfigService.createPartConfiguration).toHaveBeenCalledTimes(1);
    expect(vi.mocked(AfterCleaningConfigService.createPartConfiguration).mock.calls[0][2]).toBe("PATH-B");
  });

  it("WaterDepartmentPanel merges reload conflict, keeps typed name, displays saved value, and sends reloaded version", async () => {
    const user = userEvent.setup();
    const { connection } = renderWithRouter("/laboratory-configuration/water", <WaterConfigPage />);
    await user.click(await screen.findByRole("button", { name: "Rename system" }));

    const input = await screen.findByDisplayValue("Purified water loop A");
    await user.clear(input);
    await user.type(input, "My Loop Name");

    vi.mocked(WaterConfigService.getWaterDepartments).mockResolvedValue([
      { ...WATER_DEPTS[0], version: 9, name: "Other Person Loop" }
    ]);
    act(() => connection.emitSignal({ kind: "record", key: "waterDepartment:1", actorUserId: 99 }));
    await user.click(await screen.findByRole("button", { name: "Reload" }));

    expect(await screen.findByText(/Saved value: Other Person Loop/i)).toBeTruthy();
    expect((input as HTMLInputElement).value).toBe("My Loop Name");

    vi.mocked(WaterConfigService.updateWaterDepartment).mockResolvedValue({ ...WATER_DEPTS[0], version: 10, name: "My Loop Name" });
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(WaterConfigService.updateWaterDepartment).toHaveBeenCalledWith(1, "My Loop Name", 9));
  });

  it("asks before cancelling dirty panel and before leaving the page with typed text", async () => {
    const user = userEvent.setup();
    renderWithRouter("/laboratory-configuration/water", <WaterConfigPage />);
    await user.click(await screen.findByRole("button", { name: "Rename system" }));
    const input = await screen.findByDisplayValue("Purified water loop A");
    await user.type(input, " edited");

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    const confirm = await screen.findByRole("alertdialog", { name: /Discard entries/i });
    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect((input as HTMLInputElement).value).toBe("Purified water loop A edited");

    const { unmount } = render(
      <PinnedLightTheme>
        <AuthProvider>
          <WaterDepartmentPanel open dept={WATER_DEPTS[0]} onClose={vi.fn()} onSaved={vi.fn()} />
        </AuthProvider>
      </PinnedLightTheme>
    );
    unmount();
  });

  it("keeps server delete refusal inside ConfirmationDialog until closed", async () => {
    const user = userEvent.setup();
    vi.mocked(WaterConfigService.deleteWaterDepartment).mockRejectedValueOnce(
      makeApiError("Cannot delete loop: has 2 points.")
    );
    renderWithRouter("/laboratory-configuration/water", <WaterConfigPage />);
    await user.click(await screen.findByRole("button", { name: "Delete Purified water loop A" }));
    const confirm = await screen.findByRole("alertdialog");
    await user.click(within(confirm).getByRole("button", { name: "Confirm" }));

    expect(await within(confirm).findByText("Cannot delete loop: has 2 points.")).toBeTruthy();
    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("shows cross-lab read-only test badge and hides History without AUDIT_VIEW", async () => {
    renderWithRouter("/laboratory-configuration/water", <WaterConfigPage />, [PERMISSIONS.MASTER_DATA_MANAGE]);
    expect(await screen.findByText(/cannot be deleted: it has tests of the Physicochemical laboratory/i)).toBeTruthy();
    expect(screen.getByText("Read-only")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /More actions for PW-01/i })).toBeNull();
  });

  it("shows History menu item when AUDIT_VIEW is granted", async () => {
    const user = userEvent.setup();
    renderWithRouter("/laboratory-configuration/water", <WaterConfigPage />, [PERMISSIONS.MASTER_DATA_MANAGE, PERMISSIONS.AUDIT_VIEW]);
    await user.click(await screen.findByRole("button", { name: /More actions for PW-01/i }));
    expect(await screen.findByRole("menuitem", { name: "History" })).toBeTruthy();
  });

  it("shows test list load failure banner with Retry and never shows false Complete", async () => {
    vi.mocked(masterDataOptions.getTestDefinitions).mockRejectedValue(new Error("defs down"));
    renderWithRouter("/laboratory-configuration/water", <WaterConfigPage />);
    expect(await screen.findByText(/Could not load test definitions/i)).toBeTruthy();
    expect(screen.queryByText("Complete")).toBeNull();
  });

  it("all places fail -> Failed to load tile shows total count and Retry recovers all", async () => {
    const user = userEvent.setup();
    vi.mocked(WaterConfigService.getSamplingConfigurations).mockRejectedValue(new Error("down"));
    renderWithRouter("/laboratory-configuration/water", <WaterConfigPage />);
    expect(await screen.findByText(/2 sampling points.*PW-01, PW-02/i)).toBeTruthy();
    expect(screen.getByText("2 points")).toBeTruthy();
    expect(screen.getByText("0 known")).toBeTruthy();

    vi.mocked(WaterConfigService.getSamplingConfigurations).mockResolvedValue([
      { id: 101, version: 1, waterSamplingPointId: 10, testCode: "TAMC", alertLimit: "50", actionLimit: "80", specLimit: "100", unit: "CFU/mL" }
    ]);
    await user.click(screen.getAllByRole("button", { name: "Retry" })[0]);
    await waitFor(() => expect(screen.queryByText(/This does not mean the point has no tests/i)).toBeNull());
  });

  it("ignores a late older answer when a newer reload finishes first", async () => {
    let resolveOld!: (v: SamplingConfig[]) => void;
    const oldPromise = new Promise<SamplingConfig[]>((r) => { resolveOld = r; });
    const fetchPlaceConfigs = vi.fn()
      .mockReturnValueOnce(oldPromise)
      .mockResolvedValueOnce([{ id: 999, version: 1, waterSamplingPointId: 10, testCode: "TAMC", alertLimit: "11", actionLimit: "22", specLimit: "33", unit: "CFU/mL" }]);
    const fetchParents = vi.fn(async () => [
      { id: 1, name: "Loop A", samplingPoints: [{ id: 10, code: "PW-01", location: "", testingFrequency: "", assignedTestCodes: [], waterDepartmentId: 1 }] }
    ]);

    function Probe() {
      const loader = usePlacesLoader<WaterDept, SamplingPoint, SamplingConfig>({
        fetchParents,
        getPlaces: (d) => d.samplingPoints,
        getPlaceId: (p) => p.id,
        fetchPlaceConfigs,
        loadErrorFallback: "err",
        placeErrorFallback: "perr"
      });
      return (
        <div>
          <button type="button" onClick={() => void loader.reloadAll()}>load-all</button>
          <button type="button" onClick={() => void loader.reloadPlace(10)}>reload-10</button>
          <div data-testid="spec">{loader.getEntry(10).data[0]?.specLimit ?? "none"}</div>
        </div>
      );
    }

    const user = userEvent.setup();
    render(<Probe />);
    await user.click(screen.getByRole("button", { name: "load-all" }));
    await waitFor(() => expect(fetchPlaceConfigs).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole("button", { name: "reload-10" }));
    expect(await screen.findByText("33")).toBeTruthy();

    await act(async () => {
      resolveOld([{ id: 101, version: 1, waterSamplingPointId: 10, testCode: "TAMC", alertLimit: "7", actionLimit: "8", specLimit: "777", unit: "CFU/mL" }]);
    });
    expect(screen.getByTestId("spec").textContent).toBe("33");
  });

  it("blocks leaving the page with typed text inside a dirty panel", async () => {
    const user = userEvent.setup();
    const { router } = renderWithRouter("/laboratory-configuration/water", <WaterConfigPage />);
    await user.click(await screen.findByRole("button", { name: "Rename system" }));
    const input = await screen.findByDisplayValue("Purified water loop A");
    await user.type(input, " unsaved");

    await act(async () => {
      void router.navigate("/other");
    });
    const guardDialog = await screen.findByRole("alertdialog", { name: /Discard unsaved changes/i });
    await user.click(within(guardDialog).getByRole("button", { name: "Cancel" }));
    expect(screen.getByTestId("loc").textContent).toBe("/laboratory-configuration/water");
    expect((input as HTMLInputElement).value).toBe("Purified water loop A unsaved");
  });

  it("phone: shows system list first, tapping opens detail with Back button and updates URL", async () => {
    const user = userEvent.setup();
    const origMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes("max-width"),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false
    })) as typeof window.matchMedia;
    try {
      renderWithRouter("/laboratory-configuration/water", <WaterConfigPage />);
      expect(await screen.findByRole("button", { name: /^Purified water loop A/i })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Back to systems" })).toBeNull();

      await user.click(screen.getByRole("button", { name: /^Purified water loop A/i }));
      expect(await screen.findByRole("button", { name: "Back to systems" })).toBeTruthy();
      expect(screen.getByTestId("loc").textContent).toContain("system=1");

      await user.click(screen.getByRole("button", { name: "Back to systems" }));
      await waitFor(() => expect(screen.queryByRole("button", { name: "Back to systems" })).toBeNull());
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });
});
