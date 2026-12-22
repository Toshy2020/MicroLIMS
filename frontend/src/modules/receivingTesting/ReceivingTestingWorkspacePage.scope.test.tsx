import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { AuthProvider } from "../../contexts/AuthContext";
import { LiveProvider, type LiveConnection, type LiveSignal } from "../../contexts/LiveContext";
import { PERMISSIONS } from "../../routes/routes";
import { tableViewService } from "../../components/lab/table/services/tableViewService";
import { clientSettingsService } from "../../services/clientSettingsService";
import { masterDataOptions } from "../../services/masterDataOptions";
import { entryDefaultsService } from "../../services/entryDefaultsService";
import { ReceiveService, type PagedResult } from "../receiving/services/ReceiveService";
import type { SampleRecord } from "../receiving/types/receivingTypes";
import { ReceivingTestingWorkspacePage, type WorkspaceLab } from "./ReceivingTestingWorkspacePage";

vi.mock("../receiving/services/ReceiveService", () => ({
  ReceiveService: {
    getRecordsPaged: vi.fn(),
    getWorkloadCounts: vi.fn(),
    getSample: vi.fn()
  }
}));
vi.mock("../../components/lab/table/services/tableViewService", () => ({
  tableViewService: { list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), setDefault: vi.fn() }
}));
vi.mock("../../services/clientSettingsService", () => ({
  clientSettingsService: {
    get: vi.fn()
  }
}));
vi.mock("../../services/labelService", () => ({
  labelService: { getStatus: vi.fn().mockResolvedValue([]), print: vi.fn(), getFormats: vi.fn(), updateFormat: vi.fn(), resolveScan: vi.fn() }
}));
vi.mock("../../services/masterDataOptions", () => ({
  masterDataOptions: {
    getItems: vi.fn().mockResolvedValue([]),
    getDepartments: vi.fn().mockResolvedValue([]),
    getMachines: vi.fn().mockResolvedValue([]),
    getCausesOfTesting: vi.fn().mockResolvedValue([]),
    getSamplers: vi.fn().mockResolvedValue([]),
    getProductionStages: vi.fn().mockResolvedValue([]),
    getWaterSamplingPoints: vi.fn().mockResolvedValue([]),
    getWaterDepartments: vi.fn().mockResolvedValue([]),
    getMediaProducts: vi.fn().mockResolvedValue([])
  }
}));
vi.mock("../../services/entryDefaultsService", () => ({
  getEntryDefaults: vi.fn(),
  entryDefaultsService: {
    get: vi.fn()
  }
}));

const MICRO_LAB: WorkspaceLab = { sectionId: 1, code: "MICRO", name: "Microbiology Unit A" };
const RMPM_LAB: WorkspaceLab = { sectionId: 2, code: "FP", name: "Physicochemical Unit B", area: "rmpm" };

const makeSample = (sampleId: number, displayName: string, labSectionId: number): SampleRecord => ({
  sampleId,
  referenceNumber: `REF-${sampleId}`,
  category: "product",
  displayName,
  batchNumber: `B-${sampleId}`,
  controlNumber: `C-${sampleId}`,
  status: "InTesting",
  receivedAt: "2026-10-01T10:00:00Z",
  labSectionId,
  assignedTests: []
} as unknown as SampleRecord);

const EMPTY_COUNTS = { needsPreparation: 0, readyToRead: 0, awaitingReview: 0, overdue: 0, mine: 0, unassigned: 0 };

function seedAuth() {
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  const perms = [PERMISSIONS.SAMPLES_ASSIGN_ANALYST, PERMISSIONS.DATA_EXPORT, PERMISSIONS.SAMPLES_RECEIVE];
  localStorage.setItem("microlims_token", `${b64({ alg: "none" })}.${b64({ role: "SectionHead", permission: perms })}.x`);
  localStorage.setItem("microlims_username", "ws.scope");
  localStorage.setItem("microlims_user_id", "61");
  localStorage.setItem("microlims_permissions", JSON.stringify(perms));
}

function makeFakeConnection() {
  const handlers = new Map<string, Set<(signal: LiveSignal) => void>>();
  const connection: LiveConnection = {
    start: async () => undefined,
    stop: async () => undefined,
    on: (name, handler) => {
      if (!handlers.has(name)) handlers.set(name, new Set());
      handlers.get(name)!.add(handler);
    },
    off: (name, handler) => {
      handlers.get(name)?.delete(handler);
    },
    invoke: async () => undefined,
    onreconnecting: () => undefined,
    onreconnected: () => undefined,
    onclose: () => undefined
  };
  const emit = (name: string, signal: LiveSignal) => {
    handlers.get(name)?.forEach((fn) => fn(signal));
  };
  return { connection, emit };
}

function renderWorkspace(lab: WorkspaceLab, initialEntry = "/", connection?: LiveConnection) {
  const conn = connection ?? makeFakeConnection().connection;
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <LiveProvider connection={conn}>
          <MemoryRouter initialEntries={[initialEntry]}>
            <ReceivingTestingWorkspacePage lab={lab} />
          </MemoryRouter>
        </LiveProvider>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  seedAuth();
  vi.mocked(tableViewService.list).mockResolvedValue([]);
  vi.mocked(clientSettingsService.get).mockResolvedValue({ benchDraftRetentionHours: 24, features: [] });
  vi.mocked(ReceiveService.getWorkloadCounts).mockResolvedValue(EMPTY_COUNTS);
  vi.mocked(masterDataOptions.getItems).mockResolvedValue([]);
  vi.mocked(masterDataOptions.getDepartments).mockResolvedValue([]);
  vi.mocked(masterDataOptions.getMachines).mockResolvedValue([]);
  vi.mocked(masterDataOptions.getCausesOfTesting).mockResolvedValue([]);
  vi.mocked(masterDataOptions.getSamplers).mockResolvedValue([]);
  vi.mocked(masterDataOptions.getProductionStages).mockResolvedValue([]);
  vi.mocked(masterDataOptions.getWaterSamplingPoints).mockResolvedValue([]);
  vi.mocked(masterDataOptions.getWaterDepartments).mockResolvedValue([]);
  vi.mocked(masterDataOptions.getMediaProducts).mockResolvedValue([]);
  vi.mocked(entryDefaultsService.get).mockResolvedValue({ defaults: [] });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("ReceivingTestingWorkspacePage visible scope safety", () => {
  it("displays the server laboratory name and physicochemical area as text", async () => {
    vi.mocked(ReceiveService.getRecordsPaged).mockResolvedValue({ items: [], totalCount: 0, page: 1, pageSize: 50, totalPages: 0 });
    renderWorkspace(RMPM_LAB);

    expect(await screen.findByText(/Laboratory:\s*Physicochemical Unit B/i)).toBeTruthy();
    expect(screen.getByText((_c, el) => el?.tagName === "SPAN" && /Area:\s*RM & PM/i.test(el.textContent ?? ""))).toBeTruthy();
  });

  it("aborts in-flight read on unmount and drops old rows/selection on keyed remount (item 5)", async () => {
    const user = userEvent.setup();
    let resolveSlowMicro!: (v: PagedResult<SampleRecord>) => void;
    let firstSignal: AbortSignal | undefined;

    vi.mocked(ReceiveService.getRecordsPaged)
      .mockResolvedValueOnce({ items: [makeSample(101, "Micro Old Sample", 1)], totalCount: 1, page: 1, pageSize: 50, totalPages: 1 })
      .mockImplementationOnce((_filter, signal) => {
        firstSignal = signal;
        return new Promise((r) => { resolveSlowMicro = r; });
      })
      .mockResolvedValueOnce({ items: [makeSample(202, "Physchem New Sample", 2)], totalCount: 1, page: 1, pageSize: 50, totalPages: 1 });

    const { rerender } = render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/"]}>
            <ReceivingTestingWorkspacePage key="MICRO" lab={MICRO_LAB} />
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );
    expect(await screen.findByText("Micro Old Sample")).toBeTruthy();

    const rowCheckbox = await screen.findByRole("checkbox", { name: /Micro Old Sample/i });
    await user.click(rowCheckbox);
    expect(screen.getByText(/1 selected/i)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /refresh/i }));
    rerender(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/"]}>
            <ReceivingTestingWorkspacePage key="FP-rmpm" lab={RMPM_LAB} />
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );

    expect(await screen.findByText("Physchem New Sample")).toBeTruthy();
    expect(firstSignal?.aborted).toBe(true);
    expect(screen.queryByText(/1 selected/i)).toBeNull();

    resolveSlowMicro({ items: [makeSample(999, "Stale Micro Response", 1)], totalCount: 1, page: 1, pageSize: 50, totalPages: 1 });
    await new Promise((r) => setTimeout(r, 40));
    expect(screen.queryByText("Stale Micro Response")).toBeNull();
    expect(screen.getByText("Physchem New Sample")).toBeTruthy();
  });

  it("clears old rows and actions, shows refusedTitle, and keeps open dialog with typed text alive on 403 (r2 item 10)", async () => {
    const user = userEvent.setup();
    let rejectRefresh!: (err: unknown) => void;
    vi.mocked(ReceiveService.getRecordsPaged)
      .mockResolvedValueOnce({ items: [makeSample(101, "Visible Before Revoke", 1)], totalCount: 1, page: 1, pageSize: 50, totalPages: 1 })
      .mockImplementationOnce(() => new Promise((_res, rej) => { rejectRefresh = rej; }));

    renderWorkspace(MICRO_LAB);
    expect(await screen.findByText("Visible Before Revoke")).toBeTruthy();

    // Trigger refresh (deferred 403), then open New Sample dialog and type into it before 403 lands
    await user.click(screen.getByRole("button", { name: /refresh/i }));
    await user.click(screen.getByRole("button", { name: /new sample/i }));
    await user.click(await screen.findByRole("button", { name: /Finished Product|Product/i }));
    await user.click(screen.getByRole("button", { name: /^next$/i }));
    const batchInput = await screen.findByRole("textbox", { name: /batch/i });
    await user.type(batchInput, "KEEP-ME-403");

    rejectRefresh({ response: { status: 403, data: { message: "You are no longer assigned to this laboratory." } } });

    await waitFor(() => {
      const alert = screen.getByRole("alert", { hidden: true });
      expect(alert.textContent).toContain("Access to this laboratory was refused");
    });
    // Wait past MUI Dialog's exit transition so a wrongly closed dialog would already be gone
    await new Promise((r) => setTimeout(r, 350));
    expect((screen.getByRole("textbox", { name: /batch/i }) as HTMLInputElement).value).toBe("KEEP-ME-403");

    await user.click(screen.getByRole("button", { name: /close dialog/i }));
    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert.textContent).toContain("Access to this laboratory was refused");
      expect(alert.textContent).toContain("You are no longer assigned to this laboratory.");
    });
    expect(screen.queryByText("Visible Before Revoke")).toBeNull();
    expect(screen.getByRole("button", { name: /new sample/i }).hasAttribute("disabled")).toBe(true);
  });

  it("ends loading when a real silent load replaces an in-flight visible load (r2 item 10)", async () => {
    const user = userEvent.setup();
    const { connection, emit } = makeFakeConnection();
    let visibleSignal: AbortSignal | undefined;
    let resolveVisible!: (v: PagedResult<SampleRecord>) => void;
    let resolveSilent!: (v: PagedResult<SampleRecord>) => void;

    vi.mocked(ReceiveService.getRecordsPaged)
      .mockResolvedValueOnce({ items: [makeSample(101, "Initial Sample", 1)], totalCount: 1, page: 1, pageSize: 50, totalPages: 1 })
      .mockImplementationOnce((_filter, signal) => {
        visibleSignal = signal;
        return new Promise((r) => { resolveVisible = r; });
      })
      .mockImplementationOnce(() => new Promise((r) => { resolveSilent = r; }));

    renderWorkspace(MICRO_LAB, "/", connection);
    const sampleCell = await screen.findByText("Initial Sample");
    await user.click(sampleCell);

    // Start a visible load (Refresh) that hangs
    await user.click(screen.getByRole("button", { name: /refresh/i }));
    await waitFor(() => expect(screen.getByRole("progressbar")).toBeTruthy());

    // Emit a live record change from another user so RecordChangedBanner offers Reload (calls loadRecords(true))
    act(() => {
      emit("signal", { kind: "record", key: "sample:101", actorUserId: 999 });
    });
    const reloadBtn = await screen.findByRole("button", { name: /^reload$/i });
    await user.click(reloadBtn);

    expect(visibleSignal?.aborted).toBe(true);
    expect(screen.getByRole("progressbar")).toBeTruthy();

    // Resolving the silent load MUST end loading even though the visible load was aborted
    resolveSilent({ items: [makeSample(102, "After Silent Load", 1)], totalCount: 1, page: 1, pageSize: 50, totalPages: 1 });
    await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
    expect(screen.getByText("After Silent Load")).toBeTruthy();

    resolveVisible({ items: [makeSample(999, "Stale Visible Response", 1)], totalCount: 1, page: 1, pageSize: 50, totalPages: 1 });
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText("Stale Visible Response")).toBeNull();
  });

  it("keeps owed workload counts refresh across an abort (item 2)", async () => {
    const user = userEvent.setup();
    let resolveFirst!: (v: PagedResult<SampleRecord>) => void;
    vi.mocked(ReceiveService.getWorkloadCounts)
      .mockResolvedValueOnce(EMPTY_COUNTS)
      .mockResolvedValueOnce({ ...EMPTY_COUNTS, readyToRead: 7 });
    vi.mocked(ReceiveService.getRecordsPaged)
      .mockResolvedValueOnce({ items: [makeSample(101, "Initial Sample", 1)], totalCount: 1, page: 1, pageSize: 50, totalPages: 1 })
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }))
      .mockResolvedValueOnce({ items: [makeSample(102, "Filtered Sample", 1)], totalCount: 1, page: 1, pageSize: 50, totalPages: 1 });

    renderWorkspace(MICRO_LAB);
    expect(await screen.findByText("Initial Sample")).toBeTruthy();
    expect(ReceiveService.getWorkloadCounts).toHaveBeenCalledTimes(1);

    // Refresh starts a load with includeCounts=true
    await user.click(screen.getByRole("button", { name: /refresh/i }));
    await waitFor(() => expect(ReceiveService.getRecordsPaged).toHaveBeenCalledTimes(2));

    // Change search before Refresh finishes: aborts Refresh, triggers filter load (includeCounts=false normally)
    const searchInput = screen.getByRole("textbox");
    await user.type(searchInput, "abc");

    await waitFor(() => expect(screen.getByText("Filtered Sample")).toBeTruthy());
    resolveFirst({ items: [], totalCount: 0, page: 1, pageSize: 50, totalPages: 0 });
    await waitFor(() => expect(ReceiveService.getWorkloadCounts).toHaveBeenCalledTimes(3));
  });

  it("discards late superseded ?open=step getSample answer while mounted (r2 item 10)", async () => {
    const resolvers777: Array<(v: SampleRecord) => void> = [];
    const resolvers889: Array<(v: SampleRecord) => void> = [];
    vi.mocked(ReceiveService.getRecordsPaged).mockResolvedValue({ items: [], totalCount: 0, page: 1, pageSize: 50, totalPages: 0 });
    vi.mocked(ReceiveService.getSample).mockImplementation((id) => {
      if (id === 777) return new Promise((r) => { resolvers777.push(r); });
      return new Promise((r) => { resolvers889.push(r); });
    });

    const router = createMemoryRouter(
      [
        {
          path: "/",
          element: (
            <PinnedLightTheme>
              <AuthProvider>
                <LiveProvider connection={makeFakeConnection().connection}>
                  <ReceivingTestingWorkspacePage lab={MICRO_LAB} />
                </LiveProvider>
              </AuthProvider>
            </PinnedLightTheme>
          )
        }
      ],
      { initialEntries: ["/?sampleId=777&testOrderId=888&open=step"] }
    );
    render(<RouterProvider router={router} />);
    await waitFor(() => expect(ReceiveService.getSample).toHaveBeenCalledWith(777, 1, undefined));

    // Navigate to a newer deep link before sample 777 returns
    await act(async () => {
      await router.navigate("/?sampleId=889&testOrderId=890&open=step");
    });
    await waitFor(() => expect(ReceiveService.getSample).toHaveBeenCalledWith(889, 1, undefined));

    act(() => {
      for (const resolve of resolvers889) resolve(makeSample(889, "Newer Deep Link Sample", 1));
    });
    expect(await screen.findByText("Newer Deep Link Sample")).toBeTruthy();

    // Old deep link (including Effect #1's promise!) resolves late with an eligible step test;
    // must NOT open a dialog or overwrite sample 889
    const staleSample = {
      ...makeSample(777, "Stale Deep Link Sample", 1),
      assignedTests: [
        {
          testOrderId: 888,
          testCode: "TAMC",
          testName: "Total Aerobic Count",
          status: "Pending",
          workflowStatus: "Pending",
          workflowState: "PENDING",
          skipsPreparation: true
        }
      ]
    } as unknown as SampleRecord;
    act(() => {
      for (const resolve of resolvers777) resolve(staleSample);
    });
    await new Promise((r) => setTimeout(r, 120));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText(/Stale Deep Link Sample/i)).toBeNull();
    expect(screen.getByText("Newer Deep Link Sample")).toBeTruthy();
  });

  it("keeps checked ?sampleIds= samples when list arrives or another box is ticked before getSample answers (r2 item 1)", async () => {
    const user = userEvent.setup();
    let resolveList!: (v: PagedResult<SampleRecord>) => void;
    let resolve501!: (v: SampleRecord) => void;
    let resolve502!: (v: SampleRecord) => void;

    vi.mocked(ReceiveService.getRecordsPaged).mockReturnValueOnce(new Promise((r) => { resolveList = r; }));
    vi.mocked(ReceiveService.getSample).mockImplementation((id) => {
      if (id === 501) return new Promise((r) => { resolve501 = r; });
      return new Promise((r) => { resolve502 = r; });
    });

    renderWorkspace(MICRO_LAB, "/?sampleIds=501,502");
    await waitFor(() => {
      expect(ReceiveService.getSample).toHaveBeenCalledWith(501, 1, undefined);
      expect(ReceiveService.getSample).toHaveBeenCalledWith(502, 1, undefined);
    });

    // List arrives (re-runs effect) and user ticks sample 601 BEFORE getSample(501/502) answer
    resolveList({ items: [makeSample(601, "List Sample 601", 1)], totalCount: 1, page: 1, pageSize: 50, totalPages: 1 });
    const row601Checkbox = await screen.findByRole("checkbox", { name: /List Sample 601/i });
    await user.click(row601Checkbox);

    // Now the earlier getSample calls resolve
    resolve501(makeSample(501, "Prechecked Sample 501", 1));
    resolve502(makeSample(502, "Prechecked Sample 502", 1));
    await new Promise((r) => setTimeout(r, 30));

    // Toggle "Show selected only" and verify all three samples are present
    const showBtn = await screen.findByRole("button", { name: /show selected/i });
    await user.click(showBtn);
    expect(await screen.findByText("Prechecked Sample 501")).toBeTruthy();
    expect(screen.getByText("Prechecked Sample 502")).toBeTruthy();
    expect(screen.getByText("List Sample 601")).toBeTruthy();
  });

  it("adds a late checked sample to an already open selected-only view", async () => {
    const user = userEvent.setup();
    const resolvers = new Map<number, (v: SampleRecord) => void>();
    vi.mocked(ReceiveService.getRecordsPaged).mockResolvedValue({
      items: [makeSample(601, "List Sample 601", 1)], totalCount: 1, page: 1, pageSize: 50, totalPages: 1
    });
    vi.mocked(ReceiveService.getSample).mockImplementation((id) => new Promise((r) => { resolvers.set(id, r); }));

    renderWorkspace(MICRO_LAB, "/?sampleIds=501,502");
    await user.click(await screen.findByRole("checkbox", { name: /List Sample 601/i }));
    await user.click(await screen.findByRole("button", { name: /show selected/i }));
    expect(await screen.findByText("List Sample 601")).toBeTruthy();
    expect(screen.queryByText("Late Sample 501")).toBeNull();

    await act(async () => resolvers.get(501)!(makeSample(501, "Late Sample 501", 1)));
    expect(await screen.findByText("Late Sample 501")).toBeTruthy();
  });

  it("keeps New Sample enabled after a failed non-403 initial list load (r2 item 5)", async () => {
    vi.mocked(ReceiveService.getRecordsPaged).mockRejectedValueOnce(new Error("Network error"));
    renderWorkspace(MICRO_LAB);

    await waitFor(() => expect(ReceiveService.getRecordsPaged).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.getByRole("button", { name: /new sample/i }).hasAttribute("disabled")).toBe(false);
  });

  it("keeps New Sample enabled during a reload after initial data has loaded (item 9)", async () => {
    const user = userEvent.setup();
    let resolveReload!: (v: PagedResult<SampleRecord>) => void;
    vi.mocked(ReceiveService.getRecordsPaged)
      .mockResolvedValueOnce({ items: [makeSample(101, "Initial Sample", 1)], totalCount: 1, page: 1, pageSize: 50, totalPages: 1 })
      .mockImplementationOnce(() => new Promise((r) => { resolveReload = r; }));

    renderWorkspace(MICRO_LAB);
    expect(await screen.findByText("Initial Sample")).toBeTruthy();

    const newSampleBtn = screen.getByRole("button", { name: /new sample/i });
    expect(newSampleBtn.hasAttribute("disabled")).toBe(false);

    await user.click(screen.getByRole("button", { name: /refresh/i }));
    await waitFor(() => expect(screen.getByRole("progressbar")).toBeTruthy());
    expect(screen.getByRole("button", { name: /new sample/i }).hasAttribute("disabled")).toBe(false);

    resolveReload({ items: [makeSample(101, "Initial Sample", 1)], totalCount: 1, page: 1, pageSize: 50, totalPages: 1 });
    await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  });
});
