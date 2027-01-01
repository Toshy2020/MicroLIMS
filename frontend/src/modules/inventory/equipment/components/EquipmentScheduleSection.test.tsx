import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EquipmentScheduleSection } from "./EquipmentScheduleSection";
import { EquipmentPlanService } from "../services/EquipmentPlanService";
import type { EquipmentItem } from "../types/equipmentTypes";
import { dateFieldValue } from "../../../../components/DateField.testUtils";

vi.mock("../services/EquipmentPlanService", () => ({
  EquipmentPlanService: {
    saveSchedule: vi.fn(),
    recordCalibration: vi.fn(),
    getMaintenanceLog: vi.fn(),
    addLogEntry: vi.fn(),
    voidLogEntry: vi.fn(),
    getInstrumentHistory: vi.fn()
  }
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const mockEquipment: EquipmentItem = {
  id: 1,
  version: 4,
  code: "EQ-001",
  instrumentType: "Incubator",
  manufacturerName: "Memmert",
  serialNumber: "SN-12345",
  firmwareVersion: "1.0",
  location: "Room 101",
  calibrationDueDate: "2026-12-31",
  status: "InService",
  isCalibrationOverdue: false,
  useStatus: "ReadyToUse", daysToCalibrationDue: 100, calibrationDueSoon: false, setPointTemperature: null,
  sectionId: 1
};

describe("EquipmentScheduleSection", () => {
  it("blocks save when value set without unit", async () => {
    const user = userEvent.setup();
    render(<EquipmentScheduleSection equipment={mockEquipment} />);

    const calValueInput = screen.getByLabelText(/Calibration Interval/i);
    await user.clear(calValueInput);
    await user.type(calValueInput, "6");

    const saveBtn = screen.getByRole("button", { name: /Save Schedule/i });
    await user.click(saveBtn);

    await waitFor(() => {
      expect(
        screen.getByText(/Calibration interval unit is required when value is specified/i)
      ).toBeTruthy();
    });

    expect(EquipmentPlanService.saveSchedule).not.toHaveBeenCalled();
  });

  it("saves successfully when value and unit are both provided", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentPlanService.saveSchedule).mockResolvedValue({
      id: 1,
      equipmentId: 1,
      calibrationIntervalValue: 6,
      calibrationIntervalUnit: "Months",
      lastCalibratedOn: "2026-01-15",
      pmIntervalValue: 1,
      pmIntervalUnit: "Months",
      lastPmOn: "2026-01-20",
      version: 5
    });

    render(<EquipmentScheduleSection equipment={mockEquipment} />);

    const calValueInput = screen.getByLabelText(/Calibration Interval/i);
    await user.clear(calValueInput);
    await user.type(calValueInput, "6");

    // Select Calibration Unit: "Months"
    const calUnitSelect = screen.getByLabelText(/Calibration Unit/i);
    await user.click(calUnitSelect);
    const monthsOption = await screen.findByRole("option", { name: "Months" });
    await user.click(monthsOption);

    await user.type(screen.getByRole("textbox", { name: /Reason for the change/ }), "New risk assessment");

    const saveBtn = screen.getByRole("button", { name: /Save Schedule/i });
    await user.click(saveBtn);

    await waitFor(() => {
      expect(EquipmentPlanService.saveSchedule).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          calibrationIntervalValue: 6,
          calibrationIntervalUnit: "Months",
          reason: "New risk assessment"
        }),
        4
      );
    });
  });

  it("renders the updated maintenance baseline helper text", () => {
    render(<EquipmentScheduleSection equipment={mockEquipment} />);
    expect(
      screen.getByText("Last maintenance date from the paper logbook. Kept in the audit trail; not signed.")
    ).toBeTruthy();
  });

  it("initializes from equipment fields without as any and updates when reloaded equipment is passed", () => {
    const equipWithSchedule: EquipmentItem = {
      ...mockEquipment,
      calibrationIntervalValue: 12,
      calibrationIntervalUnit: "Months",
      lastCalibratedOn: "2026-02-01",
      pmIntervalValue: 3,
      pmIntervalUnit: "Months",
      lastPmOn: "2026-02-15"
    };

    const { rerender } = render(<EquipmentScheduleSection equipment={equipWithSchedule} />);
    expect(screen.getByDisplayValue("12")).toBeTruthy();
    expect(dateFieldValue(/Last Calibration Date/)).toBe("2026-02-01");
    expect(screen.getByDisplayValue("3")).toBeTruthy();
    expect(dateFieldValue(/Last Maintenance Date/)).toBe("2026-02-15");

    const reloaded: EquipmentItem = {
      ...equipWithSchedule,
      calibrationIntervalValue: 24,
      lastCalibratedOn: "2026-05-10"
    };
    rerender(<EquipmentScheduleSection equipment={reloaded} />);
    expect(screen.getByDisplayValue("24")).toBeTruthy();
    expect(dateFieldValue(/Last Calibration Date/)).toBe("2026-05-10");
  });

  it("renders the updated interval helper text including years", () => {
    render(<EquipmentScheduleSection equipment={mockEquipment} />);
    const helpers = screen.getAllByText("1-104 weeks, 1-60 months or 1-5 years");
    expect(helpers.length).toBe(2);
  });

  it("validates calibration and maintenance interval range for Years (1-5)", async () => {
    const user = userEvent.setup();
    render(<EquipmentScheduleSection equipment={mockEquipment} />);

    const calValueInput = screen.getByLabelText(/Calibration Interval/i);
    await user.clear(calValueInput);
    await user.type(calValueInput, "6");

    const calUnitSelect = screen.getByLabelText(/Calibration Unit/i);
    await user.click(calUnitSelect);
    const yearsOption = await screen.findByRole("option", { name: "Years" });
    await user.click(yearsOption);

    const saveBtn = screen.getByRole("button", { name: /Save Schedule/i });
    await user.click(saveBtn);

    await waitFor(() => {
      expect(
        screen.getByText("Calibration interval in years must be between 1 and 5.")
      ).toBeTruthy();
    });

    // Valid calibration, invalid PM
    await user.clear(calValueInput);
    await user.type(calValueInput, "2");

    const pmValueInput = screen.getByLabelText(/Preventive Maintenance Interval/i);
    await user.clear(pmValueInput);
    await user.type(pmValueInput, "0");

    const pmUnitSelect = screen.getByLabelText(/Maintenance Unit/i);
    await user.click(pmUnitSelect);
    const pmYearsOption = await screen.findByRole("option", { name: "Years" });
    await user.click(pmYearsOption);

    await user.click(saveBtn);

    await waitFor(() => {
      expect(
        screen.getByText("Maintenance interval in years must be between 1 and 5.")
      ).toBeTruthy();
    });
  });

  it("saves successfully when interval unit is Years", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentPlanService.saveSchedule).mockResolvedValue({
      id: 1,
      equipmentId: 1,
      calibrationIntervalValue: 2,
      calibrationIntervalUnit: "Years",
      lastCalibratedOn: "2026-01-15",
      pmIntervalValue: 1,
      pmIntervalUnit: "Years",
      lastPmOn: "2026-01-20",
      version: 5
    });

    render(<EquipmentScheduleSection equipment={mockEquipment} />);

    const calValueInput = screen.getByLabelText(/Calibration Interval/i);
    await user.clear(calValueInput);
    await user.type(calValueInput, "2");

    const calUnitSelect = screen.getByLabelText(/Calibration Unit/i);
    await user.click(calUnitSelect);
    const calYears = await screen.findByRole("option", { name: "Years" });
    await user.click(calYears);

    const pmValueInput = screen.getByLabelText(/Preventive Maintenance Interval/i);
    await user.clear(pmValueInput);
    await user.type(pmValueInput, "1");

    const pmUnitSelect = screen.getByLabelText(/Maintenance Unit/i);
    await user.click(pmUnitSelect);
    const pmYears = await screen.findByRole("option", { name: "Years" });
    await user.click(pmYears);

    await user.type(screen.getByRole("textbox", { name: /Reason for the change/ }), "New risk assessment");

    const saveBtn = screen.getByRole("button", { name: /Save Schedule/i });
    await user.click(saveBtn);

    await waitFor(() => {
      expect(EquipmentPlanService.saveSchedule).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          calibrationIntervalValue: 2,
          calibrationIntervalUnit: "Years",
          pmIntervalValue: 1,
          pmIntervalUnit: "Years"
        }),
        4
      );
    });
  });

  it("leaves a date the browser would call future to the server", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentPlanService.saveSchedule).mockRejectedValue({
      response: { status: 400, data: { message: "Last calibration date cannot be in the future." } }
    });
    render(<EquipmentScheduleSection equipment={{ ...mockEquipment, lastCalibratedOn: "2099-01-01" }} />);
    await user.type(screen.getByRole("textbox", { name: /Reason for the change/ }), "Risk assessment");
    await user.click(screen.getByRole("button", { name: /Save Schedule/i }));
    expect(await screen.findByText("Last calibration date cannot be in the future.")).toBeTruthy();
    expect(EquipmentPlanService.saveSchedule).toHaveBeenCalled();
    expect(screen.getByDisplayValue("Risk assessment")).toBeTruthy();
  });

  it("offers a reload after a conflict, keeps typed fields, and takes the rest and the version from the new copy", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentPlanService.saveSchedule)
      .mockRejectedValueOnce({ response: { status: 409, data: { message: "Changed by another user." } } })
      .mockResolvedValue({ version: 6 } as never);
    const before: EquipmentItem = { ...mockEquipment, calibrationIntervalValue: 6, calibrationIntervalUnit: "Months", pmIntervalValue: 1, pmIntervalUnit: "Months" };
    const onReload = vi.fn();
    const { rerender } = render(<EquipmentScheduleSection equipment={before} onReload={onReload} />);
    const value = screen.getByLabelText(/Calibration Interval/i);
    await user.clear(value);
    await user.type(value, "12");
    await user.type(screen.getByRole("textbox", { name: /Reason for the change/ }), "Risk assessment");
    await user.click(screen.getByRole("button", { name: /Save Schedule/i }));
    await user.click(await screen.findByRole("button", { name: /reload/i }));
    expect(onReload).toHaveBeenCalled();
    rerender(<EquipmentScheduleSection equipment={{ ...before, calibrationIntervalValue: 9, pmIntervalValue: 2, version: 5 }} onReload={onReload} />);
    expect((screen.getByLabelText(/Calibration Interval/i) as HTMLInputElement).value).toBe("12");
    expect((screen.getByLabelText(/Maintenance Interval|PM Interval/i) as HTMLInputElement).value).toBe("2");
    expect(screen.getByDisplayValue("Risk assessment")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Save Schedule/i }));
    await waitFor(() => expect(EquipmentPlanService.saveSchedule).toHaveBeenLastCalledWith(
      1, expect.objectContaining({ calibrationIntervalValue: 12, pmIntervalValue: 2, reason: "Risk assessment" }), 5
    ));
  });
});
