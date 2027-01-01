import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AuthProvider } from "../../../../contexts/AuthContext";
import { startNewLabsSession } from "../../../../hooks/myLabsCache";
import { getSignatureMeanings, type SignatureMeaningCatalogue } from "../../../../services/signatureMeaningService";
import { AddLogEntryDialog } from "./AddLogEntryDialog";
import { EquipmentPlanService } from "../services/EquipmentPlanService";
import { changeDateField, dateFieldValue } from "../../../../components/DateField.testUtils";

vi.mock("../../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn()
}));

vi.mock("../services/EquipmentPlanService", () => ({
  EquipmentPlanService: {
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
    MaintenanceEntryRecorded: "Maintenance entry recorded"
  } as SignatureMeaningCatalogue);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

const renderWithAuth = (ui: React.ReactElement) => render(<AuthProvider>{ui}</AuthProvider>);

describe("AddLogEntryDialog", () => {
  it("Continue to sign is disabled until required fields are filled", async () => {
    const user = userEvent.setup();
    renderWithAuth(
      <AddLogEntryDialog
        open={true}
        equipmentId={1}
        equipmentCode="EQ-001"
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />
    );

    const continueBtn = screen.getByRole("button", { name: /Continue to sign/i }) as HTMLButtonElement;
    expect(continueBtn.disabled).toBe(true);

    const workDoneInput = screen.getByLabelText(/Work Done/i);
    await user.type(workDoneInput, "Replaced filter");

    // The date is no longer filled in from the browser's clock.
    expect(continueBtn.disabled).toBe(true);
    changeDateField(/Date Performed/i, "2026-04-14");
    expect(continueBtn.disabled).toBe(false);
  });

  it("signing calls the API with the password", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentPlanService.addLogEntry).mockResolvedValue({
      id: 10,
      equipmentInventoryId: 1,
      entryType: "PreventiveMaintenance",
      performedOn: "2026-04-14",
      performedByUserId: 1,
      performedByUserName: "Alice",
      workDone: "Replaced HEPA filter and calibrated sensors",
      partsReplaced: "HEPA Filter",
      findings: "Normal operation restored",
      calendarEventId: null,
      recordedAt: "2026-04-14T10:00:00Z",
      voidedAt: null,
      voidedByUserId: null,
      voidReason: null,
      electronicSignatureId: 99
    });

    const onSuccess = vi.fn();
    const onClose = vi.fn();
    renderWithAuth(
      <AddLogEntryDialog
        open={true}
        equipmentId={1}
        equipmentCode="EQ-001"
        onClose={onClose}
        onSuccess={onSuccess}
      />
    );

    changeDateField(/Date Performed/i, "2026-04-14");

    const workDoneInput = screen.getByLabelText(/Work Done/i);
    await user.type(workDoneInput, "Replaced HEPA filter and calibrated sensors");

    const partsInput = screen.getByLabelText(/Parts Replaced/i);
    await user.type(partsInput, "HEPA Filter");

    const findingsInput = screen.getByLabelText(/Findings/i);
    await user.type(findingsInput, "Normal operation restored");

    const continueBtn = screen.getByRole("button", { name: /Continue to sign/i });
    await user.click(continueBtn);

    expect(await screen.findByRole("dialog", { name: /^Electronic signature\s*Add maintenance log entry$/ })).toBeTruthy();
    const dialog = screen.getByRole("dialog", { name: /^Electronic signature\s*Add maintenance log entry$/ });
    expect(dialog.textContent).toContain("Maintenance entry recorded");
    expect(dialog.textContent).toContain("EQ-001");
    expect(dialog.textContent).toContain("Preventive Maintenance");
    expect(dialog.textContent).toContain("14 Apr 2026");
    expect(dialog.textContent).toContain("Replaced HEPA filter and calibrated sensors");
    expect(dialog.textContent).toContain("HEPA Filter");
    expect(dialog.textContent).toContain("Normal operation restored");
    expect(dialog.textContent).not.toContain("I confirm this preventive maintenance entry");

    const passwordInput = screen.getByLabelText(/^Password/i);
    await user.type(passwordInput, "ValidPassword123!");

    const signBtn = screen.getByRole("button", { name: "Sign and record" });
    await user.click(signBtn);

    await waitFor(() => {
      expect(EquipmentPlanService.addLogEntry).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          entryType: "PreventiveMaintenance",
          performedOn: "2026-04-14",
          workDone: "Replaced HEPA filter and calibrated sensors",
          partsReplaced: "HEPA Filter",
          findings: "Normal operation restored",
          password: "ValidPassword123!"
        })
      );
      expect(onSuccess).toHaveBeenCalled();
      expect(onClose).toHaveBeenCalled();
    });
  });

  it("shows API error message when adding duplicate logbook entry fails", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentPlanService.addLogEntry).mockRejectedValue({
      response: {
        data: {
          message: "A logbook entry already exists for this equipment on this date and type."
        }
      }
    });

    renderWithAuth(
      <AddLogEntryDialog
        open={true}
        equipmentId={1}
        equipmentCode="EQ-001"
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />
    );

    changeDateField(/Date Performed/i, "2026-04-14");

    const workDoneInput = screen.getByLabelText(/Work Done/i);
    await user.type(workDoneInput, "Routine inspection");

    const continueBtn = screen.getByRole("button", { name: /Continue to sign/i });
    await user.click(continueBtn);

    const dialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Add maintenance log entry$/ });
    expect(dialog.textContent).toContain("Maintenance entry recorded");

    const passwordInput = screen.getByLabelText(/^Password/i);
    await user.type(passwordInput, "ValidPassword123!");

    const signBtn = screen.getByRole("button", { name: "Sign and record" });
    await user.click(signBtn);

    expect(
      await screen.findByText(
        "A logbook entry already exists for this equipment on this date and type."
      )
    ).toBeTruthy();
  });

  it("starts without a date, sends a date the browser would call future, and keeps the input when the server refuses it", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentPlanService.addLogEntry).mockRejectedValue({
      response: { status: 400, data: { message: "The date cannot be in the future." } }
    });
    renderWithAuth(<AddLogEntryDialog open equipmentId={1} equipmentCode="EQ-001" onClose={vi.fn()} onSuccess={vi.fn()} />);
    expect(dateFieldValue(/Date Performed/i)).toBe("");
    await user.type(screen.getByLabelText(/Work Done/i), "Cleaned");
    expect((screen.getByRole("button", { name: /Continue to sign/i }) as HTMLButtonElement).disabled).toBe(true);
    changeDateField(/Date Performed/i, "2099-01-01");
    await user.click(screen.getByRole("button", { name: /Continue to sign/i }));
    const dialog = await screen.findByRole("dialog", { name: /^Electronic signature/ });
    await waitFor(() => expect(dialog.textContent).toContain("Maintenance entry recorded"));
    await user.type(screen.getByLabelText(/^Password/i), "ValidPassword123!");
    await user.click(screen.getByRole("button", { name: "Sign and record" }));
    expect(await screen.findByText("The date cannot be in the future.")).toBeTruthy();
    expect(EquipmentPlanService.addLogEntry).toHaveBeenCalledWith(1, expect.objectContaining({ performedOn: "2099-01-01", workDone: "Cleaned" }));
    expect(dialog.textContent).toContain("Cleaned");
  });

  it("asks before Cancel or Escape drops what was typed", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithAuth(<AddLogEntryDialog open equipmentId={1} onClose={onClose} onSuccess={vi.fn()} />);
    await user.type(screen.getByLabelText(/Work Done/i), "Cleaned");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    const ask = await screen.findByRole("alertdialog", { name: /discard/i });
    expect(onClose).not.toHaveBeenCalled();
    await user.click(within(ask).getByRole("button", { name: /discard/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
