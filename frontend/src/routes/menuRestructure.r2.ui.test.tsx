import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, MemoryRouter, Route, RouterProvider, Routes, useLocation, useNavigate } from "react-router-dom";
import { ThemeProvider, type Theme } from "@mui/material/styles";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { AuthProvider } from "../contexts/AuthContext";
import { Sidebar } from "../components/Sidebar";
import { PageHeader } from "../components/PageHeader";
import { MenuGroupsProvider } from "../modules/navigation/MenuGroupsContext";
import { getGroupedMenu, getLandingSections } from "./menuConfig";
import { findNavTrail } from "./navigation";
import { PERMISSIONS } from "./routes";
import { TOUR_STEPS, type RoleType } from "../modules/help/tour/tourSteps";
import { findTourTarget } from "../modules/help/tour/Tour";
import { BASE_ROLE_PERMISSIONS } from "./__fixtures__/baseRolePermissions";
import { myWorkService } from "../modules/myWork/services/myWorkService";
import { getMySections, laboratorySectionService } from "../services/laboratorySectionService";
import { tableViewService } from "../components/lab/table/services/tableViewService";
import { labelService } from "../services/labelService";
import { resetUiStateCache } from "../hooks/useUiState";
import { resetSharedMyLabsRequests } from "../hooks/useMyLabs";
import { clearCachedLabs, startNewLabsSession } from "../hooks/myLabsCache";
import { MaterialService } from "../modules/inventory/materials/services/MaterialService";
import { MaterialsPage } from "../modules/inventory/materials/MaterialsPage";
import type { MaterialItem } from "../modules/inventory/materials/types/materialTypes";
import { EquipmentInventoryService } from "../modules/inventory/equipment/services/EquipmentInventoryService";
import { EquipmentInventoryPage } from "../modules/inventory/equipment/EquipmentInventoryPage";
import type { EquipmentItem } from "../modules/inventory/equipment/types/equipmentTypes";
import { MaterialMasterService } from "../modules/laboratoryConfiguration/masterDataSimple/services/MaterialMasterService";
import { MaterialCategoryService } from "../modules/laboratoryConfiguration/masterDataSimple/services/MaterialCategoryService";
import { ReferenceOrganismService } from "../modules/laboratoryConfiguration/masterDataSimple/services/ReferenceOrganismService";
import { SolutionMasterService, type SolutionMaster } from "../modules/laboratoryConfiguration/masterDataSimple/services/SolutionMasterService";
import { SolutionMasterPage } from "../modules/laboratoryConfiguration/masterDataSimple/SolutionMasterPage";
import { masterDataOptions } from "../services/masterDataOptions";
import {
  fakeUiStateService,
  resetFakeUiState,
  seedFavourites,
  storedFavourites
} from "../modules/navigation/favouritesTestUtils";

vi.mock("../modules/myWork/services/myWorkService", () => ({
  myWorkService: { get: vi.fn(), summary: vi.fn(), take: vi.fn(), release: vi.fn() }
}));
vi.mock("../services/laboratorySectionService", () => ({
  laboratorySectionService: { getSections: vi.fn(), getMySections: vi.fn() },
  getMySections: vi.fn()
}));
vi.mock("../services/uiStateService", async () => {
  const { fakeUiStateService: service } = await import("../modules/navigation/favouritesTestUtils");
  return { uiStateService: service };
});
vi.mock("../services/labelService", () => ({
  labelService: { getStatus: vi.fn(), print: vi.fn(), getFormats: vi.fn(), updateFormat: vi.fn(), resolveScan: vi.fn() }
}));
vi.mock("../components/lab/table/services/tableViewService", () => ({
  tableViewService: { list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), setDefault: vi.fn() }
}));
vi.mock("../modules/inventory/materials/services/MaterialService", () => ({
  MaterialService: {
    getAll: vi.fn(),
    getForPrint: vi.fn(),
    getTypeOptions: vi.fn(),
    getDefaultUnit: vi.fn(),
    getDocuments: vi.fn().mockResolvedValue([]),
    getCOAEligibility: vi.fn().mockResolvedValue({ hasCurrentCoa: true }),
    release: vi.fn(),
    create: vi.fn(),
    update: vi.fn()
  }
}));
vi.mock("../modules/inventory/equipment/services/EquipmentInventoryService", () => ({
  EquipmentInventoryService: {
    getAll: vi.fn(),
    getInUse: vi.fn(),
    getForPrint: vi.fn(),
    getStatusHistory: vi.fn().mockResolvedValue([]),
    getDocuments: vi.fn().mockResolvedValue([]),
    create: vi.fn(),
    update: vi.fn()
  }
}));
vi.mock("../modules/laboratoryConfiguration/masterDataSimple/services/MaterialMasterService", () => ({
  MaterialMasterService: { getAll: vi.fn() }
}));
vi.mock("../modules/laboratoryConfiguration/masterDataSimple/services/MaterialCategoryService", () => ({
  MaterialCategoryService: { getAll: vi.fn() }
}));
vi.mock("../modules/laboratoryConfiguration/masterDataSimple/services/ReferenceOrganismService", () => ({
  ReferenceOrganismService: { getAll: vi.fn() }
}));
vi.mock("../modules/laboratoryConfiguration/masterDataSimple/services/SolutionMasterService", () => ({
  SolutionMasterService: {
    getAll: vi.fn(),
    getById: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    setActive: vi.fn()
  },
  isGeneralSolutionType: (t: string) => t === "Diluent" || t === "Reagent" || t === "Neutralizer"
}));
vi.mock("../services/masterDataOptions", () => ({
  masterDataOptions: { getMediaProducts: vi.fn() }
}));

const MICRO = { sectionId: 10, sectionCode: "MICRO", sectionName: "Microbiology Unit A", departmentId: 1, departmentCode: "QC", departmentName: "QC", physchemAreas: [] as ("fp" | "rmpm")[] };
const FP = { sectionId: 20, sectionCode: "FP", sectionName: "Physicochemical FP", departmentId: 1, departmentCode: "QC", departmentName: "QC", physchemAreas: ["fp", "rmpm"] as ("fp" | "rmpm")[] };

const MAT_ROWS: MaterialItem[] = [
  {
    id: 1, sectionId: 10, stockId: "STK-M-1", materialType: "DehydratedMedia", customType: null,
    materialName: "Agar Micro", manufacturerName: "Oxoid", batchNumber: "BM-1",
    receivingDate: "2026-01-01", expiryDate: "2027-01-01", code: null, location: "Micro Room",
    mediaProductId: null, organismId: null, atccNumber: null,
    quantityReceived: 500, quantityRemaining: 500, unit: "Gram", minimumStockLevel: null,
    status: "InStock", approvalStatus: "Approved"
  },
  {
    id: 2, sectionId: 20, stockId: "STK-F-1", materialType: "Chemical", customType: null,
    materialName: "Acetonitrile FP", manufacturerName: "Merck", batchNumber: "BF-1",
    receivingDate: "2026-01-01", expiryDate: "2027-01-01", code: null, location: "FP Room",
    mediaProductId: null, organismId: null, atccNumber: null,
    quantityReceived: 1000, quantityRemaining: 1000, unit: "Milliliter", minimumStockLevel: null,
    status: "InStock", approvalStatus: "Approved"
  }
];

const EQ_ROWS: EquipmentItem[] = [
  {
    id: 1, instrumentType: "Autoclave", manufacturerName: "Tuttnauer", serialNumber: "SN-1",
    firmwareVersion: "1.0", code: "EQ-M-01", location: "Room M1",
    calibrationDueDate: "2027-06-01T00:00:00Z", status: "InService", isCalibrationOverdue: false, useStatus: "ReadyToUse", daysToCalibrationDue: 100, calibrationDueSoon: false, setPointTemperature: null, sectionId: 10
  },
  {
    id: 2, instrumentType: "HPLC", manufacturerName: "Agilent", serialNumber: "SN-2",
    firmwareVersion: "2.0", code: "EQ-F-01", location: "Room F1",
    calibrationDueDate: "2027-06-01T00:00:00Z", status: "OutOfService", isCalibrationOverdue: false, useStatus: "OutOfService", daysToCalibrationDue: 100, calibrationDueSoon: false, setPointTemperature: null, sectionId: 20
  }
];

function seedAuth(permissions: string[], role = "Analyst") {
  localStorage.setItem("microlims_user_id", "7");
  localStorage.setItem("microlims_username", "tester");
  localStorage.setItem("microlims_full_name", "Test User");
  localStorage.setItem("microlims_role", role);
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
}

function LocationProbe() {
  const loc = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <div data-testid="location-probe">{loc.pathname}{loc.search}</div>
      <button type="button" onClick={() => navigate(-1)}>Back</button>
    </>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  clearCachedLabs();
  resetSharedMyLabsRequests();
  resetUiStateCache();
  resetFakeUiState();
  startNewLabsSession();
  vi.mocked(myWorkService.summary).mockResolvedValue({ total: 0, overdue: 0, now: 0, complete: true });
  vi.mocked(tableViewService.list).mockResolvedValue([]);
  vi.mocked(labelService.getStatus).mockResolvedValue([]);
  vi.mocked(MaterialService.getAll).mockResolvedValue(MAT_ROWS);
  vi.mocked(MaterialService.getForPrint).mockResolvedValue(MAT_ROWS);
  vi.mocked(MaterialService.getTypeOptions).mockResolvedValue({ builtIn: ["Chemical"], custom: [] });
  vi.mocked(MaterialService.getDefaultUnit).mockResolvedValue("Gram");
  vi.mocked(EquipmentInventoryService.getAll).mockResolvedValue(EQ_ROWS);
  vi.mocked(EquipmentInventoryService.getInUse).mockResolvedValue([]);
  vi.mocked(EquipmentInventoryService.getForPrint).mockResolvedValue(EQ_ROWS);
  vi.mocked(MaterialMasterService.getAll).mockResolvedValue([]);
  vi.mocked(MaterialCategoryService.getAll).mockResolvedValue([]);
  vi.mocked(ReferenceOrganismService.getAll).mockResolvedValue([]);
  vi.mocked(SolutionMasterService.getAll).mockResolvedValue([
    {
      id: 1, name: "Peptone Buffer", type: "Diluent", shelfLifeValue: 7, shelfLifeUnit: "Days",
      finalVolumeMl: 1000, sectionId: 10, sectionName: "Microbiology Unit A", isActive: true,
      components: [], version: 1, sterilizationRequired: false, releaseRequired: false
    } as unknown as SolutionMaster,
    {
      id: 2, name: "Mobile Phase A", type: "MobilePhase", shelfLifeValue: 14, shelfLifeUnit: "Days",
      finalVolumeMl: 500, sectionId: 20, sectionName: "Physicochemical FP", isActive: true,
      components: [], version: 1, sterilizationRequired: false, releaseRequired: false
    } as unknown as SolutionMaster
  ]);
  vi.mocked(masterDataOptions.getMediaProducts).mockResolvedValue([]);
  vi.mocked(fakeUiStateService.set).mockImplementation(async (k: string, v: string) => {
    const { uiStateStore } = await import("../modules/navigation/favouritesTestUtils");
    uiStateStore.set(k, v);
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  clearCachedLabs();
  resetUiStateCache();
});

describe("Round 2: C. Lab favourites through real star and real sidebar", () => {
  it("C1+C2: stores ?lab=MICRO (not bare path, strips filters), removes old lab favourite cleanly, and never highlights both", async () => {
    const user = userEvent.setup();
    const perms = [PERMISSIONS.MATERIALS_MANAGE];
    seedAuth(perms);
    const groups = getGroupedMenu({ role: "Analyst", permissions: perms, labCodes: ["MICRO", "FP"] });
    seedFavourites([
      { t: "p", path: "/inventory/materials" },
      { t: "p", path: "/inventory/materials?lab=MICRO" }
    ]);

    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MenuGroupsProvider groups={groups} labCodes={["MICRO", "FP"]} viewsAllSections={false}>
            <MemoryRouter initialEntries={["/inventory/materials?lab=MICRO&status=InStock"]}>
              <Sidebar
                mobileOpen={false}
                onMobileClose={() => {}}
                collapsed={false}
                onToggleCollapse={() => {}}
                groups={groups}
                activeTrail={findNavTrail(groups, "/inventory/materials", "?lab=MICRO&status=InStock")}
              />
              <PageHeader title="Materials Stock" />
            </MemoryRouter>
          </MenuGroupsProvider>
        </AuthProvider>
      </PinnedLightTheme>
    );

    const favList = await screen.findByRole("list", { name: "Favourites" });
    const links = within(favList).getAllByRole("link");
    const activeLinks = links.filter((l) => l.getAttribute("aria-current") === "page");
    expect(activeLinks).toHaveLength(1);
    expect(activeLinks[0].getAttribute("href")).toBe("/inventory/materials?lab=MICRO");

    // Star shows as pressed (matches old lab favourite) and removes only the lab favourite.
    const removeBtn = await screen.findByRole("button", { name: /Remove Materials Stock.*MICRO.*from favourites/i });
    expect(removeBtn.getAttribute("aria-pressed")).toBe("true");
    await user.click(removeBtn);

    await waitFor(() => expect(storedFavourites()).toEqual([{ t: "p", path: "/inventory/materials" }]));

    // Re-adding from ?lab=MICRO&status=InStock stores /inventory/materials?lab=MICRO (no extra params, no bare duplicate).
    const addBtn = await screen.findByRole("button", { name: /Add Materials Stock.*MICRO.*to favourites/i });
    await user.click(addBtn);

    await waitFor(() =>
      expect(storedFavourites()).toEqual([
        { t: "p", path: "/inventory/materials" },
        { t: "p", path: "/inventory/materials?lab=MICRO" }
      ])
    );
  });

  it("C3+N4: marks lost-lab favourite unavailable unless user holds Sections.ViewAll", async () => {
    const perms = [PERMISSIONS.MATERIALS_MANAGE];
    seedAuth(perms);
    const groups = getGroupedMenu({ role: "Analyst", permissions: perms, labCodes: ["MICRO"] });
    seedFavourites([
      { t: "p", path: "/inventory/materials?lab=MICRO" },
      { t: "p", path: "/inventory/materials?lab=FP" }
    ]);

    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MenuGroupsProvider groups={groups} labCodes={["MICRO"]} viewsAllSections={false}>
            <MemoryRouter initialEntries={["/my-work"]}>
              <Sidebar mobileOpen={false} onMobileClose={() => {}} collapsed={false} onToggleCollapse={() => {}} groups={groups} activeTrail={null} />
            </MemoryRouter>
          </MenuGroupsProvider>
        </AuthProvider>
      </PinnedLightTheme>
    );

    const favList = await screen.findByRole("list", { name: "Favourites" });
    expect(within(favList).getAllByRole("link").map((l) => l.getAttribute("href"))).toEqual([
      "/inventory/materials?lab=MICRO"
    ]);
    cleanup();
    resetUiStateCache();

    // User with Sections.ViewAll keeps access to both.
    const viewAllGroups = getGroupedMenu({ role: "SystemAdministrator", permissions: [PERMISSIONS.MATERIALS_MANAGE, PERMISSIONS.SECTIONS_VIEW_ALL], labCodes: ["MICRO", "FP"] });
    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MenuGroupsProvider groups={viewAllGroups} labCodes={["MICRO", "FP"]} viewsAllSections>
            <MemoryRouter initialEntries={["/my-work"]}>
              <Sidebar mobileOpen={false} onMobileClose={() => {}} collapsed={false} onToggleCollapse={() => {}} groups={viewAllGroups} activeTrail={null} />
            </MemoryRouter>
          </MenuGroupsProvider>
        </AuthProvider>
      </PinnedLightTheme>
    );
    const favListAll = await screen.findByRole("list", { name: "Favourites" });
    expect(within(favListAll).getAllByRole("link").map((l) => l.getAttribute("href"))).toEqual([
      "/inventory/materials?lab=MICRO",
      "/inventory/materials?lab=FP"
    ]);
  });
});

describe("Round 2: D. Laboratory chooser on Materials Stock and Equipment Inventory", () => {
  it("D1-D4+D7: lets a 2-lab user switch FP / All on MaterialsPage, preserves query params, shows Laboratory column for All and in print", async () => {
    const user = userEvent.setup();
    seedAuth([PERMISSIONS.MATERIALS_MANAGE]);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);

    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/inventory/materials?search=A"]}>
            <MaterialsPage />
            <LocationProbe />
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );

    const register = () => within(document.querySelector(".no-print table") as HTMLElement);
    await waitFor(() => expect(register().getByText("Agar Micro")).toBeTruthy());
    expect(register().getByText("Acetonitrile FP")).toBeTruthy();

    // Multi-lab "All" shows Laboratory column in register and printable table.
    expect(register().getByRole("columnheader", { name: "Laboratory" })).toBeTruthy();
    const printTable = document.querySelector(".print-only table, .printable-table table") ?? document.querySelectorAll("table")[1];
    expect(printTable?.textContent).toContain("Laboratory");

    const chooser = screen.getByRole("combobox", { name: "Laboratory" });
    expect(chooser.textContent).toBe("All assigned laboratories");
    const totalTile = () => screen.getByText("All lots").closest("button, .MuiPaper-root")?.textContent;
    expect(totalTile()).toBe("All lots 2");
    await user.click(chooser);
    await user.click(await screen.findByRole("option", { name: "Physicochemical FP" }));

    await waitFor(() => expect(screen.getByTestId("location-probe").textContent).toBe("/inventory/materials?search=A&lab=FP"));
    await waitFor(() => expect(register().queryByText("Agar Micro")).toBeNull());
    expect(register().getByText("Acetonitrile FP")).toBeTruthy();
    expect(register().queryByRole("columnheader", { name: "Laboratory" })).toBeNull();
    expect(totalTile()).toBe("All lots 1");

    // Switch back to All -> removes ?lab= and keeps search=A.
    await user.click(screen.getByRole("combobox", { name: "Laboratory" }));
    await user.click(await screen.findByRole("option", { name: "All assigned laboratories" }));
    await waitFor(() => expect(screen.getByTestId("location-probe").textContent).toBe("/inventory/materials?search=A"));
    await waitFor(() => expect(register().getByText("Agar Micro")).toBeTruthy());
    expect(register().getByText("Acetonitrile FP")).toBeTruthy();
  });

  it("D1+D7: hides Laboratory chooser for a single-lab user and lets a 2-lab user switch on EquipmentInventoryPage", async () => {
    const user = userEvent.setup();
    seedAuth([PERMISSIONS.MATERIALS_MANAGE, PERMISSIONS.EQUIPMENT_MANAGE]);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO]);
    vi.mocked(getMySections).mockResolvedValue([MICRO]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);
    vi.mocked(MaterialService.getAll).mockResolvedValue([MAT_ROWS[0]]);
    vi.mocked(MaterialService.getForPrint).mockResolvedValue([MAT_ROWS[0]]);

    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/inventory/materials"]}>
            <MaterialsPage />
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );
    await waitFor(() => expect(within(document.querySelector(".no-print table") as HTMLElement).getByText("Agar Micro")).toBeTruthy());
    expect(screen.queryByRole("combobox", { name: "Laboratory" })).toBeNull();
    cleanup();
    resetSharedMyLabsRequests();
    clearCachedLabs();
    startNewLabsSession();

    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(getMySections).mockResolvedValue([MICRO, FP]);
    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/inventory/equipment"]}>
            <EquipmentInventoryPage />
            <LocationProbe />
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );
    const eqTable = () => within(document.querySelector(".no-print table") as HTMLElement);
    await waitFor(() => expect(eqTable().getByText("EQ-M-01")).toBeTruthy());
    expect(eqTable().getByText("EQ-F-01")).toBeTruthy();

    await user.click(screen.getByRole("combobox", { name: "Laboratory" }));
    await user.click(await screen.findByRole("option", { name: "Physicochemical FP" }));
    await waitFor(() => expect(screen.getByTestId("location-probe").textContent).toBe("/inventory/equipment?lab=FP"));
    await waitFor(() => expect(eqTable().queryByText("EQ-M-01")).toBeNull());
    expect(eqTable().getByText("EQ-F-01")).toBeTruthy();

    // Back undoes the choice.
    await user.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(screen.getByTestId("location-probe").textContent).toBe("/inventory/equipment"));
    await waitFor(() => expect(eqTable().getByText("EQ-M-01")).toBeTruthy());
  });

  it("D3: prompts before discarding unsaved dialog input when switching laboratory via useLabSwitchGuard", async () => {
    const user = userEvent.setup();
    seedAuth([PERMISSIONS.MATERIALS_MANAGE]);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);

    const router = createMemoryRouter(
      [
        {
          path: "/inventory/materials",
          element: (
            <PinnedLightTheme>
              <AuthProvider>
                <MaterialsPage />
                <LocationProbe />
              </AuthProvider>
            </PinnedLightTheme>
          )
        }
      ],
      { initialEntries: ["/inventory/materials?lab=MICRO"] }
    );
    render(<RouterProvider router={router} />);

    const register = () => within(document.querySelector(".no-print table") as HTMLElement);
    await waitFor(() => expect(register().getByText("Agar Micro")).toBeTruthy());

    await user.click(screen.getByRole("button", { name: /add to stock/i }));
    const mfgInput = await screen.findByRole("textbox", { name: /manufacturer/i });
    await user.type(mfgInput, "Dirty Mfg");

    // Same ?lab= change path triggered by LabScopeSelect / back button / sidebar link.
    await router.navigate("/inventory/materials?lab=FP");

    const confirm = await screen.findByRole("alertdialog", { name: /discard/i });
    await user.click(within(confirm).getByRole("button", { name: /^cancel$/i }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: /discard/i })).toBeNull());
    expect(router.state.location.pathname + router.state.location.search).toBe("/inventory/materials?lab=MICRO");
    expect((screen.getByRole("textbox", { name: /manufacturer/i }) as HTMLInputElement).value).toBe("Dirty Mfg");
  });

  it("D6: SolutionMasterPage follows switches between ?lab=MICRO, ?lab=FP and bare address", async () => {
    const user = userEvent.setup();
    seedAuth([PERMISSIONS.MASTER_DATA_MANAGE]);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);
    const groups = getGroupedMenu({ role: "Analyst", permissions: [PERMISSIONS.MASTER_DATA_MANAGE], labCodes: ["MICRO", "FP"] });

    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MenuGroupsProvider groups={groups} labCodes={["MICRO", "FP"]}>
            <MemoryRouter initialEntries={["/laboratory-configuration/solution-master?lab=MICRO"]}>
              <Routes>
                <Route path="/laboratory-configuration/solution-master" element={<SolutionMasterPage />} />
              </Routes>
              <Link to="/laboratory-configuration/solution-master?lab=FP">to-fp</Link>
              <Link to="/laboratory-configuration/solution-master">to-bare</Link>
              <LocationProbe />
            </MemoryRouter>
          </MenuGroupsProvider>
        </AuthProvider>
      </PinnedLightTheme>
    );

    const table = () => within(document.querySelector("table") as HTMLElement);
    await waitFor(() => expect(table().getByText("Peptone Buffer")).toBeTruthy());
    expect(table().queryByText("Mobile Phase A")).toBeNull();

    // Switch to ?lab=FP via navigation link.
    await user.click(screen.getByRole("link", { name: "to-fp" }));
    await waitFor(() => expect(table().getByText("Mobile Phase A")).toBeTruthy());
    expect(table().queryByText("Peptone Buffer")).toBeNull();

    // Switch back to bare address -> shows both sections again.
    await user.click(screen.getByRole("link", { name: "to-bare" }));
    await waitFor(() => expect(table().getByText("Peptone Buffer")).toBeTruthy());
    expect(table().getByText("Mobile Phase A")).toBeTruthy();
  });
});

describe("Round 2: F5, F6, N5, N6, N7 Sidebar behaviour", () => {
  it("F5+F6+N7: opens parent with activeTrail, uses valid li markup, and opens all 3 distinct audit headings", async () => {
    const user = userEvent.setup();
    const perms = Object.values(PERMISSIONS);
    const groups = getGroupedMenu({ role: "SectionHead", permissions: perms, labCodes: ["MICRO", "FP"], physchemAreas: ["fp", "rmpm"] });
    const trail = findNavTrail(groups, "/stability/conditions", "");

    render(
      <PinnedLightTheme>
        <MemoryRouter initialEntries={["/stability/conditions"]}>
          <Sidebar mobileOpen={false} onMobileClose={() => {}} collapsed={false} onToggleCollapse={() => {}} groups={groups} activeTrail={trail} />
          <Routes>
            <Route path="/stability/conditions" element={<h1>Storage conditions</h1>} />
            <Route path="/admin/audit" element={<h1>System Audit Trail</h1>} />
            <Route path="/document-control/audit" element={<h1>Document Audit Trail</h1>} />
            <Route path="/audit-trail-reviews" element={<h1>Audit Trail Reviews</h1>} />
          </Routes>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    const nav = screen.getByRole("navigation");
    const stabilityBtn = within(nav).getByRole("button", { name: "Stability" });
    expect(stabilityBtn.getAttribute("aria-expanded")).toBe("true");
    const childLink = within(nav).getByRole("link", { name: "Storage conditions" });
    expect(childLink.getAttribute("aria-current")).toBe("page");

    // N7: every ul inside nav has only li children.
    for (const ul of nav.querySelectorAll("ul")) {
      for (const child of ul.children) {
        expect(child.tagName, `Direct child of <ul> must be <li>, got <${child.tagName}>`).toBe("LI");
      }
    }

    // F6: each audit entry leads to its own address. The real pages' headings are asserted in
    // accessNotAvailable.test.tsx and effectiveAccessRedirects.characterisation.test.tsx.
    await user.click(within(nav).getByRole("link", { name: "System Audit Trail" }));
    expect(await screen.findByRole("heading", { level: 1, name: "System Audit Trail" })).toBeTruthy();

    await user.click(within(nav).getByRole("link", { name: "Document Audit Trail" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Document Audit Trail" })).toBeTruthy();

    await user.click(within(nav).getByRole("link", { name: "Audit Trail Reviews" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Audit Trail Reviews" })).toBeTruthy();
  });

  it("N5: every role's nav tour targets resolve uniquely against real Sidebar (collapsed and expanded)", async () => {
    const user = userEvent.setup();
    const roles: RoleType[] = ["Analyst", "Reviewer", "SectionHead", "QcManager", "Qa", "SystemAdministrator"];
    for (const role of roles) {
      const perms = [...BASE_ROLE_PERMISSIONS[role]];
      const groups = getGroupedMenu({ role, permissions: perms, labCodes: ["MICRO", "FP"], physchemAreas: ["fp", "rmpm"] });
      const navTargets = TOUR_STEPS[role].map((s) => s.target).filter((t) => t.startsWith("nav-"));
      const { container } = render(
        <PinnedLightTheme>
          <MemoryRouter initialEntries={["/my-work"]}>
            <Sidebar mobileOpen={false} onMobileClose={() => {}} collapsed={false} onToggleCollapse={() => {}} groups={groups} activeTrail={null} />
          </MemoryRouter>
        </PinnedLightTheme>
      );
      for (const target of navTargets) {
        const matches = container.querySelectorAll(`[data-tour="${target}"]`);
        expect(matches.length, `Role ${role}: expected exactly 1 [data-tour="${target}"]`).toBe(1);
      }

      // Expanding a folder containing tour targets moves data-tour to children with zero duplicates.
      if (role === "SystemAdministrator") {
        await user.click(screen.getByRole("button", { name: "People & Access" }));
        const usersMatches = container.querySelectorAll('[data-tour="nav-admin-users"]');
        const accessMatches = container.querySelectorAll('[data-tour="nav-access-review"]');
        expect(usersMatches).toHaveLength(1);
        expect(accessMatches).toHaveLength(1);
        expect(usersMatches[0].tagName).toBe("A");
        expect(accessMatches[0].tagName).toBe("A");
      }
      cleanup();
    }
  });

  it("N6: rail flyout opens on click, closes on clicking open parent, does not steal focus on hover, closes on Tab out, opens left in RTL, and marks active child beyond colour", async () => {
    const user = userEvent.setup();
    const groups = getGroupedMenu({ role: "SectionHead", permissions: Object.values(PERMISSIONS), labCodes: ["MICRO", "FP"], physchemAreas: ["fp", "rmpm"] });
    const trail = findNavTrail(groups, "/stability/conditions", "");

    render(
      <PinnedLightTheme>
        <MemoryRouter initialEntries={["/stability/conditions"]}>
          <Sidebar mobileOpen={false} onMobileClose={() => {}} collapsed onToggleCollapse={() => {}} groups={groups} activeTrail={trail} />
          <button type="button">Outside button</button>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    const stabilityBtn = screen.getByRole("button", { name: "Stability" });
    const outsideBtn = screen.getByRole("button", { name: "Outside button" });

    // Hover opens flyout without stealing focus.
    outsideBtn.focus();
    await user.hover(stabilityBtn);
    await waitFor(() => expect(stabilityBtn.getAttribute("aria-expanded")).toBe("true"));
    expect(document.activeElement).toBe(outsideBtn);

    // Active child inside flyout has aria-current="page" and non-colour styling (border-inline-start).
    const activeChild = screen.getByRole("menuitem", { name: "Storage conditions" });
    expect(activeChild.getAttribute("aria-current")).toBe("page");
    expect(getComputedStyle(activeChild).fontWeight).toBe("600");

    // Clicking a hover-opened parent pins & focuses it; clicking again closes it.
    await user.click(stabilityBtn);
    await waitFor(() => expect(stabilityBtn.getAttribute("aria-expanded")).toBe("true"));
    await user.click(stabilityBtn);
    await waitFor(() => expect(stabilityBtn.getAttribute("aria-expanded")).toBe("false"));

    // Clicking again opens and focuses inside; Tab past end closes it.
    await user.click(stabilityBtn);
    await waitFor(() => expect(stabilityBtn.getAttribute("aria-expanded")).toBe("true"));
    // A press on the panel itself (its heading or scrollbar) keeps it open.
    await user.click(within(screen.getByRole("menu").parentElement as HTMLElement).getByText("Stability"));
    expect(stabilityBtn.getAttribute("aria-expanded")).toBe("true");
    screen.getByRole("menuitem", { name: "Storage conditions" }).focus();
    await user.tab();
    await waitFor(() => expect(stabilityBtn.getAttribute("aria-expanded")).toBe("false"));
    expect(document.activeElement?.closest("nav")).toBeTruthy();
    expect(document.activeElement).not.toBe(stabilityBtn);
    cleanup();

    // RTL flyout opens to the left.
    render(
      <PinnedLightTheme>
        <ThemeProvider theme={(outer: Theme): Theme => ({ ...outer, direction: "rtl" })}>
          <MemoryRouter initialEntries={["/my-work"]}>
            <Sidebar mobileOpen={false} onMobileClose={() => {}} collapsed onToggleCollapse={() => {}} groups={groups} activeTrail={null} />
          </MemoryRouter>
        </ThemeProvider>
      </PinnedLightTheme>
    );
    const rtlBtn = screen.getByRole("button", { name: "Stability" });
    await user.click(rtlBtn);
    const menu = await screen.findByRole("menu");
    const popper = menu.closest("[data-popper-placement]");
    await waitFor(() => expect(popper?.getAttribute("data-popper-placement")).toBe("left-start"));
  });

  it("the tour finds both pages of one closed folder, expanded and in the rail", () => {
    const groups = getGroupedMenu({ role: "Qa", permissions: [PERMISSIONS.USERS_MANAGE, PERMISSIONS.ACCESS_REVIEW], labCodes: [] });
    for (const collapsed of [false, true]) {
      render(
        <PinnedLightTheme>
          <MemoryRouter initialEntries={["/my-work"]}>
            <Sidebar mobileOpen={false} onMobileClose={() => {}} collapsed={collapsed} onToggleCollapse={() => {}} groups={groups} activeTrail={null} />
          </MemoryRouter>
        </PinnedLightTheme>
      );
      expect(findTourTarget("nav-admin-users"), `collapsed=${collapsed}`).not.toBeNull();
      expect(findTourTarget("nav-access-review"), `collapsed=${collapsed}`).not.toBeNull();
      cleanup();
    }
  });

  it("offers no star and highlights no favourite while the address names an unavailable laboratory", async () => {
    seedAuth([PERMISSIONS.MATERIALS_MANAGE]);
    seedFavourites([{ t: "p", path: "/inventory/materials" }]);
    const groups = getGroupedMenu({ role: "Analyst", permissions: [PERMISSIONS.MATERIALS_MANAGE], labCodes: ["MICRO"] });
    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MenuGroupsProvider groups={groups} labCodes={["MICRO"]}>
            <MemoryRouter initialEntries={["/inventory/materials?lab=FP"]}>
              <Sidebar mobileOpen={false} onMobileClose={() => {}} collapsed={false} onToggleCollapse={() => {}} groups={groups} activeTrail={null} />
              <PageHeader title="Materials Stock" />
            </MemoryRouter>
          </MenuGroupsProvider>
        </AuthProvider>
      </PinnedLightTheme>
    );
    const list = await screen.findByRole("list", { name: "Favourites" });
    expect(within(list).getByRole("link").getAttribute("aria-current")).toBeNull();
    expect(screen.queryByRole("button", { name: /favourites/i })).toBeNull();
  });

  it("a folder holding several tour targets keeps its button and focus while it opens and closes", async () => {
    const user = userEvent.setup();
    const groups = getGroupedMenu({ role: "SystemAdministrator", permissions: [...BASE_ROLE_PERMISSIONS.SystemAdministrator], labCodes: [] });
    const sidebar = (collapsed: boolean) => (
      <PinnedLightTheme>
        <MemoryRouter initialEntries={["/my-work"]}>
          <Sidebar mobileOpen={false} onMobileClose={() => {}} collapsed={collapsed} onToggleCollapse={() => {}} groups={groups} activeTrail={null} />
        </MemoryRouter>
      </PinnedLightTheme>
    );
    const folder = () => screen.getByRole("button", { name: "People & Access" });

    render(sidebar(false));
    const expanded = folder();
    expanded.focus();
    for (const open of ["true", "false"]) {
      await user.keyboard("{Enter}");
      expect(folder()).toBe(expanded);
      expect(expanded.getAttribute("aria-expanded")).toBe(open);
      expect(document.activeElement).toBe(expanded);
    }
    cleanup();

    render(sidebar(true));
    const rail = folder();
    await user.click(rail);
    await waitFor(() => expect(document.activeElement?.getAttribute("role")).toBe("menuitem"));
    await user.keyboard("{Escape}");
    expect(folder()).toBe(rail);
    expect(document.activeElement).toBe(rail);
    await user.click(rail);
    expect(rail.getAttribute("aria-expanded")).toBe("true");
    await user.click(rail);
    expect(rail.getAttribute("aria-expanded")).toBe("false");
  });

  it("a rail flyout opened by click stays open when the pointer leaves or passes another folder", async () => {
    const user = userEvent.setup();
    const groups = getGroupedMenu({ role: "SystemAdministrator", permissions: [...BASE_ROLE_PERMISSIONS.SystemAdministrator], labCodes: [] });
    render(
      <PinnedLightTheme>
        <MemoryRouter initialEntries={["/my-work"]}>
          <Sidebar mobileOpen={false} onMobileClose={() => {}} collapsed onToggleCollapse={() => {}} groups={groups} activeTrail={null} />
        </MemoryRouter>
      </PinnedLightTheme>
    );
    const people = screen.getByRole("button", { name: "People & Access" });
    const system = screen.getByRole("button", { name: "System" });
    await user.click(people);
    await user.hover(system);
    await user.unhover(system);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(people.getAttribute("aria-expanded")).toBe("true");
    expect(system.getAttribute("aria-expanded")).toBe("false");
  });

  it("N8: detached landing pages remain selectable via getLandingSections and can be starred", async () => {
    const user = userEvent.setup();
    seedAuth([]);
    const groups = getGroupedMenu({ role: "Analyst", permissions: [], labCodes: [] });
    const landing = getLandingSections({ role: "Analyst", permissions: [], labCodes: [] });
    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MenuGroupsProvider groups={groups} landingSections={landing}>
            <MemoryRouter initialEntries={["/sections/document-control"]}>
              <Sidebar mobileOpen={false} onMobileClose={() => {}} collapsed={false} onToggleCollapse={() => {}} groups={groups} activeTrail={null} />
              <PageHeader title="Document Control" />
            </MemoryRouter>
          </MenuGroupsProvider>
        </AuthProvider>
      </PinnedLightTheme>
    );
    const star = await screen.findByRole("button", { name: "Add Document Control to favourites" });
    await user.click(star);
    await waitFor(() => expect(storedFavourites()).toEqual([{ t: "p", path: "/sections/document-control" }]));
    const favList = await screen.findByRole("list", { name: "Favourites" });
    const favLink = within(favList).getByRole("link", { name: "Document Control" });
    expect(favLink.getAttribute("href")).toBe("/sections/document-control");
    expect(favLink.getAttribute("aria-current")).toBe("page");
  });
});
