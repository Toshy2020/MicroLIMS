import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { stabilityService } from "../../services/stabilityService";
import type { Inventory, ProtocolDetail, Pull } from "../../services/stabilityService";
import { ConditionsPage } from "./ConditionsPage";
import { ProtocolPage } from "./ProtocolPage";
import { ReportPage } from "./ReportPage";
import { chamber, detail, pull, renderStability, storage } from "./testFixtures";

const address = "/stability/studies/42?tab=pulls&batch=4&condition=3";
const all = ["Stability.View", "Stability.Manage", "Stability.Approve", "Stability.Pull"];
const study: ProtocolDetail = {
  ...detail,
  protocol: { ...detail.protocol, status: "Approved" },
  batches: [9, 4].map(id => ({ id, batchNumber: `LOT-0${id}`, mfgDate: null, expDate: null, batchSize: null, packagingDescription: null })),
  conditions: [{ id: 2, storageConditionId: 8, conditionLabel: "40 C / 75% RH", pack: "Bottle", orientation: null, unitsPerPullSpare: 1 }, { id: 3, storageConditionId: 8, conditionLabel: storage.name, pack: "Blister", orientation: null, unitsPerPullSpare: 1 }],
  timePoints: [99, 0, 3, 6].map((months, i) => ({ id: i, studyConditionId: months === 99 ? 2 : 3, months, windowDaysBefore: 1, windowDaysAfter: 1,
    unitsRequired: 2, isRemoved: false })),
  chambers: [{ ...chamber, calibrationCurrent: false }]
};
const pulls: Pull[] = [
  { ...pull, id: 11, timePointId: 1 },
  { ...pull, id: 12, timePointId: 2, canPullNow: false, pullBlockedReason: "Stability.PullNotOpen" },
  { ...pull, id: 13, timePointId: 3, status: "Pulled", canPullNow: false, sampleId: 31, sampleVoided: true, sampleReference: "FP1",
    canReplaceVoided: true, replaceNeedsLateReason: true, canCloseMissed: true }
];
const placed: Inventory = {
  placementId: 8, version: 2, batchId: 4, studyConditionId: 3, placementDate: "2036-06-09", unitsPlaced: 10, unitsPulled: 0, unitsMoved: 0,
  unitsLeft: 10, unitsNeeded: 2, shortfall: 0, signatures: [], pulls,
  chambers: [{ equipmentId: 24, unitsPlaced: 10, unitsPulled: 0, unitsMovedIn: 0, unitsMovedOut: 0, unitsLeft: 10 }]
};

beforeEach(() => {
  vi.spyOn(stabilityService, "detail").mockResolvedValue(study);
  vi.spyOn(stabilityService, "inventory").mockResolvedValue([{ ...placed, placementId: 1, batchId: 9, studyConditionId: 2, pulls: [] }, placed]);
  vi.spyOn(stabilityService, "conditions").mockResolvedValue([storage]);
  vi.spyOn(stabilityService, "results").mockResolvedValue([]);
});
afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

type User = ReturnType<typeof userEvent.setup>;

// Escape asks; Cancel keeps the text; confirming closes the window.
async function expectQuestion(user: User, field: () => HTMLElement, value: string) {
  await user.keyboard("{Escape}");
  const question = within(await screen.findByRole("alertdialog"));
  await user.click(question.getByRole("button", { name: "Cancel" }));
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(field()).toHaveProperty("value", value);
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: /discard/iu }));
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}

it.each([
  ["Record excursion", "Description"],
  ["Move units", "Reason"],
  ["Discontinue", "Reason"],
  ["Record placement", "Units placed"],
  ["Link release sample at time zero", "Sample ID"],
  ["Record pull", "Units taken"],
  ["Replace voided sample", "Units taken"],
  ["No replacement possible: close as missed", "Reason no replacement is possible"]
])("%s: asks before typed text is thrown away", async (button, label) => {
  const user = userEvent.setup();
  renderStability(<ProtocolPage />, all, 12, address);
  await user.click((await screen.findAllByRole("button", { name: button }))[0]);
  await screen.findByRole("dialog");
  const field = () => within(screen.getByRole("dialog")).getByLabelText(label, { exact: false });
  await user.type(field(), "5");
  await expectQuestion(user, field, "5");
});

it("asks before a changed storage condition or a new amendment is thrown away", async () => {
  const user = userEvent.setup();
  const page = renderStability(<ConditionsPage />, all);
  await user.click(await screen.findByRole("button", { name: "New storage condition" }));
  const code = () => within(screen.getByRole("dialog")).getByLabelText("Code", { exact: false });
  await user.type(code(), "30/75");
  await expectQuestion(user, code, "30/75");
  page.unmount();

  renderStability(<ProtocolPage />, all, 12, "/stability/studies/42?tab=records");
  await user.click(await screen.findByRole("button", { name: "New amendment" }));
  const reason = () => within(screen.getByRole("dialog")).getByLabelText("Reason", { exact: false });
  await user.type(reason(), "Add month 12");
  await expectQuestion(user, reason, "Add month 12");
});

it("closes an untouched window without a question", async () => {
  const user = userEvent.setup();
  renderStability(<ProtocolPage />, all, 12, address);
  await user.click(await screen.findByRole("button", { name: "Record excursion" }));
  await screen.findByRole("dialog");
  await user.keyboard("{Escape}");
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it("names batch, condition, pack, time point and window in the pull window and again where it is signed", async () => {
  const user = userEvent.setup();
  renderStability(<ProtocolPage />, all, 12, address);
  await user.click(await screen.findByRole("button", { name: "Record pull" }));
  const dialog = within(await screen.findByRole("dialog"));
  for (const fact of ["LOT-04", "25 C / 60% RH / Blister", "0 M", "09 Sept 2036", "08 Sept 2036 to 10 Sept 2036"]) {
    expect(dialog.getByText(fact)).toBeTruthy();
  }
  await user.selectOptions(dialog.getByRole("combobox", { name: "Chamber" }), "24");
  await user.type(dialog.getByRole("spinbutton", { name: "Units taken" }), "2");
  await user.click(dialog.getByRole("button", { name: "Record pull" }));
  const signing = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  for (const fact of ["LOT-04", "25 C / 60% RH / Blister", "0 M", "09 Sept 2036", "08 Sept 2036 to 10 Sept 2036"]) {
    expect(signing.getByText(fact)).toBeTruthy();
  }
});

it("shows a pull that cannot be recorded read only, with the server's reason", async () => {
  const user = userEvent.setup();
  renderStability(<ProtocolPage />, all, 12, address);
  await user.click((await screen.findAllByRole("button", { name: "View pull window" }))[0]);
  const dialog = within(await screen.findByRole("dialog", { name: "Pull window · STB-2036-042" }));
  expect(dialog.getByText("LOT-04")).toBeTruthy();
  expect(dialog.getByText("3 M")).toBeTruthy();
  expect(dialog.getByText("The pull is unavailable until the window opens.")).toBeTruthy();
  expect(dialog.queryByRole("combobox")).toBeNull();
  expect(dialog.queryByRole("spinbutton")).toBeNull();
  expect(dialog.queryByRole("button", { name: "Record pull" })).toBeNull();
  await user.keyboard("{Escape}");
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("says what to enter as the extreme measurement", async () => {
  const user = userEvent.setup();
  renderStability(<ProtocolPage />, all, 12, address);
  await user.click(await screen.findByRole("button", { name: "Record excursion" }));
  const field = within(await screen.findByRole("dialog")).getByRole("spinbutton", { name: "Extreme measurement" });
  expect(document.getElementById(field.getAttribute("aria-describedby") ?? "")?.textContent).toMatch(/highest or lowest value/u);
});

it.each([
  ["Replace voided sample", "6 M"], ["No replacement possible: close as missed", "6 M"], ["Link release sample at time zero", "0 M"], ["Move units", null]
])("%s: names the units it is about", async (button, timePoint) => {
  const user = userEvent.setup();
  renderStability(<ProtocolPage />, all, 12, address);
  await user.click(await screen.findByRole("button", { name: button }));
  const dialog = within(await screen.findByRole("dialog"));
  for (const fact of ["LOT-04", "25 C / 60% RH / Blister", ...(timePoint ? [timePoint] : [])]) expect(dialog.getByText(fact)).toBeTruthy();
  if (!timePoint) return;
  if (button.startsWith("Replace")) await user.selectOptions(dialog.getByRole("combobox", { name: "Chamber" }), "24");
  if (!button.startsWith("No")) await user.type(dialog.getByRole("spinbutton"), "5");
  for (const reason of dialog.queryAllByRole("textbox")) await user.type(reason, "Why");
  await user.click(dialog.getByRole("button", { name: "Continue" }));
  const signing = within(await screen.findByRole("dialog", { name: /Electronic signature/i }));
  expect(signing.getByText("LOT-04")).toBeTruthy();
  expect(signing.getByText("25 C / 60% RH / Blister")).toBeTruthy();
  expect(signing.getByText(timePoint)).toBeTruthy();
  // Leaving the signature keeps the entries, and they are still protected.
  await user.click(signing.getByRole("button", { name: "Cancel" }));
  await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: /Electronic signature/i })).toBeNull());
  await user.keyboard("{Escape}");
  expect(await screen.findByRole("alertdialog")).toBeTruthy();
});

it("asks in the chamber, return and upload windows, and not in untouched ones that start with values", async () => {
  const user = userEvent.setup();
  const closed = async () => {
    await user.keyboard("{Escape}");
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("alertdialog")).toBeNull();
  };
  const asked = async () => {
    await user.keyboard("{Escape}");
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  };
  const authored = { ...study, protocol: { ...study.protocol, status: "Authored" as const, authoredByUserId: 7 } };
  let page = renderStability(<ProtocolPage />, all, 12, address);
  await user.click(await screen.findByRole("button", { name: "Discontinue" }));
  await screen.findByRole("dialog");
  await closed();
  await user.click(screen.getByRole("button", { name: "Assign chamber" }));
  await user.selectOptions(within(await screen.findByRole("dialog")).getByRole("combobox", { name: "Chamber" }), "24");
  await asked();
  page.unmount();

  vi.mocked(stabilityService.detail).mockResolvedValue(authored);
  page = renderStability(<ProtocolPage />, all, 12, address);
  await user.click(await screen.findByRole("button", { name: "Return for changes" }));
  await user.type(within(await screen.findByRole("dialog")).getByRole("textbox"), "Fix the window");
  await asked();
  page.unmount();

  vi.spyOn(stabilityService, "report").mockResolvedValue({ id: 3, version: 2, conclusion: null, conclusionByUserId: null, issuedAtUtc: null,
    signatures: [], snapshot: { protocol: study, inventory: [], results: [], trends: {}, deviations: [], investigations: [], attachments: [] }
  });
  renderStability(<ReportPage />, all);
  await user.click(await screen.findByRole("button", { name: "Attach file" }));
  await user.upload(within(await screen.findByRole("dialog")).getByLabelText("File", { exact: false }), new File(["x"], "a.pdf", { type: "application/pdf" }));
  await asked();
  // The discarded file is gone: the next window starts empty and cannot send it.
  await user.click(screen.getByRole("button", { name: "Attach file" }));
  expect(within(await screen.findByRole("dialog")).getByRole("button", { name: "Attach file" })).toHaveProperty("disabled", true);
});
