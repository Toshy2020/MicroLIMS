import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider, useNavigate } from "react-router-dom";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import { AuthProvider } from "../../../../contexts/AuthContext";
import { laboratorySectionService } from "../../../../services/laboratorySectionService";
import { resetSharedMyLabsRequests } from "../../../../hooks/useMyLabs";
import { clearCachedLabs, startNewLabsSession } from "../../../../hooks/myLabsCache";
import { EquipmentInventoryService } from "../services/EquipmentInventoryService";
import { RegisterEquipmentDialog } from "./RegisterEquipmentDialog";
import type { EquipmentItem } from "../types/equipmentTypes";

vi.mock("../../../../services/laboratorySectionService", () => ({
  laboratorySectionService: {
    getMySections: vi.fn(),
    getSections: vi.fn()
  }
}));
vi.mock("../services/EquipmentInventoryService", () => ({
  EquipmentInventoryService: {
    create: vi.fn(),
    update: vi.fn()
  }
}));

const MICRO = {
  sectionId: 1,
  sectionCode: "MICRO",
  sectionName: "Microbiology Lab",
  departmentId: 1,
  departmentCode: "QC",
  departmentName: "QC"
};
const FP = {
  sectionId: 2,
  sectionCode: "FP",
  sectionName: "Physicochemical Lab",
  departmentId: 1,
  departmentCode: "QC",
  departmentName: "QC"
};

const EDITING_ITEM: EquipmentItem = {
  id: 55,
  instrumentType: "Incubator",
  manufacturerName: "Memmert",
  serialNumber: "SN-55",
  firmwareVersion: "1.0",
  code: "EQ-55",
  location: "Room A",
  calibrationDueDate: "2027-01-01T00:00:00Z",
  status: "InService",
  isCalibrationOverdue: false,
  useStatus: "ReadyToUse", daysToCalibrationDue: 100, calibrationDueSoon: false, setPointTemperature: null,
  sectionId: 1,
  version: 3
};

function NavButton() {
  const navigate = useNavigate();
  return <button type="button" onClick={() => navigate("/other")}>Leave page</button>;
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  clearCachedLabs();
  resetSharedMyLabsRequests();
  startNewLabsSession();
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  localStorage.setItem("microlims_token", `${b64({ alg: "none" })}.${b64({ role: "Analyst", permission: [] })}.x`);
  localStorage.setItem("microlims_username", "eq.user");
  localStorage.setItem("microlims_user_id", "11");
  vi.mocked(EquipmentInventoryService.update).mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  clearCachedLabs();
});

describe("RegisterEquipmentDialog scope and unsaved input protection", () => {
  it("preserves unsaved input, select value, and saved sectionId payload when sections finish loading after open (item 21)", async () => {
    const user = userEvent.setup();
    let resolveSections!: (value: (typeof MICRO)[]) => void;
    let resolveMySections!: (value: (typeof MICRO)[]) => void;
    vi.mocked(laboratorySectionService.getSections).mockReturnValue(new Promise((r) => { resolveSections = r; }));
    vi.mocked(laboratorySectionService.getMySections).mockReturnValue(new Promise((r) => { resolveMySections = r; }));

    const router = createMemoryRouter([
      {
        path: "/",
        element: (
          <PinnedLightTheme>
            <AuthProvider>
              <RegisterEquipmentDialog open editingItem={EDITING_ITEM} onClose={vi.fn()} onSuccess={vi.fn()} />
            </AuthProvider>
          </PinnedLightTheme>
        )
      }
    ]);
    render(<RouterProvider router={router} />);

    const locationInput = await screen.findByRole("textbox", { name: /location/i });
    await user.clear(locationInput);
    await user.type(locationInput, "Room B Edited");
    expect((locationInput as HTMLInputElement).value).toBe("Room B Edited");

    resolveMySections([FP]);
    resolveSections([MICRO, FP]);

    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: /laboratory/i }).textContent).toContain("Microbiology Lab");
    });

    expect((screen.getByRole("textbox", { name: /location/i }) as HTMLInputElement).value).toBe("Room B Edited");

    await user.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(EquipmentInventoryService.update).toHaveBeenCalledWith(
      55,
      expect.objectContaining({
        location: "Room B Edited",
        sectionId: 1
      }),
      3
    ));
  });

  it("guards route navigation while the form has unsaved edits; cancel keeps input and confirm leaves", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);

    const router = createMemoryRouter([
      {
        path: "/",
        element: (
          <PinnedLightTheme>
            <AuthProvider>
              <NavButton />
              <RegisterEquipmentDialog open editingItem={EDITING_ITEM} onClose={vi.fn()} onSuccess={vi.fn()} />
            </AuthProvider>
          </PinnedLightTheme>
        )
      },
      { path: "/other", element: <div>Other destination</div> }
    ]);
    render(<RouterProvider router={router} />);

    const locationInput = await screen.findByRole("textbox", { name: /location/i });
    await user.clear(locationInput);
    await user.type(locationInput, "Unsaved Room");

    void router.navigate("/other");

    await waitFor(() => expect(screen.getByRole("alertdialog", { name: /discard/i })).toBeTruthy());
    expect(screen.getByText(/Your unsaved changes will be lost/i)).toBeTruthy();
    expect(screen.queryByText("Other destination")).toBeNull();

    await user.click(screen.getByRole("button", { name: /^cancel$/i }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: /discard/i })).toBeNull());
    expect((screen.getByRole("textbox", { name: /location/i }) as HTMLInputElement).value).toBe("Unsaved Room");
    expect(router.state.location.pathname).toBe("/");

    void router.navigate("/other");
    await waitFor(() => expect(screen.getByRole("alertdialog", { name: /discard/i })).toBeTruthy());
    await user.click(screen.getByRole("button", { name: /discard changes/i }));
    expect(await screen.findByText("Other destination")).toBeTruthy();
  });
});
