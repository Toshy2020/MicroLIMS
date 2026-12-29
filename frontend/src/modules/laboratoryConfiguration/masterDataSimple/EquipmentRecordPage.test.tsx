import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, AxiosHeaders } from "axios";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { resetDraftDb, signInForTest } from "../../../services/drafts/draftTestUtils";
import * as laboratorySectionService from "../../../services/laboratorySectionService";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { EquipmentInventoryService } from "../../inventory/equipment/services/EquipmentInventoryService";
import {
  EquipmentConfigurationService,
  type ConfiguredEquipmentSummary
} from "./services/EquipmentConfigurationService";
import { EquipmentRecordPage } from "./equipment/EquipmentRecordPage";

vi.mock("./services/EquipmentConfigurationService", () => ({
  EquipmentConfigurationService: {
    getConfiguredSummary: vi.fn(),
    getEquipmentRules: vi.fn(),
    getEquipmentById: vi.fn(),
    getAutoclavePrograms: vi.fn(),
    getAutoclaveProgramHistory: vi.fn(),
    getSetPointHistory: vi.fn(),
    updateSetPoint: vi.fn(),
    saveAutoclaveProgram: vi.fn(),
    setAutoclaveProgramStatus: vi.fn(),
    updateEquipment: vi.fn()
  }
}));

vi.mock("../../inventory/equipment/services/EquipmentInventoryService", () => ({
  EquipmentInventoryService: { getAll: vi.fn() }
}));

vi.mock("../../auditSearch/services/AuditSearchService", () => ({
  AuditSearchService: { getForEntity: vi.fn(async () => []) }
}));

vi.mock("../../../services/laboratorySectionService", () => {
  const getSections = vi.fn();
  const getMySections = vi.fn();
  return { getSections, getMySections, laboratorySectionService: { getSections, getMySections } };
});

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

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="loc">{loc.pathname + loc.search}</div>;
}

const INCUBATOR: ConfiguredEquipmentSummary = {
  id: 10,
  version: 5,
  name: "Incubator 30-35",
  code: "INC-001",
  type: "Incubator",
  sectionId: 1,
  sectionName: "Microbiology",
  manufacturerName: "Binder",
  serialNumber: "BD-2201",
  location: "Room 1",
  setPointTemperature: 32.5,
  calibrationDueDate: "2026-12-08T00:00:00Z",
  equipmentInventoryId: 101,
  configuredProgramCount: 0,
  readiness: "CalibrationOverdue",
  registerUseStatus: "CalibrationOverdue",
  isAutoOutOfService: true,
  isLinkedToRegister: true,
  calibrationOverdueDays: 21
};

const AUTOCLAVE: ConfiguredEquipmentSummary = {
  id: 20,
  version: 2,
  name: "Steam autoclave",
  code: "AUT-001",
  type: "Autoclave",
  sectionId: 1,
  sectionName: "Microbiology",
  manufacturerName: "Tuttnauer",
  serialNumber: "ST-9012",
  location: "Sterilization room",
  calibrationDueDate: "2027-04-19T00:00:00Z",
  equipmentInventoryId: 102,
  configuredProgramCount: 2,
  activeProgramCount: 1,
  readiness: "Ready",
  isLinkedToRegister: true
};

const CHEMISTRY: ConfiguredEquipmentSummary = {
  id: 30,
  version: 4,
  name: "HPLC system",
  code: "HPLC-001",
  type: "Hplc",
  sectionId: 2,
  sectionName: "Physicochemical",
  manufacturerName: "Agilent",
  serialNumber: "DEAB-40217",
  firmwareVersion: "v2.7",
  cdsSoftware: "AgilentOpenLab",
  connectionSettings: "{\"host\":\"10.0.0.5\",\"password\":\"super-secret\"}",
  location: "Instrument room 2",
  calibrationDueDate: "2027-12-23T00:00:00Z",
  equipmentInventoryId: 103,
  configuredProgramCount: 0,
  readiness: "Ready",
  requiresDataSystem: true,
  isLinkedToRegister: true
};

const OTHER_MICRO: ConfiguredEquipmentSummary = {
  id: 40,
  version: 1,
  name: "LAF Cabinet",
  code: "LAF-001",
  type: "LafCabinet",
  sectionId: 1,
  sectionName: "Microbiology",
  manufacturerName: "Esco",
  location: "Prep room",
  calibrationDueDate: "2027-09-01T00:00:00Z",
  equipmentInventoryId: 104,
  configuredProgramCount: 0,
  readiness: "Ready",
  isLinkedToRegister: true
};

function renderRecord(id: string | number, perms: string[] = [PERMISSIONS.MASTER_DATA_MANAGE, PERMISSIONS.AUDIT_VIEW]) {
  localStorage.setItem("microlims_token", "h.e30=.s");
  localStorage.setItem("microlims_user_id", "7");
  localStorage.setItem("microlims_permissions", JSON.stringify(perms));
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={[{ pathname: `/laboratory-configuration/equipment/${id}`, state: { from: "/laboratory-configuration/equipment?lab=MICRO&tab=all" } }]}>
          <Routes>
            <Route path="/laboratory-configuration/equipment/:id" element={<><EquipmentRecordPage /><LocationProbe /></>} />
            <Route path="/laboratory-configuration/equipment" element={<div data-testid="register-back">Back</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

describe("EquipmentRecordPage", () => {
  beforeEach(async () => {
    localStorage.clear();
    await resetDraftDb();
    signInForTest(7);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([
      { sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology", departmentId: 1, departmentCode: "QC", departmentName: "QC" },
      { sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical", departmentId: 1, departmentCode: "QC", departmentName: "QC" }
    ]);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([
      { sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology", departmentId: 1, departmentCode: "QC", departmentName: "QC" }
    ]);
    vi.mocked(EquipmentInventoryService.getAll).mockResolvedValue([]);
    vi.mocked(EquipmentConfigurationService.getEquipmentRules).mockResolvedValue({ dataSystemRequiredTypes: ["Hplc", "IcpOes"] });
    vi.mocked(EquipmentConfigurationService.getConfiguredSummary).mockResolvedValue([INCUBATOR, AUTOCLAVE, CHEMISTRY, OTHER_MICRO]);
    vi.mocked(EquipmentConfigurationService.getSetPointHistory).mockResolvedValue([
      { id: 1, equipmentId: 10, previousSetPoint: 32, newSetPoint: 32.5, reason: "Winter check", changedByUserId: 1, changedByName: "Head 1", changedAt: "2026-11-18T07:15:00Z" }
    ]);
    vi.mocked(EquipmentConfigurationService.getAutoclavePrograms).mockResolvedValue([
      { id: 1, version: 3, equipmentId: 20, autoclaveCode: "AUT-001", autoclaveName: "Steam autoclave", programCode: "P01", programName: "Media", loadType: "Media", temperature: 121, cycleTimeMinutes: 15, isActive: true, createdByUserId: 1, createdAt: "2026-01-01T00:00:00Z", lastModifiedByUserId: 1, lastModifiedAt: "2026-01-01T00:00:00Z" },
      { id: 2, version: 1, equipmentId: 20, autoclaveCode: "AUT-001", autoclaveName: "Steam autoclave", programCode: "P02", programName: "Old cycle", loadType: "Waste", temperature: 134, cycleTimeMinutes: 20, isActive: false, createdByUserId: 1, createdAt: "2026-01-01T00:00:00Z", lastModifiedByUserId: 1, lastModifiedAt: "2026-01-01T00:00:00Z" }
    ]);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.resetAllMocks();
  });

  it("renders incubator record with auto out-of-service notice, one register link, and handles 409 reload + close guard in set point dialog", async () => {
    const user = userEvent.setup();
    let resolveReload: (v: { id: number; version: number; name: string; code: string; type: string; location: string; setPointTemperature: number; calibrationDueDate: null; vendor: string; cdsSoftware: null; connectionSettings: null; sectionId: number }) => void = () => {};
    vi.mocked(EquipmentConfigurationService.updateSetPoint).mockRejectedValueOnce(makeAxiosError(409, "Conflict"));
    vi.mocked(EquipmentConfigurationService.getEquipmentById).mockReturnValueOnce(new Promise((r) => { resolveReload = r; }));

    renderRecord(10);
    expect(await screen.findByRole("heading", { name: "INC-001 · Incubator 30-35", level: 1 })).toBeTruthy();
    expect(screen.getByText(/Out of service \(automatic\)\./i)).toBeTruthy();
    expect(screen.getAllByRole("link", { name: /Open in Equipment register/i })).toHaveLength(1);
    expect((await screen.findAllByText("Winter check")).length).toBeGreaterThanOrEqual(1);

    await user.click(screen.getByRole("button", { name: "Change set point" }));
    const dialog = await screen.findByRole("dialog");
    await user.clear(within(dialog).getByLabelText(/New set point/i));
    await user.type(within(dialog).getByLabelText(/New set point/i), "34");
    await user.type(within(dialog).getByRole("textbox", { name: /Reason for change/i }), "Mapping adjustment");
    await user.click(within(dialog).getByRole("button", { name: "Check changes" }));
    await user.click(within(dialog).getByRole("button", { name: "Save change" }));

    await user.click(await within(dialog).findByRole("button", { name: "Reload latest" }));
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", true);
    resolveReload({ id: 10, version: 8, name: "Incubator 30-35", code: "INC-001", type: "Incubator", location: "Room 1", setPointTemperature: 33, calibrationDueDate: null, vendor: "Binder", cdsSoftware: null, connectionSettings: null, sectionId: 1 });
    await waitFor(() => expect(within(dialog).getByText(/Saved by someone else: 33 °C/i)).toBeTruthy());
  });

  it("renders autoclave programs with All/Active/Inactive tabs, program history error state, and deactivate reason", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentConfigurationService.getAutoclaveProgramHistory).mockRejectedValueOnce(makeAxiosError(500, "History offline"));
    vi.mocked(EquipmentConfigurationService.setAutoclaveProgramStatus).mockResolvedValueOnce();

    renderRecord(20);
    expect(await screen.findByRole("heading", { name: "AUT-001 · Steam autoclave", level: 1 })).toBeTruthy();
    expect(screen.getByText("P01")).toBeTruthy();
    expect(screen.queryByText("P02")).toBeNull();

    await user.click(screen.getByRole("button", { name: /All\s*2/i }));
    expect(screen.getByText("P02")).toBeTruthy();

    await user.click(screen.getAllByRole("button", { name: "History" })[0]);
    expect(await screen.findByText("History offline")).toBeTruthy();
    await user.click(await screen.findByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(screen.getByRole("button", { name: "Deactivate" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox", { name: /Reason/i }), "Maintenance");
    await user.click(within(dialog).getByRole("button", { name: "Deactivate" }));
    await waitFor(() => expect(EquipmentConfigurationService.setAutoclaveProgramStatus).toHaveBeenCalledWith(1, false, "Maintenance", 3));
  });

  it("renders chemistry instrument with firmware, masks secret connection settings, and hides New from existing", async () => {
    renderRecord(30);
    expect(await screen.findByRole("heading", { name: "HPLC-001 · HPLC system", level: 1 })).toBeTruthy();
    expect(screen.getByText("Agilent OpenLab")).toBeTruthy();
    expect(screen.getByText("v2.7")).toBeTruthy();
    expect(screen.getByText("Set")).toBeTruthy();
    expect(screen.queryByText(/super-secret/)).toBeNull();
    expect(screen.queryByRole("button", { name: "New from existing" })).toBeNull();
  });

  it("renders other microbiology type with No extra settings, handles unknown id, and respects missing permissions", async () => {
    renderRecord(40, []);
    expect(await screen.findByText("No extra settings")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit settings" })).toBeNull();

    cleanup();
    renderRecord(999);
    expect(await screen.findByRole("heading", { name: "Access not available", level: 1 })).toBeTruthy();

    cleanup();
    renderRecord("abc");
    expect(await screen.findByRole("heading", { name: "Access not available", level: 1 })).toBeTruthy();
  });

  it("adds an autoclave program through saveAutoclaveProgram", async () => {
    vi.mocked(EquipmentConfigurationService.getAutoclavePrograms).mockResolvedValueOnce([]);
    vi.mocked(EquipmentConfigurationService.saveAutoclaveProgram).mockResolvedValueOnce({
      id: 1,
      version: 1,
      equipmentId: 20,
      autoclaveCode: "AUT-001",
      autoclaveName: "Steam autoclave",
      programCode: "P01",
      programName: "Media",
      loadType: "Media",
      temperature: 121,
      cycleTimeMinutes: 15,
      isActive: true,
      createdByUserId: 1,
      createdAt: "2026-11-01T00:00:00Z",
      lastModifiedByUserId: 1,
      lastModifiedAt: "2026-11-01T00:00:00Z"
    });
    const user = userEvent.setup();
    renderRecord(20);

    await user.click(await screen.findByRole("button", { name: "Add program" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Program \/ Load Code/), "P01");
    await user.type(within(dialog).getByLabelText(/Program \/ Load Name/), "Media");
    await user.click(within(dialog).getByRole("button", { name: "Save Program" }));

    await waitFor(() => {
      expect(EquipmentConfigurationService.saveAutoclaveProgram).toHaveBeenCalledWith(
        20,
        {
          id: undefined,
          equipmentId: 20,
          programCode: "P01",
          programName: "Media",
          loadType: "Media",
          temperature: 121,
          cycleTimeMinutes: 15,
          isActive: true,
          comment: "Initial program configuration"
        },
        undefined
      );
    });
  });

  it("shows manual out-of-service notice distinctly and keeps one register link", async () => {
    vi.mocked(EquipmentConfigurationService.getConfiguredSummary).mockResolvedValueOnce([
      { ...OTHER_MICRO, id: 50, code: "LAF-MAN", readiness: "OutOfService", isAutoOutOfService: false }
    ]);
    renderRecord(50);
    expect(await screen.findByText(/Out of service \(taken out manually\)\./i)).toBeTruthy();
    expect(screen.getAllByRole("link", { name: /Open in Equipment register/i })).toHaveLength(1);
  });

  it("shows Never changed for an incubator without set point history and keeps input on failed save", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentConfigurationService.getSetPointHistory).mockResolvedValueOnce([]);
    vi.mocked(EquipmentConfigurationService.updateSetPoint).mockRejectedValueOnce(makeAxiosError(500, "Save exploded"));

    renderRecord(10);
    expect(await screen.findByText("Never changed")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Change set point" }));
    const dialog = await screen.findByRole("dialog");
    await user.clear(within(dialog).getByLabelText(/New set point/i));
    await user.type(within(dialog).getByLabelText(/New set point/i), "36");
    await user.type(within(dialog).getByRole("textbox", { name: /Reason for change/i }), "Stability protocol");
    await user.click(within(dialog).getByRole("button", { name: "Check changes" }));
    await user.click(within(dialog).getByRole("button", { name: "Save change" }));

    expect(await within(dialog).findByText("Save exploded")).toBeTruthy();
    expect((within(dialog).getByRole("textbox", { name: /Reason for change/i }) as HTMLTextAreaElement).value).toBe("Stability protocol");
  });

  it("handles autoclave program edit blank reason, failed save keeps input, 409 reload, and status toggle 409 reload", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentConfigurationService.saveAutoclaveProgram)
      .mockRejectedValueOnce(makeAxiosError(500, "Program save failed"))
      .mockRejectedValueOnce(makeAxiosError(409, "Conflict"));
    vi.mocked(EquipmentConfigurationService.getAutoclavePrograms)
      .mockResolvedValueOnce([
        { id: 1, version: 3, equipmentId: 20, autoclaveCode: "AUT-001", autoclaveName: "Steam autoclave", programCode: "P01", programName: "Media", loadType: "Media", temperature: 121, cycleTimeMinutes: 15, isActive: true, createdByUserId: 1, createdAt: "2026-01-01T00:00:00Z", lastModifiedByUserId: 1, lastModifiedAt: "2026-01-01T00:00:00Z" }
      ])
      .mockResolvedValueOnce([
        { id: 1, version: 7, equipmentId: 20, autoclaveCode: "AUT-001", autoclaveName: "Steam autoclave", programCode: "P01", programName: "Media Other", loadType: "Media", temperature: 122, cycleTimeMinutes: 15, isActive: true, createdByUserId: 1, createdAt: "2026-01-01T00:00:00Z", lastModifiedByUserId: 1, lastModifiedAt: "2026-01-01T00:00:00Z" }
      ])
      .mockResolvedValueOnce([
        { id: 1, version: 7, equipmentId: 20, autoclaveCode: "AUT-001", autoclaveName: "Steam autoclave", programCode: "P01", programName: "Media Other", loadType: "Media", temperature: 122, cycleTimeMinutes: 15, isActive: true, createdByUserId: 1, createdAt: "2026-01-01T00:00:00Z", lastModifiedByUserId: 1, lastModifiedAt: "2026-01-01T00:00:00Z" }
      ])
      .mockResolvedValueOnce([
        { id: 1, version: 8, equipmentId: 20, autoclaveCode: "AUT-001", autoclaveName: "Steam autoclave", programCode: "P01", programName: "Media Other", loadType: "Media", temperature: 122, cycleTimeMinutes: 15, isActive: false, createdByUserId: 1, createdAt: "2026-01-01T00:00:00Z", lastModifiedByUserId: 1, lastModifiedAt: "2026-01-01T00:00:00Z" }
      ]);
    vi.mocked(EquipmentConfigurationService.setAutoclaveProgramStatus).mockRejectedValueOnce(makeAxiosError(409, "Conflict"));

    renderRecord(20);
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    const editDialog = await screen.findByRole("dialog");
    await user.clear(within(editDialog).getByLabelText(/Program \/ Load Name/i));
    await user.type(within(editDialog).getByLabelText(/Program \/ Load Name/i), "Media Mine");
    await user.click(within(editDialog).getByRole("button", { name: "Save Program" }));
    expect(await within(editDialog).findByText(/Enter a reason for changing this program/i)).toBeTruthy();

    await user.type(within(editDialog).getByRole("textbox", { name: /Reason for change/i }), "Cycle tweak");
    await user.click(within(editDialog).getByRole("button", { name: "Save Program" }));
    expect(await within(editDialog).findByText("Program save failed")).toBeTruthy();
    expect((within(editDialog).getByLabelText(/Program \/ Load Name/i) as HTMLInputElement).value).toBe("Media Mine");

    await user.click(within(editDialog).getByRole("button", { name: "Save Program" }));
    await user.click(await within(editDialog).findByRole("button", { name: "Reload latest" }));
    await waitFor(() => expect(within(editDialog).getByText(/Saved by someone else: Media Other/i)).toBeTruthy());
    await user.click(within(editDialog).getByRole("button", { name: "Cancel" }));
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

    await user.click(await screen.findByRole("button", { name: "Deactivate" }));
    const reasonDialog = await screen.findByRole("dialog");
    await user.type(within(reasonDialog).getByRole("textbox", { name: /Reason/i }), "Decommissioning");
    await user.click(within(reasonDialog).getByRole("button", { name: "Deactivate" }));
    await user.click(await within(reasonDialog).findByRole("button", { name: "Reload latest" }));
    await waitFor(() => expect(within(reasonDialog).getByText(/Someone else already deactivated this program/i)).toBeTruthy());
    expect(within(reasonDialog).queryByRole("button", { name: "Deactivate" })).toBeNull();
    expect(within(reasonDialog).queryByRole("button", { name: "Activate" })).toBeNull();
  });

  it("shows program history loading and empty states separately", async () => {
    const user = userEvent.setup();
    let resolveHistory: (v: []) => void = () => {};
    vi.mocked(EquipmentConfigurationService.getAutoclaveProgramHistory).mockReturnValueOnce(
      new Promise((resolve) => { resolveHistory = resolve; })
    );
    renderRecord(20);
    await user.click((await screen.findAllByRole("button", { name: "History" }))[0]);
    expect(await screen.findByText(/Loading program history/i)).toBeTruthy();
    resolveHistory([]);
    expect(await screen.findByText(/No history recorded for this program yet/i)).toBeTruthy();
  });

  it("shows History tab with Audit.View permission and info alert without it", async () => {
    const user = userEvent.setup();
    renderRecord(10, [PERMISSIONS.MASTER_DATA_MANAGE, PERMISSIONS.AUDIT_VIEW]);
    await user.click(await screen.findByRole("tab", { name: "History" }));
    expect(await screen.findByText("Set point change history")).toBeTruthy();
    expect(screen.queryByText(/do not have permission to view the audit history/i)).toBeNull();

    cleanup();
    renderRecord(10, [PERMISSIONS.MASTER_DATA_MANAGE]);
    await user.click(await screen.findByRole("tab", { name: "History" }));
    expect(await screen.findByText(/do not have permission to view the audit history/i)).toBeTruthy();
  });

  it("shows error alerts instead of empty states when summary, set point history, or programs fail", async () => {
    vi.mocked(EquipmentConfigurationService.getConfiguredSummary).mockRejectedValueOnce(makeAxiosError(500, "Summary down"));
    renderRecord(10);
    expect(await screen.findByText("Summary down")).toBeTruthy();

    cleanup();
    vi.mocked(EquipmentConfigurationService.getConfiguredSummary).mockResolvedValueOnce([INCUBATOR]);
    vi.mocked(EquipmentConfigurationService.getSetPointHistory).mockRejectedValueOnce(makeAxiosError(500, "SP history down"));
    renderRecord(10);
    expect(await screen.findByText("SP history down")).toBeTruthy();
    expect(screen.queryByText("Never changed")).toBeNull();

    cleanup();
    vi.mocked(EquipmentConfigurationService.getConfiguredSummary).mockResolvedValueOnce([AUTOCLAVE]);
    vi.mocked(EquipmentConfigurationService.getAutoclavePrograms).mockRejectedValueOnce(makeAxiosError(500, "Programs offline"));
    renderRecord(20);
    expect(await screen.findByText("Programs offline")).toBeTruthy();
    expect(screen.queryByText("No programs configured yet.")).toBeNull();
  });
});
