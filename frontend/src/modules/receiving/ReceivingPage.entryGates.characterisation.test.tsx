// Matrix rows 2-4, regression strategy 08 section 3
// Row 2: EditSampleDetailsDialog.requestBaseline's "pins the signed correction and handles %s"
// covers whitespace-only reason, signature, and the quoted If-Match version. Here: Correct entry gates.
// Rows 3-4: VoidSampleConfirmationDialog.requestBaseline's "$action waits for the first write before
// reporting success" covers whitespace-only reason, signature, and absent If-Match for Void and Add Lab.
// Its "$action hands off the coded refusal to QA ($outcome)" covers ERP second-signature retry, refusal,
// and cancellation for both. Here: register and selected-sample entry gates, including the server refusal.
import { AxiosHeaders } from "axios";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { PointerEventsCheckLevel } from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { ReceivingTestingWorkspacePage } from "../receivingTesting/ReceivingTestingWorkspacePage";
import { clearSampleDocCountCache } from "./components/SampleRegisterTable";
import { ReceivingPage } from "./ReceivingPage";
import type { SampleRecord } from "./types/receivingTypes";

const originalAdapter = apiClient.defaults.adapter;
const lab = { sectionId: 2, code: "FP", name: "Physicochemical Laboratory", area: "rmpm" } as const;
const voidTitle = /Void Sample Confirmation/;
const editTitle = "Edit Sample Details";
const editDialogTitle = /Edit Sample Details/;
const lockedEdit = "Locked: the sample has been submitted for review";
const addTitle = "Add Laboratory";
const refusal = "This test belongs to a laboratory section you are not assigned to.";
const regulatedDialogs = /Edit Sample Details|Void Sample Confirmation|Add Laboratory|Electronic [Ss]ignature/;
const disposals: Array<() => void> = [];

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
  clearSampleDocCountCache();
});

afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose());
  cleanup();
  clearSampleDocCountCache();
  vi.useRealTimers();
  apiClient.defaults.adapter = originalAdapter;
  localStorage.clear();
  sessionStorage.clear();
});

function mount({
  id,
  permissions = ["Samples.Correct", "Samples.Receive"],
  surface = "receiving",
  status = "Received",
  canEditDetails = true,
  availability = [{ action: "sample.void", allowed: true }],
  deferAvailability = false
}: {
  id: number;
  permissions?: string[];
  surface?: "receiving" | "workspace" | "selected";
  status?: string;
  canEditDetails?: boolean;
  availability?: object | null;
  deferAvailability?: boolean;
}) {
  const sample: SampleRecord = {
    sampleId: id, version: 47, itemId: 18, referenceNumber: `RM-${id}`,
    displayName: "Receiving gate specimen", category: "RawMaterial", batchNumber: "B1",
    departmentId: null, machineId: null, waterDepartmentId: null, productionStage: null,
    causeOfTesting: "Routine", controlNumber: "C1", status, canEditDetails,
    preparationStatus: "Pending", receivedAt: "2026-11-01T09:00:00Z",
    sampledBy: "Sampler", assignedTests: []
  };
  const availabilityReads: unknown[] = [];
  const approvalReads: unknown[] = [];
  const registerReads: unknown[] = [];
  const recentWrites: unknown[] = [];
  const writes: unknown[] = [];
  const unexpectedReads: string[] = [];
  const barriers: Array<() => void> = [];
  let finishAvailability = () => {};
  const availabilityBarrier = new Promise<void>(resolve => { finishAvailability = resolve; });
  const fixtures: Record<string, object> = {
    "/table-views": [],
    "/client-settings": { features: [], benchDraftRetentionHours: 24 },
    "/testorders/counts": { needsPreparation: 0, readyToRead: 0, awaitingReview: 0, overdue: 0, mine: 0, unassigned: 0 },
    "/samples/receipt-labs": [{ sectionId: 23, sectionName: "Chemistry", testCount: 2 }],
    "/masterdata/causes-of-testing": [],
    "/masterdata/samplers": [],
    "/items": [{ id: 18, name: "Receiving gate specimen", category: "RawMaterial" }],
    "/items/18/stm": {},
    "/items/18/documents": [],
    "/items/18/grades": [],
    "/org/sections": []
  };

  signInForTest(521);
  localStorage.setItem("microlims_username", "receiving.gates");
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
  apiClient.defaults.adapter = async config => {
    const method = config.method;
    const url = config.url ?? "";
    const authorization = config.headers.get("Authorization");
    const reply = (data: unknown) => ({
      config, data: { data }, status: 200, statusText: "OK", headers: new AxiosHeaders()
    });
    if (method === "post" && url === "/me/recent") {
      recentWrites.push({ method, url, authorization, body: JSON.parse(config.data) as unknown });
      return reply(null);
    }
    if (method !== "get") {
      writes.push({ method, url, authorization });
      // An accidental write must never complete while the assertions inspect the screen.
      await new Promise<void>(resolve => { barriers.push(resolve); });
      return reply(null);
    }
    if (url.startsWith("/actions/")) {
      availabilityReads.push({ method, url, params: config.params as unknown, authorization });
      if (deferAvailability) await availabilityBarrier;
      return reply(availability);
    }
    // Void and Add Laboratory ask which signature the change needs; nothing else is allowed under this path.
    if (url === `/samples/${id}/change-approval`) {
      approvalReads.push({ method, url, params: config.params as unknown, authorization });
      return reply({ qaRequired: false, meaning: "SampleVoided", meaningText: "Server meaning." });
    }
    if (url === "/testorders/page") {
      registerReads.push(config.params as unknown);
      return reply({
        items: [sample], totalCount: 1, matchingCount: 1, page: 1, pageSize: 25, totalPages: 1,
        statusCounts: { all: 1, received: 1, inTesting: 0, underReview: 0, underApproval: 0, approved: 0 }
      });
    }
    if (url === `/testorders/${id}`) return reply(sample);
    if (Object.prototype.hasOwnProperty.call(fixtures, url)) return reply(fixtures[url]);
    unexpectedReads.push(url);
    throw new Error(`Unexpected GET ${url}`);
  };
  const view = render(
    <PinnedLightTheme>
      <MemoryRouter initialEntries={[surface === "selected" ? `/?sampleId=${id}` : "/"]}>
        <AuthProvider>
          {surface === "receiving" ? <ReceivingPage /> : <ReceivingTestingWorkspacePage lab={lab} />}
        </AuthProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );
  const user = userEvent.setup();
  async function openRegisterMenu() {
    await user.click(await screen.findByRole("button", { name: `Sample actions for RM-${id}` }));
    await screen.findByRole("menu");
  }
  async function openSelectedMenu() {
    await user.click(await screen.findByRole("button", { name: "More sample actions" }));
    await screen.findByRole("menu");
  }
  // `approvals`: the change kinds the opened windows are expected to have asked about, in order.
  function expectNoWriteOrUnexpectedRead(approvals: Array<"Void" | "Reopen"> = []) {
    expect(approvalReads).toStrictEqual(approvals.map(kind => ({
      method: "get", url: `/samples/${id}/change-approval`, params: { kind }, authorization: "Bearer h.e30=.s"
    })));
    expect(writes).toStrictEqual([]);
    expect(recentWrites).toStrictEqual(surface === "selected" ? [{
      method: "post", url: "/me/recent", authorization: "Bearer h.e30=.s",
      body: { recordType: "sample", recordId: id }
    }] : []);
    expect(unexpectedReads).toStrictEqual([]);
  }
  // Unmount and release paused adapter work even when a mutation makes an assertion fail.
  disposals.push(() => {
    view.unmount();
    finishAvailability();
    barriers.forEach(release => release());
  });
  return { user, openRegisterMenu, openSelectedMenu, availabilityReads, registerReads,
    finishAvailability, expectNoWriteOrUnexpectedRead };
}

async function tryDisabledClick(control: HTMLElement) {
  // MUI sets pointer-events:none on disabled controls. Probe the disabled
  // handler as well, so an accidentally live callback cannot open the form.
  await userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never }).click(control);
}

function currentMenu() {
  return within(screen.getByRole("menu"));
}

function expectVisible(element: HTMLElement) {
  expect(element.isConnected).toBe(true);
  expect(element.closest('[hidden], [aria-hidden="true"]')).toBeNull();
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    expect(getComputedStyle(node).display).not.toBe("none");
  }
  expect(getComputedStyle(element).visibility).toBe("visible");
}

function availabilityGet(url: string) {
  return { method: "get", url, params: undefined, authorization: "Bearer h.e30=.s" };
}

it.each([
  { surface: "receiving", id: 9101 },
  { surface: "workspace", id: 9102 }
] as const)("$surface register opens Correct only on activation for an editable sample", async ({ surface, id }) => {
  const driver = mount({ surface, id });
  const edit = await screen.findByRole("button", { name: editTitle });
  expect(edit).toHaveProperty("disabled", false);
  expect(driver.availabilityReads).toStrictEqual([]);
  expect(screen.queryByRole("dialog")).toBeNull();
  await driver.user.click(edit);
  const dialog = within(await screen.findByRole("dialog", { name: editDialogTitle }));
  await dialog.findByRole("textbox", { name: "Reason for Correction" });
  expect(dialog.getByRole("button", { name: "Sign & Save" })).toHaveProperty("disabled", true);
  expect(driver.availabilityReads).toStrictEqual([]);
  driver.expectNoWriteOrUnexpectedRead();
});

it.each([
  { surface: "receiving", id: 9103 },
  { surface: "workspace", id: 9104 }
] as const)("$surface register disables Correct when canEditDetails is false", async ({ surface, id }) => {
  const driver = mount({ surface, id, status: "Received", canEditDetails: false });
  const edit = await screen.findByRole("button", { name: lockedEdit });
  expect(edit).toHaveProperty("disabled", true);
  await tryDisabledClick(edit);
  expect(screen.queryByRole("dialog", { name: regulatedDialogs })).toBeNull();
  expect(driver.availabilityReads).toStrictEqual([]);
  driver.expectNoWriteOrUnexpectedRead();
});

it("receiving register hides Correct and Void without Samples.Correct and Add Laboratory with own-lab receipt only", async () => {
  const driver = mount({ id: 9105, permissions: ["Samples.ReceiveOwnLab"] });
  await screen.findByRole("button", { name: "Sample actions for RM-9105" });
  expect(screen.queryByRole("button", { name: /Edit Sample Details|Locked:/ })).toBeNull();
  await driver.openRegisterMenu();
  expect(currentMenu().queryByRole("menuitem", { name: /Void Sample|Add Laboratory/ })).toBeNull();
  expect(screen.queryByRole("dialog", { name: regulatedDialogs })).toBeNull();
  driver.expectNoWriteOrUnexpectedRead();
});

it.each([
  { status: "Rejected", id: 9106 },
  { status: "Voided", id: 9107 },
  { status: "Cancelled", id: 9108 }
])("receiving register hides Add Laboratory on $status despite Samples.Receive", async ({ status, id }) => {
  const driver = mount({ id, status, permissions: ["Samples.Receive"] });
  await driver.openRegisterMenu();
  expect(currentMenu().queryByRole("menuitem", { name: addTitle })).toBeNull();
  expect(screen.queryByRole("dialog", { name: regulatedDialogs })).toBeNull();
  driver.expectNoWriteOrUnexpectedRead();
});

it("receiving register opens Add Laboratory with Samples.Receive on an Approved sample", async () => {
  const driver = mount({ id: 9109, permissions: ["Samples.Receive"], status: "Approved" });
  await driver.openRegisterMenu();
  await driver.user.click(currentMenu().getByRole("menuitem", { name: addTitle }));
  const dialog = within(await screen.findByRole("dialog", { name: /Add Laboratory/ }));
  await dialog.findByRole("combobox", { name: "Laboratory" });
  expect(dialog.getByRole("button", { name: "Sign & Add" })).toHaveProperty("disabled", true);
  driver.expectNoWriteOrUnexpectedRead(["Reopen"]);
});

it.each([
  { surface: "receiving", case: "scope", id: 9110, url: "/actions/sample/9110", status: "Received", reason: refusal },
  { surface: "workspace", case: "scope", id: 9111, url: "/actions/sample/9111", status: "Received", reason: refusal },
  { surface: "receiving", case: "already Voided", id: 9121, url: "/actions/sample/9121", status: "Voided", reason: "Sample is already voided." }
] as const)("GMP DEFECT (pinned): $surface register skips the focusable, server-refused Void in arrow navigation ($case)", async ({ surface, id, url, status, reason }) => {
  const driver = mount({
    surface, id, status, deferAvailability: true,
    availability: [{ action: "sample.void", allowed: false, reason }]
  });
  await screen.findByRole("button", { name: `Sample actions for RM-${id}` });
  expect(driver.availabilityReads).toStrictEqual([]);
  await driver.openRegisterMenu();
  expect(driver.availabilityReads).toStrictEqual([availabilityGet(url)]);
  vi.useFakeTimers();
  await act(async () => { driver.finishAvailability(); });
  const voidItem = () => currentMenu().getByRole("menuitem", { name: /^Void Sample/, description: reason });
  expect(voidItem().getAttribute("aria-disabled")).toBe("true");
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  vi.useRealTimers();
  expectVisible(currentMenu().getByText(reason));
  const menuItemCount = currentMenu().getAllByRole("menuitem").length;
  await driver.user.keyboard("{Home}");
  const focused: Array<Element | null> = [document.activeElement];
  for (let i = 0; i < menuItemCount; i++) {
    await driver.user.keyboard("{ArrowDown}");
    focused.push(document.activeElement);
  }
  const menuItems = currentMenu().getAllByRole("menuitem");
  expect(focused.every(el => el instanceof HTMLElement && menuItems.includes(el))).toBe(true);
  expect(new Set(focused).size).toBe(menuItems.length - 1);
  expect(focused).not.toContain(voidItem());
  act(() => { voidItem().focus(); });
  expect(voidItem()).toBe(document.activeElement);
  await driver.user.keyboard("{Enter}");
  expect(voidItem().getAttribute("aria-disabled")).toBe("true");
  await driver.user.click(voidItem());
  expect(voidItem().getAttribute("aria-disabled")).toBe("true");
  expectVisible(currentMenu().getByText(reason));
  expect(screen.queryByRole("dialog", { name: regulatedDialogs })).toBeNull();
  expect(driver.availabilityReads).toStrictEqual([availabilityGet(url)]);
  driver.expectNoWriteOrUnexpectedRead();
});

it("receiving register opens Void when availability allows an Approved sample", async () => {
  const driver = mount({ id: 9112, status: "Approved", permissions: ["Samples.Correct"], deferAvailability: true });
  await driver.openRegisterMenu();
  await waitFor(() => expect(driver.availabilityReads).toStrictEqual([availabilityGet("/actions/sample/9112")]));
  await act(async () => { driver.finishAvailability(); });
  expect(currentMenu().queryByRole("menuitem", { name: addTitle })).toBeNull();
  const item = currentMenu().getByRole("menuitem", { name: "Void Sample" });
  expect(item.getAttribute("aria-disabled")).toBeNull();
  await driver.user.click(item);
  await screen.findByRole("dialog", { name: voidTitle });
  driver.expectNoWriteOrUnexpectedRead(["Void"]);
});

it.each([
  { scenario: "pending", id: 9113, url: "/actions/sample/9113", availability: [] },
  { scenario: "omitted", id: 9114, url: "/actions/sample/9114", availability: [] },
  { scenario: "unavailable", id: 9115, url: "/actions/sample/9115", availability: null }
])("GMP QUESTION: receiving register permits Void when availability is $scenario", async entry => {
  const driver = mount({ ...entry, deferAvailability: true });
  await driver.openRegisterMenu();
  await waitFor(() => expect(driver.availabilityReads).toStrictEqual([availabilityGet(entry.url)]));
  if (entry.scenario !== "pending") await act(async () => { driver.finishAvailability(); });
  if (entry.scenario === "unavailable") {
    expectVisible(await currentMenu().findByText("Reasons are unavailable right now"));
  }
  expect(currentMenu().getByRole("menuitem", { name: "Void Sample" }).getAttribute("aria-disabled")).toBeNull();
  await driver.user.click(currentMenu().getByRole("menuitem", { name: "Void Sample" }));
  await screen.findByRole("dialog", { name: voidTitle });
  driver.expectNoWriteOrUnexpectedRead(["Void"]);
});

it("GMP RISK: workspace register offers Void without Samples.Correct when availability is unknown", async () => {
  const driver = mount({
    surface: "workspace", id: 9116, permissions: ["Samples.Receive"], availability: [], deferAvailability: true
  });
  await screen.findByRole("button", { name: "Sample actions for RM-9116" });
  expect(screen.queryByRole("button", { name: /Edit Sample Details|Locked:/ })).toBeNull();
  await driver.openRegisterMenu();
  expect(currentMenu().queryByRole("menuitem", { name: addTitle })).toBeNull();
  await waitFor(() => expect(driver.availabilityReads).toStrictEqual([availabilityGet("/actions/sample/9116")]));
  await act(async () => { driver.finishAvailability(); });
  expect(driver.registerReads).toStrictEqual([expect.objectContaining({ labSectionId: 2, area: "rmpm" })]);
  const voidItem = currentMenu().getByRole("menuitem", { name: "Void Sample" });
  expect(voidItem.getAttribute("aria-disabled")).toBeNull();
  await driver.user.click(voidItem);
  await screen.findByRole("dialog", { name: voidTitle });
  driver.expectNoWriteOrUnexpectedRead(["Void"]);
});

it("selected sample opens Correct with permission and canEditDetails", async () => {
  const driver = mount({ surface: "selected", id: 9117 });
  await driver.openSelectedMenu();
  await driver.user.click(currentMenu().getByRole("menuitem", { name: "Edit Details" }));
  await screen.findByRole("dialog", { name: editDialogTitle });
  expect(driver.availabilityReads).toStrictEqual([]);
  driver.expectNoWriteOrUnexpectedRead();
});

it("selected sample disables Correct and hides Void when the record is Voided", async () => {
  const driver = mount({ surface: "selected", id: 9118, status: "Voided", canEditDetails: false });
  await driver.openSelectedMenu();
  expect(currentMenu().getByRole("menuitem", { name: "Edit Details Locked under review" }).getAttribute("aria-disabled")).toBe("true");
  expectVisible(currentMenu().getByText("Locked under review"));
  expect(currentMenu().queryByRole("menuitem", { name: /Void Sample|Add Laboratory/ })).toBeNull();
  await tryDisabledClick(currentMenu().getByRole("menuitem", { name: "Edit Details Locked under review" }));
  expect(currentMenu().getByRole("menuitem", { name: "Edit Details Locked under review" }).getAttribute("aria-disabled")).toBe("true");
  expectVisible(currentMenu().getByText("Locked under review"));
  expect(screen.queryByRole("dialog", { name: regulatedDialogs })).toBeNull();
  expect(driver.availabilityReads).toStrictEqual([]);
  driver.expectNoWriteOrUnexpectedRead();
});

it("GMP RISK (pinned): selected sample disables Correct when canEditDetails is false on a Received sample while Void still opens the dialog without an availability check", async () => {
  const driver = mount({ surface: "selected", id: 9122, status: "Received", canEditDetails: false });
  await driver.openSelectedMenu();
  expect(currentMenu().getByRole("menuitem", { name: "Edit Details Locked under review" }).getAttribute("aria-disabled")).toBe("true");
  expectVisible(currentMenu().getByText("Locked under review"));
  expect(currentMenu().queryByRole("menuitem", { name: addTitle })).toBeNull();
  expect(currentMenu().getByRole("menuitem", { name: "Void Sample..." }).getAttribute("aria-disabled")).toBeNull();
  await tryDisabledClick(currentMenu().getByRole("menuitem", { name: "Edit Details Locked under review" }));
  expect(screen.queryByRole("dialog", { name: regulatedDialogs })).toBeNull();
  expect(currentMenu().getByRole("menuitem", { name: "Edit Details Locked under review" }).getAttribute("aria-disabled")).toBe("true");
  await driver.user.click(currentMenu().getByRole("menuitem", { name: "Void Sample..." }));
  await screen.findByRole("dialog", { name: voidTitle });
  expect(driver.availabilityReads).toStrictEqual([]);
  driver.expectNoWriteOrUnexpectedRead(["Void"]);
});

it("selected sample hides Correct and Void without Samples.Correct", async () => {
  const driver = mount({ surface: "selected", id: 9119, permissions: ["Samples.Receive"] });
  await driver.openSelectedMenu();
  expect(currentMenu().queryByRole("menuitem", { name: /Edit Details|Void Sample|Add Laboratory/ })).toBeNull();
  expect(screen.queryByRole("dialog", { name: regulatedDialogs })).toBeNull();
  expect(driver.availabilityReads).toStrictEqual([]);
  driver.expectNoWriteOrUnexpectedRead();
});

it("GMP RISK: selected sample opens Void without consulting availability for a Rejected sample", async () => {
  const driver = mount({
    surface: "selected", id: 9120, status: "Rejected",
    availability: [{ action: "sample.void", allowed: false, reason: refusal }]
  });
  await driver.openSelectedMenu();
  expect(driver.availabilityReads).toStrictEqual([]);
  await driver.user.click(currentMenu().getByRole("menuitem", { name: "Void Sample..." }));
  await screen.findByRole("dialog", { name: voidTitle });
  expect(driver.availabilityReads).toStrictEqual([]);
  driver.expectNoWriteOrUnexpectedRead(["Void"]);
});
