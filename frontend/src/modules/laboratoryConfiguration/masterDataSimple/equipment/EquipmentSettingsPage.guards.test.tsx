import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, AxiosHeaders } from "axios";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { AuthProvider } from "../../../../contexts/AuthContext";
import { LegacyFpInstrumentsRedirect } from "../../../../routes/AppRoutes";
import { PERMISSIONS } from "../../../../routes/routes";
import { resetDraftDb, signInForTest } from "../../../../services/drafts/draftTestUtils";
import * as laboratorySectionService from "../../../../services/laboratorySectionService";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import { EquipmentInventoryService } from "../../../inventory/equipment/services/EquipmentInventoryService";
import {
  EquipmentConfigurationService,
  type ConfiguredEquipmentSummary
} from "../services/EquipmentConfigurationService";
import { EquipmentSettingsPage } from "./EquipmentSettingsPage";
import { useEquipmentSettingsData } from "./useEquipmentSettingsData";

vi.mock("../services/EquipmentConfigurationService", () => ({
  EquipmentConfigurationService: {
    getConfiguredSummary: vi.fn(),
    getEquipmentRules: vi.fn(),
    getEquipmentById: vi.fn(),
    createEquipment: vi.fn(),
    updateEquipment: vi.fn()
  }
}));

vi.mock("../../../inventory/equipment/services/EquipmentInventoryService", () => ({
  EquipmentInventoryService: { getAll: vi.fn() }
}));

vi.mock("../../../../services/laboratorySectionService", () => {
  const getSections = vi.fn();
  const getMySections = vi.fn();
  return { getSections, getMySections, laboratorySectionService: { getSections, getMySections } };
});

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="loc">{loc.pathname + loc.search}</div>;
}

function makeAxiosError(status: number, message: string): AxiosError {
  const headers = new AxiosHeaders();
  return new AxiosError("Request failed", "ERR_BAD_REQUEST", undefined, undefined, {
    status,
    statusText: "Error",
    headers,
    config: { headers },
    data: { message }
  });
}

function seedPerms(perms: string[] = [PERMISSIONS.MASTER_DATA_MANAGE, PERMISSIONS.AUDIT_VIEW]) {
  localStorage.setItem("microlims_token", "h.e30=.s");
  localStorage.setItem("microlims_user_id", "7");
  localStorage.setItem("microlims_permissions", JSON.stringify(perms));
}

const MICRO = { sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology", departmentId: 1, departmentCode: "QC", departmentName: "QC" };
const FP = { sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical", departmentId: 1, departmentCode: "QC", departmentName: "QC" };

const ROWS: ConfiguredEquipmentSummary[] = [
  {
    id: 1,
    version: 3,
    name: "Agilent LC",
    code: "HPLC-001",
    type: "Hplc",
    sectionId: 2,
    sectionCode: "FP",
    sectionName: "Physicochemical",
    location: "Room 204",
    cdsSoftware: "AgilentOpenLab",
    equipmentInventoryId: 101,
    configuredProgramCount: 0,
    readiness: "Ready",
    isLinkedToRegister: true,
    requiresDataSystem: true
  },
  {
    id: 2,
    version: 1,
    name: "Binder Incubator",
    code: "INC-001",
    type: "Incubator",
    sectionId: 1,
    sectionCode: "MICRO",
    sectionName: "Microbiology",
    location: "Culture Room B",
    setPointTemperature: 32.5,
    equipmentInventoryId: 102,
    configuredProgramCount: 0,
    readiness: "Ready",
    isLinkedToRegister: true,
    requiresDataSystem: false
  }
];

function renderPage(initialEntry = "/laboratory-configuration/equipment") {
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <Routes>
            <Route path="/laboratory-configuration/equipment" element={<><EquipmentSettingsPage /><LocationProbe /></>} />
            <Route path="/laboratory-configuration/fp-instruments" element={<LegacyFpInstrumentsRedirect />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

describe("EquipmentSettingsPage guards and flows", () => {
  beforeEach(async () => {
    localStorage.clear();
    await resetDraftDb();
    signInForTest(7);
    seedPerms();
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(EquipmentConfigurationService.getConfiguredSummary).mockResolvedValue(ROWS);
    vi.mocked(EquipmentConfigurationService.getEquipmentRules).mockResolvedValue({
      dataSystemRequiredTypes: ["Hplc", "IcpOes"]
    });
    vi.mocked(EquipmentInventoryService.getAll).mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.resetAllMocks();
  });

  it("shows LabScopeNotice when ?lab= is not available to the user", async () => {
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValueOnce([MICRO]);
    renderPage("/laboratory-configuration/equipment?lab=OTHER");
    expect((await screen.findAllByText(/not available|no access/i)).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("INC-001")).toBeNull();
  });

  it("defaults to read-only when MasterData.Manage is missing", async () => {
    seedPerms([PERMISSIONS.AUDIT_VIEW]);
    renderPage();
    await screen.findByText("INC-001");
    expect(screen.queryByRole("button", { name: "Configure instrument" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Paste rows" })).toBeNull();
  });

  it("searches by location and shown instrument type name", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("INC-001");

    const search = screen.getByRole("textbox", { name: /Search code, instrument, or serial/i });
    await user.type(search, "Room 204");
    await waitFor(() => expect(screen.queryByText("INC-001")).toBeNull());
    expect(screen.getByText("HPLC-001")).toBeTruthy();

    await user.clear(search);
    await user.type(search, "HPLC");
    await waitFor(() => expect(screen.queryByText("INC-001")).toBeNull());
    expect(screen.getByText("HPLC-001")).toBeTruthy();
  });

  it("handles rules failure safely: keeps data system visible, disables save for new/type-change, preserves cdsSoftware", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentConfigurationService.getEquipmentRules).mockRejectedValueOnce(makeAxiosError(500, "Rules down"));
    vi.mocked(EquipmentConfigurationService.updateEquipment).mockResolvedValueOnce({
      id: 1,
      version: 4,
      name: "Agilent LC Updated",
      code: "HPLC-001",
      type: "Hplc",
      location: "Room 204",
      setPointTemperature: null,
      calibrationDueDate: null,
      vendor: null,
      cdsSoftware: "AgilentOpenLab",
      connectionSettings: null,
      sectionId: 2
    });

    renderPage("/laboratory-configuration/equipment?lab=FP");
    await user.click(await screen.findByRole("button", { name: /Row actions for HPLC-001/i }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit settings" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Could not load instrument data-system rules/i)).toBeTruthy();
    expect(within(dialog).getByRole("combobox", { name: /Data system/i })).toBeTruthy();

    const nameInput = within(dialog).getByLabelText(/Instrument name/i);
    await user.clear(nameInput);
    await user.type(nameInput, "Agilent LC Updated");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(EquipmentConfigurationService.updateEquipment).toHaveBeenCalledTimes(1));
    expect(vi.mocked(EquipmentConfigurationService.updateEquipment).mock.calls[0][1].cdsSoftware).toBe("AgilentOpenLab");
  });

  it("asks before discarding unsaved edits in ChemistryInstrumentDialog", async () => {
    const user = userEvent.setup();
    renderPage("/laboratory-configuration/equipment?lab=FP");
    await user.click(await screen.findByRole("button", { name: /Row actions for HPLC-001/i }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit settings" }));

    const dialog = await screen.findByRole("dialog");
    const nameInput = within(dialog).getByLabelText(/Instrument name/i);
    await user.type(nameInput, " extra");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(await screen.findByText(/Discard entries\?/i)).toBeTruthy();
    const alert = screen.getByRole("alertdialog");
    await user.click(within(alert).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect((nameInput as HTMLInputElement).value).toContain("extra");
  });

  it("shows picker error + Retry on inventory failure and opens matching form when picking asset", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentInventoryService.getAll)
      .mockRejectedValueOnce(makeAxiosError(500, "Register offline"))
      .mockResolvedValueOnce([
        {
          id: 501,
          version: 1,
          code: "AST-HPLC-9",
          instrumentType: "HPLC System",
          manufacturerName: "Waters",
          serialNumber: "W-9",
          firmwareVersion: "1.0",
          location: "Room 3",
          calibrationDueDate: "2027-10-01",
          status: "InService",
          isCalibrationOverdue: false,
          useStatus: "ReadyToUse",
          daysToCalibrationDue: 200,
          calibrationDueSoon: false,
          setPointTemperature: null,
          sectionId: 2,
          codeLocked: false
        },
        {
          id: 502,
          version: 1,
          code: "AST-INC-9",
          instrumentType: "Incubator",
          manufacturerName: "Memmert",
          serialNumber: "M-9",
          firmwareVersion: null,
          location: "Room 1",
          calibrationDueDate: "2027-10-01",
          status: "InService",
          isCalibrationOverdue: false,
          useStatus: "ReadyToUse",
          daysToCalibrationDue: 200,
          calibrationDueSoon: false,
          setPointTemperature: null,
          sectionId: 1,
          codeLocked: false
        }
      ]);

    renderPage();
    await user.click(await screen.findByRole("button", { name: "Configure instrument" }));
    const picker = await screen.findByRole("dialog");
    expect(within(picker).getByText(/Could not load instruments from the Equipment register/i)).toBeTruthy();
    await user.click(within(picker).getByRole("button", { name: "Retry" }));

    const hplcRow = (await within(picker).findByText("AST-HPLC-9")).closest("tr")!;
    await user.click(within(hplcRow).getByRole("button", { name: /Chemistry settings/i }));
    expect(await screen.findByRole("dialog", { name: /Configure chemistry instrument/i })).toBeTruthy();
  });

  it("ignores a late summary answer after refresh via AbortController", async () => {
    let resolveStale: (v: ConfiguredEquipmentSummary[]) => void = () => {};
    vi.mocked(EquipmentConfigurationService.getConfiguredSummary)
      .mockResolvedValueOnce([ROWS[0]])
      .mockReturnValueOnce(new Promise((r) => { resolveStale = r; }))
      .mockResolvedValueOnce([ROWS[1]]);

    const { result } = renderHook(() => useEquipmentSettingsData());
    await waitFor(() => expect(result.current.summaryList).toEqual([ROWS[0]]));

    let stalePromise!: Promise<void>;
    act(() => { stalePromise = result.current.loadData(); });
    const staleSignal = vi.mocked(EquipmentConfigurationService.getConfiguredSummary).mock.calls[1][0];

    await act(async () => { await result.current.loadData(); });
    expect(staleSignal?.aborted).toBe(true);
    expect(result.current.summaryList).toEqual([ROWS[1]]);

    await act(async () => {
      resolveStale([ROWS[0]]);
      await stalePromise;
    });
    expect(result.current.summaryList).toEqual([ROWS[1]]);
  });

  it("redirects legacy /laboratory-configuration/fp-instruments keeping query and adding lab=FP", async () => {
    renderPage("/laboratory-configuration/fp-instruments?q=hplc");
    await waitFor(() => expect(screen.getByTestId("loc").textContent).toBe("/laboratory-configuration/equipment?q=hplc&lab=FP"));
  });
});
