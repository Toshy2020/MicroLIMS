import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { PERMISSIONS } from "../../routes/routes";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import type { SignatureMeaningCatalogue } from "../../services/signatureMeaningService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { AddEventDialog } from "./components/AddEventDialog";
import { DeviationsPanel } from "./components/DeviationsPanel";
import { EquipmentPlanPanel } from "./components/EquipmentPlanPanel";
import { EventDialog } from "./components/EventDialog";
import { ManualEntryDialog } from "./components/ManualEntryDialog";
import { OccurrenceDialog } from "./components/OccurrenceDialog";
import { PlanRevisionsPanel } from "./components/PlanRevisionsPanel";
import { SettingsPanel } from "./components/SettingsPanel";
import { YearGrid } from "./components/YearGrid";
import { MonitoringPlanPage } from "./MonitoringPlanPage";
import type {
  CalendarEventResponse,
  DeviationList,
  DueResult,
  EquipmentMonthSummary,
  EquipmentCalendarResponse,
  EquipmentPlanPreview,
  EquipmentPlanRevision,
  LabCalendarDate,
  MonitoringSettings,
  OccurrenceDetail,
  PlanPreview,
  PlanRevision,
  YearSummary
} from "./types";

const originalAdapter = apiClient.defaults.adapter;

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
  apiClient.defaults.adapter = originalAdapter;
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

interface CapturedRequest {
  method: string | undefined;
  url: string | undefined;
  headers: Record<string, unknown>;
  body: unknown;
}

const standardHeaders = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

function useRefusalClock(nowIso?: string) {
  vi.useFakeTimers();
  if (nowIso) vi.setSystemTime(new Date(nowIso));
  // Testing Library detects fake timers through Jest's timer API.
  vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
}

async function advanceSixtySeconds() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
}

function refusal(code: string, message: string) {
  return {
    success: false,
    data: null,
    errors: null,
    message,
    errorDetails: [{ code, message }]
  };
}

function makeUser() {
  return vi.isFakeTimers()
    ? userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    : userEvent.setup();
}

interface MonitoringFixtures {
  meanings?: Partial<SignatureMeaningCatalogue>;
  deferMeanings?: boolean;
  planRevisions?: PlanRevision[];
  planPreview?: PlanPreview;
  equipmentRevisions?: EquipmentPlanRevision[];
  equipmentPreview?: EquipmentPlanPreview;
  occurrenceDetail?: OccurrenceDetail;
  calendarOccurrences?: OccurrenceDetail["summary"][];
  onGetOccurrence?: (call: number) => OccurrenceDetail;
  deviations?: DeviationList;
  settings?: MonitoringSettings;
  calendarDates?: LabCalendarDate[];
  machines?: { id: number; name: string }[];
  waterPoints?: { id: number; code: string; location: string; assignedTestCodes: string[] }[];
  sections?: { sectionId: number; sectionCode: string; sectionName: string }[];
  testDefinitions?: unknown[];
  equipment?: unknown[];
  yearSummary?: YearSummary;
  dueResult?: DueResult;
  onGetDue?: (call: number) => DueResult;
  equipmentYear?: EquipmentMonthSummary[];
  equipmentCalendar?: EquipmentCalendarResponse;
  calendarEvents?: CalendarEventResponse[];
}

function setupAdapter(fixtures: MonitoringFixtures = {}) {
  const requests: CapturedRequest[] = [];
  const writes: ((status: number, data?: object) => void)[] = [];
  const deferredMeanings: ((meanings: Partial<SignatureMeaningCatalogue>) => void)[] = [];
  let occCalls = 0;
  let dueCalls = 0;

  apiClient.defaults.adapter = (config) => {
    const reply = (status: number, data: object): AxiosResponse => ({
      config,
      data,
      status,
      statusText: String(status),
      headers: new AxiosHeaders()
    });

    if (config.method === "get") {
      const url = config.url ?? "";
      if (url === "/signature-meanings") {
        if (fixtures.deferMeanings) {
          return new Promise((resolve) => {
            deferredMeanings.push((meanings) => resolve(reply(200, { data: meanings })));
          });
        }
        return Promise.resolve(reply(200, { data: fixtures.meanings ?? {} }));
      }
      if (url === "/monitoring-plan/revisions") {
        return Promise.resolve(reply(200, { data: fixtures.planRevisions ?? [] }));
      }
      if (/^\/monitoring-plan\/revisions\/\d+\/preview$/.test(url)) {
        return Promise.resolve(reply(200, { data: fixtures.planPreview }));
      }
      if (url === "/equipment-plan/revisions") {
        return Promise.resolve(reply(200, { data: fixtures.equipmentRevisions ?? [] }));
      }
      if (/^\/equipment-plan\/revisions\/\d+\/preview$/.test(url)) {
        return Promise.resolve(reply(200, { data: fixtures.equipmentPreview }));
      }
      if (url === "/monitoring-occurrences/calendar") {
        return Promise.resolve(reply(200, { data: fixtures.calendarOccurrences ?? [] }));
      }
      if (url === "/monitoring-occurrences/calendar/year") {
        return Promise.resolve(reply(200, { data: fixtures.yearSummary ?? { year: 2026, months: [] } }));
      }
      if (url === "/monitoring-occurrences/due") {
        const idx = dueCalls++;
        const data = fixtures.onGetDue ? fixtures.onGetDue(idx) : fixtures.dueResult;
        return Promise.resolve(reply(200, { data }));
      }
      if (/^\/monitoring-occurrences\/\d+$/.test(url)) {
        const idx = occCalls++;
        const data = fixtures.onGetOccurrence ? fixtures.onGetOccurrence(idx) : fixtures.occurrenceDetail;
        return Promise.resolve(reply(200, { data }));
      }
      if (url === "/equipment-plan/year") {
        return Promise.resolve(reply(200, { data: fixtures.equipmentYear ?? [] }));
      }
      if (url === "/equipment-plan/calendar") {
        return Promise.resolve(reply(200, { data: fixtures.equipmentCalendar ?? { tasks: [], events: [] } }));
      }
      if (url === "/calendar-events") {
        return Promise.resolve(reply(200, { data: fixtures.calendarEvents ?? [] }));
      }
      if (url === "/monitoring-deviations") {
        return Promise.resolve(reply(200, { data: fixtures.deviations ?? { openCount: 0, pastDueCount: 0, items: [] } }));
      }
      if (url === "/monitoring/settings") {
        return Promise.resolve(reply(200, { data: fixtures.settings }));
      }
      if (url === "/monitoring/calendar") {
        return Promise.resolve(reply(200, { data: fixtures.calendarDates ?? [] }));
      }
      if (url === "/masterdata/machines") {
        return Promise.resolve(reply(200, { data: fixtures.machines ?? [] }));
      }
      if (url === "/masterdata/water-sampling-points") {
        return Promise.resolve(reply(200, { data: fixtures.waterPoints ?? [] }));
      }
      if (url === "/org/sections") {
        return Promise.resolve(reply(200, { data: fixtures.sections ?? [] }));
      }
      if (url === "/masterdata/test-definitions") {
        return Promise.resolve(reply(200, { data: fixtures.testDefinitions ?? [] }));
      }
      if (url === "/inventory/equipment") {
        return Promise.resolve(reply(200, { data: fixtures.equipment ?? [] }));
      }
      throw new Error(`Unexpected GET ${url}`);
    }

    const body =
      config.data instanceof FormData
        ? Array.from(config.data.entries()).map(([k, v]) => [k, v instanceof File ? `File(${v.name},${v.type})` : v])
        : config.data
          ? JSON.parse(String(config.data))
          : undefined;

    requests.push({
      method: config.method,
      url: config.url,
      headers: { ...config.headers.toJSON() },
      body
    });

    return new Promise((resolve, reject) => {
      writes.push((status, data = { data: {} }) => {
        const response = reply(status, data);
        if (status < 400) resolve(response);
        else reject(new AxiosError("Request failed", undefined, config, undefined, response));
      });
    });
  };

  return { requests, writes, deferredMeanings };
}

function signInActor(
  userId: number,
  username: string,
  role: string,
  permissions: string[]
) {
  signInForTest(userId);
  localStorage.setItem("microlims_username", username);
  localStorage.setItem("microlims_full_name", "Hana Head");
  localStorage.setItem("microlims_role", role);
  localStorage.setItem("microlims_role_name", role === "SectionHead" ? "Section Head" : "Analyst");
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
}

function mountTree(
  ui: React.ReactElement,
  userId = 7,
  username = "hana.head",
  role = "SectionHead",
  permissions = [PERMISSIONS.MONITORING_PLAN_MANAGE, PERMISSIONS.MONITORING_PLAN_APPROVE]
) {
  signInActor(userId, username, role, permissions);
  return render(
    <PinnedLightTheme>
      <MemoryRouter>
        <AuthProvider>{ui}</AuthProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

async function typeDateField(user: ReturnType<typeof makeUser>, groupLabel: string | RegExp, ddmmyyyy: string) {
  const group = screen.getByRole("group", { name: groupLabel });
  const day = within(group).getByRole("spinbutton", { name: "Day" });
  await user.click(day);
  await user.keyboard(ddmmyyyy);
}

function openOccurrence(id: number): OccurrenceDetail {
  return {
    summary: {
      id,
      version: 42,
      category: "Water",
      target: "SP-206",
      group: "WTU",
      periodKey: "2026-W48",
      targetDate: "2026-11-30",
      windowStart: "2026-11-28",
      windowEnd: "2026-12-02",
      originalWindowEnd: "2026-12-02",
      status: "Open",
      late: false,
      itemsTotal: 1,
      itemsPerformed: 0,
      manual: false
    },
    frequencySnapshot: "Weekly",
    originalTargetDate: "2026-11-30",
    items: [{ itemId: 1, label: "TAMC", progress: "None", sampleReference: null }],
    events: []
  };
}

function openDeviations(): DeviationList {
  return {
    openCount: 2,
    pastDueCount: 1,
    items: [
      {
        id: 501,
        version: 1,
        number: "DEV-MON-001",
        kind: "MissedOccurrence",
        status: "Open",
        occurrenceId: 15,
        category: "Water",
        target: "SP-206",
        group: "WTU",
        periodKey: "2026-W47",
        targetDate: "2026-11-23",
        windowStart: "2026-11-21",
        windowEnd: "2026-11-25",
        description: "Missed sampling",
        openedAt: "2026-11-26T00:00:00Z",
        dueDate: "2026-12-26",
        pastDue: false,
        followUpOccurrenceId: null,
        closure: null,
        closureReason: null,
        closedAt: null
      },
      {
        id: 502,
        version: 1,
        number: "DEV-EXC-001",
        kind: "ActionLimitExceeded",
        status: "Open",
        occurrenceId: 16,
        category: "Water",
        target: "SP-207",
        group: "WTU",
        periodKey: "2026-W47",
        targetDate: "2026-11-23",
        windowStart: "2026-11-21",
        windowEnd: "2026-11-25",
        description: "Count exceeded limit",
        openedAt: "2026-11-26T00:00:00Z",
        dueDate: "2026-12-26",
        pastDue: true,
        followUpOccurrenceId: null,
        closure: null,
        closureReason: null,
        closedAt: null
      }
    ]
  };
}

// The sentence being signed, exactly as shown under "Signature meaning".
const signedSentence = (scope: ReturnType<typeof within>) =>
  scope.getByText("Signature meaning").nextElementSibling?.textContent;

describe("Monitoring Plan regulated actions characterization", () => {
  it.each([
    {
      refusalCase: "outdated draft with an independent approver",
      approverId: 8,
      code: "Monitoring.DraftOutdatedMasterDataChanged",
      expectedMessage: "The master data has changed since this draft was generated. Generate the draft again before approving it."
    },
    {
      refusalCase: "approval by the draft generator",
      approverId: 7,
      code: "Monitoring.PlanApprovalRequiresDifferentUser",
      expectedMessage: "The plan must be approved by someone other than the person who generated it."
    }
  ])("keeps the draft unchanged after refusal for $refusalCase", async ({ approverId, code, expectedMessage }) => {
    useRefusalClock();
    const priorApproved = {
      id: 1,
      version: 1,
      year: 2026,
      revisionNumber: 1,
      status: "Approved" as const,
      effectiveFrom: "2026-01-01",
      generatedAt: "2026-01-01T08:00:00Z",
      generatedByUserId: 3,
      approvedAt: "2026-01-01T09:00:00Z",
      reason: null,
      occurrenceCount: 120
    } as PlanRevision & { generatedByUserId: number };
    const draftRevision = {
      id: 2,
      version: 1,
      year: 2026,
      revisionNumber: 2,
      status: "Draft" as const,
      effectiveFrom: "2026-06-01",
      generatedAt: "2026-05-20T08:00:00Z",
      generatedByUserId: 7,
      approvedAt: null,
      reason: null,
      occurrenceCount: 12
    } as PlanRevision & { generatedByUserId: number };
    const preview: PlanPreview = {
      revision: draftRevision,
      totals: [{ category: "Water", targets: 2, occurrences: 12 }],
      toReschedule: [],
      toRetire: [],
      exceptions: []
    };

    const { requests, writes } = setupAdapter({
      meanings: { MonitoringPlanApproved: "Monitoring plan approved (server)" },
      planRevisions: [priorApproved, draftRevision],
      planPreview: preview
    });
    const onApproved = vi.fn();
    const user = makeUser();

    mountTree(<PlanRevisionsPanel year={2026} onApproved={onApproved} />, approverId);
    const reasonField = await screen.findByRole("textbox", { name: /Reason for the revision/i });
    const continueBtn = () => screen.getByRole("button", { name: "Continue to sign" });
    expect(continueBtn()).toHaveProperty("disabled", true);

    await user.type(reasonField, "  abcd  ");
    expect(continueBtn()).toHaveProperty("disabled", true);
    await user.clear(reasonField);
    await user.type(reasonField, "  Added  ");
    expect(continueBtn()).toHaveProperty("disabled", false);
    await user.click(continueBtn());

    const sigDialog = within(await screen.findByRole("dialog", { name: /^Electronic signature\s*Approve monitoring plan$/ }));
    await waitFor(() =>
      expect(sigDialog.getByText("Signature meaning").parentElement?.textContent).toBe("Signature meaningMonitoring plan approved (server)")
    );
    const passInput = sigDialog.getByLabelText(/^Password/) as HTMLInputElement;
    expect(passInput.getAttribute("autocomplete")).toBe("current-password");
    await user.click(passInput);
    await user.paste("head-pass");
    await user.click(sigDialog.getByRole("button", { name: "Sign and approve plan" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/monitoring-plan/revisions/2/approve",
      headers: standardHeaders,
      body: { password: "head-pass", reason: "Added" }
    });
    expect(requests[0].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("dialog", { name: /^Electronic signature\s*Approve monitoring plan$/ })).toBeTruthy();
    expect(sigDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
    expect(onApproved).not.toHaveBeenCalled();

    writes[0](400, refusal(code, "The server refused plan approval."));

    expect((await sigDialog.findByText(expectedMessage)).textContent).toBe(expectedMessage);
    expect(sigDialog.getByLabelText(/^Password/)).toHaveProperty("value", "");
    await advanceSixtySeconds();
    expect(sigDialog.getByText(expectedMessage).textContent).toBe(expectedMessage);
    expect(screen.getByText(/Draft revision/).textContent).toContain("Draft revision 2: 12 occurrences from 2026-06-01");
    expect(screen.getByText(/plan is approved/).textContent).toContain("The 2026 plan is approved (revision 1, 120 occurrences).");
    expect(requests).toHaveLength(1);
    expect(onApproved).not.toHaveBeenCalled();
  });

  it("GMP RISK (pinned): initial monitoring plan approval omits reason field, sends literal reason=null and no If-Match", async () => {
    const initialDraft = {
      id: 4,
      version: 1,
      year: 2028,
      revisionNumber: 1,
      status: "Draft" as const,
      effectiveFrom: "2028-01-01",
      generatedAt: "2027-12-01T08:00:00Z",
      generatedByUserId: 7,
      approvedAt: null,
      reason: null,
      occurrenceCount: 18
    } as PlanRevision & { generatedByUserId: number };
    const preview: PlanPreview = {
      revision: initialDraft,
      totals: [{ category: "Water", targets: 2, occurrences: 18 }],
      toReschedule: [],
      toRetire: [],
      exceptions: []
    };

    const { requests, writes } = setupAdapter({
      meanings: { MonitoringPlanApproved: "Monitoring plan approved (server)" },
      planRevisions: [initialDraft],
      planPreview: preview
    });
    const onApproved = vi.fn();
    const user = makeUser();

    mountTree(<PlanRevisionsPanel year={2028} onApproved={onApproved} />, 7);
    await screen.findByText(/Draft revision/);
    expect(screen.queryByRole("textbox", { name: /Reason for the revision/i })).toBeNull();
    const continueBtn = screen.getByRole("button", { name: "Continue to sign" });
    expect(continueBtn).toHaveProperty("disabled", false);
    await user.click(continueBtn);

    const sigDialog = within(await screen.findByRole("dialog", { name: /^Electronic signature\s*Approve monitoring plan$/ }));
    await waitFor(() =>
      expect(sigDialog.getByText("Signature meaning").parentElement?.textContent).toBe("Signature meaningMonitoring plan approved (server)")
    );
    await user.type(sigDialog.getByLabelText(/^Password/), "head-pass");
    await user.click(sigDialog.getByRole("button", { name: "Sign and approve plan" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/monitoring-plan/revisions/4/approve",
      headers: standardHeaders,
      body: { password: "head-pass", reason: null }
    });
    expect(requests[0].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("dialog", { name: /^Electronic signature\s*Approve monitoring plan$/ })).toBeTruthy();
    expect(sigDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
    expect(onApproved).not.toHaveBeenCalled();

    writes[0](200, { data: { ...initialDraft, status: "Approved" } });
    await waitFor(() => expect(onApproved).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Electronic signature\s*Approve monitoring plan$/ })).toBeNull());
  });

  it("monitoring plan generateDraft sends POST /monitoring-plan/revisions with pending state and blocks Sign when deferred GET /signature-meanings settles blank", async () => {
    const draftRevision: PlanRevision = {
      id: 3,
      version: 1,
      year: 2027,
      revisionNumber: 1,
      status: "Draft",
      effectiveFrom: "2027-01-01",
      generatedAt: "2026-12-01T08:00:00Z",
      approvedAt: null,
      reason: null,
      occurrenceCount: 24
    };
    const preview: PlanPreview = {
      revision: draftRevision,
      totals: [{ category: "Water", targets: 2, occurrences: 24 }],
      toReschedule: [],
      toRetire: [],
      exceptions: []
    };

    const { requests, writes, deferredMeanings } = setupAdapter({
      deferMeanings: true,
      planRevisions: [draftRevision],
      planPreview: preview
    });
    const user = makeUser();

    mountTree(<PlanRevisionsPanel year={2027} onApproved={vi.fn()} />);
    await user.click(await screen.findByRole("button", { name: "Regenerate draft" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/monitoring-plan/revisions",
      headers: standardHeaders,
      body: { year: 2027, goLiveDate: null }
    });
    expect(requests[0].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("button", { name: "Regenerate draft" })).toHaveProperty("disabled", true);
    writes[0](200, { data: preview });

    await waitFor(() => expect(screen.getByRole("button", { name: "Regenerate draft" })).toHaveProperty("disabled", false));
    await user.click(await screen.findByRole("button", { name: "Continue to sign" }));
    const sigDialog = within(await screen.findByRole("dialog", { name: /^Electronic signature\s*Approve monitoring plan$/ }));
    await waitFor(() => expect(deferredMeanings).toHaveLength(1));

    await act(async () => {
      deferredMeanings[0]({ MonitoringPlanApproved: "  " });
    });

    await waitFor(() =>
      expect(sigDialog.getByRole("alert").textContent).toBe(
        "The recorded signature statement is unavailable. Close and reload before signing."
      )
    );
    await user.type(sigDialog.getByLabelText(/^Password/), "head-pass");
    expect(sigDialog.getByRole("button", { name: "Sign and approve plan" })).toHaveProperty("disabled", true);
    expect(requests).toHaveLength(1);
  });

  it("GMP RISK (pinned): equipment plan UI requires five characters for later approval while the server accepts nonblank reasons; generates draft (POST /equipment-plan/drafts), blocks same generator user in UI, and approves with /signature-meanings without If-Match", async () => {
    const eqDraft: EquipmentPlanRevision = {
      id: 10,
      version: 1,
      year: 2026,
      revisionNumber: 1,
      status: "Draft",
      effectiveFrom: "2026-06-01",
      generatedAt: "2026-05-20T08:00:00Z",
      generatedByUserId: 99,
      approvedAt: null,
      reason: null,
      taskCount: 8
    };
    const eqPreview: EquipmentPlanPreview = {
      revision: eqDraft,
      totals: [{ taskType: "Calibration", instruments: 4, tasks: 8 }],
      toReschedule: [],
      toRetire: [],
      exceptions: [],
      tasks: []
    };

    const draftGen = setupAdapter({
      meanings: { EquipmentPlanApproved: "Equipment plan approved (server)" },
      equipmentRevisions: [],
      equipmentPreview: eqPreview
    });
    const user = makeUser();
    mountTree(<EquipmentPlanPanel year={2026} onApproved={vi.fn()} />, 99, "eq.gen");
    await user.click(await screen.findByRole("button", { name: "Generate draft" }));
    await waitFor(() => expect(draftGen.requests).toHaveLength(1));
    expect(draftGen.requests[0]).toStrictEqual({
      method: "post",
      url: "/equipment-plan/drafts",
      headers: standardHeaders,
      body: { year: 2026, goLiveDate: null }
    });
    expect(draftGen.requests[0].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("button", { name: "Generate draft" })).toHaveProperty("disabled", true);
    expect(screen.queryByText(/Draft revision/)).toBeNull();
    draftGen.writes[0](200, { data: eqPreview });

    cleanup();
    startNewLabsSession();

    setupAdapter({
      meanings: { EquipmentPlanApproved: "Equipment plan approved (server)" },
      equipmentRevisions: [eqDraft],
      equipmentPreview: eqPreview
    });
    mountTree(<EquipmentPlanPanel year={2026} onApproved={vi.fn()} />, 99, "eq.gen");
    expect(
      await screen.findByText("The plan must be approved by someone other than the person who generated it.")
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Continue to sign" })).toHaveProperty("disabled", true);

    cleanup();
    startNewLabsSession();

    const priorApproved: EquipmentPlanRevision = {
      ...eqDraft, id: 9, status: "Approved", effectiveFrom: "2026-01-01",
      approvedAt: "2026-01-01T09:00:00Z"
    };
    const { requests, writes } = setupAdapter({
      meanings: { EquipmentPlanApproved: "Equipment plan approved (server)" },
      equipmentRevisions: [priorApproved, { ...eqDraft, revisionNumber: 2 }],
      equipmentPreview: { ...eqPreview, revision: { ...eqDraft, revisionNumber: 2 } }
    });
    const onApproved = vi.fn();
    mountTree(<EquipmentPlanPanel year={2026} onApproved={onApproved} />, 7, "eq.approver");
    const reason = await screen.findByRole("textbox", { name: "Reason for the revision" });
    await user.type(reason, " abcd ");
    expect(screen.getByRole("button", { name: "Continue to sign" })).toHaveProperty("disabled", true);
    expect(requests).toEqual([]);
    await user.clear(reason);
    await user.type(reason, " abcde ");
    expect(screen.getByRole("button", { name: "Continue to sign" })).toHaveProperty("disabled", false);
    await user.click(screen.getByRole("button", { name: "Continue to sign" }));
    const sigDialog = within(await screen.findByRole("dialog", { name: /^Electronic signature\s*Approve equipment plan$/ }));
    await waitFor(() =>
      expect(sigDialog.getByText("Signature meaning").parentElement?.textContent).toBe("Signature meaningEquipment plan approved (server)")
    );
    await user.type(sigDialog.getByLabelText(/^Password/), "eq-pass");
    await user.click(sigDialog.getByRole("button", { name: "Sign and approve plan" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/equipment-plan/revisions/10/approve",
      headers: standardHeaders,
      body: { password: "eq-pass", reason: "abcde" }
    });
    expect(requests[0].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("dialog", { name: /^Electronic signature\s*Approve equipment plan$/ })).toBeTruthy();
    expect(sigDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
    expect(onApproved).not.toHaveBeenCalled();

    writes[0](200, { data: { ...eqDraft, status: "Approved" } });
    await waitFor(() => expect(onApproved).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Electronic signature\s*Approve equipment plan$/ })).toBeNull());
  });

  it("GMP DEFECT (pinned): a skipped occurrence shows one signer and no signature meaning", async () => {
    useRefusalClock("2026-11-30T23:30:00Z");
    vi.stubEnv("TZ", "UTC");
    const occurrenceDetail: OccurrenceDetail = {
      summary: {
        id: 15,
        version: 42,
        category: "Water",
        target: "SP-206",
        group: "WTU",
        periodKey: "2026-W48",
        targetDate: "2026-11-30",
        windowStart: "2026-11-28",
        windowEnd: "2026-12-02",
        originalWindowEnd: "2026-12-02",
        status: "Skipped",
        late: false,
        itemsTotal: 1,
        itemsPerformed: 0,
        manual: false
      },
      frequencySnapshot: "Weekly",
      originalTargetDate: "2026-11-30",
      items: [{ itemId: 1, label: "TAMC", progress: "None", sampleReference: null }],
      events: [
        {
          id: 90,
          eventType: "Skipped",
          oldValue: "target 2026-11-30, window 2026-11-28 to 2026-12-02",
          newValue: "Skipped",
          reason: "Shutdown window",
          performedBy: "Hana Head",
          performedAt: "2026-11-30T23:30:00Z",
          signed: true,
          secondSigner: null
        }
      ]
    };

    setupAdapter({ occurrenceDetail });
    mountTree(<OccurrenceDialog occurrenceId={15} onClose={vi.fn()} onChanged={vi.fn()} />);
    expect((await screen.findByText(/Shutdown window/)).textContent).toMatch(
      /^30 Nov 2026, 23:30 UTC · Skipped · Hana Head · target 2026-11-30, window 2026-11-28 to 2026-12-02 → Skipped · "Shutdown window"$/
    );
  });

  it("hides Skip for an Analyst on an open occurrence while keeping Change window available", async () => {
    const { requests } = setupAdapter({ occurrenceDetail: openOccurrence(16) });
    mountTree(<OccurrenceDialog occurrenceId={16} onClose={vi.fn()} onChanged={vi.fn()} />,
      8, "analyst.one", "Analyst", [PERMISSIONS.MONITORING_PLAN_MANAGE]);
    expect(await screen.findByRole("button", { name: "Change window" })).toHaveProperty("disabled", false);
    expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
    expect(requests).toEqual([]);
  });

  it("occurrence skip & change-window: sends UNQUOTED If-Match, enforces SectionHead + 5-char reason + dual signer, persists refusal after 60s, and reopens the stored window from the grid after a later revision approval", async () => {
    useRefusalClock("2026-11-30T23:30:00Z");
    const occurrenceDetail = openOccurrence(15);
    const serverUpdatedDetail: OccurrenceDetail = {
      ...occurrenceDetail,
      summary: {
        ...occurrenceDetail.summary,
        version: 43,
        targetDate: "2026-12-01",
        windowStart: "2026-11-29",
        windowEnd: "2026-12-06",
        originalWindowEnd: "2026-12-02"
      }
    };

    const prior: PlanRevision = {
      id: 70, version: 1, year: 2026, revisionNumber: 1, status: "Approved",
      effectiveFrom: "2026-01-01", generatedAt: "2025-12-15T08:00:00Z",
      approvedAt: "2025-12-16T08:00:00Z", reason: null, occurrenceCount: 120
    };
    const later = {
      ...prior, id: 71, revisionNumber: 2, status: "Draft" as const,
      effectiveFrom: "2026-12-12", approvedAt: null, generatedByUserId: 3,
      generatedAt: "2026-11-30T22:00:00Z", occurrenceCount: 8
    };
    const revisions: PlanRevision[] = [prior, later];
    const { requests, writes } = setupAdapter({
      meanings: {
        MonitoringPlanApproved: "Monitoring plan approved (server)",
        MonitoringOccurrenceSkipped: "Monitoring occurrence skipped (server)",
        MonitoringOccurrenceWindowChangeRequested: "Monitoring occurrence window change requested (server)"
      },
      sections: [{ sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology" }],
      yearSummary: { year: 2026, months: [
        { month: 11, total: 1, performed: 0, inProgress: 1, overdue: 0, upcoming: 0, skipped: 0 },
        { month: 12, total: 1, performed: 0, inProgress: 1, overdue: 0, upcoming: 0, skipped: 0 }
      ] },
      calendarOccurrences: [serverUpdatedDetail.summary],
      planRevisions: revisions,
      planPreview: {
        revision: later,
        totals: [{ category: "Water", targets: 2, occurrences: 8 }],
        toReschedule: [], toRetire: [], exceptions: []
      },
      onGetDue: (call) => ({
        today: "2026-11-30",
        warningDayOfMonth: 20,
        showWarning: false,
        items: [call === 0 ? occurrenceDetail.summary : serverUpdatedDetail.summary]
      }),
      onGetOccurrence: (call) => (call === 0 ? occurrenceDetail : serverUpdatedDetail)
    });
    const user = makeUser();
    mountTree(<MonitoringPlanPage />);

    await user.click(await screen.findByRole("button", { name: /SP-206/ }));
    await screen.findByRole("button", { name: "Skip" });
    await user.click(screen.getByRole("button", { name: "Skip" }));

    await user.type(screen.getByRole("textbox", { name: /Reason/i }), " abcd ");
    expect(screen.getByRole("button", { name: "Continue to sign" })).toHaveProperty("disabled", true);
    await user.clear(screen.getByRole("textbox", { name: /Reason/i }));
    await user.type(screen.getByRole("textbox", { name: /Reason/i }), " abcde ");
    await user.click(screen.getByRole("button", { name: "Continue to sign" }));

    let sigDialog = within(await screen.findByRole("dialog", { name: /^Electronic signature\s*Skip monitoring occurrence$/ }));
    await waitFor(() =>
      expect(signedSentence(sigDialog)).toBe("Monitoring occurrence skipped (server)")
    );
    const skipFact = (label: string) => sigDialog.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;
    expect(skipFact("Sampling point")).toBe("SP-206");
    expect(skipFact("Reason")).toBe("abcde");
    expect(sigDialog.getByRole("button", { name: "Sign and skip" }).className).toContain("colorError");
    await user.type(sigDialog.getByLabelText(/^Password/), "head-pass");
    await user.click(sigDialog.getByRole("button", { name: "Sign and skip" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/monitoring-occurrences/15/skip",
      headers: { ...standardHeaders, "If-Match": "42" },
      body: { reason: "abcde", password: "head-pass" }
    });
    expect(screen.getByRole("dialog", { name: /^Electronic signature\s*Skip monitoring occurrence$/ })).toBeTruthy();
    expect(sigDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);

    writes[0](400, refusal("Monitoring.OccurrenceTestStartedCannotSkip", "A test has already been started for this occurrence, so it cannot be skipped."));
    expect(
      await sigDialog.findByText("A test has already been started for this occurrence, so it cannot be skipped.")
    ).toBeTruthy();
    expect(sigDialog.getByLabelText(/^Password/)).toHaveProperty("value", "");
    await advanceSixtySeconds();
    expect(
      sigDialog.getByText("A test has already been started for this occurrence, so it cannot be skipped.")
    ).toBeTruthy();
    expect(requests).toHaveLength(1);

    await user.click(sigDialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: /^Electronic signature\s*Skip monitoring occurrence$/ })).toBeNull()
    );
    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click(screen.getByRole("button", { name: "Change window" }));

    await typeDateField(user, /^New window end/, "05122026");
    await user.clear(screen.getByRole("textbox", { name: /Reason/i }));
    await user.type(screen.getByRole("textbox", { name: /Reason/i }), " abcd ");
    expect(screen.getByRole("button", { name: "Continue to sign" })).toHaveProperty("disabled", true);
    expect(requests).toHaveLength(1);
    await user.clear(screen.getByRole("textbox", { name: /Reason/i }));
    await user.type(screen.getByRole("textbox", { name: /Reason/i }), " abcde ");
    await user.click(screen.getByRole("button", { name: "Continue to sign" }));

    sigDialog = within(await screen.findByRole("dialog", { name: /^Electronic signature\s*Change monitoring window$/ }));
    await waitFor(() =>
      expect(signedSentence(sigDialog)).toBe("Monitoring occurrence window change requested (server)")
    );
    const windowFact = (label: string) => sigDialog.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;
    expect(windowFact("Target date")).toBe("30 Nov 2026 → 30 Nov 2026");
    expect(windowFact("Window end")).toMatch(/ → 05 Dec 2026$/);
    expect(windowFact("Reason")).toBe("abcde");
    await user.type(sigDialog.getByLabelText(/^Password/), "head-pass");
    expect(sigDialog.queryByRole("textbox", { name: /^Second signer username/i })).toBeNull();
    expect(sigDialog.queryByLabelText(/^Second signer password/)).toBeNull();
    await user.click(sigDialog.getByRole("button", { name: "Sign and send for approval" }));

    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]).toStrictEqual({
      method: "post",
      url: "/monitoring-occurrences/15/change-window",
      headers: { ...standardHeaders, "If-Match": "42" },
      body: {
        reason: "abcde",
        password: "head-pass",
        newTargetDate: "2026-11-30",
        newWindowEnd: "2026-12-05"
      }
    });
    expect(screen.getByRole("dialog", { name: /^Electronic signature\s*Change monitoring window$/ })).toBeTruthy();
    expect(sigDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
    expect(screen.queryByText(/2026-12-06/)).toBeNull();

    writes[1](202, {
      data: {
        status: "Waiting",
        requestId: 115,
        deliveryWarning: null,
        request: { id: 115, version: 1, kind: "MonitoringWindowChange", status: "Waiting", requiredSigner: "MonitoringApprover" }
      }
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: /^Electronic signature\s*Change monitoring window$/ })).toBeNull()
    );
    expect(await screen.findByText(/Sent for signature\. Nothing has changed yet\./)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("button", { name: /SP-206/ }));
    const reopened = within(await screen.findByRole("dialog"));
    expect(await reopened.findByText("2026-11-29")).toBeTruthy();
    expect(reopened.getByText("2026-12-06")).toBeTruthy();
    expect(reopened.getByText("2026-12-02")).toBeTruthy();

    const storedWindow = (dialog: ReturnType<typeof within>) => {
      expect(dialog.getByText("2026-11-29").parentElement?.textContent).toContain(
        "Window 2026-11-29 to 2026-12-06 · target 2026-12-01"
      );
    };
    storedWindow(reopened);
    await user.click(reopened.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("tab", { name: "Plan" }));
    await user.type(await screen.findByRole("textbox", { name: "Reason for the revision" }), "Later plan");
    await user.click(screen.getByRole("button", { name: "Continue to sign" }));
    const approval = within(await screen.findByRole("dialog", { name: /^Electronic signature\s*Approve monitoring plan$/ }));
    expect(approval.getByText("Signature meaning").parentElement?.textContent).toContain("Monitoring plan approved (server)");
    await user.type(approval.getByLabelText(/^Password/), "head-pass");
    await user.click(approval.getByRole("button", { name: "Sign and approve plan" }));
    await waitFor(() => expect(requests).toHaveLength(3));
    expect(requests[2]).toStrictEqual({
      method: "post",
      url: "/monitoring-plan/revisions/71/approve",
      headers: standardHeaders,
      body: { password: "head-pass", reason: "Later plan" }
    });
    // Let the dialog leave transition settle if an implementation closes it early.
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    const pendingApproval = within(screen.getByRole("dialog", { name: /^Electronic signature\s*Approve monitoring plan$/ }));
    expect(pendingApproval.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
    expect(screen.queryAllByRole("alert").map((alert) => alert.textContent)).not.toContain(
      "The 2026 plan is approved (revision 2, 8 occurrences)."
    );

    const approvedLater: PlanRevision = {
      ...later, status: "Approved", reason: "Later plan", approvedAt: "2026-11-30T23:35:00Z"
    };
    revisions[0] = approvedLater;
    revisions.pop();
    writes[2](200, { data: approvedLater });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Electronic signature\s*Approve monitoring plan$/ })).toBeNull());
    await waitFor(() => expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toContain(
      "The 2026 plan is approved (revision 2, 8 occurrences)."
    ));

    await user.click(screen.getByRole("tab", { name: "Calendar" }));
    await user.click(await screen.findByRole("button", { name: "December: 0 of 1 performed" }));
    const decemberFirst = await screen.findByRole("group", { name: "1 December, 1 item(s)" });
    await user.click(within(decemberFirst).getByRole("button", { name: "SP-206, Open" }));
    const history = within(await screen.findByRole("dialog"));
    await history.findByText("2026-11-29");
    storedWindow(history);
    expect(requests).toHaveLength(3);
  });

  it("year grid displays server month counts unchanged at 23:30 UTC month boundary", () => {
    useRefusalClock("2026-11-30T23:30:00Z");
    const yearSummary: YearSummary = {
      year: 2026,
      months: [
        { month: 11, total: 10, performed: 8, inProgress: 1, overdue: 0, upcoming: 0, skipped: 1 },
        { month: 12, total: 4, performed: 0, inProgress: 0, overdue: 0, upcoming: 4, skipped: 0 }
      ]
    };
    mountTree(<YearGrid summary={yearSummary} year={2026} today="2026-11-30" onPick={vi.fn()} />);
    expect(screen.getByRole("button", { name: "November: 8 of 10 performed" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "December: 0 of 4 performed" })).toBeTruthy();
  });

  it("GMP QUESTION: unsigned scan opens GMP deviations; close prevents mixed kinds, enforces 5-char reason + dual signature, sends exact payload, and keeps refusal after 60s", async () => {
    useRefusalClock();
    const { requests, writes } = setupAdapter({
      meanings: { MonitoringDeviationClosureRequested: "Monitoring deviation closure requested (server)" },
      deviations: openDeviations()
    });
    const user = makeUser();
    mountTree(<DeviationsPanel onPick={vi.fn()} />);

    await screen.findByText("DEV-EXC-001");
    // Scan now
    await user.click(screen.getByRole("button", { name: "Scan now" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/monitoring-deviations/scan",
      headers: {
        Accept: "application/json, text/plain, */*",
        Authorization: "Bearer h.e30=.s",
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: undefined
    });
    expect(requests[0].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("button", { name: "Scan now" })).toHaveProperty("disabled", true);
    expect(screen.queryByText(/Opened 1 for missed occurrences/)).toBeNull();
    writes[0](200, { data: { missedOpened: 1, excursionsOpened: 0, followUpsCreated: 0 } });
    expect(await screen.findByText(/Opened 1 for missed occurrences/)).toBeTruthy();

    // Mixed kinds block closing
    await user.click(screen.getByRole("checkbox", { name: "Select DEV-EXC-001" }));
    await user.click(screen.getByRole("checkbox", { name: "Select SP-206" }));
    expect(
      screen.getByText("Select missed occurrences or results over the action limit, not both, to close them together.")
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: /Close selected/ })).toHaveProperty("disabled", true);

    // Uncheck missed so only excursion is selected
    await user.click(screen.getByRole("checkbox", { name: "Select SP-206" }));
    await user.click(screen.getByRole("button", { name: /Close selected/ }));

    const closeDialog = within(await screen.findByRole("dialog", { name: /Close 1 deviation/ }));
    expect(closeDialog.getByRole("button", { name: "Continue to sign" })).toHaveProperty("disabled", true);
    const reason = closeDialog.getByRole("textbox", { name: /Reason/i });
    await user.type(reason, " abcd ");
    expect(closeDialog.getByRole("button", { name: "Continue to sign" })).toHaveProperty("disabled", true);
    expect(requests).toHaveLength(1);
    await user.clear(reason);
    await user.type(reason, " abcde ");
    await user.click(closeDialog.getByRole("button", { name: "Continue to sign" }));

    const sigDialog = within(await screen.findByRole("dialog", { name: /^Electronic signature\s*Close monitoring deviations$/ }));
    await waitFor(() =>
      expect(signedSentence(sigDialog)).toBe("Monitoring deviation closure requested (server)")
    );
    await user.type(sigDialog.getByLabelText(/^Password/), "head-pass");
    expect(sigDialog.queryByRole("textbox", { name: /^Second signer username/i })).toBeNull();
    expect(sigDialog.queryByLabelText(/^Second signer password/)).toBeNull();
    await user.click(sigDialog.getByRole("button", { name: "Sign and send for approval" }));

    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]).toStrictEqual({
      method: "post",
      url: "/monitoring-deviations/close",
      headers: standardHeaders,
      body: {
        deviations: [{ id: 502, version: 1 }],
        closure: "Investigated",
        reason: "abcde",
        password: "head-pass"
      }
    });
    expect(requests[1].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("dialog", { name: /^Electronic signature\s*Close monitoring deviations$/ })).toBeTruthy();
    expect(sigDialog.getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);

    writes[1](400, refusal("SignatureRequest.PasswordRequired", "Your password is required to sign."));
    expect(await sigDialog.findByText("Your password is required to sign.")).toBeTruthy();
    expect(sigDialog.getByLabelText(/^Password/)).toHaveProperty("value", "");
    await advanceSixtySeconds();
    expect(sigDialog.getByText("Your password is required to sign.")).toBeTruthy();
    expect(requests).toHaveLength(2);
  });

  it.each([
    { action: "monitoring approval", entry: "MonitoringPlanApproved" },
    { action: "equipment approval", entry: "EquipmentPlanApproved" },
    { action: "skip", entry: "MonitoringOccurrenceSkipped", occurrenceId: 17 },
    { action: "change window", entry: "MonitoringOccurrenceWindowChangeRequested", occurrenceId: 18 },
    { action: "close deviation", entry: "MonitoringDeviationClosureRequested" }
  ] as const)("$action blocks Sign when $entry settles blank", async (scenario) => {
    const planDraft = {
      id: 81, version: 1, year: 2026, revisionNumber: 1, status: "Draft" as const,
      effectiveFrom: "2026-12-01", generatedAt: "2026-11-30T22:00:00Z",
      approvedAt: null, reason: null, generatedByUserId: 3, occurrenceCount: 12
    };
    const equipmentDraft: EquipmentPlanRevision = { ...planDraft, id: 82, taskCount: 8 };
    const { requests, deferredMeanings } = setupAdapter({
      deferMeanings: true,
      planRevisions: [planDraft],
      planPreview: { revision: planDraft, totals: [], toReschedule: [], toRetire: [], exceptions: [] },
      equipmentRevisions: [equipmentDraft],
      equipmentPreview: {
        revision: equipmentDraft, totals: [], toReschedule: [], toRetire: [], exceptions: [], tasks: []
      },
      deviations: openDeviations(),
      occurrenceDetail: scenario.occurrenceId !== undefined ? openOccurrence(scenario.occurrenceId) : undefined
    });
    const user = makeUser();
    if (scenario.action === "monitoring approval") {
      mountTree(<PlanRevisionsPanel year={2026} onApproved={vi.fn()} />);
    } else if (scenario.action === "equipment approval") {
      mountTree(<EquipmentPlanPanel year={2026} onApproved={vi.fn()} />);
    } else if (scenario.action === "close deviation") {
      mountTree(<DeviationsPanel onPick={vi.fn()} />);
      await user.click(await screen.findByRole("checkbox", { name: "Select DEV-EXC-001" }));
      await user.click(screen.getByRole("button", { name: /Close selected/ }));
      await user.type(screen.getByRole("textbox", { name: /Reason/i }), "Reviewed");
    } else {
      mountTree(<OccurrenceDialog occurrenceId={scenario.occurrenceId} onClose={vi.fn()} onChanged={vi.fn()} />);
      await user.click(await screen.findByRole("button", {
        name: scenario.action === "skip" ? "Skip" : "Change window"
      }));
      if (scenario.action === "change window") await typeDateField(user, /^New window end/, "05122026");
      await user.type(screen.getByRole("textbox", { name: /Reason/i }), "Reviewed");
    }
    await user.click(await screen.findByRole("button", { name: "Continue to sign" }));

    const sigDialogName = scenario.action === "monitoring approval"
      ? /^Electronic signature\s*Approve monitoring plan$/
      : scenario.action === "equipment approval"
        ? /^Electronic signature\s*Approve equipment plan$/
        : scenario.action === "skip"
          ? /^Electronic signature\s*Skip monitoring occurrence$/
          : scenario.action === "change window"
            ? /^Electronic signature\s*Change monitoring window$/
            : /^Electronic signature\s*Close monitoring deviations$/;
    const signButtonName = (scenario.action === "monitoring approval" || scenario.action === "equipment approval")
      ? "Sign and approve plan"
      : scenario.action === "skip" ? "Sign and skip" : "Sign and send for approval";
    const signature = within(await screen.findByRole("dialog", { name: sigDialogName }));
    await waitFor(() => expect(deferredMeanings).toHaveLength(1));
    await act(async () => deferredMeanings[0]({ [scenario.entry]: "  " }));
    await user.type(signature.getByLabelText(/^Password/), "head-pass");
    expect(signature.getByText("Signature meaning").nextElementSibling?.textContent).toContain(
      "The recorded signature statement is unavailable. Close and reload before signing."
    );
    expect(signature.getByRole("button", { name: signButtonName })).toHaveProperty("disabled", true);
    expect(requests).toEqual([]);
  });

  it("GMP RISK (pinned): manual occurrence, settings, and calendar dates write unsigned (with UNQUOTED If-Match on settings)", async () => {
    const { requests, writes } = setupAdapter({
      machines: [{ id: 8, name: "Filler Line 1" }],
      settings: {
        id: 1,
        version: 11,
        labWeekStartDay: "Sunday",
        workingWeekdays: 31,
        waterEarlyToleranceDays: 1,
        waterLateToleranceDays: 2,
        emEarlyToleranceDays: 1,
        emLateToleranceDays: 2,
        acEarlyToleranceDays: 0,
        acLateToleranceDays: 1,
        warningDayOfMonth: 20,
        graceDays: 3,
        deviationDueDays: 30,
        followUpWindowDays: 5,
        monthlyMinGapDays: 20,
        monthlyMaxGapDays: 35,
        weeklyMinGapDays: 5,
        weeklyMaxGapDays: 9
      },
      calendarDates: [{ id: 33, date: "2026-12-25", description: "Holiday" }]
    });
    const user = makeUser();

    const onCreatedManual = vi.fn();
    mountTree(<ManualEntryDialog open onClose={vi.fn()} onCreated={onCreatedManual} />);
    await user.click(await screen.findByRole("combobox", { name: "Machine" }));
    await user.click(await screen.findByRole("option", { name: "Filler Line 1" }));
    await user.type(screen.getByLabelText("Target date"), "2026-12-10");
    await user.type(screen.getByRole("textbox", { name: "Reason (optional)" }), " Post-maintenance ");
    await user.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/monitoring-occurrences/manual",
      headers: standardHeaders,
      body: {
        machineId: 8,
        targetDate: "2026-12-10",
        kind: "Day",
        reason: " Post-maintenance "
      }
    });
    expect(requests[0].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("dialog", { name: "Add After Cleaning occurrence" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add" })).toHaveProperty("disabled", true);
    expect(onCreatedManual).not.toHaveBeenCalled();
    writes[0](200, { data: { id: 90 } });
    await waitFor(() => expect(onCreatedManual).toHaveBeenCalledTimes(1));

    cleanup();
    startNewLabsSession();

    mountTree(<SettingsPanel year={2026} />);
    await user.click(await screen.findByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]).toStrictEqual({
      method: "put",
      url: "/monitoring/settings",
      headers: { ...standardHeaders, "If-Match": "11" },
      body: {
        labWeekStartDay: "Sunday",
        workingWeekdays: 31,
        waterEarlyToleranceDays: 1,
        waterLateToleranceDays: 2,
        emEarlyToleranceDays: 1,
        emLateToleranceDays: 2,
        acEarlyToleranceDays: 0,
        acLateToleranceDays: 1,
        warningDayOfMonth: 20,
        graceDays: 3,
        deviationDueDays: 30,
        followUpWindowDays: 5,
        monthlyMinGapDays: 20,
        monthlyMaxGapDays: 35,
        weeklyMinGapDays: 5,
        weeklyMaxGapDays: 9
      }
    });
    expect(screen.queryByText("Settings saved.")).toBeNull();
    writes[1](200, { data: { version: 12 } });
    expect(await screen.findByText("Settings saved.")).toBeTruthy();

    await typeDateField(user, "Date", "31122026");
    await user.type(screen.getByRole("textbox", { name: "Description" }), " Year-end shutdown ");
    await user.click(screen.getByRole("button", { name: "Add date" }));
    await waitFor(() => expect(requests).toHaveLength(3));
    expect(requests[2]).toStrictEqual({
      method: "post",
      url: "/monitoring/calendar",
      headers: standardHeaders,
      body: { date: "2026-12-31", description: "Year-end shutdown" }
    });
    expect(requests[2].headers["If-Match"]).toBeUndefined();
    expect(screen.queryByText("Date added.")).toBeNull();
    writes[2](200, { data: { id: 34, date: "2026-12-31", description: "Year-end shutdown" } });
    expect(await screen.findByText("Date added.")).toBeTruthy();

    await user.click(await screen.findByRole("button", { name: "Remove 2026-12-25" }));
    await waitFor(() => expect(requests).toHaveLength(4));
    expect(requests[3]).toStrictEqual({
      method: "delete",
      url: "/monitoring/calendar/33",
      headers: { Accept: "application/json, text/plain, */*", Authorization: "Bearer h.e30=.s" },
      body: undefined
    });
    expect(requests[3].headers["If-Match"]).toBeUndefined();
    expect(screen.queryByText("Date removed.")).toBeNull();
    writes[3](200, {});
    expect(await screen.findByText("Date removed.")).toBeTruthy();
  });

  it("GMP RISK (pinned): calendar events create, update (UNQUOTED If-Match), cancel (reason required, no If-Match), and upload document FormData without signature", async () => {
    const existingEvent: CalendarEventResponse = {
      id: 77,
      type: "VendorVisit",
      title: "Balance PM",
      date: "2026-12-15",
      month: null,
      note: "Annual",
      equipmentInventoryId: null,
      equipmentCode: null,
      status: "Active",
      reportPending: false,
      documents: [],
      version: 5
    };

    const { requests, writes } = setupAdapter();
    const user = makeUser();

    const onCreatedEvent = vi.fn();
    mountTree(<AddEventDialog open initialDate="2026-12-20" onClose={vi.fn()} onCreated={onCreatedEvent} />);
    await user.type(screen.getByRole("textbox", { name: /Title/i }), "  ISO Audit  ");
    await user.click(screen.getByRole("button", { name: "Add event" }));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/calendar-events",
      headers: standardHeaders,
      body: {
        type: "VendorVisit",
        title: "ISO Audit",
        date: "2026-12-20",
        month: null,
        note: null,
        equipmentInventoryId: null
      }
    });
    expect(requests[0].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("dialog", { name: "Add calendar event" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add event" })).toHaveProperty("disabled", true);
    expect(onCreatedEvent).not.toHaveBeenCalled();
    writes[0](200, { data: existingEvent });
    await waitFor(() => expect(onCreatedEvent).toHaveBeenCalledTimes(1));

    cleanup();
    startNewLabsSession();

    const onChangedUpdate = vi.fn();
    mountTree(<EventDialog open event={existingEvent} onClose={vi.fn()} onChanged={onChangedUpdate} />);
    const titleBox = screen.getByRole("textbox", { name: /Title/i });
    await user.clear(titleBox);
    await user.type(titleBox, "Balance Calibration");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]).toStrictEqual({
      method: "put",
      url: "/calendar-events/77",
      headers: { ...standardHeaders, "If-Match": "5" },
      body: {
        type: "VendorVisit",
        title: "Balance Calibration",
        date: "2026-12-15",
        month: null,
        note: "Annual",
        equipmentInventoryId: null
      }
    });
    expect(screen.getByRole("dialog", { name: /Event details/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save changes" })).toHaveProperty("disabled", true);
    expect(onChangedUpdate).not.toHaveBeenCalled();
    writes[1](200, { data: { ...existingEvent, title: "Balance Calibration", version: 6 } });
    await waitFor(() => expect(onChangedUpdate).toHaveBeenCalledTimes(1));

    cleanup();
    startNewLabsSession();

    const onChangedCancel = vi.fn();
    mountTree(<EventDialog open event={existingEvent} onClose={vi.fn()} onChanged={onChangedCancel} />);
    await user.click(screen.getByRole("button", { name: "Cancel event" }));
    await user.type(screen.getByRole("textbox", { name: /Reason for cancellation/i }), "   ");
    expect(screen.getByRole("button", { name: "Confirm cancellation" })).toHaveProperty("disabled", true);
    expect(requests).toHaveLength(2);

    await user.clear(screen.getByRole("textbox", { name: /Reason for cancellation/i }));
    await user.type(screen.getByRole("textbox", { name: /Reason for cancellation/i }), " Rescheduled ");
    await user.click(screen.getByRole("button", { name: "Confirm cancellation" }));
    await waitFor(() => expect(requests).toHaveLength(3));
    expect(requests[2]).toStrictEqual({
      method: "post",
      url: "/calendar-events/77/cancel",
      headers: standardHeaders,
      body: { reason: "Rescheduled" }
    });
    expect(requests[2].headers["If-Match"]).toBeUndefined();
    expect(screen.getByRole("dialog", { name: /Event details/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Confirm cancellation" })).toHaveProperty("disabled", true);
    expect(onChangedCancel).not.toHaveBeenCalled();
    writes[2](200, { data: { ...existingEvent, status: "Cancelled" } });
    await waitFor(() => expect(onChangedCancel).toHaveBeenCalledTimes(1));

    cleanup();
    startNewLabsSession();

    const { requests: docReqs, writes: docWrites } = setupAdapter();
    const onChangedDoc = vi.fn();
    mountTree(<EventDialog open event={existingEvent} onClose={vi.fn()} onChanged={onChangedDoc} />);
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const reportFile = new File(["pdf"], "pt-report.pdf", { type: "application/pdf" });
    await user.upload(fileInput, reportFile);
    await waitFor(() => expect(docReqs).toHaveLength(1));
    expect(docReqs[0].method).toBe("post");
    expect(docReqs[0].url).toBe("/calendar-events/77/documents");
    expect(docReqs[0].headers.Authorization).toBe("Bearer h.e30=.s");
    expect(docReqs[0].headers["If-Match"]).toBeUndefined();
    expect(docReqs[0].body).toStrictEqual([["file", "File(pt-report.pdf,application/pdf)"]]);
    expect(screen.getByRole("dialog", { name: /Event details/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save changes" })).toHaveProperty("disabled", true);
    expect(onChangedDoc).not.toHaveBeenCalled();
    docWrites[0](200, { data: existingEvent });
    await waitFor(() => expect(onChangedDoc).toHaveBeenCalledTimes(1));
  });
});
