import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { getMySections, laboratorySectionService } from "../../../services/laboratorySectionService";
import { tableViewService } from "../../../components/lab/table/services/tableViewService";
import { AuditSearchService } from "../../auditSearch/services/AuditSearchService";
import { EquipmentInventoryService } from "./services/EquipmentInventoryService";
import { EquipmentPlanService } from "./services/EquipmentPlanService";
import { EquipmentInventoryPage } from "./EquipmentInventoryPage";
import type { EquipmentItem } from "./types/equipmentTypes";

// Pins the Equipment register: columns, every filter, row actions and the exact service
// calls. The same assertions hold before and after the move onto the shared table state.

vi.mock("../../../services/laboratorySectionService", () => ({
  laboratorySectionService: { getSections: vi.fn(), getMySections: vi.fn() },
  getMySections: vi.fn()
}));
vi.mock("./services/EquipmentInventoryService", () => ({
  EquipmentInventoryService: {
    getAll: vi.fn(),
    getForPrint: vi.fn(),
    getInUse: vi.fn(),
    whereIsIt: vi.fn(),
    getStatusHistory: vi.fn(),
    getDocuments: vi.fn(),
    create: vi.fn(),
    update: vi.fn()
  }
}));
vi.mock("./services/EquipmentPlanService", () => ({
  EquipmentPlanService: {
    getMaintenanceLog: vi.fn(),
    getActive: vi.fn(),
    getActivities: vi.fn(),
    saveSchedule: vi.fn(),
    voidLogEntry: vi.fn()
  }
}));
vi.mock("../../../components/lab/table/services/tableViewService", () => ({
  tableViewService: { list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), setDefault: vi.fn() }
}));
vi.mock("../../auditSearch/services/AuditSearchService", () => ({
  AuditSearchService: { getForEntity: vi.fn() }
}));

function seedPermissions(permissions: string[]) {
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  const token = `${b64({ alg: "none" })}.${b64({ role: "Analyst", permission: permissions })}.x`;
  localStorage.setItem("microlims_token", token);
}

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString();

const eq = (over: Partial<EquipmentItem>): EquipmentItem => ({
  id: 1,
  instrumentType: "Autoclave",
  manufacturerName: "Tuttnauer",
  serialNumber: "SN-100",
  firmwareVersion: "1.0",
  code: "EQ-AC-01",
  location: "Prep room",
  calibrationDueDate: day(200),
  status: "InService",
  isCalibrationOverdue: false,
  useStatus: "ReadyToUse",
  daysToCalibrationDue: 200,
  calibrationDueSoon: false,
  setPointTemperature: null,
  sectionId: 1,
  ...over
});

const ROWS: EquipmentItem[] = [
  eq({ id: 1 }),
  eq({
    id: 2, instrumentType: "Balance", manufacturerName: "Mettler", serialNumber: "SN-200", code: "EQ-BL-02",
    location: "Weighing room", calibrationDueDate: day(-10), isCalibrationOverdue: true, useStatus: "CalibrationOverdue", daysToCalibrationDue: -10, sectionId: 2
  }),
  eq({
    id: 3, instrumentType: "Incubator", manufacturerName: "Memmert", serialNumber: "SN-300", code: "EQ-IN-03",
    location: "Prep room", calibrationDueDate: day(10), sectionId: 1, daysToCalibrationDue: 10, calibrationDueSoon: true
  }),
  eq({
    id: 4, instrumentType: "pH Meter", manufacturerName: "Hanna", serialNumber: "SN-400", code: "EQ-PH-04",
    location: "Weighing room", status: "Retired", useStatus: "Retired", daysToCalibrationDue: null, calibrationDueDate: null, sectionId: null
  })
];

function LocationProbe() {
  const location = useLocation();
  return <output aria-label="Address">{`${location.pathname}${location.search}`}</output>;
}

function renderPage(initialUrl = "/inventory/equipment") {
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={[initialUrl]}>
          <Routes>
            <Route path="/inventory/equipment" element={<EquipmentInventoryPage />} />
            <Route path="*" element={null} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

// The register only: the page also renders a print-only copy of the list.
const registerRoot = () => within(document.querySelector(".no-print") as HTMLElement);
const registerRows = () => registerRoot().getAllByRole("row").slice(1).map((r) => r.textContent ?? "");
const hasCode = (code: string) => registerRows().some((r) => r.includes(code));
const ready = () => waitFor(() => expect(registerRoot().getByText("EQ-BL-02")).toBeTruthy());
const SEARCH = "Search code, type, serial no.";

async function pick(user: ReturnType<typeof userEvent.setup>, comboName: string, option: string) {
  await user.click(screen.getByRole("combobox", { name: comboName }));
  await user.click(await screen.findByRole("option", { name: option }));
}

const address = () => screen.getByLabelText("Address").textContent ?? "";

async function openRowMenu(user: ReturnType<typeof userEvent.setup>, id: number) {
  await user.click(await screen.findByRole("button", { name: `Row actions for ${id}` }));
}

describe("EquipmentInventoryPage register", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    seedPermissions([PERMISSIONS.AUDIT_VIEW]);
    vi.mocked(EquipmentInventoryService.getAll).mockResolvedValue(ROWS);
    vi.mocked(EquipmentInventoryService.getForPrint).mockResolvedValue(ROWS);
    vi.mocked(EquipmentInventoryService.getInUse).mockResolvedValue([]);
    vi.mocked(EquipmentInventoryService.getStatusHistory).mockResolvedValue([]);
    vi.mocked(EquipmentInventoryService.getDocuments).mockResolvedValue([]);
    vi.mocked(EquipmentPlanService.getMaintenanceLog).mockResolvedValue([] as never);
    vi.mocked(AuditSearchService.getForEntity).mockResolvedValue([]);
    const sections = [
      { sectionId: 1, sectionCode: "MICRO", sectionName: "Micro", departmentId: 1, departmentCode: "QC", departmentName: "QC" },
      { sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical", departmentId: 1, departmentCode: "QC", departmentName: "QC" }
    ];
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue(sections);
    vi.mocked(getMySections).mockResolvedValue(sections);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue(sections);
    vi.mocked(tableViewService.list).mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("loads the register and the print list once, with no arguments, and shows every column", async () => {
    renderPage();
    await ready();
    expect(EquipmentInventoryService.getAll).toHaveBeenCalledTimes(1);
    expect(EquipmentInventoryService.getAll).toHaveBeenCalledWith(expect.any(AbortSignal));
    expect(EquipmentInventoryService.getForPrint).toHaveBeenCalledTimes(1);
    const headers = registerRoot().getAllByRole("columnheader").map((h) => h.textContent?.trim());
    expect(headers).toEqual(["Status", "Code", "Instrument", "Calibration Due", "Location", "In use now", "Actions"]);
    expect(registerRows()).toHaveLength(4);
    // The location resolves the laboratory name; an instrument without one is flagged.
    expect(hasCode("Physicochemical")).toBe(true);
    expect(registerRoot().getByText("Unassigned")).toBeTruthy();
  });

  it("shows the server's use status, and due, overdue and soon in the server's days", async () => {
    renderPage();
    await ready();
    const row = (code: string) => registerRows().find((r) => r.includes(code)) ?? "";
    expect(row("EQ-BL-02")).toContain("Calibration overdue");
    expect(row("EQ-BL-02")).toContain("Overdue by 10 days");
    expect(row("EQ-IN-03")).toContain("Due in 10 days");
    expect(row("EQ-PH-04")).toContain("Retired");
    expect(row("EQ-PH-04")).toContain("No calibration date");
  });

  it("In use now links to the instrument's In use tab, marks a missing removal, and filters the list", async () => {
    vi.mocked(EquipmentInventoryService.getInUse).mockResolvedValue([
      { equipmentId: 3, total: 3, removalNotRecorded: 1, kinds: [{ kind: "Incubation", count: 2 }, { kind: "MediaLot", count: 1 }] }
    ]);
    const user = userEvent.setup();
    renderPage();
    await ready();
    const link = registerRoot().getByRole("link", { name: "2 incubations in EQ-IN-03, 1 removal not recorded" });
    expect(link.getAttribute("href")).toBe("/inventory/equipment/3?tab=use");
    expect(registerRoot().getByRole("link", { name: "1 media lot in EQ-IN-03" })).toBeTruthy();
    await pick(user, "In use", "Something inside");
    await waitFor(() => expect(registerRows()).toHaveLength(1), { timeout: 5000 });
    expect(hasCode("EQ-IN-03")).toBe(true);
  });

  it("a failed in-use load is an error, not an empty instrument", async () => {
    vi.mocked(EquipmentInventoryService.getInUse).mockRejectedValue(new Error("500"));
    renderPage();
    await ready();
    expect(screen.getByText("Could not load what is inside the instruments.")).toBeTruthy();
    expect(registerRoot().getAllByText("Not loaded")).toHaveLength(4);
    expect(screen.getByRole("combobox", { name: "In use" }).getAttribute("aria-disabled")).toBe("true");
  });

  it("search narrows by type, manufacturer, serial, firmware, code and location, and Reset restores the list", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();
    const search = screen.getByRole("textbox", { name: SEARCH });
    await user.type(search, "mettler");
    // Wait for the final result, not an intermediate one while the search is still being typed.
    await waitFor(() => {
      expect(registerRows()).toHaveLength(1);
      expect(hasCode("EQ-BL-02")).toBe(true);
    }, { timeout: 5000 });
    await user.clear(search);
    await user.type(search, "sn-300");
    await waitFor(() => {
      expect(hasCode("EQ-IN-03")).toBe(true);
      expect(registerRows()).toHaveLength(1);
    }, { timeout: 5000 });
    await user.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(registerRows()).toHaveLength(4), { timeout: 5000 });
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();
    // Types three searches; on a loaded CI machine one filter pass can take over a second.
  }, 15000);

  it("type, location and calibration dropdowns each filter the list", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();

    await pick(user, "Type", "Incubator");
    await waitFor(() => {
      expect(registerRows()).toHaveLength(1);
      expect(hasCode("EQ-IN-03")).toBe(true);
    }, { timeout: 5000 });
    await user.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(registerRows()).toHaveLength(4), { timeout: 5000 });

    await pick(user, "Location", "Weighing room");
    await waitFor(() => {
      expect(registerRows()).toHaveLength(2);
      expect(hasCode("EQ-AC-01")).toBe(false);
    }, { timeout: 5000 });
    await user.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(registerRows()).toHaveLength(4), { timeout: 5000 });

    await pick(user, "Calibration Due", "Calibration Overdue");
    await waitFor(() => {
      expect(registerRows()).toHaveLength(1);
      expect(hasCode("EQ-BL-02")).toBe(true);
    }, { timeout: 5000 });
    await user.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(registerRows()).toHaveLength(4), { timeout: 5000 });

    await pick(user, "Calibration Due", "Due in 30 Days");
    await waitFor(() => {
      expect(hasCode("EQ-IN-03")).toBe(true);
      expect(registerRows()).toHaveLength(1);
    }, { timeout: 5000 });
  });

  it("a status count filters the list, a second click clears it, and it combines with a dropdown", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();
    await user.click(screen.getByRole("button", { name: "Calibration overdue 1" }));
    await waitFor(() => {
      expect(registerRows()).toHaveLength(1);
      expect(hasCode("EQ-BL-02")).toBe(true);
    }, { timeout: 5000 });
    await user.click(screen.getByRole("button", { name: "Calibration overdue 1" }));
    await waitFor(() => expect(registerRows()).toHaveLength(4), { timeout: 5000 });
    await user.click(screen.getByRole("button", { name: "Retired 1" }));
    await waitFor(() => {
      expect(hasCode("EQ-PH-04")).toBe(true);
      expect(registerRows()).toHaveLength(1);
    }, { timeout: 5000 });
    await pick(user, "Location", "Prep room");
    await waitFor(() => expect(screen.getByText("No equipment matching the selected filter criteria")).toBeTruthy());
  });

  it("?lab= keeps only that laboratory's equipment", async () => {
    renderPage("/inventory/equipment?lab=MICRO");
    await waitFor(() => expect(registerRoot().getByText("EQ-IN-03")).toBeTruthy());
    expect(registerRows()).toHaveLength(2);
    expect(hasCode("EQ-BL-02")).toBe(false);
    expect(new URLSearchParams(address().split("?")[1] ?? "").get("lab")).toBe("MICRO");
  });

  it("row actions: open, edit and audit history", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();

    await openRowMenu(user, 3);
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Open", "Edit details", "Audit history"]);
    await user.click(screen.getByRole("menuitem", { name: "Audit history" }));
    await waitFor(() => expect(AuditSearchService.getForEntity).toHaveBeenCalledWith("EquipmentInventory", 3));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await openRowMenu(user, 1);
    await user.click(screen.getByRole("menuitem", { name: "Edit details" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByDisplayValue("EQ-AC-01")).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await openRowMenu(user, 2);
    await user.click(screen.getByRole("menuitem", { name: "Open" }));
    expect(address()).toBe("/inventory/equipment/2");
  });

  it("clicking a row opens the instrument's page", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();
    await user.click(registerRoot().getByText("Incubator"));
    expect(address()).toBe("/inventory/equipment/3");
  });

  it("without the audit permission that row action is absent", async () => {
    seedPermissions([]);
    const user = userEvent.setup();
    renderPage();
    await ready();
    await openRowMenu(user, 4);
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Open", "Edit details"]);
  });

  it("the Find an item tab replaces the register and hides the filters", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();
    await user.click(screen.getByRole("tab", { name: "Find an item" }));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: SEARCH })).toBeNull());
    expect(screen.getByRole("search", { name: "Find an item" })).toBeTruthy();
  });

  it.each(["equipmentId", "id"])("?%s= opens that instrument's page", async (name) => {
    renderPage(`/inventory/equipment?${name}=3&lab=MICRO`);
    await waitFor(() => expect(address()).toBe("/inventory/equipment/3"));
  });
});
