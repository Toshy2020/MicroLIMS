import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, AxiosHeaders } from "axios";
import { createMemoryRouter, Link, RouterProvider, useLocation } from "react-router-dom";
import { AuthProvider } from "../../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../../routes/routes";
import { resetDraftDb, signInForTest } from "../../../../services/drafts/draftTestUtils";
import * as laboratorySectionService from "../../../../services/laboratorySectionService";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import { EquipmentInventoryService } from "../../../inventory/equipment/services/EquipmentInventoryService";
import {
  EquipmentConfigurationService,
  type ConfiguredEquipmentSummary,
  type IncubatorSetPointHistory
} from "../services/EquipmentConfigurationService";
import { EquipmentRecordPage } from "./EquipmentRecordPage";
import { EquipmentSettingsPage } from "./EquipmentSettingsPage";

vi.mock("../services/EquipmentConfigurationService", () => ({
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
    updateEquipment: vi.fn(),
    createEquipmentBatch: vi.fn()
  }
}));

vi.mock("../../../inventory/equipment/services/EquipmentInventoryService", () => ({
  EquipmentInventoryService: { getAll: vi.fn() }
}));

vi.mock("../../../auditSearch/services/AuditSearchService", () => ({
  AuditSearchService: { getForEntity: vi.fn(async () => []) }
}));

vi.mock("../../../../services/laboratorySectionService", () => {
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

function LocProbe() {
  const loc = useLocation();
  return <div data-testid="loc">{loc.pathname + loc.search}</div>;
}

const MICRO = { sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology", departmentId: 1, departmentCode: "QC", departmentName: "QC" };
const FP = { sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical", departmentId: 1, departmentCode: "QC", departmentName: "QC" };

const INC1: ConfiguredEquipmentSummary = {
  id: 10, version: 5, name: "Incubator 1", code: "INC-001", type: "Incubator",
  sectionId: 1, sectionName: "Microbiology", setPointTemperature: 32.5,
  equipmentInventoryId: 101, configuredProgramCount: 0, readiness: "Ready", isLinkedToRegister: true
};

const INC2: ConfiguredEquipmentSummary = {
  id: 11, version: 1, name: "Incubator 2", code: "INC-002", type: "Incubator",
  sectionId: 1, sectionName: "Microbiology", setPointTemperature: 25,
  equipmentInventoryId: 102, configuredProgramCount: 0, readiness: "Ready", isLinkedToRegister: true
};

const AUTO: ConfiguredEquipmentSummary = {
  id: 20, version: 2, name: "Autoclave", code: "AUT-001", type: "Autoclave",
  sectionId: 1, sectionName: "Microbiology", equipmentInventoryId: 103,
  configuredProgramCount: 1, activeProgramCount: 1, readiness: "Ready", isLinkedToRegister: true
};

const CHEM: ConfiguredEquipmentSummary = {
  id: 30, version: 4, name: "HPLC 1", code: "HPLC-001", type: "Hplc",
  sectionId: 2, sectionName: "Physicochemical", cdsSoftware: "AgilentOpenLab",
  connectionSettings: "192.168.1.50", equipmentInventoryId: 104,
  configuredProgramCount: 0, readiness: "Ready", requiresDataSystem: true, isLinkedToRegister: true
};

const UNLINKED: ConfiguredEquipmentSummary = {
  id: 40, version: 1, name: "Unlinked LAF", code: "LAF-UNL", type: "LafCabinet",
  sectionId: 1, sectionName: "Microbiology", configuredProgramCount: 0,
  readiness: "NotLinked", isLinkedToRegister: false
};

function renderWithRouter(initialEntry: string) {
  const router = createMemoryRouter(
    [
      {
        path: "/laboratory-configuration/equipment",
        element: <><Link to="/elsewhere">Leave</Link><EquipmentSettingsPage /><LocProbe /></>
      },
      {
        path: "/laboratory-configuration/equipment/:id",
        element: <><Link to="/elsewhere">Leave</Link><EquipmentRecordPage /><LocProbe /></>
      },
      { path: "/elsewhere", element: <div>Elsewhere</div> }
    ],
    { initialEntries: [initialEntry] }
  );
  return {
    router,
    ...render(
      <PinnedLightTheme>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </PinnedLightTheme>
    )
  };
}

describe("Batch 2 second-review fixes", () => {
  beforeEach(async () => {
    localStorage.clear();
    await resetDraftDb();
    signInForTest(7);
    localStorage.setItem("microlims_token", "h.e30=.s");
    localStorage.setItem("microlims_user_id", "7");
    localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.MASTER_DATA_MANAGE, PERMISSIONS.AUDIT_VIEW]));
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(EquipmentInventoryService.getAll).mockResolvedValue([]);
    vi.mocked(EquipmentConfigurationService.getEquipmentRules).mockResolvedValue({ dataSystemRequiredTypes: ["Hplc", "IcpOes"] });
    vi.mocked(EquipmentConfigurationService.getConfiguredSummary).mockResolvedValue([INC1, INC2, AUTO, CHEM, UNLINKED]);
    vi.mocked(EquipmentConfigurationService.getSetPointHistory).mockResolvedValue([]);
    vi.mocked(EquipmentConfigurationService.getAutoclavePrograms).mockResolvedValue([
      { id: 1, version: 3, equipmentId: 20, autoclaveCode: "AUT-001", autoclaveName: "Autoclave", programCode: "P01", programName: "Media", loadType: "Media", temperature: 121, cycleTimeMinutes: 15, isActive: true, createdByUserId: 1, createdAt: "2026-01-01T00:00:00Z", lastModifiedByUserId: 1, lastModifiedAt: "2026-01-01T00:00:00Z" }
    ]);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.resetAllMocks();
  });

  it("Point 1 & 2: single DraftGuard blocks leaving on dirty reason dialog, and back link keeps register filters via state.from", async () => {
    const user = userEvent.setup();
    renderWithRouter("/laboratory-configuration/equipment?lab=MICRO&tab=ready");

    await user.click(await screen.findByRole("link", { name: "AUT-001" }));
    expect(await screen.findByRole("heading", { name: "AUT-001 · Autoclave", level: 1 })).toBeTruthy();

    await user.click(await screen.findByRole("button", { name: "Deactivate" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Reason/i), "Service");
    // Click page navigation link while dialog is open with typed text -> DraftGuard blocks and stays
    await user.click(screen.getByRole("link", { name: "Leave", hidden: true }));
    const leaveAlert = await screen.findByRole("alertdialog");
    expect(screen.queryByText("Elsewhere")).toBeNull();
    await user.click(within(leaveAlert).getByRole("button", { name: /Stay|Cancel/i }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByTestId("loc").textContent).toBe("/laboratory-configuration/equipment/20");

    // Close dialog via Discard, then click breadcrumb back link -> preserves ?lab=MICRO&tab=ready
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await user.click(screen.getByRole("link", { name: "Equipment settings" }));
    await waitFor(() => expect(screen.getByTestId("loc").textContent).toBe("/laboratory-configuration/equipment?lab=MICRO&tab=ready"));
  });

  it("Point 5: record shows Set or Not set (never plain IP), and reload hides changed connection settings value", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentConfigurationService.updateEquipment).mockRejectedValueOnce(makeAxiosError(409, "Conflict"));
    vi.mocked(EquipmentConfigurationService.getEquipmentById).mockResolvedValueOnce({
      id: 30, version: 8, name: "HPLC 1", code: "HPLC-001", type: "Hplc",
      location: "Lab 2", setPointTemperature: null, calibrationDueDate: null,
      vendor: "Agilent", cdsSoftware: "AgilentOpenLab", connectionSettings: "10.9.9.9",
      equipmentInventoryId: 104, sectionId: 2
    });

    renderWithRouter("/laboratory-configuration/equipment/30");
    expect(await screen.findByRole("heading", { name: "HPLC-001 · HPLC 1", level: 1 })).toBeTruthy();
    expect(screen.getByText("Set")).toBeTruthy();
    expect(screen.queryByText("192.168.1.50")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Edit settings" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await user.click(await within(dialog).findByRole("button", { name: "Reload latest" }));
    expect(await within(dialog).findByText("Connection settings were changed by someone else.")).toBeTruthy();
    expect(within(dialog).queryByText("10.9.9.9")).toBeNull();
  });

  it("Point 7: ignores late set point history response when route id changes while loading", async () => {
    let resolveInc1: (rows: IncubatorSetPointHistory[]) => void = () => {};
    vi.mocked(EquipmentConfigurationService.getSetPointHistory)
      .mockReturnValueOnce(new Promise((r) => { resolveInc1 = r; }))
      .mockResolvedValueOnce([{ id: 9, equipmentId: 11, previousSetPoint: 20, newSetPoint: 25, reason: "INC2 reason", changedByUserId: 1, changedByName: "Admin", changedAt: "2026-12-01T10:00:00Z" }]);

    const { router } = renderWithRouter("/laboratory-configuration/equipment/10");
    expect(await screen.findByRole("heading", { name: "INC-001 · Incubator 1", level: 1 })).toBeTruthy();
    expect(screen.queryByText("Never changed")).toBeNull();

    await router.navigate("/laboratory-configuration/equipment/11");
    expect(await screen.findByRole("heading", { name: "INC-002 · Incubator 2", level: 1 })).toBeTruthy();
    expect((await screen.findAllByText("INC2 reason")).length).toBeGreaterThanOrEqual(1);

    resolveInc1([{ id: 1, equipmentId: 10, previousSetPoint: 30, newSetPoint: 32.5, reason: "STALE INC1 reason", changedByUserId: 1, changedByName: "Admin", changedAt: "2026-11-01T10:00:00Z" }]);
    await waitFor(() => expect(screen.queryByText("STALE INC1 reason")).toBeNull());
  });

  it("Point 8: refuses empty/non-numeric temperature and non-integer cycle time in AutoclaveProgramDialog", async () => {
    const user = userEvent.setup();
    renderWithRouter("/laboratory-configuration/equipment/20");

    await user.click(await screen.findByRole("button", { name: "Add program" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Program \/ Load Code/), "P09");
    await user.type(within(dialog).getByLabelText(/Program \/ Load Name/), "Glass");
    await user.clear(within(dialog).getByLabelText(/Temperature/i));
    await user.clear(within(dialog).getByLabelText(/Cycle Time/i));
    await user.type(within(dialog).getByLabelText(/Cycle Time/i), "15.5");
    await user.click(within(dialog).getByRole("button", { name: "Save Program" }));

    expect(await within(dialog).findByText("Enter a valid numeric temperature.")).toBeTruthy();
    expect(within(dialog).getByText("Enter a valid whole-number cycle time in minutes.")).toBeTruthy();
    expect(EquipmentConfigurationService.saveAutoclaveProgram).not.toHaveBeenCalled();
  });

  it("Point 9: renders exactly one register link when linked and zero when unlinked", async () => {
    renderWithRouter("/laboratory-configuration/equipment/10");
    await screen.findByRole("heading", { name: "INC-001 · Incubator 1", level: 1 });
    expect(screen.getAllByRole("link", { name: /Open in Equipment register/i })).toHaveLength(1);

    cleanup();
    renderWithRouter("/laboratory-configuration/equipment/40");
    await screen.findByRole("heading", { name: "LAF-UNL · Unlinked LAF", level: 1 });
    expect(screen.queryByRole("link", { name: /Open in Equipment register/i })).toBeNull();
  });

  it("Point 12: autoclave History tab explains program history location with button to Programs tab, and translates action names", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentConfigurationService.getAutoclaveProgramHistory).mockResolvedValueOnce([
      {
        id: 5, autoclaveProgramId: 1, action: "StatusChanged", programCode: "P01",
        previousProgramName: "Media", newProgramName: "Media", previousLoadType: "Media", newLoadType: "Media",
        previousTemperature: 121, newTemperature: 121, previousCycleTimeMinutes: 15, newCycleTimeMinutes: 15,
        previousIsActive: true, newIsActive: false, comment: "Maintenance",
        changedByUserId: 1, changedByName: "Admin", changedAt: "2026-12-01T10:00:00Z"
      }
    ]);
    renderWithRouter("/laboratory-configuration/equipment/20");
    await user.click(await screen.findByRole("tab", { name: "History" }));
    expect(await screen.findByText(/recorded in each program's own history/i)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Open Programs" }));
    await waitFor(() => expect(screen.getByTestId("loc").textContent).toBe("/laboratory-configuration/equipment/20"));

    await user.click(await screen.findByRole("button", { name: "History" }));
    expect(await screen.findByText("Status changed")).toBeTruthy();
  });
});
