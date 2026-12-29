import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { renderInArabic, resetLanguage } from "../../../i18n/testUtils";
import { startNewLabsSession } from "../../../hooks/myLabsCache";
import { laboratorySectionService } from "../../../services/laboratorySectionService";
import { labelService } from "../../../services/labelService";
import { qualityEntryService } from "../../../services/qualityEntryService";
import { getSignatureMeanings, type SignatureMeaningCatalogue } from "../../../services/signatureMeaningService";
import { recentRecordsService } from "../../navigation/services/recentRecordsService";
import { AuditSearchService } from "../../auditSearch/services/AuditSearchService";
import { EquipmentInventoryService } from "./services/EquipmentInventoryService";
import { EquipmentPlanService } from "./services/EquipmentPlanService";
import { EquipmentRecordPage } from "./EquipmentRecordPage";
import type { EquipmentActivity, EquipmentActivityHistory, EquipmentItem, EquipmentStatusHistoryItem } from "./types/equipmentTypes";

vi.mock("../../../services/laboratorySectionService", () => ({
  laboratorySectionService: { getSections: vi.fn(), getMySections: vi.fn() },
  getMySections: vi.fn()
}));
vi.mock("../../../services/labelService", () => ({
  labelService: { getStatus: vi.fn(), print: vi.fn(), getFormats: vi.fn(), updateFormat: vi.fn(), resolveScan: vi.fn() }
}));
vi.mock("../../../services/qualityEntryService", () => ({
  qualityEntryService: { forTarget: vi.fn(), raiseDeviation: vi.fn() }
}));
vi.mock("../../../services/signatureMeaningService", () => ({ getSignatureMeanings: vi.fn() }));
vi.mock("../../navigation/services/recentRecordsService", () => ({
  recentRecordsService: { list: vi.fn(), touch: vi.fn(), clear: vi.fn() }
}));
vi.mock("../../auditSearch/services/AuditSearchService", () => ({ AuditSearchService: { getForEntity: vi.fn() } }));
vi.mock("./services/EquipmentInventoryService", () => ({
  EquipmentInventoryService: {
    getById: vi.fn(),
    getActivities: vi.fn(),
    getHistory: vi.fn(),
    getStatusHistory: vi.fn(),
    getCalibrations: vi.fn(),
    getDocuments: vi.fn(),
    getDocumentContent: vi.fn(),
    changeStatus: vi.fn(),
    update: vi.fn(),
    uploadDocument: vi.fn()
  }
}));
vi.mock("./services/EquipmentPlanService", () => ({
  EquipmentPlanService: {
    saveSchedule: vi.fn(),
    getMaintenanceLog: vi.fn(),
    getInstrumentHistory: vi.fn(),
    recordCalibration: vi.fn(),
    addLogEntry: vi.fn(),
    voidLogEntry: vi.fn()
  }
}));

const MEANING = "I changed the service status of this instrument";

const EQUIPMENT: EquipmentItem = {
  id: 12,
  version: 7,
  code: "BAL-002",
  instrumentType: "Balance",
  manufacturerName: "Mettler",
  serialNumber: "SN-200",
  firmwareVersion: "2.1",
  location: "Weighing room",
  calibrationDueDate: "2027-03-01",
  status: "InService",
  isCalibrationOverdue: false,
  useStatus: "ReadyToUse",
  daysToCalibrationDue: 60,
  calibrationDueSoon: false,
  setPointTemperature: 0,
  calibrationIntervalValue: 6,
  calibrationIntervalUnit: "Months",
  lastCalibratedOn: "2026-09-01",
  lastCalibrationDate: "2026-11-05",
  lastMaintenanceDate: "2026-10-07",
  sectionId: 1
};

const OVERDUE: EquipmentItem = {
  ...EQUIPMENT,
  status: "OutOfService",
  useStatus: "CalibrationOverdue",
  isCalibrationOverdue: true,
  calibrationDueDate: "2026-12-01",
  daysToCalibrationDue: -27
};

const activity = (over: Partial<EquipmentActivity> = {}): EquipmentActivity => ({
  kind: "Incubation",
  activityId: 1,
  itemName: "Purified water",
  itemCode: "MIC-2026-0114",
  entityType: "Sample",
  entityId: 4,
  mediaName: "TSA",
  mediaLot: "L-9",
  quantity: null,
  quantityForm: null,

  startedOn: "2026-12-20T08:00:00Z",
  startedBy: "Alice",
  plannedEnd: "2026-12-23T08:00:00Z",
  endedOn: null,
  endedBy: null,
  removalNotRecorded: false,
  ...over
});

const statusChange = (over: Partial<EquipmentStatusHistoryItem> = {}): EquipmentStatusHistoryItem => ({
  id: 1,
  equipmentInventoryId: 12,
  previousStatus: "InService",
  newStatus: "OutOfService",
  changedByUserId: 3,
  changedByName: "Alice",
  changedAt: "2026-12-01T06:00:00Z",
  comment: "Door seal broken",
  signatureMeaning: null,
  ...over
});

const HISTORY = {
  equipmentId: 12,
  equipmentCode: "BAL-002",
  instrumentType: "Balance",
  manufacturerName: "Mettler",
  serialNumber: "SN-200",
  location: "Weighing room",
  status: "InService" as const,
  calibrationIntervalDescription: null,
  pmIntervalDescription: null,
  tasks: [],
  reschedules: [],
  statusChanges: [],
  logbook: [],
  calibrationBaseline: null,
  pmBaseline: null,
  nextCalibrationDue: null,
  nextPmDue: "2027-02-15"
};

function seedPermissions(permissions: string[]) {
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  localStorage.setItem("microlims_token", `${b64({ alg: "none" })}.${b64({ role: "Analyst", permission: permissions })}.x`);
  localStorage.setItem("microlims_user_id", "31");
}

function router(url: string, state?: unknown) {
  return createMemoryRouter(
    [
      { path: "/inventory/equipment/:equipmentId", element: <EquipmentRecordPage /> },
      { path: "/inventory/equipment", element: <p>The register</p> },
      { path: "/elsewhere", element: <p>Elsewhere</p> }
    ],
    { initialEntries: [{ pathname: url.split("?")[0], search: url.includes("?") ? `?${url.split("?")[1]}` : "", state }] }
  );
}

function renderRecord(url = "/inventory/equipment/12", state?: unknown) {
  const r = router(url, state);
  render(
    <PinnedLightTheme>
      <AuthProvider>
        <RouterProvider router={r} />
      </AuthProvider>
    </PinnedLightTheme>
  );
  return r;
}

const ready = () => screen.findByRole("heading", { level: 1, name: "BAL-002 · Balance" });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  startNewLabsSession();
  seedPermissions([PERMISSIONS.EQUIPMENT_MANAGE]);
  const sections = [{ sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology", departmentId: 1, departmentCode: "QC", departmentName: "QC" }];
  vi.mocked(laboratorySectionService.getSections).mockResolvedValue(sections);
  vi.mocked(laboratorySectionService.getMySections).mockResolvedValue(sections);
  vi.mocked(recentRecordsService.touch).mockResolvedValue(undefined);
  vi.mocked(qualityEntryService.forTarget).mockResolvedValue([]);
  vi.mocked(EquipmentInventoryService.getById).mockResolvedValue(EQUIPMENT);
  vi.mocked(EquipmentInventoryService.getActivities).mockResolvedValue([]);
  vi.mocked(EquipmentInventoryService.getHistory).mockResolvedValue({ items: [], truncated: false });
  vi.mocked(EquipmentInventoryService.getStatusHistory).mockResolvedValue([]);
  vi.mocked(EquipmentInventoryService.getCalibrations).mockResolvedValue([]);
  vi.mocked(EquipmentInventoryService.getDocuments).mockResolvedValue([]);
  vi.mocked(EquipmentPlanService.getMaintenanceLog).mockResolvedValue([]);
  vi.mocked(EquipmentPlanService.getInstrumentHistory).mockResolvedValue(HISTORY);
  vi.mocked(getSignatureMeanings).mockResolvedValue({ EquipmentStatusChanged: MEANING } as SignatureMeaningCatalogue);
  vi.mocked(AuditSearchService.getForEntity).mockResolvedValue([]);
  vi.mocked(labelService.getStatus).mockResolvedValue([
    { entityType: "EquipmentAsset", entityId: 12, canPrint: true, blockedReason: null, printCount: 0, defaultCopies: 1 }
  ]);
});

afterEach(async () => {
  cleanup();
  localStorage.clear();
  await resetLanguage();
});

describe("instrument page", () => {
  it("shows the server's status, a set temperature of zero, and keeps the way back to the same list", async () => {
    renderRecord("/inventory/equipment/12", { from: "/inventory/equipment?f.location=Weighing+room" });
    await ready();
    expect(screen.getAllByText("Ready to use").length).toBeGreaterThan(0);
    expect(screen.getByText("0 °C")).toBeTruthy();
    expect(screen.getByText("Every 6 months")).toBeTruthy();
    expect(await screen.findByText("15 Feb 2027")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to the equipment list" }).getAttribute("href"))
      .toBe("/inventory/equipment?f.location=Weighing+room");
    expect(screen.queryByText(/cannot be used/)).toBeNull();
  });

  it("an overdue instrument says so, says the system took it out only when it did, and links to what is still inside", async () => {
    vi.mocked(EquipmentInventoryService.getById).mockResolvedValue(OVERDUE);
    vi.mocked(EquipmentInventoryService.getStatusHistory).mockResolvedValue([statusChange({ changedByUserId: null, changedByName: "" })]);
    vi.mocked(EquipmentInventoryService.getActivities).mockResolvedValue([activity({ removalNotRecorded: true })]);
    const user = userEvent.setup();
    const r = renderRecord();
    await ready();
    const alert = await screen.findByRole("alert");
    await waitFor(() => expect(alert.textContent).toContain("It was taken out of service automatically."));
    expect(alert.textContent).toContain("BAL-002 cannot be used. Its calibration was due on 01 Dec 2026.");
    expect(screen.getByRole("tab", { name: "In use (1)" })).toBeTruthy();
    expect(screen.getByText("System (automatic)")).toBeTruthy();
    await user.click(within(alert).getByRole("link", { name: "Show the item" }));
    expect(r.state.location.search).toBe("?tab=use");
    const table = await screen.findByRole("table", { name: "In use now" });
    expect(within(table).getByText("Passed, removal not recorded")).toBeTruthy();
    expect(within(table).getByText("MIC-2026-0114")).toBeTruthy();
  });

  it("does not claim an automatic removal when a person took the instrument out", async () => {
    vi.mocked(EquipmentInventoryService.getById).mockResolvedValue(OVERDUE);
    vi.mocked(EquipmentInventoryService.getStatusHistory).mockResolvedValue([statusChange()]);
    renderRecord();
    await ready();
    expect(await screen.findByText("Door seal broken")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).not.toContain("automatically");
  });

  it("says an unknown instrument was not found, and a refusal in the server's words", async () => {
    vi.mocked(EquipmentInventoryService.getById).mockRejectedValue({ response: { status: 404 } });
    renderRecord();
    expect(await screen.findByText("This instrument was not found.")).toBeTruthy();
    cleanup();
    vi.mocked(EquipmentInventoryService.getById).mockRejectedValue({ response: { status: 403, data: { message: "Not your laboratory." } } });
    renderRecord();
    expect(await screen.findByText("Not your laboratory.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Record calibration" })).toBeNull();
  });

  it("a failed status history is an error, never an empty history", async () => {
    vi.mocked(EquipmentInventoryService.getStatusHistory).mockRejectedValue(new Error("500"));
    renderRecord("/inventory/equipment/12?tab=history");
    await ready();
    expect(await screen.findByText("Could not load the status changes.")).toBeTruthy();
    expect(screen.queryByText("No operational status changes recorded for this equipment.")).toBeNull();
  });
});

describe("changing the service status", () => {
  async function openDialog(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("button", { name: "Change status" }));
    return screen.findByRole("dialog", { name: "Change service status" });
  }

  it("chooses nothing for the user, needs a reason, signs, and shows the new status only after the server answers", async () => {
    let answer!: (item: EquipmentItem) => void;
    vi.mocked(EquipmentInventoryService.changeStatus).mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const user = userEvent.setup();
    renderRecord();
    await ready();
    const dialog = await openDialog(user);
    expect(within(dialog).queryByRole("radio", { name: "Back in service" })).toBeNull();
    expect(within(dialog).getAllByRole("radio").map((r) => (r as HTMLInputElement).checked)).toEqual([false, false]);
    const next = within(dialog).getByRole("button", { name: "Continue to sign" }) as HTMLButtonElement;
    await user.click(within(dialog).getByRole("radio", { name: "Out of Service" }));
    expect(next.disabled).toBe(true);
    await user.type(within(dialog).getByRole("textbox", { name: /Reason/ }), "  Pan damaged ");
    expect(next.disabled).toBe(false);
    await user.click(next);

    const signature = await screen.findByRole("dialog", { name: /^Electronic signature/ });
    await waitFor(() => expect(signature.textContent).toContain(MEANING));
    await user.type(within(signature).getByLabelText(/^Password/), "Secret123!");
    await user.click(within(signature).getByRole("button", { name: "Sign and change status" }));
    await waitFor(() => expect(EquipmentInventoryService.changeStatus).toHaveBeenCalledWith(
      12, { newStatus: "OutOfService", reason: "Pan damaged", password: "Secret123!" }, 7
    ));
    expect(screen.queryByText("Service status changed.")).toBeNull();

    vi.mocked(EquipmentInventoryService.getById).mockResolvedValue({ ...EQUIPMENT, status: "OutOfService", useStatus: "OutOfService", version: 8 });
    await act(async () => answer({ ...EQUIPMENT, status: "OutOfService", useStatus: "OutOfService", version: 8 }));
    expect(await screen.findByText("Service status changed.")).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText("Out of service").length).toBeGreaterThan(0));
  });

  it("an overdue instrument cannot be put back, can be confirmed out, and lists what is inside", async () => {
    vi.mocked(EquipmentInventoryService.getById).mockResolvedValue(OVERDUE);
    vi.mocked(EquipmentInventoryService.getActivities).mockResolvedValue([activity()]);
    const user = userEvent.setup();
    renderRecord();
    await ready();
    await screen.findByRole("tab", { name: "In use (1)" });
    const dialog = await openDialog(user);
    expect((within(dialog).getByRole("radio", { name: "Back in service" }) as HTMLInputElement).disabled).toBe(true);
    expect(dialog.textContent).toContain("Not possible: the calibration was due on 01 Dec 2026. Record the calibration first.");
    expect(within(dialog).getByRole("radio", { name: "Out of Service" })).toBeTruthy();
    expect(dialog.textContent).toContain("In this instrument now: 1 incubation.");
  });

  it("an overdue instrument already confirmed out is not offered the same status again", async () => {
    vi.mocked(EquipmentInventoryService.getById).mockResolvedValue({ ...OVERDUE, useStatus: "OutOfService" });
    const user = userEvent.setup();
    renderRecord();
    await ready();
    const dialog = await openDialog(user);
    expect(within(dialog).getAllByRole("radio").map((r) => (r as HTMLInputElement).value)).toEqual(["InService", "Retired"]);
  });

  it("when someone else changed the instrument it offers a reload", async () => {
    vi.mocked(EquipmentInventoryService.changeStatus).mockRejectedValue({
      isAxiosError: true,
      response: { status: 409, data: { message: "This record was changed by another user." } }
    });
    const user = userEvent.setup();
    renderRecord();
    await ready();
    const dialog = await openDialog(user);
    await user.click(within(dialog).getByRole("radio", { name: "Retired" }));
    await user.type(within(dialog).getByRole("textbox", { name: /Reason/ }), "Scrapped");
    await user.click(within(dialog).getByRole("button", { name: "Continue to sign" }));
    const signature = await screen.findByRole("dialog", { name: /^Electronic signature/ });
    await waitFor(() => expect(signature.textContent).toContain(MEANING));
    await user.type(within(signature).getByLabelText(/^Password/), "Secret123!");
    await user.click(within(signature).getByRole("button", { name: "Sign and change status" }));
    const reload = await within(signature).findByRole("button", { name: /reload/i });
    const reads = vi.mocked(EquipmentInventoryService.getById).mock.calls.length;
    await user.click(reload);
    await waitFor(() => expect(vi.mocked(EquipmentInventoryService.getById).mock.calls.length).toBeGreaterThan(reads));
  });
});

describe("tabs", () => {
  it("are in the address and keep the way back", async () => {
    const user = userEvent.setup();
    const r = renderRecord("/inventory/equipment/12", { from: "/inventory/equipment?q=bal" });
    await ready();
    for (const [name, search] of [["Calibration", "?tab=calibration"], ["Logbook", "?tab=logbook"], ["History", "?tab=history"], ["Overview", ""]]) {
      await user.click(screen.getByRole("tab", { name }));
      expect(r.state.location.search).toBe(search);
      expect(r.state.location.state).toEqual({ from: "/inventory/equipment?q=bal" });
    }
  });

  it("calibration: every certificate with who signed it, and a plan change needs a reason and stays on the tab", async () => {
    vi.mocked(EquipmentInventoryService.getCalibrations).mockResolvedValue([
      {
        taskId: 5, calibratedOn: "2026-09-01", nextDueOn: "2027-03-01", certificateDocumentId: 101,
        certificateFileName: "cert.pdf", signedByName: "Alice", signedAt: "2026-09-02T09:00:00Z", status: "InDate"
      }
    ]);
    vi.mocked(EquipmentPlanService.saveSchedule).mockResolvedValue({} as never);
    const user = userEvent.setup();
    const r = renderRecord("/inventory/equipment/12?tab=calibration");
    await ready();
    const table = await screen.findByRole("table", { name: "Calibrations and certificates" });
    expect(within(table).getByText("In date")).toBeTruthy();
    expect(table.textContent).toContain("Alice");
    expect(table.textContent).toContain("UTC");

    await user.click(screen.getByRole("button", { name: "Change calibration plan" }));
    const dialog = await screen.findByRole("dialog", { name: "Change calibration plan" });
    const value = within(dialog).getByRole("spinbutton", { name: /Calibration Interval/i });
    await user.clear(value);
    await user.type(value, "12");
    await user.click(within(dialog).getByRole("button", { name: /Save Schedule/i }));
    expect(await within(dialog).findByText("Give the reason for changing the plan.")).toBeTruthy();
    expect(EquipmentPlanService.saveSchedule).not.toHaveBeenCalled();
    await user.type(within(dialog).getByRole("textbox", { name: /Reason for the change/ }), "New risk assessment");
    await user.click(within(dialog).getByRole("button", { name: /Save Schedule/i }));
    await waitFor(() => expect(EquipmentPlanService.saveSchedule).toHaveBeenCalledWith(
      12, expect.objectContaining({ calibrationIntervalValue: 12, reason: "New risk assessment" }), 7
    ));
    expect(await screen.findByText("Schedule saved successfully.")).toBeTruthy();
    expect(r.state.location.search).toBe("?tab=calibration");
  });

  it("in use: earlier use is filtered on the server, says when it is cut off, and drops a late answer", async () => {
    let resolveOld!: (v: EquipmentActivityHistory) => void;
    vi.mocked(EquipmentInventoryService.getHistory)
      .mockResolvedValueOnce({ items: [activity({ activityId: 3, itemCode: "FIRST-1" })], truncated: true })
      .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
      .mockResolvedValue({ items: [activity({ activityId: 2, itemCode: "FRESH-2" })], truncated: false });
    const user = userEvent.setup();
    renderRecord("/inventory/equipment/12?tab=use");
    await ready();
    const table = await screen.findByRole("table", { name: "Earlier use" });
    expect(within(table).getByText("End not recorded")).toBeTruthy();
    expect(screen.getByText(/Only the newest 200 entries are shown/)).toBeTruthy();

    const filter = screen.getByRole("textbox", { name: "Item or code" });
    await user.type(filter, "OLD");
    await waitFor(() => expect(EquipmentInventoryService.getHistory).toHaveBeenCalledTimes(2), { timeout: 3000 });
    await user.clear(filter);
    await user.type(filter, "NEW");
    expect(await screen.findByText("FRESH-2", {}, { timeout: 3000 })).toBeTruthy();
    expect(vi.mocked(EquipmentInventoryService.getHistory).mock.calls[vi.mocked(EquipmentInventoryService.getHistory).mock.calls.length - 1][1]).toEqual(
      { itemCode: "NEW", fromDate: undefined, toDate: undefined }
    );
    await act(async () => resolveOld({ items: [activity({ activityId: 1, itemCode: "STALE-1" })], truncated: false }));
    expect(screen.queryByText("STALE-1")).toBeNull();
    expect(screen.getByText("FRESH-2")).toBeTruthy();
  });

  it("in use: a known time with no person says the person is not recorded", async () => {
    vi.mocked(EquipmentInventoryService.getHistory).mockResolvedValue({
      items: [activity({ activityId: 3, startedBy: null, endedOn: "2026-12-21T08:00:00Z", endedBy: null })],
      truncated: false
    });
    renderRecord("/inventory/equipment/12?tab=use");
    await ready();
    const table = await screen.findByRole("table", { name: "Earlier use" });
    expect(within(table).getAllByText("Person not recorded")).toHaveLength(2);
    expect(within(table).queryByText("Not recorded")).toBeNull();
  });

  it("logbook: the add button opens the signed entry form", async () => {
    const user = userEvent.setup();
    renderRecord("/inventory/equipment/12?tab=logbook");
    await ready();
    expect(await screen.findByText("No logbook entry is recorded yet.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add logbook entry" }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });

  it("history: status changes, the year record to print, and the audit trail only with its permission", async () => {
    vi.mocked(EquipmentInventoryService.getStatusHistory).mockResolvedValue([statusChange({ signatureMeaning: MEANING })]);
    renderRecord("/inventory/equipment/12?tab=history");
    await ready();
    const table = await screen.findByRole("table", { name: "Status changes" });
    expect(table.textContent).toContain("In Service → Out of Service");
    expect(table.textContent).toContain(MEANING);
    await waitFor(() => expect((screen.getByRole("button", { name: "Print year record" }) as HTMLButtonElement).disabled).toBe(false));
    expect(document.querySelector(".print-only")?.textContent).toContain("Equipment History & Maintenance Record");
    expect(screen.queryByRole("button", { name: /audit trail/ })).toBeNull();

    cleanup();
    seedPermissions([PERMISSIONS.EQUIPMENT_MANAGE, PERMISSIONS.AUDIT_VIEW]);
    const user = userEvent.setup();
    renderRecord("/inventory/equipment/12?tab=history");
    await user.click(await screen.findByRole("button", { name: "Show all recorded changes (audit trail)" }));
    await waitFor(() => expect(AuditSearchService.getForEntity).toHaveBeenCalledWith("EquipmentInventory", 12));
  });
});

describe("the More menu", () => {
  it("prints the label with the instrument's code", async () => {
    const user = userEvent.setup();
    renderRecord();
    await ready();
    await user.click(screen.getByRole("button", { name: "More" }));
    await user.click(screen.getByRole("menuitem", { name: "Print label" }));
    const dialog = await screen.findByRole("dialog", { name: "Print labels" });
    expect(await within(dialog).findByText("BAL-002")).toBeTruthy();
    expect(labelService.getStatus).toHaveBeenCalledWith([{ entityType: "EquipmentAsset", entityId: 12 }], expect.any(AbortSignal));
  });

  it("asks before leaving the page discards a half-written deviation", async () => {
    seedPermissions([PERMISSIONS.EQUIPMENT_MANAGE, PERMISSIONS.QUALITY_RAISE]);
    const user = userEvent.setup();
    const r = renderRecord();
    await ready();
    await user.click(screen.getByRole("button", { name: "More" }));
    await user.click(screen.getByRole("menuitem", { name: "Raise deviation" }));
    await user.type(await screen.findByRole("textbox", { name: /immediate action/i }), "Stopped using it");
    await act(async () => {
      await r.navigate("/elsewhere");
    });
    expect(await screen.findByRole("alertdialog", { name: /discard/i })).toBeTruthy();
    expect(screen.getByDisplayValue("Stopped using it")).toBeTruthy();
    expect(r.state.location.pathname).toBe("/inventory/equipment/12");
  });
});

async function signStatus(user: ReturnType<typeof userEvent.setup>, choice: string) {
  await user.click(screen.getByRole("button", { name: "Change status" }));
  const dialog = await screen.findByRole("dialog", { name: "Change service status" });
  await user.click(within(dialog).getByRole("radio", { name: choice }));
  await user.type(within(dialog).getByRole("textbox", { name: /Reason/ }), "Pan damaged");
  await user.click(within(dialog).getByRole("button", { name: "Continue to sign" }));
  const signature = await screen.findByRole("dialog", { name: /^Electronic signature/ });
  await waitFor(() => expect(signature.textContent).toContain(MEANING));
  await user.type(within(signature).getByLabelText(/^Password/), "Secret123!");
  await user.click(within(signature).getByRole("button", { name: "Sign and change status" }));
  return signature;
}

describe("after a conflict on a status change", () => {
  it("blocks while the instrument is read again, then returns to step 1 with the reason and without a status no longer offered", async () => {
    vi.mocked(EquipmentInventoryService.changeStatus).mockRejectedValue({
      isAxiosError: true,
      response: { status: 409, data: { message: "This record was changed by another user." } }
    });
    const user = userEvent.setup();
    renderRecord();
    await ready();
    const signature = await signStatus(user, "Retired");
    const reload = await within(signature).findByRole("button", { name: /reload/i });
    let answer!: (item: EquipmentItem) => void;
    vi.mocked(EquipmentInventoryService.getById).mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    await user.click(reload);

    const dialog = await screen.findByRole("dialog", { name: "Change service status" });
    const next = within(dialog).getByRole("button", { name: "Continue to sign" }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    expect(within(dialog).getByRole("status").textContent).toContain("Loading");
    await act(async () => answer({ ...EQUIPMENT, status: "Retired", useStatus: "Retired", version: 8 }));
    await waitFor(() => expect(within(dialog).queryByRole("radio", { name: "Retired" })).toBeNull());
    expect((within(dialog).getByRole("textbox", { name: /Reason/ }) as HTMLTextAreaElement).value).toBe("Pan damaged");
    expect(within(dialog).getAllByRole("radio").some((r) => (r as HTMLInputElement).checked)).toBe(false);
    expect(next.disabled).toBe(true);
  });

  it("goes to what is inside only after the typed entries are discarded, keeping the way back", async () => {
    vi.mocked(EquipmentInventoryService.getActivities).mockResolvedValue([activity()]);
    const user = userEvent.setup();
    const r = renderRecord("/inventory/equipment/12", { from: "/inventory/equipment?q=bal" });
    await ready();
    await screen.findByRole("tab", { name: "In use (1)" });
    await user.click(screen.getByRole("button", { name: "Change status" }));
    const dialog = await screen.findByRole("dialog", { name: "Change service status" });
    await user.type(within(dialog).getByRole("textbox", { name: /Reason/ }), "x");
    await user.click(within(dialog).getByRole("link", { name: "Show them" }));
    const ask = await screen.findByRole("alertdialog", { name: /discard/i });
    expect(r.state.location.search).toBe("");
    await user.click(within(ask).getByRole("button", { name: /discard/i }));
    await waitFor(() => expect(r.state.location.search).toBe("?tab=use"));
    expect(r.state.location.state).toEqual({ from: "/inventory/equipment?q=bal" });
    expect(r.state.historyAction).toBe("REPLACE");
  });
});

describe("windows from the More menu", () => {
  it.each(["Edit details", "Print label", "Raise deviation"])("gives focus back to More when \"%s\" closes", async (item) => {
    seedPermissions([PERMISSIONS.EQUIPMENT_MANAGE, PERMISSIONS.QUALITY_RAISE]);
    const user = userEvent.setup();
    renderRecord();
    await ready();
    const more = screen.getByRole("button", { name: "More" });
    await user.click(more);
    await user.click(screen.getByRole("menuitem", { name: item }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Past any focus handling of the window that closed.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(document.activeElement).toBe(more);
  });

  it("gives focus back to More after a save, once the instrument has been read again", async () => {
    vi.mocked(EquipmentInventoryService.update).mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderRecord();
    await ready();
    const more = screen.getByRole("button", { name: "More" });
    await user.click(more);
    await user.click(screen.getByRole("menuitem", { name: "Edit details" }));
    const dialog = await screen.findByRole("dialog");
    let answer!: (item: EquipmentItem) => void;
    vi.mocked(EquipmentInventoryService.getById).mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    await user.click(within(dialog).getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect((more as HTMLButtonElement).disabled).toBe(true));
    await act(async () => answer({ ...EQUIPMENT, version: 8 }));
    await waitFor(() => expect(document.activeElement).toBe(more));
  });

  it("says why an already printed label cannot be reprinted, before anything is filled in", async () => {
    vi.mocked(labelService.getStatus).mockResolvedValue([
      { entityType: "EquipmentAsset", entityId: 12, canPrint: true, blockedReason: null, printCount: 1, defaultCopies: 1 }
    ]);
    const user = userEvent.setup();
    renderRecord();
    await ready();
    await user.click(screen.getByRole("button", { name: "More" }));
    await user.click(screen.getByRole("menuitem", { name: "Print label" }));
    const dialog = await screen.findByRole("dialog", { name: "Reprint labels" });
    expect(await within(dialog).findByText(/permission to reprint/i)).toBeTruthy();
    expect(within(dialog).queryByRole("textbox")).toBeNull();
    expect((within(dialog).getByRole("button", { name: "Reprint" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("raises the deviation against the registered instrument", async () => {
    seedPermissions([PERMISSIONS.EQUIPMENT_MANAGE, PERMISSIONS.QUALITY_RAISE]);
    vi.mocked(qualityEntryService.raiseDeviation).mockResolvedValue({ record: { number: "DEV-1" } } as never);
    const user = userEvent.setup();
    renderRecord();
    await ready();
    await user.click(screen.getByRole("button", { name: "More" }));
    await user.click(screen.getByRole("menuitem", { name: "Raise deviation" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox", { name: /title/i }), "Drift");
    await user.type(within(dialog).getByRole("textbox", { name: /description/i }), "Reads high");
    await user.type(within(dialog).getByRole("textbox", { name: /immediate action/i }), "Stopped");
    await user.click(within(dialog).getByRole("button", { name: /^raise|submit/i }));
    await waitFor(() => expect(qualityEntryService.raiseDeviation).toHaveBeenCalledWith(expect.objectContaining({
      links: [{ targetType: "RegisteredInstrument", targetId: 12 }], sectionId: 1
    })));
  });
});

describe("documents on the calibration tab", () => {
  const certificate = {
    id: 101, equipmentInventoryId: 12, documentType: "CalibrationCertificate" as const, originalFileName: "cert.pdf",
    fileExtension: ".pdf", contentType: "application/pdf", fileSizeBytes: 10, contentSha256: "h", uploadedByUserId: 1,
    uploadedByName: "Alice", uploadedAt: "2026-09-02T09:00:00Z", status: "Current" as const, supersededByDocumentId: null,
    supersededAt: null, supersededByUserId: null, supersessionReason: null, voidedAt: null, voidedByUserId: null, voidReason: null
  };

  it("offers a retry after a failed load and names each button with the file", async () => {
    vi.mocked(EquipmentInventoryService.getDocuments).mockRejectedValueOnce(new Error("500")).mockResolvedValue([certificate]);
    const user = userEvent.setup();
    renderRecord("/inventory/equipment/12?tab=calibration");
    await ready();
    await user.click(await screen.findByRole("button", { name: /retry/i }));
    expect(await screen.findByRole("button", { name: /: cert\.pdf$/ })).toBeTruthy();
    expect(EquipmentInventoryService.getDocuments).toHaveBeenLastCalledWith(12, expect.any(AbortSignal));
  });

  it("asks before a chosen file is dropped, and starts empty after an upload", async () => {
    vi.mocked(EquipmentInventoryService.uploadDocument).mockResolvedValue(certificate);
    const user = userEvent.setup();
    renderRecord("/inventory/equipment/12?tab=calibration");
    await ready();
    const open = () => user.click(screen.getByRole("button", { name: /^upload certificate$/i }));
    const file = () => document.querySelector("#equip-doc-file-input") as HTMLInputElement;
    await open();
    let dialog = await screen.findByRole("dialog");
    await user.upload(file(), new File(["a"], "new.pdf", { type: "application/pdf" }));
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    const ask = await screen.findByRole("alertdialog", { name: /discard/i });
    await user.click(within(ask).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(within(dialog).getByText("new.pdf")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Upload" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await open();
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText("new.pdf")).toBeNull();
    expect((within(dialog).getByRole("button", { name: "Upload" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("last calibration and maintenance", () => {
  it("shows the last recorded dates, not the dates the plan starts from", async () => {
    renderRecord("/inventory/equipment/12?tab=calibration");
    await ready();
    expect(screen.getByText("05 Nov 2026")).toBeTruthy();
    expect(screen.getByText("07 Oct 2026")).toBeTruthy();
    expect(screen.queryByText("01 Sep 2026")).toBeNull();
  });
});

describe("from one instrument to another", () => {
  it("never shows the first one's record while the second is read", async () => {
    vi.mocked(EquipmentInventoryService.getActivities).mockResolvedValueOnce([activity()]).mockResolvedValue([]);
    const r = renderRecord();
    await ready();
    await screen.findByRole("tab", { name: "In use (1)" });
    // A window left open belongs to the first instrument and must not follow to the second.
    await userEvent.setup().click(screen.getByRole("button", { name: "Change status" }));
    await screen.findByRole("dialog", { name: "Change service status" });
    let answer!: (item: EquipmentItem) => void;
    vi.mocked(EquipmentInventoryService.getById).mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    await act(async () => { await r.navigate("/inventory/equipment/13"); });
    expect(screen.queryByText("BAL-002 · Balance")).toBeNull();
    expect(screen.queryByText("SN-200")).toBeNull();
    expect(screen.queryByRole("tab", { name: "In use (1)" })).toBeNull();
    await act(async () => answer({ ...EQUIPMENT, id: 13, code: "BAL-003", serialNumber: "SN-300" }));
    expect(await screen.findByRole("heading", { level: 1, name: "BAL-003 · Balance" })).toBeTruthy();
    expect(screen.queryByText("SN-200")).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Change service status" })).toBeNull();
  });
});

describe("instrument page in Arabic", () => {
  it("keeps the translated certificate and status history headings", async () => {
    const show = (tab: string) =>
      renderInArabic(
        <AuthProvider>
          <RouterProvider router={router(`/inventory/equipment/12?tab=${tab}`)} />
        </AuthProvider>,
        ["common", "inventory"]
      );
    await show("calibration");
    expect(await screen.findByText("شهادات المعايرة")).toBeTruthy();
    cleanup();
    await show("history");
    expect(await screen.findByText("لم يتم تسجيل أي تغييرات في الحالة التشغيلية لهذه المعدات.")).toBeTruthy();
  });
});
