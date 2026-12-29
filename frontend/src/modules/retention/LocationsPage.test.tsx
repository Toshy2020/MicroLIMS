import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EquipmentInventoryService } from "../inventory/equipment/services/EquipmentInventoryService";
import { labelService } from "../../services/labelService";
import { laboratorySectionService } from "../../services/laboratorySectionService";
import { retentionService } from "../../services/retentionService";
import { LocationsPage } from "./LocationsPage";
import { refusal, renderRetention, sampleLocationBox, sampleLocationRoom } from "./testFixtures";

beforeEach(() => {
  vi.spyOn(labelService, "getStatus").mockResolvedValue([]);
  vi.spyOn(laboratorySectionService, "getMySections").mockResolvedValue([
    {
      sectionId: 2,
      sectionCode: "FP",
      sectionName: "Physicochemical",
      departmentId: 1,
      departmentCode: "QC",
      departmentName: "Quality Control"
    }
  ]);
  vi.spyOn(EquipmentInventoryService, "getAll").mockResolvedValue([]);
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it("renders loading, empty, and error/retry states", async () => {
  const user = userEvent.setup();
  let calls = 0;
  let rejectFirst!: (err: unknown) => void;
  vi.spyOn(retentionService, "listLocations").mockImplementation(() => {
    calls += 1;
    if (calls === 1) {
      return new Promise((_, reject) => {
        rejectFirst = reject;
      });
    }
    return Promise.resolve([]);
  });

  renderRetention(<LocationsPage />, ["Retention.View"]);
  expect(document.querySelector(".MuiSkeleton-root")).toBeTruthy();

  rejectFirst(refusal("Locations temporarily unavailable"));
  const retryButton = await screen.findByRole("button", { name: "Retry" });
  expect(screen.getByText("Locations temporarily unavailable")).toBeTruthy();
  await user.click(retryButton);
  expect(await screen.findByText("No storage locations configured.")).toBeTruthy();
});

it("renders populated tree, partial outage banner, and refusal when deactivating an occupied location", async () => {
  const user = userEvent.setup();
  vi.spyOn(retentionService, "listLocations").mockResolvedValue([sampleLocationRoom, sampleLocationBox]);
  vi.spyOn(EquipmentInventoryService, "getAll").mockRejectedValue(new Error("Equipment service down"));
  const deactivate = vi
    .spyOn(retentionService, "deactivateLocation")
    .mockRejectedValue(refusal("Cannot deactivate this storage location while non-disposed retained samples occupy it or a child location."));

  renderRetention(<LocationsPage />, ["Retention.View", "Retention.Manage", "Equipment.Manage"]);

  expect(await screen.findByText("RM-01")).toBeTruthy();
  expect(getComputedStyle(screen.getByText("RM-01")).whiteSpace).toBe("nowrap");
  const levelBadge = screen.getByText("Room");
  expect(levelBadge.closest(".MuiChip-root")).toBeNull();
  expect(levelBadge.getAttribute("data-status-tone")).toBe("neutral-outline");
  expect(screen.getByText("BX-01")).toBeTruthy();
  expect(screen.getByText("8 × 12")).toBeTruthy();
  expect(await screen.findByText(/Some data could not be loaded.*Linked equipment/i)).toBeTruthy();

  // Inline equipment load failure notice inside dialog when adding a Unit
  await user.click(screen.getByRole("button", { name: "Row actions for 1" }));
  await user.click(await screen.findByText("Add child"));
  const unitDlg = within(await screen.findByRole("dialog"));
  await user.selectOptions(unitDlg.getByRole("combobox", { name: /Level/i }), "Unit");
  expect(await unitDlg.findByText(/Could not load the equipment list/i)).toBeTruthy();
  await user.click(unitDlg.getByRole("button", { name: "Cancel" }));

  await user.click(screen.getByRole("button", { name: "Row actions for 2" }));
  await user.click(await screen.findByText("Deactivate"));
  const dialog = within(await screen.findByRole("dialog"));
  await user.click(dialog.getByRole("button", { name: "Deactivate" }));

  expect(
    await dialog.findByText(/Cannot deactivate this storage location while non-disposed retained samples/i)
  ).toBeTruthy();
  expect(deactivate).toHaveBeenCalledWith(2, 3, null);
});

it("creates a unit location with equipment link", async () => {
  const user = userEvent.setup();
  vi.spyOn(retentionService, "listLocations").mockResolvedValue([sampleLocationRoom]);
  vi.spyOn(EquipmentInventoryService, "getAll").mockResolvedValue([
    {
      id: 9,
      code: "FRZ-01",
      instrumentType: "Freezer",
      manufacturerName: "Thermo",
      serialNumber: "SN-9",
      firmwareVersion: null,
      location: "Room 1",
      status: "InService",
      calibrationDueDate: null,
      isCalibrationOverdue: false, useStatus: "ReadyToUse", daysToCalibrationDue: 100, calibrationDueSoon: false, setPointTemperature: null,
      sectionId: 2,
      version: 1
    }
  ]);
  const create = vi.spyOn(retentionService, "createLocation").mockResolvedValue({
    ...sampleLocationRoom,
    id: 3,
    code: "UN-01",
    name: "Freezer 1",
    level: "Unit",
    parentId: 1,
    equipmentId: 9,
    equipmentCode: "FRZ-01",
    equipmentStatus: "InService"
  });

  renderRetention(<LocationsPage />, ["Retention.View", "Retention.Manage", "Equipment.Manage"]);

  await user.click(await screen.findByRole("button", { name: "Row actions for 1" }));
  await user.click(await screen.findByText("Add child"));

  const dialog = within(await screen.findByRole("dialog"));
  await user.selectOptions(dialog.getByRole("combobox", { name: /Level/i }), "Unit");
  await user.type(dialog.getByRole("textbox", { name: /Code/i }), "UN-01");
  await user.type(dialog.getByRole("textbox", { name: /Name/i }), "Freezer 1");
  await user.selectOptions(dialog.getByRole("combobox", { name: /Linked equipment/i }), "9");
  await user.click(dialog.getByRole("button", { name: "Create location" }));

  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      code: "UN-01",
      name: "Freezer 1",
      level: "Unit",
      parentId: 1,
      equipmentId: 9
    })
  );
});

it("updates location with If-Match version, enforces Cancel focus / no Enter submit on deactivate, and reactivates", async () => {
  const user = userEvent.setup();
  const inactiveBox = { ...sampleLocationBox, id: 4, code: "BX-02", name: "Inactive Box", isActive: false, version: 7 };
  vi.spyOn(retentionService, "listLocations").mockResolvedValue([sampleLocationBox, inactiveBox]);
  const update = vi.spyOn(retentionService, "updateLocation").mockResolvedValue({
    ...sampleLocationBox,
    name: "Box A Updated",
    version: 4
  });
  const deactivate = vi.spyOn(retentionService, "deactivateLocation").mockResolvedValue({
    ...sampleLocationBox,
    isActive: false
  });
  const reactivate = vi.spyOn(retentionService, "reactivateLocation").mockResolvedValue({
    ...inactiveBox,
    isActive: true
  });

  renderRetention(<LocationsPage />, ["Retention.View", "Retention.Manage"]);

  // Update location sends If-Match version
  await user.click(await screen.findByRole("button", { name: "Row actions for 2" }));
  await user.click(await screen.findByText("Edit"));
  const editDialog = within(await screen.findByRole("dialog"));
  const nameInput = editDialog.getByRole("textbox", { name: /Name/i });
  await user.clear(nameInput);
  await user.type(nameInput, "Box A Updated");
  await user.click(editDialog.getByRole("button", { name: "Update location" }));
  expect(update).toHaveBeenCalledWith(2, 3, expect.objectContaining({ name: "Box A Updated" }));

  // Deactivate: Cancel auto-focused and Enter in reason input does NOT submit
  await user.click(screen.getByRole("button", { name: "Row actions for 2" }));
  await user.click(await screen.findByText("Deactivate"));
  const deactDialog = within(await screen.findByRole("dialog"));
  expect(document.activeElement).toBe(deactDialog.getByRole("button", { name: "Cancel" }));
  await user.type(deactDialog.getByRole("textbox", { name: /Reason/i }), "Decommissioning{Enter}");
  expect(deactivate).not.toHaveBeenCalled();
  await user.click(deactDialog.getByRole("button", { name: "Deactivate" }));
  expect(deactivate).toHaveBeenCalledWith(2, 3, "Decommissioning");

  // Reactivate inactive location sends If-Match version
  await user.click(screen.getByRole("button", { name: "Row actions for 4" }));
  await user.click(await screen.findByText("Reactivate"));
  const reactDialog = within(await screen.findByRole("dialog"));
  expect(document.activeElement).toBe(reactDialog.getByRole("button", { name: "Cancel" }));
  await user.click(reactDialog.getByRole("button", { name: "Confirm" }));
  expect(reactivate).toHaveBeenCalledWith(4, 7);
});
