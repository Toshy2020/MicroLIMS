import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { laboratorySectionService } from "../../../services/laboratorySectionService";
import { uiStateService } from "../../../services/uiStateService";
import { tableViewService } from "../../../components/lab/table/services/tableViewService";
import { resetUiStateCache } from "../../../hooks/useUiState";
import { resetSharedMyLabsRequests, useMyLabs } from "../../../hooks/useMyLabs";
import { clearCachedLabs, startNewLabsSession } from "../../../hooks/myLabsCache";
import { EquipmentInventoryService } from "./services/EquipmentInventoryService";
import { EquipmentInventoryPage } from "./EquipmentInventoryPage";
import type { EquipmentItem } from "./types/equipmentTypes";

vi.mock("../../../services/laboratorySectionService", () => ({
  laboratorySectionService: {
    getSections: vi.fn(),
    getMySections: vi.fn()
  }
}));
vi.mock("../../../services/uiStateService", () => ({
  uiStateService: { getAll: vi.fn(), set: vi.fn(), remove: vi.fn() }
}));
vi.mock("../../../components/lab/table/services/tableViewService", () => ({
  tableViewService: { list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), setDefault: vi.fn() }
}));
vi.mock("./services/EquipmentInventoryService", () => ({
  EquipmentInventoryService: {
    getAll: vi.fn(),
    getForPrint: vi.fn(),
    getStatusHistory: vi.fn().mockResolvedValue([]),
    getDocuments: vi.fn().mockResolvedValue([]),
    create: vi.fn(),
    update: vi.fn()
  }
}));
vi.mock("./services/EquipmentPlanService", () => ({
  EquipmentPlanService: {
    saveSchedule: vi.fn(),
    recordCalibration: vi.fn(),
    getMaintenanceLog: vi.fn().mockResolvedValue([])
  }
}));

const MICRO = { sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology Unit A", departmentId: 1, departmentCode: "QC", departmentName: "QC" };
const FP = { sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical Unit B", departmentId: 1, departmentCode: "QC", departmentName: "QC" };
const STAB = { sectionId: 3, sectionCode: "STAB", sectionName: "Stability Lab", departmentId: 2, departmentCode: "RD", departmentName: "RD" };

const ROWS: EquipmentItem[] = [
  {
    id: 1,
    instrumentType: "Autoclave",
    manufacturerName: "Tuttnauer",
    serialNumber: "SN-1",
    firmwareVersion: "1.0",
    code: "EQ-M-01",
    location: "Room M1",
    calibrationDueDate: "2027-06-01T00:00:00Z",
    status: "InService",
    isCalibrationOverdue: false,
    sectionId: 1
  },
  {
    id: 2,
    instrumentType: "HPLC",
    manufacturerName: "Agilent",
    serialNumber: "SN-2",
    firmwareVersion: "2.0",
    code: "EQ-F-01",
    location: "Room F1",
    calibrationDueDate: "2027-06-01T00:00:00Z",
    status: "OutOfService",
    isCalibrationOverdue: false,
    sectionId: 2
  }
];

function seedAuth(permissions: string[] = [PERMISSIONS.EQUIPMENT_MANAGE]) {
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  localStorage.setItem("microlims_token", `${b64({ alg: "none" })}.${b64({ role: "CustomEq", permission: permissions })}.x`);
  localStorage.setItem("microlims_username", "eq.scope");
  localStorage.setItem("microlims_user_id", "31");
}

function renderAt(url = "/") {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <PinnedLightTheme>
            <AuthProvider>
              <EquipmentInventoryPage />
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
  vi.mocked(laboratorySectionService.getMySections).mockReset();
  vi.mocked(laboratorySectionService.getSections).mockReset();
  localStorage.clear();
  clearCachedLabs();
  resetSharedMyLabsRequests();
  resetUiStateCache();
  startNewLabsSession();
  seedAuth();
  vi.mocked(uiStateService.getAll).mockResolvedValue({});
  vi.mocked(uiStateService.set).mockResolvedValue(undefined);
  vi.mocked(tableViewService.list).mockResolvedValue([]);
  vi.mocked(EquipmentInventoryService.getAll).mockResolvedValue(ROWS);
  vi.mocked(EquipmentInventoryService.getForPrint).mockResolvedValue(ROWS);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  clearCachedLabs();
  resetUiStateCache();
});

describe("EquipmentInventoryPage visible scope safety", () => {
  it("shows unavailable scope notice for unauthorised ?lab= and fetches zero equipment rows; clicking Open <lab> switches and fetches (items 9, 21)", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);

    renderAt("/?lab=FP");

    expect(await screen.findByText(/FP/)).toBeTruthy();
    expect(EquipmentInventoryService.getAll).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /Open Microbiology Unit A/i }));
    await waitFor(() => expect(within(registerTable()).getByText("EQ-M-01")).toBeTruthy());
    expect(EquipmentInventoryService.getAll).toHaveBeenCalledTimes(1);
    const heading = screen.getByRole("heading", { level: 1 });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it("distinguishes failed section lookup with Retry from no sections and recovers register (items 9, 21)", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockRejectedValueOnce(new Error("500"));
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);

    renderAt("/?lab=MICRO");

    const retry = await screen.findByRole("button", { name: /retry/i });
    expect(EquipmentInventoryService.getAll).not.toHaveBeenCalled();

    vi.mocked(laboratorySectionService.getMySections).mockResolvedValueOnce([MICRO]);
    await user.click(retry);

    await waitFor(() => expect(within(registerTable()).getByText("EQ-M-01")).toBeTruthy());
    expect(laboratorySectionService.getMySections).toHaveBeenCalledTimes(2);
  });

  it("displays the active server section name as visible text and computes KPI tiles from that lab only (item 4)", async () => {
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);

    renderAt("/?lab=MICRO");

    expect(await screen.findByText(/Laboratory:\s*Microbiology Unit A/i)).toBeTruthy();
    await waitFor(() => expect(within(registerTable()).getByText("EQ-M-01")).toBeTruthy());
    expect(within(registerTable()).queryByText("EQ-F-01")).toBeNull();
    const totalTile = screen.getByRole("button", { name: /total equipment/i });
    expect(totalTile.textContent).toContain("1");
    const oosTile = screen.getByRole("button", { name: /out of service/i });
    expect(oosTile.textContent).toContain("0");
  });

  it("accepts STAB and labels 'All laboratories' for Sections.ViewAll with no ?lab= (item 6)", async () => {
    seedAuth([PERMISSIONS.EQUIPMENT_MANAGE, PERMISSIONS.SECTIONS_VIEW_ALL]);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP, STAB]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP, STAB]);

    renderAt("/");
    expect(await screen.findByText(/Laboratory:\s*All laboratories/i)).toBeTruthy();
  });

  it("handles in-place ?lab= switch and discards late old response (item 5)", async () => {
    let resolveSlowMicro!: (v: EquipmentItem[]) => void;
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);
    vi.mocked(EquipmentInventoryService.getAll)
      .mockReturnValueOnce(new Promise((r) => { resolveSlowMicro = r; }))
      .mockResolvedValueOnce([ROWS[1]]);
    vi.mocked(EquipmentInventoryService.getForPrint).mockResolvedValue([ROWS[1]]);

    const { router } = renderAt("/?lab=MICRO");
    await waitFor(() => expect(EquipmentInventoryService.getAll).toHaveBeenCalledTimes(1));

    await act(async () => {
      await router.navigate("/?lab=FP");
    });
    await waitFor(() => expect(within(registerTable()).getByText("EQ-F-01")).toBeTruthy());

    resolveSlowMicro([ROWS[0]]);
    await new Promise((r) => setTimeout(r, 30));
    expect(within(registerTable()).queryByText("EQ-M-01")).toBeNull();
    expect(within(registerTable()).getByText("EQ-F-01")).toBeTruthy();
  });

  it("handles in-place ?lab= switch with open dialog: clean closes, dirty cancel keeps, dirty confirm closes (incl. unavailable) (item 3)", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);

    const { router } = renderAt("/?lab=MICRO");
    await waitFor(() => expect(within(registerTable()).getByText("EQ-M-01")).toBeTruthy());

    // Clean dialog closes immediately on ?lab= switch
    await user.click(screen.getByRole("button", { name: /register equipment/i }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
    await act(async () => {
      await router.navigate("/?lab=FP");
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(within(registerTable()).getByText("EQ-F-01")).toBeTruthy());

    // Dirty dialog asks on switch to unavailable lab: Cancel keeps form, values, and FP
    await user.click(screen.getByRole("button", { name: /register equipment/i }));
    const loc = await screen.findByRole("textbox", { name: /location/i });
    await user.type(loc, "Room Dirty");
    await act(async () => {
      await router.navigate("/?lab=NOPE");
    });

    expect(await screen.findByRole("alertdialog", { name: /discard/i })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^cancel$/i }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: /discard/i })).toBeNull());
    expect((screen.getByRole("textbox", { name: /location/i }) as HTMLInputElement).value).toBe("Room Dirty");
    expect(screen.getByText(/Laboratory:\s*Physicochemical Unit B/i)).toBeTruthy();

    // Confirm closes dialog and shows unavailable notice
    await act(async () => {
      await router.navigate("/?lab=NOPE");
    });
    expect(await screen.findByRole("alertdialog", { name: /discard/i })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /discard changes/i }));
    expect(await screen.findByText(/NOPE/)).toBeTruthy();
  });

  it("Refresh re-reads sections so a removed assignment shows unavailable notice (item 7)", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections)
      .mockResolvedValueOnce([MICRO, FP])
      .mockResolvedValue([FP]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);

    renderAt("/?lab=MICRO");
    await waitFor(() => expect(within(registerTable()).getByText("EQ-M-01")).toBeTruthy());

    await user.click(screen.getByRole("button", { name: /refresh/i }));
    expect(await screen.findByText(/Laboratory scope not available/i)).toBeTruthy();
  });

  it("403 on refresh clears rows/actions and shows persistent refusal with refusedTitle (item 18)", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO]);
    vi.mocked(EquipmentInventoryService.getAll)
      .mockResolvedValueOnce([ROWS[0]])
      .mockRejectedValueOnce({ response: { status: 403, data: { message: "Assignment revoked." } } });

    renderAt("/?lab=MICRO");
    await waitFor(() => expect(within(registerTable()).getByText("EQ-M-01")).toBeTruthy());

    await user.click(screen.getByRole("button", { name: /refresh/i }));
    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert.textContent).toContain("Access to this laboratory was refused");
      expect(alert.textContent).toContain("Assignment revoked.");
    });
    expect(within(registerTable()).queryByText("EQ-M-01")).toBeNull();
    expect(screen.getAllByRole("button", { name: /register equipment/i }).every((b) => b.hasAttribute("disabled"))).toBe(true);
  });

  it("handles in-place ?lab= switch with EquipmentDetailsDialog: clean closes, dirty upload asks, cancel keeps (r2 item 3)", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);

    const { router } = renderAt("/?lab=MICRO");
    await waitFor(() => expect(within(registerTable()).getByText("EQ-M-01")).toBeTruthy());

    // Open Equipment Details cleanly -> switching lab closes it
    await user.click(within(registerTable()).getByText("EQ-M-01"));
    expect(await screen.findByRole("dialog")).toBeTruthy();
    await act(async () => {
      await router.navigate("/?lab=FP");
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(within(registerTable()).getByText("EQ-F-01")).toBeTruthy());

    // Open details -> open Upload Certificate dialog -> pick a file -> switch lab -> prompts
    await user.click(within(registerTable()).getByText("EQ-F-01"));
    const uploadBtn = await screen.findByRole("button", { name: /upload certificate/i });
    await user.click(uploadBtn);
    const fileInput = document.getElementById("equip-doc-file-input") as HTMLInputElement;
    const cert = new File(["pdf"], "cert.pdf", { type: "application/pdf" });
    await user.upload(fileInput, cert);

    await act(async () => {
      await router.navigate("/?lab=NOPE");
    });
    expect(await screen.findByRole("alertdialog", { name: /discard/i })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^cancel$/i }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: /discard/i })).toBeNull());
    expect(screen.getByText("cert.pdf")).toBeTruthy();
    expect(screen.getByText(/Laboratory:\s*Physicochemical Unit B/i)).toBeTruthy();
  });

  it("asks before a lab switch discards a half-written deviation in the equipment details", async () => {
    const user = userEvent.setup();
    seedAuth([PERMISSIONS.EQUIPMENT_MANAGE, PERMISSIONS.QUALITY_RAISE]);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);

    const { router } = renderAt("/?lab=MICRO");
    await waitFor(() => expect(within(registerTable()).getByText("EQ-M-01")).toBeTruthy());
    await user.click(within(registerTable()).getByText("EQ-M-01"));
    await user.click(await screen.findByRole("button", { name: /raise deviation/i }));
    await user.type(await screen.findByRole("textbox", { name: /immediate action/i }), "Stopped using it");

    await act(async () => {
      await router.navigate("/?lab=FP");
    });
    expect(await screen.findByRole("alertdialog", { name: /discard/i })).toBeTruthy();
    const discard = screen.getByRole("alertdialog", { name: /discard/i });
    await user.click(within(discard).getByRole("button", { name: /^cancel$/i }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: /discard/i })).toBeNull());
    expect(screen.getByDisplayValue("Stopped using it")).toBeTruthy();
  });

  it("closes a clean edit dialog properly when scope becomes unavailable so it never returns as a new-record form (r2 item 4)", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);

    const { router } = renderAt("/?lab=MICRO");
    await waitFor(() => expect(within(registerTable()).getByText("EQ-M-01")).toBeTruthy());

    await user.click(within(registerTable()).getByText("EQ-M-01"));
    await user.click(await screen.findByRole("button", { name: /edit equipment specifications/i }));
    expect(await screen.findByRole("heading", { name: /edit equipment/i })).toBeTruthy();

    // Switch to unavailable scope via router -> clean edit dialog closes
    await act(async () => {
      await router.navigate("/?lab=NOPE");
    });
    expect(await screen.findByText(/NOPE/)).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();

    // Navigate back to MICRO -> dialog stays closed, never comes back as a new-record form
    await act(async () => {
      await router.navigate("/?lab=MICRO");
    });
    await waitFor(() => expect(within(registerTable()).getByText("EQ-M-01")).toBeTruthy());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes a clean edit dialog via normal close when scope becomes unavailable via broadcast (r2 item 4)", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections)
      .mockResolvedValueOnce([MICRO, FP])
      .mockResolvedValueOnce([FP])
      .mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);

    let triggerSilentReload!: () => void;
    function SiblingReloadProbe() {
      const { reload } = useMyLabs();
      triggerSilentReload = () => reload({ silent: true });
      return null;
    }

    const router = createMemoryRouter(
      [
        {
          path: "/",
          element: (
            <PinnedLightTheme>
              <AuthProvider>
                <SiblingReloadProbe />
                <EquipmentInventoryPage />
              </AuthProvider>
            </PinnedLightTheme>
          )
        }
      ],
      { initialEntries: ["/?lab=MICRO"] }
    );
    render(<RouterProvider router={router} />);
    await waitFor(() => expect(within(registerTable()).getByText("EQ-M-01")).toBeTruthy());

    await user.click(within(registerTable()).getByText("EQ-M-01"));
    await user.click(await screen.findByRole("button", { name: /edit equipment specifications/i }));
    expect(await screen.findByRole("heading", { name: /edit equipment/i })).toBeTruthy();

    // Simulate another component (e.g. menu/header) re-reading sections and finding MICRO removed
    act(() => triggerSilentReload());
    expect(await screen.findByText(/Laboratory scope not available/i)).toBeTruthy();

    // Restore MICRO access WITHOUT changing ?lab= (so useLabSwitchGuard cannot mask a leaked dialog)
    act(() => triggerSilentReload());
    await waitFor(() => expect(within(registerTable()).getByText("EQ-M-01")).toBeTruthy());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("heading", { name: /register equipment/i })).toBeNull();
  });

  it("keeps Register Equipment enabled after a failed non-403 initial list load (r2 item 5)", async () => {
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO]);
    vi.mocked(EquipmentInventoryService.getAll).mockRejectedValueOnce(new Error("500"));

    renderAt("/?lab=MICRO");
    await waitFor(() => expect(EquipmentInventoryService.getAll).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("button", { name: /register equipment/i }).hasAttribute("disabled")).toBe(false));
  });
});
