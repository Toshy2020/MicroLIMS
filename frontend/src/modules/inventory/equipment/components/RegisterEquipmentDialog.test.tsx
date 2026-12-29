import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import { RegisterEquipmentDialog } from "./RegisterEquipmentDialog";
import { EquipmentInventoryService } from "../services/EquipmentInventoryService";

vi.mock("../../../../hooks/useMyLabs", () => ({
  useMyLabs: () => ({ codes: ["QC"], labs: [{ sectionId: 1, sectionCode: "QC" }] })
}));

vi.mock("../../../../hooks/useLaboratorySections", () => ({
  useLaboratorySections: () => ({
    sections: [{ sectionId: 1, sectionCode: "QC", sectionName: "Quality Control" }],
    loading: false,
    error: null,
    reload: vi.fn()
  })
}));

vi.mock("../services/EquipmentInventoryService", () => ({
  EquipmentInventoryService: {
    create: vi.fn(),
    update: vi.fn(),
    getById: vi.fn()
  }
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("RegisterEquipmentDialog", () => {
  it("displays the server error message when creating equipment with a duplicate serial number", async () => {
    vi.mocked(EquipmentInventoryService.create).mockRejectedValue({
      response: {
        data: {
          message: "Serial number 'SN-DUPLICATE-999' is already registered to another instrument."
        }
      }
    });

    render(
      <RegisterEquipmentDialog
        open={true}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
        editingItem={null}
      />
    );

    fireEvent.change(screen.getByLabelText(/Instrument Type/i), {
      target: { value: "Autoclave" }
    });
    fireEvent.change(screen.getByLabelText(/Equipment Code/i), {
      target: { value: "EQ-AC-01" }
    });
    fireEvent.change(screen.getByLabelText(/Location/i), {
      target: { value: "Prep Room" }
    });
    fireEvent.change(screen.getByLabelText(/Serial Number/i), {
      target: { value: "SN-DUPLICATE-999" }
    });

    const submitBtn = screen.getByRole("button", { name: "Register Equipment" });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(
        screen.getByText(
          "Serial number 'SN-DUPLICATE-999' is already registered to another instrument."
        )
      ).toBeTruthy();
    });
  });

  it("displays the server error message when updating equipment with a duplicate serial number", async () => {
    vi.mocked(EquipmentInventoryService.update).mockRejectedValue({
      response: {
        data: {
          message: "Serial number 'SN-EXISTING-123' is already registered to another instrument."
        }
      }
    });

    const existingEquipment = {
      id: 5,
      version: 2,
      instrumentType: "Incubator",
      manufacturerName: "Memmert",
      serialNumber: "SN-OLD",
      firmwareVersion: "1.0",
      code: "EQ-INC-05",
      location: "Room 101",
      calibrationDueDate: "2026-12-31",
      status: "InService" as const,
      isCalibrationOverdue: false,
      useStatus: "ReadyToUse" as const, daysToCalibrationDue: 100, calibrationDueSoon: false, setPointTemperature: null,
      sectionId: 1
    };

    render(
      <RegisterEquipmentDialog
        open={true}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
        editingItem={existingEquipment}
      />
    );

    fireEvent.change(screen.getByLabelText(/Serial Number/i), {
      target: { value: "SN-EXISTING-123" }
    });

    const submitBtn = screen.getByRole("button", { name: "Save Changes" });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(
        screen.getByText(
          "Serial number 'SN-EXISTING-123' is already registered to another instrument."
        )
      ).toBeTruthy();
    });
  });

  it("shows the code as locked with its reason", async () => {
    const user = userEvent.setup();
    const lockedEquipment = {
      id: 9,
      version: 4,
      instrumentType: "Incubator",
      manufacturerName: "Memmert",
      serialNumber: "SN-LOCKED",
      firmwareVersion: "1.0",
      code: "EQ-INC-LOCKED",
      location: "Room 101",
      calibrationDueDate: "2026-12-31",
      status: "InService" as const,
      isCalibrationOverdue: false,
      useStatus: "ReadyToUse" as const, daysToCalibrationDue: 100, calibrationDueSoon: false, setPointTemperature: null,
      sectionId: 1,
      codeLocked: true
    };

    render(
      <PinnedLightTheme>
        <RegisterEquipmentDialog
          open={true}
          onClose={vi.fn()}
          onSuccess={vi.fn()}
          editingItem={lockedEquipment}
        />
      </PinnedLightTheme>
    );

    const codeInput = screen.getByLabelText(/Equipment Code/i) as HTMLInputElement;
    expect(codeInput.readOnly).toBe(true);
    expect(screen.getByText("Locked: a label has been printed")).toBeTruthy();

    await user.type(codeInput, "-NEW");
    expect(codeInput.value).toBe("EQ-INC-LOCKED");
  });

  const registered = {
    id: 5, version: 2, instrumentType: "Incubator", manufacturerName: "Memmert", serialNumber: "SN-OLD", firmwareVersion: "1.0",
    code: "EQ-INC-05", location: "Room 101", calibrationDueDate: "2026-12-31", status: "InService" as const,
    isCalibrationOverdue: false, useStatus: "ReadyToUse" as const, daysToCalibrationDue: 100, calibrationDueSoon: false,
    setPointTemperature: null, sectionId: 1
  };

  it("asks before Cancel drops typed details", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<PinnedLightTheme><RegisterEquipmentDialog open onClose={onClose} onSuccess={vi.fn()} editingItem={registered} /></PinnedLightTheme>);
    await user.type(screen.getByLabelText(/Location/i), " B");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    const ask = await screen.findByRole("alertdialog", { name: /discard/i });
    expect(onClose).not.toHaveBeenCalled();
    await user.click(within(ask).getByRole("button", { name: /discard/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("after a conflict reloads on request, keeps what was typed and saves with the new version", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentInventoryService.update)
      .mockRejectedValueOnce({ response: { status: 409, data: { message: "Changed by another user." } } })
      .mockResolvedValue(undefined);
    vi.mocked(EquipmentInventoryService.getById).mockResolvedValue({ ...registered, version: 3, firmwareVersion: "2.0" });
    const onReloaded = vi.fn();
    render(<PinnedLightTheme><RegisterEquipmentDialog open onClose={vi.fn()} onSuccess={vi.fn()} onReloaded={onReloaded} editingItem={registered} /></PinnedLightTheme>);
    await user.type(screen.getByLabelText(/Location/i), " B");
    await user.click(screen.getByRole("button", { name: /save changes/i }));
    await user.click(await screen.findByRole("button", { name: /reload/i }));
    await waitFor(() => expect((screen.getByLabelText(/Firmware/i) as HTMLInputElement).value).toBe("2.0"));
    expect((screen.getByLabelText(/Location/i) as HTMLInputElement).value).toBe("Room 101 B");
    expect(onReloaded).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(EquipmentInventoryService.update).toHaveBeenLastCalledWith(
      5, expect.objectContaining({ location: "Room 101 B", firmwareVersion: "2.0" }), 3
    ));
  });
});
