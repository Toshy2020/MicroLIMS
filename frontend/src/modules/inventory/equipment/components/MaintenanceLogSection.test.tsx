import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import { AuthProvider } from "../../../../contexts/AuthContext";
import { startNewLabsSession } from "../../../../hooks/myLabsCache";
import { getSignatureMeanings, type SignatureMeaningCatalogue } from "../../../../services/signatureMeaningService";
import { MaintenanceLogSection } from "./MaintenanceLogSection";
import { EquipmentPlanService } from "../services/EquipmentPlanService";
import type { MaintenanceLogEntryResponse } from "../types/equipmentTypes";

vi.mock("../../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn()
}));

vi.mock("../services/EquipmentPlanService", () => ({
  EquipmentPlanService: {
    getMaintenanceLog: vi.fn(),
    voidLogEntry: vi.fn(),
    addLogEntry: vi.fn()
  }
}));

function seedAuth() {
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  localStorage.setItem("microlims_token", `${b64({ alg: "none" })}.${b64({ role: "Analyst", permission: [] })}.x`);
  localStorage.setItem("microlims_user_id", "31");
  localStorage.setItem("microlims_full_name", "Alice");
  localStorage.setItem("microlims_username", "alice");
}

beforeEach(() => {
  localStorage.clear();
  seedAuth();
  startNewLabsSession();
  vi.mocked(getSignatureMeanings).mockResolvedValue({
    MaintenanceEntryVoided: "Maintenance entry voided"
  } as SignatureMeaningCatalogue);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

const mockEntries: MaintenanceLogEntryResponse[] = [
  {
    id: 1,
    equipmentInventoryId: 1,
    entryType: "PreventiveMaintenance",
    performedOn: "2026-04-14",
    performedByUserId: 1,
    performedByUserName: "Alice",
    workDone: "Filter change and lubrication",
    partsReplaced: "Filter",
    findings: "Normal operation",
    calendarEventId: null,
    recordedAt: "2026-04-14T10:00:00Z",
    voidedAt: null,
    voidedByUserId: null,
    voidReason: null,
    electronicSignatureId: 101
  }
];

describe("MaintenanceLogSection", () => {
  it("renders the updated subtitle copy", () => {
    vi.mocked(EquipmentPlanService.getMaintenanceLog).mockResolvedValue([]);
    render(<PinnedLightTheme><AuthProvider><MaintenanceLogSection equipmentId={1} equipmentCode="EQ-001" /></AuthProvider></PinnedLightTheme>);
    expect(
      screen.getByText("Every entry is signed and kept. A wrong entry is voided with a reason, never deleted.")
    ).toBeTruthy();
  });

  it("Continue to sign is disabled until required fields are filled", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentPlanService.getMaintenanceLog).mockResolvedValue(mockEntries);

    render(<PinnedLightTheme><AuthProvider><MaintenanceLogSection equipmentId={1} equipmentCode="EQ-001" /></AuthProvider></PinnedLightTheme>);

    await waitFor(() => {
      expect(screen.getByText("Filter change and lubrication")).toBeTruthy();
    });

    const voidBtn = screen.getByRole("button", { name: /Void this entry/i });
    await user.click(voidBtn);

    await waitFor(() => {
      expect(screen.getByText(/Void Maintenance Log Entry/i)).toBeTruthy();
    });

    const continueBtn = screen.getByRole("button", { name: /Continue to sign/i }) as HTMLButtonElement;
    expect(continueBtn.disabled).toBe(true);

    const reasonInput = screen.getByLabelText(/Reason for Voiding/i);
    await user.clear(reasonInput);
    await user.type(reasonInput, "Logged on wrong instrument");

    expect(continueBtn.disabled).toBe(false);
  });

  it("signing calls the API with the password", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentPlanService.getMaintenanceLog).mockResolvedValue(mockEntries);
    vi.mocked(EquipmentPlanService.voidLogEntry).mockResolvedValue({ message: "Voided" });

    render(<PinnedLightTheme><AuthProvider><MaintenanceLogSection equipmentId={1} equipmentCode="EQ-001" /></AuthProvider></PinnedLightTheme>);

    await waitFor(() => {
      expect(screen.getByText("Filter change and lubrication")).toBeTruthy();
    });

    const voidBtn = screen.getByRole("button", { name: /Void this entry/i });
    await user.click(voidBtn);

    await waitFor(() => {
      expect(screen.getByText(/Void Maintenance Log Entry/i)).toBeTruthy();
    });

    const reasonInput = screen.getByLabelText(/Reason for Voiding/i);
    await user.clear(reasonInput);
    await user.type(reasonInput, "Logged on wrong instrument");

    const continueBtn = screen.getByRole("button", { name: /Continue to sign/i });
    await user.click(continueBtn);

    const dialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Void maintenance log entry$/ });
    expect(dialog.textContent).toContain("Maintenance entry voided");
    expect(dialog.textContent).toContain("EQ-001");
    expect(dialog.textContent).toContain("#1");
    expect(dialog.textContent).toContain("14 Apr 2026");
    expect(dialog.textContent).toContain("Logged on wrong instrument");
    expect(dialog.textContent).not.toContain("I am voiding logbook entry");

    const passwordInput = screen.getByLabelText(/^Password/i);
    await user.type(passwordInput, "ValidPassword123!");

    const signBtn = screen.getByRole("button", { name: "Sign and void" });
    await user.click(signBtn);

    await waitFor(() => {
      expect(EquipmentPlanService.voidLogEntry).toHaveBeenCalledWith(1, {
        reason: "Logged on wrong instrument",
        password: "ValidPassword123!"
      });
    });
  });

  it("puts focus on Cancel and asks before a typed void reason is dropped", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentPlanService.getMaintenanceLog).mockResolvedValue(mockEntries);
    render(<PinnedLightTheme><AuthProvider><MaintenanceLogSection equipmentId={1} /></AuthProvider></PinnedLightTheme>);
    await user.click(await screen.findByRole("button", { name: /Void this entry/i }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })));
    await user.type(screen.getByLabelText(/Reason for Voiding/i), "Wrong instrument");
    await user.keyboard("{Escape}");
    const ask = await screen.findByRole("alertdialog", { name: /discard/i });
    expect(screen.getByDisplayValue("Wrong instrument")).toBeTruthy();
    await user.click(within(ask).getByRole("button", { name: /discard/i }));
    await waitFor(() => expect(screen.queryByDisplayValue("Wrong instrument")).toBeNull());
  });
});
