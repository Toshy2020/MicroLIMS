import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, AxiosHeaders } from "axios";
import { MemoryRouter, useLocation } from "react-router-dom";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import { AuthProvider } from "../../../../contexts/AuthContext";
import { getGroupedMenu } from "../../../../routes/menuConfig";
import { PERMISSIONS } from "../../../../routes/routes";
import * as laboratorySectionService from "../../../../services/laboratorySectionService";
import { resetDraftDb, signInForTest } from "../../../../services/drafts/draftTestUtils";
import { EquipmentInventoryService } from "../../../inventory/equipment/services/EquipmentInventoryService";
import {
  EquipmentConfigurationService,
  type ConfiguredEquipmentSummary
} from "../services/EquipmentConfigurationService";
import { EquipmentSettingsPage } from "./EquipmentSettingsPage";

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
  return {
    getSections,
    getMySections,
    laboratorySectionService: { getSections, getMySections }
  };
});

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="location-probe">{loc.pathname + loc.search}</div>;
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

function seedPermissions(perms: string[] = [PERMISSIONS.MASTER_DATA_MANAGE, PERMISSIONS.AUDIT_VIEW]) {
  localStorage.setItem("microlims_token", "h.e30=.s");
  localStorage.setItem("microlims_user_id", "7");
  localStorage.setItem("microlims_permissions", JSON.stringify(perms));
}

const MICRO = {
  sectionId: 1,
  sectionCode: "MICRO",
  sectionName: "Microbiology",
  departmentId: 1,
  departmentCode: "QC",
  departmentName: "QC"
};
const FP = {
  sectionId: 2,
  sectionCode: "FP",
  sectionName: "Physicochemical",
  departmentId: 1,
  departmentCode: "QC",
  departmentName: "QC"
};

const ROWS: ConfiguredEquipmentSummary[] = [
  {
    id: 1,
    version: 3,
    name: "ICP-OES spectrometer",
    code: "ICP-002",
    type: "IcpOes",
    sectionId: 2,
    sectionCode: "FP",
    sectionName: "Physicochemical",
    manufacturerName: "PerkinElmer",
    vendor: "PerkinElmer",
    cdsSoftware: null,
    calibrationDueDate: "2027-08-04T00:00:00Z",
    equipmentInventoryId: 101,
    configuredProgramCount: 0,
    activeProgramCount: 0,
    setupState: "NeedsSetup",
    setupMissing: "DataSystem",
    readiness: "NeedsSetup",
    registerUseStatus: "ReadyToUse",
    isLinkedToRegister: true,
    registerLaboratoryMissing: false,
    calibrationOverdueDays: null,
    requiresDataSystem: true
  },
  {
    id: 2,
    version: 2,
    name: "Incubator 30-35",
    code: "INC-001",
    type: "Incubator",
    sectionId: 1,
    sectionCode: "MICRO",
    sectionName: "Microbiology",
    manufacturerName: "Binder",
    setPointTemperature: 32.5,
    calibrationDueDate: "2026-12-08T00:00:00Z",
    equipmentInventoryId: 102,
    configuredProgramCount: 0,
    activeProgramCount: 0,
    setupState: "Ready",
    setupMissing: null,
    readiness: "CalibrationOverdue",
    registerUseStatus: "CalibrationOverdue",
    isAutoOutOfService: true,
    isLinkedToRegister: true,
    registerLaboratoryMissing: false,
    calibrationOverdueDays: 21,
    requiresDataSystem: false
  },
  {
    id: 3,
    version: 1,
    name: "Incubator 20-25",
    code: "INC-002",
    type: "Incubator",
    sectionId: 1,
    sectionCode: "MICRO",
    sectionName: "Microbiology",
    manufacturerName: "Memmert",
    setPointTemperature: 22.5,
    calibrationDueDate: "2026-11-13T00:00:00Z",
    equipmentInventoryId: 103,
    configuredProgramCount: 0,
    activeProgramCount: 0,
    setupState: "Ready",
    setupMissing: null,
    readiness: "OutOfService",
    registerUseStatus: "OutOfService",
    isAutoOutOfService: false,
    isLinkedToRegister: true,
    registerLaboratoryMissing: false,
    calibrationOverdueDays: 46,
    requiresDataSystem: false
  },
  {
    id: 4,
    version: 1,
    name: "Steam autoclave",
    code: "AUT-001",
    type: "Autoclave",
    sectionId: 1,
    sectionCode: "MICRO",
    sectionName: "Microbiology",
    manufacturerName: "Tuttnauer",
    calibrationDueDate: "2027-04-19T00:00:00Z",
    equipmentInventoryId: 104,
    configuredProgramCount: 4,
    activeProgramCount: 3,
    setupState: "Ready",
    setupMissing: null,
    readiness: "Ready",
    registerUseStatus: "ReadyToUse",
    isLinkedToRegister: true,
    registerLaboratoryMissing: false,
    calibrationOverdueDays: null,
    requiresDataSystem: false
  },
  {
    id: 5,
    version: 1,
    name: "HPLC system",
    code: "HPLC-001",
    type: "Hplc",
    sectionId: 2,
    sectionCode: "FP",
    sectionName: "Physicochemical",
    manufacturerName: "Agilent",
    cdsSoftware: "AgilentOpenLab",
    calibrationDueDate: "2027-12-23T00:00:00Z",
    equipmentInventoryId: 105,
    configuredProgramCount: 0,
    activeProgramCount: 0,
    setupState: "Ready",
    setupMissing: null,
    readiness: "Ready",
    registerUseStatus: "ReadyToUse",
    isLinkedToRegister: true,
    registerLaboratoryMissing: false,
    calibrationOverdueDays: null,
    requiresDataSystem: true
  },
  {
    id: 6,
    version: 1,
    name: "Unlinked balance",
    code: "BAL-UNL",
    type: "Balance",
    sectionId: 2,
    sectionCode: "FP",
    sectionName: "Physicochemical",
    manufacturerName: "Mettler Toledo",
    calibrationDueDate: null,
    equipmentInventoryId: null,
    configuredProgramCount: 0,
    activeProgramCount: 0,
    setupState: "Ready",
    setupMissing: null,
    readiness: "NotLinked",
    registerUseStatus: null,
    isLinkedToRegister: false,
    registerLaboratoryMissing: false,
    calibrationOverdueDays: null,
    requiresDataSystem: false
  }
];

function renderPage(initialEntry = "/laboratory-configuration/equipment") {
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <EquipmentSettingsPage />
          <LocationProbe />
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

describe("EquipmentSettingsPage", () => {
  beforeEach(async () => {
    localStorage.clear();
    await resetDraftDb();
    signInForTest(7);
    seedPermissions();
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
    vi.clearAllMocks();
  });

  it("renders unified rows, server-driven statuses, overdue days, and excludes unlinked from Ready to use", async () => {
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText("Data system missing")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Equipment settings", level: 1 })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Equipment register" }).getAttribute("href")).toBe("/inventory/equipment");
    expect(screen.getByText("3 active programs")).toBeTruthy();
    expect(screen.getByText("Data system: Agilent OpenLab")).toBeTruthy();
    expect(screen.getByText("Overdue by 21 days")).toBeTruthy();
    expect(screen.getByText("Overdue by 46 days")).toBeTruthy();
    expect(screen.getByText("Not linked to register")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /Ready to use\s*2/i }));
    await waitFor(() => expect(screen.getByTestId("location-probe").textContent).toBe("/laboratory-configuration/equipment?tab=ready"));
    expect(screen.getByText("AUT-001")).toBeTruthy();
    expect(screen.getByText("HPLC-001")).toBeTruthy();
    expect(screen.queryByText("BAL-UNL")).toBeNull();

    // Auto out-of-service row stays in Calibration overdue tab with the automatic badge.
    await user.click(screen.getByRole("button", { name: /Calibration overdue\s*1/i }));
    expect(screen.getByText("INC-001")).toBeTruthy();
    expect(screen.getByText("Out of service (automatic)")).toBeTruthy();
  });

  it("hides laboratory selector for single-lab users and shows it for multi-lab users", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValueOnce([MICRO]);
    renderPage();

    await screen.findByText("INC-001");
    expect(screen.queryByRole("combobox", { name: /laboratory/i })).toBeNull();

    cleanup();
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    renderPage();

    const labCombo = await screen.findByRole("combobox", { name: /laboratory/i });
    await user.click(labCombo);
    const listbox = await screen.findByRole("listbox");
    await user.click(within(listbox).getByText("Physicochemical"));
    await waitFor(() => expect(screen.getByTestId("location-probe").textContent).toBe("/laboratory-configuration/equipment?lab=FP"));
    expect(screen.getByText("ICP-002")).toBeTruthy();
    expect(screen.queryByText("INC-001")).toBeNull();
  });

  it("shows LoadErrorAlert when summary fails and PartialOutageBanner when a secondary load fails", async () => {
    vi.mocked(EquipmentConfigurationService.getConfiguredSummary).mockRejectedValueOnce(makeAxiosError(500, "Summary down"));
    renderPage();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Summary down");
    expect(screen.queryByText("No instruments configured yet")).toBeNull();

    cleanup();
    vi.mocked(EquipmentConfigurationService.getConfiguredSummary).mockResolvedValue(ROWS);
    vi.mocked(EquipmentInventoryService.getAll).mockRejectedValueOnce(makeAxiosError(500, "Register down"));
    renderPage();

    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toContain("Equipment register");
    expect(screen.getByText("INC-001")).toBeTruthy();
  });

  it("keeps ChemistryInstrumentDialog open behind ChangeReasonDialog and preserves typed values", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentConfigurationService.updateEquipment)
      .mockRejectedValueOnce({
        response: {
          status: 400,
          data: {
            message: "Reason required.",
            fieldErrors: [{ field: "reason", message: "Reason is required." }]
          }
        }
      })
      .mockResolvedValueOnce({
        id: 1,
        version: 4,
        name: "PerkinElmer ICP Renamed",
        code: "ICP-002",
        type: "IcpOes",
        location: null,
        setPointTemperature: null,
        calibrationDueDate: "2027-08-04T00:00:00Z",
        vendor: "PerkinElmer",
        cdsSoftware: "PerkinElmerSyngistix",
        connectionSettings: null,
        sectionId: 2
      });

    renderPage("/laboratory-configuration/equipment?lab=FP");
    await user.click(await screen.findByRole("button", { name: /Row actions for ICP-002/i }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit settings" }));

    const formDialog = await screen.findByRole("dialog");
    const nameInput = within(formDialog).getByLabelText(/Instrument name/i);
    await user.clear(nameInput);
    await user.type(nameInput, "PerkinElmer ICP Renamed");

    await user.click(within(formDialog).getByRole("combobox", { name: /Data system/i }));
    await user.click(within(await screen.findByRole("listbox")).getByText("PerkinElmer Syngistix"));

    await user.click(within(formDialog).getByRole("button", { name: "Save" }));

    const reasonInput = await screen.findByLabelText(/Reason for change/i);
    expect((nameInput as HTMLInputElement).value).toBe("PerkinElmer ICP Renamed");
    await user.type(reasonInput, "Validated CDS installation");
    await user.click(screen.getByRole("button", { name: "Save Change" }));

    await waitFor(() => expect(EquipmentConfigurationService.updateEquipment).toHaveBeenCalledTimes(2));
    expect(vi.mocked(EquipmentConfigurationService.updateEquipment).mock.calls[1][3]).toBe("Validated CDS installation");
    expect(vi.mocked(EquipmentConfigurationService.updateEquipment).mock.calls[1][2]).toBe(3);
  });

  it("merges per-field conflicts on 409 reload, blocks close during reload, and sends reloaded non-form fields", async () => {
    const user = userEvent.setup();
    let resolveReload: (v: {
      id: number;
      version: number;
      name: string;
      code: string;
      type: string;
      location: string | null;
      setPointTemperature: number | null;
      calibrationDueDate: string | null;
      vendor: string | null;
      cdsSoftware: string | null;
      connectionSettings: string | null;
      equipmentInventoryId: number | null;
      sectionId: number;
    }) => void = () => {};
    vi.mocked(EquipmentConfigurationService.updateEquipment)
      .mockRejectedValueOnce(makeAxiosError(409, "Record changed"))
      .mockResolvedValueOnce({
        id: 5,
        version: 10,
        name: "HPLC renamed by me",
        code: "HPLC-001",
        type: "Hplc",
        location: "Room B",
        setPointTemperature: null,
        calibrationDueDate: "2028-02-01T00:00:00Z",
        vendor: "Agilent",
        cdsSoftware: "WatersEmpower3",
        connectionSettings: "tcp://10.1.2.3",
        equipmentInventoryId: 888,
        sectionId: 2
      });
    vi.mocked(EquipmentConfigurationService.getEquipmentById).mockReturnValueOnce(
      new Promise((resolve) => { resolveReload = resolve; })
    );

    renderPage("/laboratory-configuration/equipment?lab=FP");
    await user.click(await screen.findByRole("button", { name: /Row actions for HPLC-001/i }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit settings" }));

    const dialog = await screen.findByRole("dialog");
    const nameInput = within(dialog).getByLabelText(/Instrument name/i);
    await user.clear(nameInput);
    await user.type(nameInput, "HPLC renamed by me");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await user.click(await within(dialog).findByRole("button", { name: "Reload latest" }));
    expect((within(dialog).getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);

    resolveReload({
      id: 5,
      version: 9,
      name: "HPLC renamed by colleague",
      code: "HPLC-001",
      type: "Hplc",
      location: "Room B",
      setPointTemperature: null,
      calibrationDueDate: "2028-02-01T00:00:00Z",
      vendor: "Agilent",
      cdsSoftware: "WatersEmpower3",
      connectionSettings: "tcp://10.1.2.3",
      equipmentInventoryId: 888,
      sectionId: 2
    });

    await waitFor(() => expect(within(dialog).getByText(/Saved by someone else: HPLC renamed by colleague/i)).toBeTruthy());
    expect((nameInput as HTMLInputElement).value).toBe("HPLC renamed by me");
    expect(within(dialog).getByText("Waters Empower 3")).toBeTruthy();

    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(EquipmentConfigurationService.updateEquipment).toHaveBeenCalledTimes(2));
    expect(vi.mocked(EquipmentConfigurationService.updateEquipment).mock.calls[1][1]).toMatchObject({
      name: "HPLC renamed by me",
      location: "Room B",
      connectionSettings: "tcp://10.1.2.3",
      equipmentInventoryId: 888,
      calibrationDueDate: "2028-02-01T00:00:00Z"
    });
    expect(vi.mocked(EquipmentConfigurationService.updateEquipment).mock.calls[1][2]).toBe(9);
  });

  it("links each instrument code to its record page", async () => {
    renderPage();
    expect((await screen.findByRole("link", { name: "AUT-001" })).getAttribute("href")).toBe("/laboratory-configuration/equipment/4");
  });

  it("shows one Equipment settings menu entry for MICRO, FP, and dual-lab users", () => {
    for (const labCodes of [["MICRO"], ["FP"], ["MICRO", "FP"]]) {
      const groups = getGroupedMenu({
        role: "Analyst",
        permissions: [PERMISSIONS.MASTER_DATA_MANAGE],
        labCodes
      });
      const labConfig = groups.find((g) => g.groupName === "LABORATORY CONFIGURATION");
      const matches = (labConfig?.items ?? []).flatMap((item) =>
        item.path === "/laboratory-configuration/equipment"
          ? [item]
          : (item.children ?? []).filter((c) => c.path === "/laboratory-configuration/equipment")
      );
      expect(matches).toHaveLength(1);
      expect(matches[0].label).toBe("Equipment settings");
    }
  });
});
