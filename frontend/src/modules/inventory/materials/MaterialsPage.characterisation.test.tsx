import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { labelService } from "../../../services/labelService";
import { getMySections, laboratorySectionService } from "../../../services/laboratorySectionService";
import { tableViewService } from "../../../components/lab/table/services/tableViewService";
import { AuditSearchService } from "../../auditSearch/services/AuditSearchService";
import { SolutionPreparationService } from "../../solutionPreparation/services/SolutionPreparationService";
import { SamplePreparationService } from "../../testPreparation/services/SamplePreparationService";
import { MaterialsPage } from "./MaterialsPage";
import { MaterialService } from "./services/MaterialService";
import { MaterialRecordPage } from "./MaterialRecordPage";
import type { MaterialItem } from "./types/materialTypes";

// Pins the Materials Stock page: columns, every filter, row actions and the exact
// service calls. The same assertions hold before and after the move onto the shared table state.

vi.mock("../../../services/labelService", () => ({
  labelService: { getStatus: vi.fn(), print: vi.fn(), getFormats: vi.fn(), updateFormat: vi.fn(), resolveScan: vi.fn() }
}));
vi.mock("../../../services/laboratorySectionService", () => ({
  laboratorySectionService: { getSections: vi.fn(), getMySections: vi.fn() },
  getMySections: vi.fn()
}));
vi.mock("./services/MaterialService", () => ({
  MaterialService: {
    getAll: vi.fn(),
    getForPrint: vi.fn(),
    getTypeOptions: vi.fn(),
    getDefaultUnit: vi.fn(),
    getCOAEligibility: vi.fn(),
    getDocuments: vi.fn(),
    getById: vi.fn(),
    create: vi.fn(),
    update: vi.fn()
  }
}));
vi.mock("../../../components/lab/table/services/tableViewService", () => ({
  tableViewService: { list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), setDefault: vi.fn() }
}));
vi.mock("../../auditSearch/services/AuditSearchService", () => ({
  AuditSearchService: { getForEntity: vi.fn() }
}));
vi.mock("../../solutionPreparation/services/SolutionPreparationService", () => ({
  SolutionPreparationService: { getByLot: vi.fn() }
}));
vi.mock("../../testPreparation/services/SamplePreparationService", () => ({
  SamplePreparationService: { getWhereUsed: vi.fn() }
}));

function seedPermissions(permissions: string[]) {
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  const token = `${b64({ alg: "none" })}.${b64({ role: "Analyst", permission: permissions })}.x`;
  localStorage.setItem("microlims_token", token);
}

const lot = (over: Partial<MaterialItem>): MaterialItem => ({
  id: 1,
  sectionId: 1,
  materialType: "Chemical",
  customType: null,
  materialName: "Sodium Hydroxide",
  manufacturerName: "Merck",
  batchNumber: "LOT-A1",
  receivingDate: "2026-10-01T00:00:00Z",
  expiryDate: null,
  code: "RG-001",
  location: "Shelf 1",
  mediaProductId: null,
  organismId: null,
  atccNumber: null,
  quantityReceived: 10,
  quantityRemaining: 10,
  unit: "Gram",
  minimumStockLevel: null,
  status: "InStock",
  useStatus: "ReadyToUse",
  ...over
});

const ROWS: MaterialItem[] = [
  lot({ id: 1, stockId: "STK-1", materialName: "Sodium Hydroxide", batchNumber: "LOT-A1" }),
  lot({
    id: 2, stockId: "STK-2", materialType: "DehydratedMedia", materialName: "Peptone Water", manufacturerName: "Oxoid",
    batchNumber: "LOT-B2", location: "Fridge", status: "Expired", useStatus: "Expired", mediaProductId: 4, code: "MD-002"
  }),
  lot({
    id: 3, stockId: "STK-3", materialName: "Acetone AR", manufacturerName: "ChemCorp", batchNumber: "LOT-C3",
    quantityRemaining: 2, minimumStockLevel: 5, sectionId: 2, useStatus: "Low", isLowStock: true, code: "RG-003"
  }),
  lot({
    id: 4, stockId: "STK-4", materialName: "Glycerol", manufacturerName: "Merck", batchNumber: "LOT-D4",
    approvalStatus: "PendingReview", useStatus: "WaitingForRelease", code: "RG-004"
  })
];

function LocationProbe() {
  const location = useLocation();
  return (
    <>
      <output aria-label="Address">{location.search}</output>
      <output aria-label="Path">{location.pathname}</output>
    </>
  );
}

const path = () => screen.getByLabelText("Path").textContent;

function renderPage(search = "") {
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={[`/inventory/materials${search.replace(/^\//, "")}`]}>
          <Routes>
            <Route path="/inventory/materials" element={<MaterialsPage />} />
            <Route path="/inventory/materials/:materialId" element={<MaterialRecordPage />} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

const address = () => new URLSearchParams(screen.getByLabelText("Address").textContent ?? "");
// The register only: the page also renders a print-only copy of the list.
const registerRoot = () => within(document.querySelector(".no-print") as HTMLElement);
const registerRows = () => registerRoot().getAllByRole("row").slice(1).map((r) => r.textContent ?? "");
const ready = () => waitFor(() => expect(registerRoot().getByText("Peptone Water")).toBeTruthy());
const hasLot = (name: string) => registerRows().some((r) => r.includes(name));

async function pick(user: ReturnType<typeof userEvent.setup>, comboName: string, option: string) {
  // Status, Manufacturer and Expiry are folded behind "More filters".
  const folded = ["Manufacturer", "Status", "Expiry"].includes(comboName);
  if (folded) await user.click(screen.getByRole("button", { name: /^More filters/ }));
  await user.click(screen.getByRole("combobox", { name: comboName }));
  await user.click(await screen.findByRole("option", { name: option }));
  if (folded) {
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "More filters" })).toBeNull());
  }
}

async function openRowMenu(user: ReturnType<typeof userEvent.setup>, id: number) {
  await user.click(await screen.findByRole("button", { name: `Row actions for ${id}` }));
}

describe("MaterialsPage register", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    seedPermissions([PERMISSIONS.MATERIALS_MANAGE, PERMISSIONS.MATERIALS_RELEASE, PERMISSIONS.AUDIT_VIEW]);
    vi.mocked(MaterialService.getAll).mockResolvedValue(ROWS);
    vi.mocked(MaterialService.getForPrint).mockResolvedValue(ROWS);
    vi.mocked(MaterialService.getById).mockImplementation(async (id) => ROWS.find((r) => r.id === id) as MaterialItem);
    vi.mocked(MaterialService.getTypeOptions).mockResolvedValue({ builtIn: ["Chemical", "DehydratedMedia"], custom: [] });
    vi.mocked(MaterialService.getDefaultUnit).mockResolvedValue("Gram");
    vi.mocked(MaterialService.getCOAEligibility).mockResolvedValue({ eligible: true, reasons: [] } as never);
    vi.mocked(MaterialService.getDocuments).mockResolvedValue([]);
    vi.mocked(SolutionPreparationService.getByLot).mockResolvedValue([]);
    vi.mocked(SamplePreparationService.getWhereUsed).mockResolvedValue([] as never);
    vi.mocked(AuditSearchService.getForEntity).mockResolvedValue([]);
    vi.mocked(labelService.getStatus).mockResolvedValue([]);
    const sections = [
      { sectionId: 1, sectionCode: "MICRO", sectionName: "Micro", departmentId: 1, departmentCode: "QC", departmentName: "QC" },
      { sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical", departmentId: 1, departmentCode: "QC", departmentName: "QC" }
    ];
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue(sections);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue(sections);
    vi.mocked(getMySections).mockResolvedValue(sections);
    vi.mocked(tableViewService.list).mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  // Changed in W5-3.7a: the list shows the columns that fit 1440 px (status first); the rest stay in Columns.
  it("loads the stock list and the print list once, with no arguments, and shows the default columns", async () => {
    renderPage();
    await ready();
    expect(MaterialService.getAll).toHaveBeenCalledTimes(1);
    expect(MaterialService.getAll).toHaveBeenCalledWith();
    expect(MaterialService.getForPrint).toHaveBeenCalledTimes(1);
    // Changed in W5-1.5: one request per laboratory. Asking without one is refused (400) for a user with two.
    await waitFor(() => expect(vi.mocked(MaterialService.getTypeOptions).mock.calls).toEqual([[1], [2]]));
    const headers = registerRoot().getAllByRole("columnheader").map((h) => h.textContent?.trim());
    expect(headers).toEqual(["Status", "Material", "Lot", "Remaining", "Expiry", "Location", "Manufacturer", "Laboratory", "Actions"]);
    expect(registerRows()).toHaveLength(4);
    expect(registerRows().find((r) => r.includes("Glycerol"))).toContain("Waiting for release");
    expect(registerRows().find((r) => r.includes("Acetone AR"))).toContain("Low stock");
  });

  it("search narrows by name, lot, code, manufacturer and stock ID, and Reset restores the list", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();
    const search = screen.getByRole("textbox", { name: "Search by name, lot no., code..." });
    await user.type(search, "oxoid");
    await waitFor(() => {
      expect(registerRows()).toHaveLength(1);
      expect(hasLot("Peptone Water")).toBe(true);
    }, { timeout: 5000 });
    await user.clear(search);
    await user.type(search, "rg-003");
    await waitFor(() => {
      expect(hasLot("Acetone AR")).toBe(true);
      expect(registerRows()).toHaveLength(1);
    }, { timeout: 5000 });
    await user.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(registerRows()).toHaveLength(4), { timeout: 5000 });
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();
  });

  it("type, manufacturer, location, status and expiry dropdowns each filter the list", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();

    await pick(user, "Type", "Dehydrated Media");
    await waitFor(() => {
      expect(registerRows()).toHaveLength(1);
      expect(hasLot("Peptone Water")).toBe(true);
    }, { timeout: 5000 });
    await user.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(registerRows()).toHaveLength(4), { timeout: 5000 });

    await pick(user, "Manufacturer", "Merck");
    await waitFor(() => {
      expect(registerRows()).toHaveLength(2);
      expect(hasLot("Acetone AR")).toBe(false);
    }, { timeout: 5000 });
    await user.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(registerRows()).toHaveLength(4), { timeout: 5000 });

    await pick(user, "Location", "Fridge");
    await waitFor(() => expect(registerRows()).toHaveLength(1), { timeout: 5000 });
    await user.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(registerRows()).toHaveLength(4), { timeout: 5000 });

    await pick(user, "Status", "Low stock");
    await waitFor(() => {
      expect(registerRows()).toHaveLength(1);
      expect(hasLot("Acetone AR")).toBe(true);
    }, { timeout: 5000 });
    await user.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(registerRows()).toHaveLength(4), { timeout: 5000 });

    await pick(user, "Expiry", "Expired");
    await waitFor(() => {
      expect(registerRows()).toHaveLength(1);
      expect(hasLot("Peptone Water")).toBe(true);
    }, { timeout: 5000 });
  });

  it("a KPI tile filters the list, a second click clears it, and it combines with a dropdown", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();
    await user.click(screen.getByRole("button", { name: /^Low stock/ }));
    await waitFor(() => {
      expect(registerRows()).toHaveLength(1);
      expect(hasLot("Acetone AR")).toBe(true);
    }, { timeout: 5000 });
    await user.click(screen.getByRole("button", { name: /^Low stock/, pressed: true }));
    await waitFor(() => expect(registerRows()).toHaveLength(4), { timeout: 5000 });
    await user.click(screen.getByRole("button", { name: /^Cannot be used/ }));
    await waitFor(() => {
      expect(registerRows()).toHaveLength(1);
      expect(hasLot("Peptone Water")).toBe(true);
    }, { timeout: 5000 });
    await pick(user, "Manufacturer", "Merck");
    await waitFor(() => expect(screen.getByText("No materials matching the selected filter criteria")).toBeTruthy());
  });

  it("?lab= keeps only that laboratory's lots and asks for that section's type options", async () => {
    renderPage("/?lab=FP");
    await waitFor(() => expect(registerRoot().getByText("Acetone AR")).toBeTruthy());
    expect(registerRows()).toHaveLength(1);
    await waitFor(() => expect(MaterialService.getTypeOptions).toHaveBeenLastCalledWith(2));
    expect(address().get("lab")).toBe("FP");
  });

  // Changed in W5-3.7a: every way into a lot goes to its own page, no longer to a window.
  it("row actions: lot details, edit, release (only for a lot awaiting release) and audit history", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();

    await openRowMenu(user, 1);
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual([
      "Lot details and documents", "Edit material", "Audit history"
    ]);
    await user.keyboard("{Escape}");

    await openRowMenu(user, 4);
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual([
      "Lot details and documents", "Edit material", "Release", "Audit history"
    ]);
    await user.click(screen.getByRole("menuitem", { name: "Release" }));
    expect(await screen.findByRole("dialog", { name: /Release Lot: Glycerol/ })).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Release Lot/ })).toBeNull());

    await openRowMenu(user, 2);
    await user.click(screen.getByRole("menuitem", { name: "Audit history" }));
    await waitFor(() => expect(AuditSearchService.getForEntity).toHaveBeenCalledWith("Material", 2));
    await user.keyboard("{Escape}");

    await openRowMenu(user, 1);
    await user.click(screen.getByRole("menuitem", { name: "Edit material" }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await openRowMenu(user, 1);
    await user.click(screen.getByRole("menuitem", { name: "Lot details and documents" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Sodium Hydroxide" })).toBeTruthy();
    expect(path()).toBe("/inventory/materials/1");
  }, 20000);

  it("clicking a row opens the lot's page, and the way back keeps the list's filters", async () => {
    const user = userEvent.setup();
    renderPage("?f.manufacturer=ChemCorp");
    await waitFor(() => expect(registerRows()).toHaveLength(1));
    await user.click(registerRoot().getByText("Acetone AR"));
    expect(await screen.findByRole("heading", { level: 1, name: "Acetone AR" })).toBeTruthy();
    expect(path()).toBe("/inventory/materials/3");
    expect(screen.getByRole("link", { name: "Back to Materials Stock" }).getAttribute("href")).toBe(
      "/inventory/materials?f.manufacturer=ChemCorp"
    );
  });

  it("without release and audit permissions those row actions are absent", async () => {
    seedPermissions([PERMISSIONS.MATERIALS_MANAGE]);
    const user = userEvent.setup();
    renderPage();
    await ready();
    await openRowMenu(user, 4);
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Lot details and documents", "Edit material"]);
  });

  it("?materialId= goes to that lot's page, keeping the rest of the address for the way back", async () => {
    renderPage("?materialId=3&lab=FP");
    expect(await screen.findByRole("heading", { level: 1, name: "Acetone AR" })).toBeTruthy();
    expect(path()).toBe("/inventory/materials/3");
    expect(MaterialService.getById).toHaveBeenCalledWith(3, expect.any(AbortSignal));
    expect(screen.getByRole("link", { name: "Back to Materials Stock" }).getAttribute("href")).toBe("/inventory/materials?lab=FP");
    expect(MaterialService.getAll).not.toHaveBeenCalled();
  });

  it("?materialId= for a lot that does not exist says so on the lot's page", async () => {
    vi.mocked(MaterialService.getById).mockRejectedValue({ response: { status: 404 } });
    renderPage("?materialId=99");
    expect(await screen.findByText("There is no stock lot at this address.")).toBeTruthy();
    expect(MaterialService.getDocuments).not.toHaveBeenCalled();
  });

  it("the print window reads the list the user asked for and prints it after closing [FS-INV-006]", async () => {
    const user = userEvent.setup();
    const onPaper = () => document.querySelector(".print-only")?.textContent ?? "";
    const print = vi.spyOn(window, "print").mockImplementation(() => {
      // The window is gone when the browser prints.
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    vi.mocked(MaterialService.getForPrint).mockImplementation(async (includeHeld) =>
      includeHeld ? ROWS.filter((r) => r.id !== 2) : ROWS.filter((r) => r.id === 1 || r.id === 3)
    );
    renderPage("?lab=MICRO");
    await waitFor(() => expect(registerRoot().getByText("Sodium Hydroxide")).toBeTruthy());

    await user.click(screen.getByRole("button", { name: "Print stock list" }));
    let dialog = await screen.findByRole("dialog", { name: "Print stock list" });
    expect(within(dialog).getByText("Expired and used up lots are never listed.")).toBeTruthy();
    const include = within(dialog).getByRole("checkbox", { name: /Include lots that are waiting for release/ }) as HTMLInputElement;
    expect(include.checked).toBe(false);
    await user.click(within(dialog).getByRole("button", { name: "Print" }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(MaterialService.getForPrint).toHaveBeenLastCalledWith(false);
    expect(onPaper()).toContain("Materials in Stock: Microbiology Lab");
    expect(onPaper()).toContain("Lots waiting for release, rejected or without certificate are left out.");
    // The chosen laboratory only: lot 3 belongs to the other one.
    expect(onPaper()).toContain("Sodium Hydroxide");
    expect(onPaper()).not.toContain("Acetone AR");
    expect(onPaper()).not.toContain("Glycerol");

    await user.click(screen.getByRole("button", { name: "Print stock list" }));
    dialog = await screen.findByRole("dialog", { name: "Print stock list" });
    await user.click(within(dialog).getByRole("checkbox", { name: /Include lots that are waiting for release/ }));
    await user.click(within(dialog).getByRole("button", { name: "Print" }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(2));
    expect(MaterialService.getForPrint).toHaveBeenLastCalledWith(true);
    expect(onPaper()).toContain("marked in the Status column");
    expect(onPaper()).toContain("Glycerol");
    expect(onPaper()).toContain("Waiting for release");
    print.mockRestore();
  }, 20000);

  it("prints nothing when the list to print cannot be read, and says so in the window", async () => {
    const user = userEvent.setup();
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    renderPage();
    await ready();
    vi.mocked(MaterialService.getForPrint).mockRejectedValue(new Error("500"));
    await user.click(screen.getByRole("button", { name: "Print stock list" }));
    const dialog = await screen.findByRole("dialog", { name: "Print stock list" });
    await user.click(within(dialog).getByRole("button", { name: "Print" }));
    expect(await within(dialog).findByRole("alert")).toBeTruthy();
    expect(print).not.toHaveBeenCalled();
    print.mockRestore();
  });

  it("on a phone puts search, then the counts, then the lots, with the table's controls inside Filters", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("max-width"), media: query, onchange: null,
      addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false
    }));
    const user = userEvent.setup();
    renderPage();
    await waitFor(() => expect(registerRoot().getByText("Acetone AR")).toBeTruthy());
    const search = screen.getByRole("textbox", { name: /Search by name/ });
    const strip = screen.getByRole("group", { name: "Show lots" });
    const card = registerRoot().getAllByRole("listitem")[0];
    const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(search, strip)).toBe(true);
    expect(follows(strip, card)).toBe(true);

    // Nothing but search, Filters and the counts stands above the cards.
    const controls = () => [
      screen.queryByRole("button", { name: "Refresh" }),
      screen.queryByRole("button", { name: /Views/ }),
      screen.queryByRole("button", { name: /Columns/ }),
      screen.queryByRole("group", { name: /density/i }),
      screen.queryByRole("combobox", { name: "Sort records by" })
    ];
    expect(controls()).toEqual([null, null, null, null, null]);
    // The count is still announced while the filters are closed.
    await waitFor(() => expect(screen.getByRole("status", { name: "" }).textContent).toContain("4"));

    await user.click(screen.getByRole("button", { name: "Filters" }));
    const panel = screen.getByRole("group", { name: "Filters" });
    await waitFor(() => {
      for (const control of controls()) {
        expect(control === null).toBe(false);
        expect(panel.contains(control)).toBe(true);
      }
    });
    expect(within(panel).getByText("4 results")).toBeTruthy();
    expect(follows(panel, strip)).toBe(true);
    vi.unstubAllGlobals();
  });

  it("counts each set of lots on one row of pressable choices", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();
    const strip = screen.getByRole("group", { name: "Show lots" });
    const choices = () => within(strip).getAllByRole("button").map((b) => [b.textContent?.replace(/\s+/g, " "), b.getAttribute("aria-pressed")]);
    expect(choices()).toEqual([
      ["All lots 4", "true"], ["Ready to use 1", "false"], ["Waiting for release 1", "false"],
      ["Low stock 1", "false"], [expect.stringMatching(/^Expires soon \d$/), "false"], ["Cannot be used 1", "false"]
    ]);
    await user.click(within(strip).getByRole("button", { name: /^Waiting for release/ }));
    await waitFor(() => expect(registerRows()).toHaveLength(1));
    expect(within(strip).getByRole("button", { name: /^Waiting for release/ }).getAttribute("aria-pressed")).toBe("true");
  });

  it("names a folded filter beside the bar while it narrows the list, and removes it there", async () => {
    const user = userEvent.setup();
    renderPage("?f.manufacturer=ChemCorp");
    await waitFor(() => expect(registerRoot().getByText("Acetone AR")).toBeTruthy());
    const narrowed = registerRows().length;
    expect(screen.queryByRole("combobox", { name: "Manufacturer" })).toBeNull();
    expect(screen.getByRole("button", { name: "More filters (1)" })).toBeTruthy();
    const chip = screen.getByRole("button", { name: "Remove filter Manufacturer: ChemCorp" });
    await user.click(chip);
    await waitFor(() => expect(registerRows().length).toBeGreaterThan(narrowed));
    expect(screen.queryByRole("button", { name: /^Remove filter/ })).toBeNull();
    expect(screen.getByRole("button", { name: "More filters" })).toBeTruthy();
  });

  it("names the laboratory whose stock the print window will print", async () => {
    const user = userEvent.setup();
    renderPage("?lab=FP");
    await waitFor(() => expect(registerRows().length).toBeGreaterThan(0));
    await user.click(screen.getByRole("button", { name: "Print stock list" }));
    expect((await screen.findByRole("dialog", { name: "Print stock list" })).textContent).toContain("Laboratory: Physicochemical");
  });

  it("on a phone shows cards with the status first and folds the filters behind a counted button [FS-INV-006]", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("max-width"), media: query, onchange: null,
      addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false
    }));
    const user = userEvent.setup();
    renderPage("?f.manufacturer=ChemCorp");
    await waitFor(() => expect(registerRoot().getByText("Acetone AR")).toBeTruthy());
    expect(registerRoot().queryByRole("table")).toBeNull();
    const card = registerRoot().getAllByRole("listitem")[0];
    expect(card.textContent?.startsWith("Low stock")).toBe(true);
    expect(within(card).getByText("Laboratory").nextElementSibling?.textContent).toBe("Physicochemical");
    expect(screen.queryByRole("combobox", { name: "Manufacturer" })).toBeNull();
    const toggle = screen.getByRole("button", { name: "Filters (1)" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await user.click(toggle);
    expect(screen.getByRole("combobox", { name: "Manufacturer" })).toBeTruthy();
    // The laboratory is chosen inside the filters, and printing sits in the second menu.
    expect(screen.getByRole("combobox", { name: /Laboratory/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Print stock list" })).toBeNull();
    expect(screen.getByRole("button", { name: "Add to Stock" }).textContent).toBe("Add");
    await user.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menuitem", { name: "Print stock list" })).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("a page load that ends while a print is pending does not replace the chosen print list", async () => {
    const user = userEvent.setup();
    let onPaper = "";
    const print = vi.spyOn(window, "print").mockImplementation(() => {
      onPaper = document.querySelector(".print-only")?.textContent ?? "";
    });
    renderPage();
    await ready();

    let finishLoad!: (rows: MaterialItem[]) => void;
    vi.mocked(MaterialService.getForPrint).mockImplementation((includeHeld) =>
      includeHeld ? Promise.resolve(ROWS) : new Promise((resolve) => { finishLoad = resolve; })
    );
    await user.click(screen.getByRole("button", { name: /refresh/i }));
    await user.click(screen.getByRole("button", { name: "Print stock list" }));
    const dialog = await screen.findByRole("dialog", { name: "Print stock list" });
    await user.click(within(dialog).getByRole("checkbox", { name: /Include lots/ }));
    await user.click(within(dialog).getByRole("button", { name: "Print" }));
    await waitFor(() => expect(MaterialService.getForPrint).toHaveBeenLastCalledWith(true));
    await act(async () => { finishLoad([ROWS[0]]); });
    expect(print).not.toHaveBeenCalled();
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(onPaper).toContain("Glycerol");
    expect(onPaper).toContain("marked in the Status column");
    print.mockRestore();
  }, 20000);
});
