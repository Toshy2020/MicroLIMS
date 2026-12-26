import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { startNewLabsSession } from "../../../../hooks/myLabsCache";
import { getSignatureMeanings, type SignatureMeaningCatalogue } from "../../../../services/signatureMeaningService";
import { AddLogEntryDialog } from "./AddLogEntryDialog";
import { EquipmentPlanService } from "../services/EquipmentPlanService";
import { changeDateField } from "../../../../components/DateField.testUtils";

vi.mock("../../../../contexts/AuthContext", () => ({
  useHasPermission: () => true,
  useAuth: () => ({ fullName: "Alice", username: "alice", role: "Analyst" })
}));

vi.mock("../../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn()
}));

vi.mock("../services/EquipmentPlanService", () => ({
  EquipmentPlanService: {
    addLogEntry: vi.fn()
  }
}));

beforeEach(() => {
  startNewLabsSession();
  vi.mocked(getSignatureMeanings).mockResolvedValue({
    MaintenanceEntryRecorded: "Maintenance entry recorded"
  } as SignatureMeaningCatalogue);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AddLogEntryDialog", () => {
  it("Continue to sign is disabled until required fields are filled", async () => {
    render(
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
    fireEvent.change(workDoneInput, { target: { value: "Replaced filter" } });

    expect(continueBtn.disabled).toBe(false);
  });

  it("signing calls the API with the password", async () => {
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
    render(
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
    fireEvent.change(workDoneInput, {
      target: { value: "Replaced HEPA filter and calibrated sensors" }
    });

    const partsInput = screen.getByLabelText(/Parts Replaced/i);
    fireEvent.change(partsInput, { target: { value: "HEPA Filter" } });

    const findingsInput = screen.getByLabelText(/Findings/i);
    fireEvent.change(findingsInput, { target: { value: "Normal operation restored" } });

    const continueBtn = screen.getByRole("button", { name: /Continue to sign/i });
    fireEvent.click(continueBtn);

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

    const user = userEvent.setup();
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
    vi.mocked(EquipmentPlanService.addLogEntry).mockRejectedValue({
      response: {
        data: {
          message: "A logbook entry already exists for this equipment on this date and type."
        }
      }
    });

    render(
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
    fireEvent.change(workDoneInput, { target: { value: "Routine inspection" } });

    const continueBtn = screen.getByRole("button", { name: /Continue to sign/i });
    fireEvent.click(continueBtn);

    const dialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Add maintenance log entry$/ });
    expect(dialog.textContent).toContain("Maintenance entry recorded");

    const user = userEvent.setup();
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
});
