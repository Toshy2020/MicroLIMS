import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { AuthProvider } from "../../../contexts/AuthContext";
import { resetDraftDb, signInForTest } from "../../../services/drafts/draftTestUtils";
import * as laboratorySectionService from "../../../services/laboratorySectionService";
import { masterDataUsageService } from "../../../services/masterDataUsageService";
import { EquipmentInventoryService } from "../../inventory/equipment/services/EquipmentInventoryService";
import { EquipmentPage } from "./EquipmentPage";
import { EquipmentRecordPage } from "./equipment/EquipmentRecordPage";
import { EquipmentConfigurationService } from "./services/EquipmentConfigurationService";
import { clickNext, clickSave } from "./equipmentWizard/equipmentWizard.testUtils";

vi.mock("./services/EquipmentConfigurationService", () => ({
  EquipmentConfigurationService: {
    getConfiguredSummary: vi.fn(),
    getEquipmentRules: vi.fn(),
    getEquipmentList: vi.fn(),
    getAutoclavePrograms: vi.fn(),
    getSetPointHistory: vi.fn(),
    createEquipment: vi.fn(),
    updateEquipment: vi.fn(),
    updateSetPoint: vi.fn(),
    saveAutoclaveProgram: vi.fn(),
    setAutoclaveProgramStatus: vi.fn()
  }
}));

vi.mock("../../../services/masterDataUsageService", () => ({
  masterDataUsageService: { getUsage: vi.fn() }
}));

vi.mock("../../inventory/equipment/services/EquipmentInventoryService", () => ({
  EquipmentInventoryService: { getAll: vi.fn() }
}));

vi.mock("../../../services/laboratorySectionService", () => {
  const getSections = vi.fn();
  const getMySections = vi.fn();
  return {
    getSections,
    getMySections,
    laboratorySectionService: { getSections, getMySections }
  };
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

const renderPage = (initialEntry = "/laboratory-configuration/equipment") =>
  render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <Routes>
            <Route path="/laboratory-configuration/equipment" element={<EquipmentPage />} />
            <Route path="/laboratory-configuration/equipment/:id" element={<EquipmentRecordPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );

describe("EquipmentPage", () => {
  beforeEach(async () => {
    localStorage.clear();
    await resetDraftDb();
    signInForTest(7);
    localStorage.setItem("microlims_permissions", JSON.stringify(["MasterData.Manage", "Audit.View"]));
    vi.mocked(masterDataUsageService.getUsage).mockResolvedValue({
      type: "Equipment",
      id: 10,
      openWorkCount: 0,
      historicalCount: 0,
      lines: []
    });
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([
      { sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology", departmentId: 1, departmentCode: "QC", departmentName: "QC" }
    ]);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([
      { sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology", departmentId: 1, departmentCode: "QC", departmentName: "QC" }
    ]);
    vi.mocked(EquipmentConfigurationService.getEquipmentRules).mockResolvedValue({
      dataSystemRequiredTypes: ["Hplc", "IcpOes"]
    });
    vi.mocked(EquipmentConfigurationService.getConfiguredSummary).mockResolvedValue([
      {
        id: 10,
        version: 3,
        name: "Incubator 1",
        code: "INC-01",
        type: "Incubator",
        location: "Room 101",
        setPointTemperature: 32.5,
        calibrationDueDate: null,
        equipmentInventoryId: null,
        inventoryStatus: "InService",
        inventoryLocation: "Room 101",
        configuredProgramCount: 0,
        serialNumber: null,
        manufacturerName: "Binder",
        vendor: "Binder",
        sectionId: 1,
        readiness: "Ready",
        isLinkedToRegister: true,
        registerLaboratoryMissing: false
      }
    ]);
    vi.mocked(EquipmentConfigurationService.getEquipmentList).mockResolvedValue([]);
    vi.mocked(EquipmentConfigurationService.getAutoclavePrograms).mockResolvedValue([]);
    vi.mocked(EquipmentConfigurationService.getSetPointHistory).mockResolvedValue([]);
    vi.mocked(EquipmentInventoryService.getAll).mockResolvedValue([
      {
        id: 42,
        version: 1,
        instrumentType: "Binder Incubator",
        manufacturerName: "Binder",
        serialNumber: "SN-42",
        firmwareVersion: null,
        code: "AST-INC-42",
        location: "Room 101",
        calibrationDueDate: null,
        status: "InService",
        isCalibrationOverdue: false,
        useStatus: "ReadyToUse",
        daysToCalibrationDue: 100,
        calibrationDueSoon: false,
        setPointTemperature: null,
        sectionId: 1,
        codeLocked: false
      }
    ]);
    vi.mocked(EquipmentConfigurationService.updateEquipment).mockResolvedValue({
      id: 10,
      version: 4,
      name: "Incubator 1",
      code: "INC-01",
      type: "Incubator",
      location: "Room 101",
      setPointTemperature: 32.5,
      calibrationDueDate: null,
      sectionId: 1,
      equipmentInventoryId: 42,
      vendor: "Binder",
      cdsSoftware: null,
      connectionSettings: null
    });
  });

  it("saves the chosen asset link", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("link", { name: "INC-01" }));
    await user.click(await screen.findByRole("button", { name: "Edit settings" }));
    expect(EquipmentInventoryService.getAll).toHaveBeenCalledWith(expect.any(AbortSignal));

    const dialog = await screen.findByRole("dialog", { name: /Edit Equipment "INC-01"/i });
    await clickNext(user, dialog);
    await clickNext(user, dialog);
    const picker = within(dialog).getByRole("combobox", { name: "Asset register entry" });
    await user.click(picker);
    await user.click(within(await screen.findByRole("listbox")).getByText("AST-INC-42 — Binder Incubator"));
    await clickNext(user, dialog);
    await clickSave(user, dialog);

    await waitFor(() => {
      expect(EquipmentConfigurationService.updateEquipment).toHaveBeenCalledWith(
        10,
        expect.objectContaining({ equipmentInventoryId: 42 }),
        3
      );
    });
  });

  it("clears an existing asset link and surfaces inventory load failures", async () => {
    vi.mocked(EquipmentConfigurationService.getConfiguredSummary).mockResolvedValue([
      {
        id: 10,
        version: 3,
        name: "Incubator 1",
        code: "INC-01",
        type: "Incubator",
        location: "Room 101",
        setPointTemperature: 32.5,
        calibrationDueDate: null,
        equipmentInventoryId: 42,
        inventoryStatus: "InService",
        inventoryLocation: "Room 101",
        configuredProgramCount: 0,
        serialNumber: "SN-42",
        manufacturerName: "Binder",
        vendor: "Binder",
        sectionId: 1,
        readiness: "Ready",
        isLinkedToRegister: true,
        registerLaboratoryMissing: false
      }
    ]);
    vi.mocked(EquipmentConfigurationService.updateEquipment).mockResolvedValue({
      id: 10,
      version: 4,
      name: "Incubator 1",
      code: "INC-01",
      type: "Incubator",
      location: "Room 101",
      setPointTemperature: 32.5,
      calibrationDueDate: null,
      sectionId: 1,
      equipmentInventoryId: null,
      vendor: "Binder",
      cdsSoftware: null,
      connectionSettings: null
    });

    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("link", { name: "INC-01" }));
    await user.click(await screen.findByRole("button", { name: "Edit settings" }));
    const dialog = await screen.findByRole("dialog", { name: /Edit Equipment "INC-01"/i });
    await clickNext(user, dialog);
    await clickNext(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "Clear" }));
    await clickNext(user, dialog);
    await clickSave(user, dialog);

    await waitFor(() => {
      expect(EquipmentConfigurationService.updateEquipment).toHaveBeenCalledWith(
        10,
        expect.objectContaining({ equipmentInventoryId: null }),
        3
      );
    });

    cleanup();
    vi.mocked(EquipmentInventoryService.getAll).mockRejectedValueOnce(new Error("Asset register unavailable"));
    renderPage();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Asset register unavailable");
  });

  it("opens ChangeReasonDialog and retries EquipmentConfigurationService.updateEquipment when reason is required", async () => {
    vi.mocked(EquipmentConfigurationService.updateEquipment)
      .mockRejectedValueOnce({
        response: {
          status: 400,
          data: { message: "Reason required.", fieldErrors: [{ field: "reason", message: "Reason is required." }] }
        }
      })
      .mockResolvedValueOnce({
        id: 10,
        version: 4,
        name: "Incubator 1",
        code: "INC-01",
        type: "Incubator",
        location: "Room 101",
        setPointTemperature: 32.5,
        calibrationDueDate: null,
        sectionId: 1,
        equipmentInventoryId: null,
        vendor: "Binder",
        cdsSoftware: null,
        connectionSettings: null
      });

    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("link", { name: "INC-01" }));
    await user.click(await screen.findByRole("button", { name: "Edit settings" }));
    const dialog = await screen.findByRole("dialog", { name: /Edit Equipment "INC-01"/i });
    await clickNext(user, dialog);
    await clickNext(user, dialog);
    await clickNext(user, dialog);
    await clickSave(user, dialog);

    await user.type(await screen.findByLabelText(/Reason for change/i), "Recalibrated thermal probe");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(EquipmentConfigurationService.updateEquipment).toHaveBeenCalledTimes(2));
    expect(vi.mocked(EquipmentConfigurationService.updateEquipment).mock.calls[1][3]).toBe("Recalibrated thermal probe");
  });

  it("opens New from existing for the selected equipment with an empty code", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("link", { name: "INC-01" }));
    await user.click(await screen.findByRole("button", { name: "New from existing" }));
    const dialog = await screen.findByRole("dialog", { name: /New Equipment from "INC-01"/i });
    expect((within(dialog).getByLabelText(/^Equipment Code/) as HTMLInputElement).value).toBe("");
    expect((within(dialog).getByLabelText(/^Equipment Name/) as HTMLInputElement).value).toBe("Incubator 1");
    expect(EquipmentConfigurationService.createEquipment).not.toHaveBeenCalled();
  });

  it("lists configured equipment and opens the incubator record page showing set point", async () => {
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText("Incubator 1")).toBeTruthy();
    expect(screen.getByText("Set point: 32.5 °C")).toBeTruthy();

    await user.click(screen.getByRole("link", { name: "INC-01" }));
    expect(await screen.findByRole("heading", { name: "INC-01 · Incubator 1", level: 1 })).toBeTruthy();
    expect(screen.getByText("32.5 °C")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change set point" })).toBeTruthy();
  });

  it("changes an incubator set point through the 2-step dialog with reason and If-Match version", async () => {
    vi.mocked(EquipmentConfigurationService.updateSetPoint).mockResolvedValue({
      id: 10,
      version: 4,
      name: "Incubator 1",
      code: "INC-01",
      type: "Incubator",
      location: "Room 101",
      setPointTemperature: 35,
      calibrationDueDate: null,
      sectionId: 1,
      vendor: "Binder",
      cdsSoftware: null,
      connectionSettings: null
    });
    const user = userEvent.setup();
    renderPage("/laboratory-configuration/equipment/10");

    await user.click(await screen.findByRole("button", { name: "Change set point" }));
    const dialog = await screen.findByRole("dialog");
    const setPoint = within(dialog).getByLabelText(/New set point/i);
    await user.clear(setPoint);
    await user.type(setPoint, "35");

    await user.click(within(dialog).getByRole("button", { name: "Check changes" }));
    expect(within(dialog).getByText("Enter a reason for changing the set point.")).toBeTruthy();
    expect(EquipmentConfigurationService.updateSetPoint).not.toHaveBeenCalled();

    await user.type(within(dialog).getByRole("textbox", { name: /Reason for change/i }), "Method update");
    await user.click(within(dialog).getByRole("button", { name: "Check changes" }));
    expect(within(dialog).getByText(/Step 2 of 2/)).toBeTruthy();
    expect(within(dialog).getByText("32.5 °C")).toBeTruthy();
    expect(within(dialog).getByText("35 °C")).toBeTruthy();

    await user.click(within(dialog).getByRole("button", { name: "Save change" }));
    await waitFor(() => {
      expect(EquipmentConfigurationService.updateSetPoint).toHaveBeenCalledWith(
        10,
        { newSetPoint: 35, reason: "Method update" },
        3
      );
    });
  });

  it("switches between status filter tabs with counts and reads ?tab= from URL", async () => {
    const user = userEvent.setup();
    renderPage();

    await screen.findByText("INC-01");
    expect(screen.getByRole("button", { name: /All\s*1/i }).getAttribute("aria-pressed")).toBe("true");
    await user.click(screen.getByRole("button", { name: /Needs setup\s*0/i }));
    expect(screen.getByRole("button", { name: /Needs setup\s*0/i }).getAttribute("aria-pressed")).toBe("true");

    cleanup();
    renderPage("/laboratory-configuration/equipment?tab=needs_setup");
    expect((await screen.findByRole("button", { name: /Needs setup\s*0/i })).getAttribute("aria-pressed")).toBe("true");
  });
});
