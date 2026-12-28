import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { AuthProvider } from "../contexts/AuthContext";
import { Sidebar } from "../components/Sidebar";
import { getGroupedMenu } from "./menuConfig";
import { PERMISSIONS } from "./routes";
import { myWorkService } from "../modules/myWork/services/myWorkService";
import { getMySections, laboratorySectionService } from "../services/laboratorySectionService";
import { uiStateService } from "../services/uiStateService";
import { tableViewService } from "../components/lab/table/services/tableViewService";
import { labelService } from "../services/labelService";
import { resetUiStateCache } from "../hooks/useUiState";
import { resetSharedMyLabsRequests } from "../hooks/useMyLabs";
import { clearCachedLabs, startNewLabsSession } from "../hooks/myLabsCache";
import { EquipmentInventoryService } from "../modules/inventory/equipment/services/EquipmentInventoryService";
import { MaterialMasterService } from "../modules/laboratoryConfiguration/masterDataSimple/services/MaterialMasterService";
import { MaterialCategoryService } from "../modules/laboratoryConfiguration/masterDataSimple/services/MaterialCategoryService";
import { ReferenceOrganismService } from "../modules/laboratoryConfiguration/masterDataSimple/services/ReferenceOrganismService";
import { masterDataOptions } from "../services/masterDataOptions";
import { MaterialService } from "../modules/inventory/materials/services/MaterialService";
import { MaterialsPage } from "../modules/inventory/materials/MaterialsPage";
import type { MaterialItem } from "../modules/inventory/materials/types/materialTypes";

vi.mock("../modules/myWork/services/myWorkService", () => ({
  myWorkService: { get: vi.fn(), summary: vi.fn(), take: vi.fn(), release: vi.fn() }
}));
vi.mock("../services/laboratorySectionService", () => ({
  laboratorySectionService: { getSections: vi.fn(), getMySections: vi.fn() },
  getMySections: vi.fn()
}));
vi.mock("../services/uiStateService", () => ({
  uiStateService: { getAll: vi.fn(), set: vi.fn(), remove: vi.fn() }
}));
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
  EquipmentInventoryService: { getAll: vi.fn() }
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
vi.mock("../services/masterDataOptions", () => ({
  masterDataOptions: { getMediaProducts: vi.fn() }
}));

const MICRO = { sectionId: 10, sectionCode: "MICRO", sectionName: "Microbiology Unit A", departmentId: 1, departmentCode: "QC", departmentName: "QC", physchemAreas: [] as ("fp" | "rmpm")[] };
const FP = { sectionId: 20, sectionCode: "FP", sectionName: "Physicochemical FP", departmentId: 1, departmentCode: "QC", departmentName: "QC", physchemAreas: ["fp", "rmpm"] as ("fp" | "rmpm")[] };

const STOCK_ROWS: MaterialItem[] = [
  {
    id: 1,
    sectionId: 10,
    stockId: "STK-M-1",
    materialType: "DehydratedMedia",
    customType: null,
    materialName: "Agar Micro",
    manufacturerName: "Oxoid",
    batchNumber: "BM-1",
    receivingDate: "2026-01-01",
    expiryDate: "2027-01-01",
    code: null,
    location: "Micro Room",
    mediaProductId: null,
    organismId: null,
    atccNumber: null,
    quantityReceived: 500,
    quantityRemaining: 500,
    unit: "Gram",
    minimumStockLevel: null,
    status: "InStock",
    approvalStatus: "Approved"
  },
  {
    id: 2,
    sectionId: 20,
    stockId: "STK-F-1",
    materialType: "Chemical",
    customType: null,
    materialName: "Acetonitrile FP",
    manufacturerName: "Merck",
    batchNumber: "BF-1",
    receivingDate: "2026-01-01",
    expiryDate: "2027-01-01",
    code: null,
    location: "FP Room",
    mediaProductId: null,
    organismId: null,
    atccNumber: null,
    quantityReceived: 1000,
    quantityRemaining: 1000,
    unit: "Milliliter",
    minimumStockLevel: null,
    status: "InStock",
    approvalStatus: "Approved"
  }
];

function seedAuth(permissions: string[]) {
  localStorage.setItem("microlims_user_id", "7");
  localStorage.setItem("microlims_username", "tester");
  localStorage.setItem("microlims_full_name", "Test User");
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  clearCachedLabs();
  resetSharedMyLabsRequests();
  resetUiStateCache();
  startNewLabsSession();
  vi.mocked(myWorkService.summary).mockResolvedValue({ total: 0, overdue: 0, now: 0, complete: true });
  vi.mocked(uiStateService.getAll).mockResolvedValue({});
  vi.mocked(uiStateService.set).mockResolvedValue(undefined);
  vi.mocked(tableViewService.list).mockResolvedValue([]);
  vi.mocked(labelService.getStatus).mockResolvedValue([]);
  vi.mocked(MaterialService.getAll).mockResolvedValue(STOCK_ROWS);
  vi.mocked(MaterialService.getForPrint).mockResolvedValue(STOCK_ROWS);
  vi.mocked(MaterialService.getTypeOptions).mockResolvedValue({ builtIn: ["Chemical"], custom: [] });
  vi.mocked(MaterialService.getDefaultUnit).mockResolvedValue("Gram");
  vi.mocked(EquipmentInventoryService.getAll).mockResolvedValue([]);
  vi.mocked(MaterialMasterService.getAll).mockResolvedValue([]);
  vi.mocked(MaterialCategoryService.getAll).mockResolvedValue([]);
  vi.mocked(ReferenceOrganismService.getAll).mockResolvedValue([]);
  vi.mocked(masterDataOptions.getMediaProducts).mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  clearCachedLabs();
  resetUiStateCache();
});

describe("W5-1.5 Sidebar UI and bare Materials entry", () => {
  it("exposes one nav landmark, toggles a pathless collapsible parent open/closed, and closes rail flyout on Escape", async () => {
    const user = userEvent.setup();
    const groups = getGroupedMenu({
      role: "SectionHead",
      permissions: Object.values(PERMISSIONS),
      labCodes: ["MICRO", "FP"],
      physchemAreas: ["fp", "rmpm"]
    });

    render(
      <PinnedLightTheme>
        <MemoryRouter initialEntries={["/my-work"]}>
          <Sidebar
            mobileOpen={false}
            onMobileClose={() => {}}
            collapsed={false}
            onToggleCollapse={() => {}}
            groups={groups}
            activeTrail={null}
          />
        </MemoryRouter>
      </PinnedLightTheme>
    );

    const navs = screen.getAllByRole("navigation");
    expect(navs).toHaveLength(1);
    const nav = navs[0];

    const retentionBtn = within(nav).getByRole("button", { name: "Retention" });
    expect(retentionBtn.getAttribute("aria-expanded")).toBe("false");
    await user.click(retentionBtn);
    expect(retentionBtn.getAttribute("aria-expanded")).toBe("true");
    expect(within(nav).getByRole("link", { name: "Retained samples" })).toBeTruthy();

    await user.click(retentionBtn);
    expect(retentionBtn.getAttribute("aria-expanded")).toBe("false");

    // Verify all three audit links exist with distinct labels and routes.
    expect(within(nav).getByRole("link", { name: "System Audit Trail" }).getAttribute("href")).toBe("/admin/audit");
    expect(within(nav).getByRole("link", { name: "Document Audit Trail" }).getAttribute("href")).toBe("/document-control/audit");
    expect(within(nav).getByRole("link", { name: "Audit Trail Reviews" }).getAttribute("href")).toBe("/audit-trail-reviews");

    // Test collapsed rail flyout Escape restores focus.
    cleanup();
    render(
      <PinnedLightTheme>
        <MemoryRouter initialEntries={["/my-work"]}>
          <Sidebar
            mobileOpen={false}
            onMobileClose={() => {}}
            collapsed
            onToggleCollapse={() => {}}
            groups={groups}
            activeTrail={null}
          />
        </MemoryRouter>
      </PinnedLightTheme>
    );

    const railParent = screen.getByRole("button", { name: "Retention" });
    railParent.focus();
    await user.keyboard("{ArrowRight}");
    expect(railParent.getAttribute("aria-expanded")).toBe("true");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(railParent.getAttribute("aria-expanded")).toBe("false"));
    expect(document.activeElement).toBe(railParent);
  });

  it("lets a MICRO+FP user reach both labs' stock from the single bare Materials Stock link", async () => {
    const user = userEvent.setup();
    seedAuth([PERMISSIONS.MATERIALS_MANAGE]);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);
    const groups = getGroupedMenu({
      role: "Analyst",
      permissions: [PERMISSIONS.MATERIALS_MANAGE],
      labCodes: ["MICRO", "FP"],
      physchemAreas: ["fp", "rmpm"]
    });

    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/my-work"]}>
            <Sidebar mobileOpen={false} onMobileClose={() => {}} collapsed={false} onToggleCollapse={() => {}} groups={groups} activeTrail={null} />
            <Routes>
              <Route path="/my-work" element={<div>home</div>} />
              <Route path="/inventory/materials" element={<MaterialsPage />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );

    await user.click(screen.getByRole("link", { name: "Materials Stock" }));
    const register = () => within(document.querySelector("table") as HTMLElement);
    await waitFor(() => expect(register().getByText("Agar Micro")).toBeTruthy());
    expect(register().getByText("Acetonitrile FP")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Laboratory" }).textContent).toBe("All assigned laboratories");
  });

  it("lands a single-lab user on their lab from bare Materials Stock and recovers from unavailable ?lab=BAD", async () => {
    const user = userEvent.setup();
    seedAuth([PERMISSIONS.MATERIALS_MANAGE]);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO]);
    vi.mocked(getMySections).mockResolvedValue([MICRO]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);
    vi.mocked(MaterialService.getAll).mockResolvedValue([STOCK_ROWS[0]]);
    vi.mocked(MaterialService.getForPrint).mockResolvedValue([STOCK_ROWS[0]]);
    const groups = getGroupedMenu({
      role: "Analyst",
      permissions: [PERMISSIONS.MATERIALS_MANAGE],
      labCodes: ["MICRO"]
    });

    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/inventory/materials?lab=BAD"]}>
            <Sidebar mobileOpen={false} onMobileClose={() => {}} collapsed={false} onToggleCollapse={() => {}} groups={groups} activeTrail={null} />
            <Routes>
              <Route path="/inventory/materials" element={<MaterialsPage />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );

    expect(await screen.findByText(/BAD/)).toBeTruthy();
    expect(MaterialService.getAll).not.toHaveBeenCalled();

    await user.click(screen.getByRole("link", { name: "Materials Stock" }));
    await waitFor(() => expect(within(document.querySelector("table") as HTMLElement).getByText("Agar Micro")).toBeTruthy());
    expect(screen.getByText(/Laboratory:\s*Microbiology Unit A/i)).toBeTruthy();
  });
});
