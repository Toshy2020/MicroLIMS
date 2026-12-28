import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { getMySections, laboratorySectionService } from "../../../services/laboratorySectionService";
import { uiStateService } from "../../../services/uiStateService";
import { tableViewService } from "../../../components/lab/table/services/tableViewService";
import { labelService } from "../../../services/labelService";
import { resetUiStateCache } from "../../../hooks/useUiState";
import { resetSharedMyLabsRequests } from "../../../hooks/useMyLabs";
import { clearCachedLabs, startNewLabsSession } from "../../../hooks/myLabsCache";
import { EquipmentInventoryService } from "../equipment/services/EquipmentInventoryService";
import { MaterialMasterService } from "../../laboratoryConfiguration/masterDataSimple/services/MaterialMasterService";
import { MaterialCategoryService } from "../../laboratoryConfiguration/masterDataSimple/services/MaterialCategoryService";
import { ReferenceOrganismService } from "../../laboratoryConfiguration/masterDataSimple/services/ReferenceOrganismService";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { MaterialService } from "./services/MaterialService";
import { MaterialsPage } from "./MaterialsPage";
import type { MaterialItem } from "./types/materialTypes";

vi.mock("../../../services/laboratorySectionService", () => ({
  laboratorySectionService: { getSections: vi.fn(), getMySections: vi.fn() },
  getMySections: vi.fn()
}));
vi.mock("../../../services/uiStateService", () => ({
  uiStateService: { getAll: vi.fn(), set: vi.fn(), remove: vi.fn() }
}));
vi.mock("../../../services/labelService", () => ({
  labelService: { getStatus: vi.fn(), print: vi.fn(), getFormats: vi.fn(), updateFormat: vi.fn(), resolveScan: vi.fn() }
}));
vi.mock("../../../components/lab/table/services/tableViewService", () => ({
  tableViewService: { list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), setDefault: vi.fn() }
}));
vi.mock("./services/MaterialService", () => ({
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
vi.mock("../equipment/services/EquipmentInventoryService", () => ({
  EquipmentInventoryService: { getAll: vi.fn() }
}));
vi.mock("../../laboratoryConfiguration/masterDataSimple/services/MaterialMasterService", () => ({
  MaterialMasterService: { getAll: vi.fn() }
}));
vi.mock("../../laboratoryConfiguration/masterDataSimple/services/MaterialCategoryService", () => ({
  MaterialCategoryService: { getAll: vi.fn() }
}));
vi.mock("../../laboratoryConfiguration/masterDataSimple/services/ReferenceOrganismService", () => ({
  ReferenceOrganismService: { getAll: vi.fn() }
}));
vi.mock("../../../services/masterDataOptions", () => ({
  masterDataOptions: { getMediaProducts: vi.fn() }
}));

const MICRO = { sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology Unit A", departmentId: 1, departmentCode: "QC", departmentName: "QC" };
const FP = { sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical Unit B", departmentId: 1, departmentCode: "QC", departmentName: "QC" };

const ROWS: MaterialItem[] = [
  {
    id: 1,
    sectionId: 1,
    materialType: "Chemical",
    customType: null,
    materialName: "Agar Micro",
    manufacturerName: "Oxoid",
    batchNumber: "B1",
    receivingDate: "2026-10-01T00:00:00Z",
    expiryDate: null,
    code: "M-1",
    location: "Shelf M1",
    mediaProductId: null,
    organismId: null,
    atccNumber: null,
    quantityReceived: 5,
    quantityRemaining: 5,
    unit: "Gram",
    minimumStockLevel: null,
    status: "InStock",
    useStatus: "ReadyToUse"
  },
  {
    id: 2,
    sectionId: 2,
    materialType: "Chemical",
    customType: null,
    materialName: "Acetonitrile FP",
    manufacturerName: "Merck",
    batchNumber: "B2",
    receivingDate: "2026-10-01T00:00:00Z",
    expiryDate: null,
    code: "F-1",
    location: "Shelf F1",
    mediaProductId: null,
    organismId: null,
    atccNumber: null,
    quantityReceived: 10,
    quantityRemaining: 10,
    unit: "Liter",
    minimumStockLevel: null,
    status: "InStock",
    useStatus: "ReadyToUse"
  }
];

function seedAuth(permissions: string[] = [PERMISSIONS.MATERIALS_MANAGE]) {
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  localStorage.setItem("microlims_token", `${b64({ alg: "none" })}.${b64({ role: "CustomMat", permission: permissions })}.x`);
  localStorage.setItem("microlims_username", "mat.scope");
  localStorage.setItem("microlims_user_id", "41");
}

function renderAt(url = "/") {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <PinnedLightTheme>
            <AuthProvider>
              <MaterialsPage />
            </AuthProvider>
          </PinnedLightTheme>
        )
      }
    ],
    { initialEntries: [url] }
  );
  const view = render(<RouterProvider router={router} />);
  return { ...view, router };
}

const registerTable = () => within(document.querySelector(".no-print") as HTMLElement).getByRole("table");

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  clearCachedLabs();
  resetSharedMyLabsRequests();
  resetUiStateCache();
  startNewLabsSession();
  seedAuth();
  vi.mocked(uiStateService.getAll).mockResolvedValue({});
  vi.mocked(uiStateService.set).mockResolvedValue(undefined);
  vi.mocked(tableViewService.list).mockResolvedValue([]);
  vi.mocked(labelService.getStatus).mockResolvedValue([]);
  vi.mocked(MaterialService.getAll).mockResolvedValue(ROWS);
  vi.mocked(MaterialService.getForPrint).mockResolvedValue(ROWS);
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

// The chooser beside the title is what says whose stock is shown.
const labValue = () => {
  const heading = screen.getByRole("heading", { level: 1, hidden: true });
  return within(heading.parentElement as HTMLElement).getByRole("combobox", { hidden: true }).textContent ?? "";
};

describe("MaterialsPage visible scope safety", () => {
  it("shows unavailable scope notice for unknown ?lab= and fetches zero rows; Open <lab> switches and fetches (items 9, 21)", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO]);
    vi.mocked(getMySections).mockResolvedValue([MICRO]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);

    renderAt("/?lab=NOPE");

    expect(await screen.findByText(/NOPE/)).toBeTruthy();
    expect(MaterialService.getAll).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /Open Microbiology Unit A/i }));
    await waitFor(() => expect(within(registerTable()).getByText("Agar Micro")).toBeTruthy());
    expect(MaterialService.getAll).toHaveBeenCalledTimes(1);
    const heading = screen.getByRole("heading", { level: 1 });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it("distinguishes failed lookup with Retry from no sections and recovers rows (items 9, 21)", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockRejectedValueOnce(new Error("500"));
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);

    renderAt("/?lab=MICRO");

    const retry = await screen.findByRole("button", { name: /retry/i });
    expect(MaterialService.getAll).not.toHaveBeenCalled();

    vi.mocked(laboratorySectionService.getMySections).mockResolvedValueOnce([MICRO]);
    await user.click(retry);

    await waitFor(() => expect(within(registerTable()).getByText("Agar Micro")).toBeTruthy());
    expect(laboratorySectionService.getMySections).toHaveBeenCalledTimes(2);
  });

  it("computes KPI tiles from the active laboratory rows only (item 4)", async () => {
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);

    renderAt("/?lab=MICRO");

    await waitFor(() => expect(labValue()).toContain("Microbiology Unit A"));
    await waitFor(() => expect(within(registerTable()).getByText("Agar Micro")).toBeTruthy());
    expect(within(registerTable()).queryByText("Acetonitrile FP")).toBeNull();
    const totalTile = screen.getByRole("button", { name: /all lots/i });
    expect(totalTile.textContent).toContain("1");
  });

  it("handles in-place ?lab= switch and discards late response (item 5)", async () => {
    let resolveSlowMicro!: (v: MaterialItem[]) => void;
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);
    vi.mocked(MaterialService.getAll)
      .mockReturnValueOnce(new Promise((r) => { resolveSlowMicro = r; }))
      .mockResolvedValueOnce([ROWS[1]]);
    vi.mocked(MaterialService.getForPrint).mockResolvedValue([ROWS[1]]);

    const { router } = renderAt("/?lab=MICRO");
    await waitFor(() => expect(MaterialService.getAll).toHaveBeenCalledTimes(1));

    await act(async () => {
      await router.navigate("/?lab=FP");
    });
    await waitFor(() => expect(within(registerTable()).getByText("Acetonitrile FP")).toBeTruthy());

    resolveSlowMicro([ROWS[0]]);
    await new Promise((r) => setTimeout(r, 30));
    expect(within(registerTable()).queryByText("Agar Micro")).toBeNull();
    expect(within(registerTable()).getByText("Acetonitrile FP")).toBeTruthy();
  });

  it("handles in-place ?lab= switch with MaterialWizard: clean closes, dirty cancel keeps, dirty confirm closes (items 3, 19)", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);

    const { router } = renderAt("/?lab=MICRO");
    await waitFor(() => expect(within(registerTable()).getByText("Agar Micro")).toBeTruthy());

    // Clean wizard closes immediately
    await user.click(screen.getByRole("button", { name: /add to stock/i }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
    await act(async () => {
      await router.navigate("/?lab=FP");
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(within(registerTable()).getByText("Acetonitrile FP")).toBeTruthy());

    // Dirty wizard prompts on ?lab= switch
    await user.click(screen.getByRole("button", { name: /add to stock/i }));
    const mfgInput = await screen.findByRole("textbox", { name: /manufacturer/i });
    await user.type(mfgInput, "Dirty Mfg");
    await act(async () => {
      await router.navigate("/?lab=NOPE");
    });

    expect(await screen.findByRole("alertdialog", { name: /discard/i })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^cancel$/i }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: /discard/i })).toBeNull());
    expect((screen.getByRole("textbox", { name: /manufacturer/i }) as HTMLInputElement).value).toBe("Dirty Mfg");
    expect(labValue()).toContain("Physicochemical Unit B");

    await act(async () => {
      await router.navigate("/?lab=NOPE");
    });
    expect(await screen.findByRole("alertdialog", { name: /discard/i })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /discard changes/i }));
    expect(await screen.findByText(/NOPE/)).toBeTruthy();
  });

  it("403 on refresh clears rows/actions and shows persistent refusal with refusedTitle (item 18)", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO]);
    vi.mocked(getMySections).mockResolvedValue([MICRO]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO]);
    vi.mocked(MaterialService.getAll)
      .mockResolvedValueOnce([ROWS[0]])
      .mockRejectedValueOnce({ response: { status: 403, data: { message: "Revoked material access." } } });

    renderAt("/?lab=MICRO");
    await waitFor(() => expect(within(registerTable()).getByText("Agar Micro")).toBeTruthy());

    await user.click(screen.getByRole("button", { name: /refresh/i }));
    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert.textContent).toContain("Access to this laboratory was refused");
      expect(alert.textContent).toContain("Revoked material access.");
    });
    expect(within(registerTable()).queryByText("Agar Micro")).toBeNull();
    expect(screen.getAllByRole("button", { name: /add to stock/i }).every((b) => b.hasAttribute("disabled"))).toBe(true);
  });

  it("handles in-place ?lab= switch with MaterialReleaseDialog input (r2 item 3)", async () => {
    const user = userEvent.setup();
    seedAuth([PERMISSIONS.MATERIALS_MANAGE, PERMISSIONS.MATERIALS_RELEASE]);
    const pendingLot: MaterialItem = { ...ROWS[0], approvalStatus: "PendingReview", useStatus: "WaitingForRelease" };
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);
    vi.mocked(MaterialService.getAll).mockResolvedValue([pendingLot, ROWS[1]]);
    vi.mocked(MaterialService.getForPrint).mockResolvedValue([pendingLot, ROWS[1]]);

    const { router } = renderAt("/?lab=MICRO");
    await waitFor(() => expect(within(registerTable()).getByText("Agar Micro")).toBeTruthy());

    // Open row actions -> Release -> type comment -> switch lab -> prompts, Cancel keeps dialog + comment + MICRO
    await user.click(within(registerTable()).getByRole("button", { name: /actions/i }));
    await user.click(await screen.findByRole("menuitem", { name: /release/i }));
    const comment = await screen.findByRole("textbox", { name: /comment/i });
    await user.type(comment, "Hold for COA");

    await act(async () => {
      await router.navigate("/?lab=FP");
    });
    expect(await screen.findByRole("alertdialog", { name: /discard/i })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^cancel$/i }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: /discard/i })).toBeNull());
    expect((screen.getByRole("textbox", { name: /comment/i }) as HTMLInputElement).value).toBe("Hold for COA");
    expect(labValue()).toContain("Microbiology Unit A");

    // Confirm closes release dialog and commits FP
    await act(async () => {
      await router.navigate("/?lab=FP");
    });
    expect(await screen.findByRole("alertdialog", { name: /discard/i })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /discard changes/i }));
    await waitFor(() => expect(within(registerTable()).getByText("Acetonitrile FP")).toBeTruthy());
  });

  it("keeps Add to Stock enabled after a failed non-403 initial list load (r2 item 5)", async () => {
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO]);
    vi.mocked(getMySections).mockResolvedValue([MICRO]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO]);
    vi.mocked(MaterialService.getAll).mockRejectedValueOnce(new Error("500"));

    renderAt("/?lab=MICRO");
    await waitFor(() => expect(MaterialService.getAll).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("button", { name: /add to stock/i }).hasAttribute("disabled")).toBe(false));
  });

  it("a failed list load says so with Retry, not an endless skeleton and not an empty list", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO]);
    vi.mocked(getMySections).mockResolvedValue([MICRO]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO]);
    vi.mocked(MaterialService.getAll).mockRejectedValueOnce(new Error("500")).mockResolvedValue([ROWS[0]]);

    renderAt("/?lab=MICRO");
    expect((await screen.findByRole("alert")).textContent).toContain("Failed to load materials stock.");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("No materials in stock")).toBeNull();
    expect(screen.queryByRole("button", { name: /^All lots/ })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(within(registerTable()).getByText("Agar Micro")).toBeTruthy());
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
