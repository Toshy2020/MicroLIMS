import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, RouterProvider, useLocation } from "react-router-dom";
import { AuthProvider } from "../../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../../routes/routes";
import { resetDraftDb, signInForTest } from "../../../../services/drafts/draftTestUtils";
import * as laboratorySectionService from "../../../../services/laboratorySectionService";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import { EquipmentInventoryService } from "../../../inventory/equipment/services/EquipmentInventoryService";
import {
  EquipmentConfigurationService,
  type ConfiguredEquipmentSummary
} from "../services/EquipmentConfigurationService";
import { masterDataUsageService } from "../../../../services/masterDataUsageService";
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
    createEquipment: vi.fn(),
    createEquipmentBatch: vi.fn()
  }
}));

vi.mock("../../../inventory/equipment/services/EquipmentInventoryService", () => ({
  EquipmentInventoryService: { getAll: vi.fn() }
}));

vi.mock("../../../auditSearch/services/AuditSearchService", () => ({
  AuditSearchService: { getForEntity: vi.fn(async () => []) }
}));

vi.mock("../../../../services/masterDataUsageService", () => ({
  masterDataUsageService: { getUsage: vi.fn() }
}));

vi.mock("../../../../services/laboratorySectionService", () => {
  const getSections = vi.fn();
  const getMySections = vi.fn();
  return { getSections, getMySections, laboratorySectionService: { getSections, getMySections } };
});

function phone() {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("max-width"), media: query, onchange: null,
    addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false
  }));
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

describe("Equipment settings: unsaved text, focus and phone", () => {
  beforeEach(async () => {
    localStorage.clear();
    await resetDraftDb();
    signInForTest(7);
    localStorage.setItem("microlims_token", "h.e30=.s");
    localStorage.setItem("microlims_user_id", "7");
    localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.MASTER_DATA_MANAGE, PERMISSIONS.AUDIT_VIEW]));
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(masterDataUsageService.getUsage).mockResolvedValue({ type: "Equipment", id: 10, openWorkCount: 0, historicalCount: 0, lines: [] });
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
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  const leaveAsks = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole("link", { name: "Leave", hidden: true }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(screen.queryByText("Elsewhere")).toBeNull();
  };
  const finishWizard = async (user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) => {
    for (let i = 0; i < 3; i++) await user.click(within(dialog).getByRole("button", { name: /^Next$/ }));
    await user.click(within(dialog).getByRole("button", { name: /^Save/ }));
  };

  it.each([
    ["set point", 10, "Change set point", /New set point/i, "5"],
    ["program", 20, "Add program", /Program \/ Load Name/, "Glass"],
    ["wizard", 10, "Edit settings", /Location/, "Room 2"]
  ] as const)("asks before leaving the page with typed text in the %s window", async (_name, id, button, field, text) => {
    const user = userEvent.setup();
    renderWithRouter(`/laboratory-configuration/equipment/${id}`);
    await user.click(await screen.findByRole("button", { name: button }));
    const dialog = await screen.findByRole("dialog");
    await user.type(await within(dialog).findByLabelText(field), text);
    await leaveAsks(user);
  });

  const changeDataSystem = async (user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) => {
    await user.click(within(dialog).getByRole("combobox", { name: /data system/i }));
    await user.click(await screen.findByRole("option", { name: /Empower/ }));
  };

  it("asks before leaving the page with an unsaved choice in the chemistry window", async () => {
    const user = userEvent.setup();
    renderWithRouter("/laboratory-configuration/equipment/30");
    await user.click(await screen.findByRole("button", { name: "Edit settings" }));
    await changeDataSystem(user, await screen.findByRole("dialog"));
    await leaveAsks(user);
  });

  it("saves against the version the form was filled from, also when the page was reloaded under the window", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentConfigurationService.getEquipmentRules).mockRejectedValueOnce(new Error("down"));
    vi.mocked(EquipmentConfigurationService.updateEquipment).mockResolvedValue({ ...CHEM, version: 10 } as never);
    renderWithRouter("/laboratory-configuration/equipment/30");
    await user.click(await screen.findByRole("button", { name: "Edit settings" }));
    const dialog = await screen.findByRole("dialog");
    vi.mocked(EquipmentConfigurationService.getConfiguredSummary).mockResolvedValue([{ ...CHEM, version: 9, name: "Renamed by someone else" }]);
    await user.click(within(dialog).getByRole("button", { name: /Retry|Try again/i }));
    expect(await screen.findByRole("heading", { name: "HPLC-001 · Renamed by someone else", level: 1, hidden: true })).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(EquipmentConfigurationService.updateEquipment).toHaveBeenCalledTimes(1));
    expect(vi.mocked(EquipmentConfigurationService.updateEquipment).mock.calls[0][2]).toBe(4);
  });

  it("lets the person leave without a question after the wizard has saved", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentConfigurationService.updateEquipment).mockResolvedValue({ ...INC1, version: 6 } as never);
    renderWithRouter("/laboratory-configuration/equipment/10");
    await user.click(await screen.findByRole("button", { name: "Edit settings" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(await within(dialog).findByLabelText(/Location/), "Room 2");
    await finishWizard(user, dialog);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(EquipmentConfigurationService.updateEquipment).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("link", { name: "Leave" }));
    expect(await screen.findByText("Elsewhere")).toBeTruthy();
  });

  it("opens the new record after New from existing, without asking about unsaved changes", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentConfigurationService.createEquipment).mockResolvedValue({ ...INC2 } as never);
    renderWithRouter("/laboratory-configuration/equipment/10");
    await user.click(await screen.findByRole("button", { name: "New from existing" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(await within(dialog).findByLabelText(/^Equipment Code/), "INC-002");
    await user.click(within(dialog).getByRole("combobox", { name: /Laboratory Section/ }));
    await user.click(await screen.findByRole("option", { name: /Microbiology/ }));
    await finishWizard(user, dialog);
    expect(await screen.findByRole("heading", { name: "INC-002 · Incubator 2", level: 1 })).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("on a phone gives the focus back to More when a window opened from it closes", async () => {
    phone();
    const user = userEvent.setup();
    renderWithRouter("/laboratory-configuration/equipment/10");
    await user.click(await screen.findByRole("button", { name: "More" }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit settings" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "More" })));
  });

  it("moves the focus to the selected status after a chemistry instrument is saved from the register", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentConfigurationService.updateEquipment).mockResolvedValue({ ...CHEM, version: 5 } as never);
    renderWithRouter("/laboratory-configuration/equipment?tab=ready");
    await screen.findByRole("link", { name: "HPLC-001" });
    await user.click(screen.getByRole("button", { name: /HPLC-001/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit settings" }));
    const dialog = await screen.findByRole("dialog");
    await changeDataSystem(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(document.activeElement?.getAttribute("aria-pressed")).toBe("true"));
    expect(document.activeElement?.textContent).toMatch(/Ready/);
  });

  it("on a phone shows one card per instrument with the laboratory once, and the table's controls behind Filters", async () => {
    phone();
    const user = userEvent.setup();
    renderWithRouter("/laboratory-configuration/equipment");
    const link = await screen.findByRole("link", { name: "INC-001" });
    const card = link.closest("li") as HTMLElement;
    expect(within(card).getAllByText("Microbiology")).toHaveLength(1);
    expect(within(card).getAllByRole("term").map((el) => el.textContent)).toEqual(["Settings", "Calibration due", "Laboratory"]);

    const filters = screen.getByRole("button", { name: "Filters" });
    expect(filters.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("combobox", { name: "Type" })).toBeNull();
    await user.click(filters);
    expect(filters.getAttribute("aria-expanded")).toBe("true");
    expect(await screen.findByRole("combobox", { name: "Type" })).toBeTruthy();
    expect(screen.getAllByText(/5 results/).length).toBeGreaterThan(0);
  });
});
