import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "@mui/material/styles";
import { MemoryRouter, useLocation, useSearchParams } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { publicApiService } from "../../services/publicApiService";
import { lightTheme } from "../../theme";
import { AuthProvider } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import { labelService } from "../../services/labelService";
import { masterDataOptions } from "../../services/masterDataOptions";
import { laboratorySectionService } from "../../services/laboratorySectionService";
import { ReceiveService, type RegisterPage } from "./services/ReceiveService";
import type { SampleRecord } from "./types/receivingTypes";
import { ReceivingPage } from "./ReceivingPage";
import { exportLogService } from "../../components/lab/table/services/exportLogService";
import { renderInArabic, resetLanguage } from "../../i18n/testUtils";

vi.mock("../../services/publicApiService", () => ({ publicApiService: { activeCustomers: vi.fn() } }));
vi.mock("./services/ReceiveService", () => ({
  ReceiveService: {
    getRegister: vi.fn(),
    getSample: vi.fn(),
    receiveBatch: vi.fn(),
    receiveItemBased: vi.fn(),
    receiveWater: vi.fn(),
    receiveEM: vi.fn(),
    receiveAfterCleaning: vi.fn(),
    receiptLabs: vi.fn(),
    itemGrades: vi.fn(),
    uploadSampleDocument: vi.fn()
  }
}));

vi.mock("../../services/masterDataOptions", () => ({
  masterDataOptions: {
    getCausesOfTesting: vi.fn(),
    getSamplers: vi.fn(),
    getProductionStages: vi.fn(),
    getWaterSamplingPoints: vi.fn(),
    getWaterDepartments: vi.fn(),
    getDepartments: vi.fn(),
    getMachines: vi.fn(),
    getItems: vi.fn()
  }
}));

// Network boundaries of the table: the export log (the audit entry of an export) and the saved views.
vi.mock("../../components/lab/table/services/exportLogService", () => ({ exportLogService: { log: vi.fn() } }));
vi.mock("../../components/lab/table/services/tableViewService", () => ({
  tableViewService: { list: vi.fn().mockResolvedValue([]), create: vi.fn(), update: vi.fn(), remove: vi.fn(), setDefault: vi.fn() }
}));

vi.mock("../../services/labelService", () => ({
  labelService: {
    getStatus: vi.fn(),
    print: vi.fn(),
    getFormats: vi.fn(),
    updateFormat: vi.fn(),
    resolveScan: vi.fn()
  }
}));

vi.mock("../../services/laboratorySectionService", () => ({
  laboratorySectionService: {
    getSections: vi.fn().mockResolvedValue([])
  }
}));

function seedPermissions(permissions: string[]) {
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  const token = `${b64({ alg: "none" })}.${b64({ role: "SectionHead", permission: permissions })}.x`;
  localStorage.setItem("microlims_token", token);
}

const createdSample: SampleRecord = {
  id: 501,
  sampleId: 501,
  referenceNumber: "RM-2026-0501",
  category: "RawMaterial",
  displayName: "Lactose Monohydrate",
  departmentId: null,
  machineId: null,
  waterDepartmentId: null,
  productionStage: null,
  causeOfTesting: "Routine",
  batchNumber: "LOT-LM-01",
  controlNumber: "CTRL-01",
  status: "Received",
  preparationStatus: "NotRequired",
  receivedAt: "2026-11-13T08:00:00Z",
  sampledBy: "Analyst Alice",
  assignedTests: []
};

// What GET /testorders/page answers for the register.
function registerPage(items: SampleRecord[], extra: Partial<RegisterPage> = {}): RegisterPage {
  return {
    items,
    totalCount: items.length,
    matchingCount: items.length,
    statusCounts: { all: items.length, received: items.length, inTesting: 0, underReview: 0, underApproval: 0, approved: 0 },
    page: 1,
    pageSize: 25,
    totalPages: items.length ? 1 : 0,
    ...extra
  };
}

function renderPage() {
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter>
          <ReceivingPage />
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

const received = { samples: [{ id: 501, referenceNumber: "RM-2026-0501", warnings: ["Quantity is below the minimum."] }] };

function WhereAmI() {
  return <output data-testid="path">{useLocation().pathname}</output>;
}

// The register as the "New samples" page returns to it.
function renderAfterReceipt() {
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={[{ pathname: "/receiving", state: { received } }]}>
          <ReceivingPage />
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

describe("ReceivingPage label printing offer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    seedPermissions([PERMISSIONS.SAMPLES_RECEIVE]);

    vi.mocked(ReceiveService.getRegister).mockResolvedValue(registerPage([]));
    vi.mocked(ReceiveService.receiveBatch).mockResolvedValue({
      samples: [{ row: 0, sampleId: 501, referenceNumber: "RM-2026-0501", preparationStatus: "NeedsPreparation" }]
    });
    vi.mocked(ReceiveService.receiveItemBased).mockResolvedValue(createdSample);
    vi.mocked(ReceiveService.receiptLabs).mockResolvedValue([
      { sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical", testCount: 1 }
    ]);
    vi.mocked(ReceiveService.itemGrades).mockResolvedValue([]);
    vi.mocked(publicApiService.activeCustomers).mockResolvedValue([{ id: 51, code: "DEMO", name: "Demo Customer", isActive: true, version: 1 }]);

    vi.mocked(masterDataOptions.getCausesOfTesting).mockResolvedValue([{ id: 1, name: "Routine" }]);
    vi.mocked(masterDataOptions.getSamplers).mockResolvedValue([{ id: 1, name: "Analyst Alice" }]);
    vi.mocked(masterDataOptions.getProductionStages).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getWaterSamplingPoints).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getWaterDepartments).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getDepartments).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getMachines).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getItems).mockResolvedValue([
      { id: 11, name: "Lactose Monohydrate", category: "RawMaterial" }
    ]);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it.each([[PERMISSIONS.SAMPLES_RECEIVE], [PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB]])(
    "offers no Receive button with %s alone: the free laboratory choice needs both",
    async (permission) => {
      localStorage.clear();
      seedPermissions([permission]);
      renderPage();
      await screen.findByRole("heading", { level: 1 });
      expect(screen.queryByRole("button", { name: "Receive" })).toBeNull();
    }
  );

  it("opens the New samples page from Receive", async () => {
    const user = userEvent.setup();
    seedPermissions([PERMISSIONS.SAMPLES_RECEIVE, PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB]);
    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/receiving"]}>
            <ReceivingPage />
            <WhereAmI />
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );
    await user.click(await screen.findByRole("button", { name: "Receive" }));
    expect(screen.getByTestId("path").textContent).toBe("/receiving/new");
  });

  it("shows what the New samples page recorded, with its warnings, and offers label printing", async () => {
    vi.mocked(labelService.getStatus).mockResolvedValue([
      { entityType: "Sample", entityId: 501, canPrint: true, blockedReason: null, printCount: 0, defaultCopies: 1 }
    ]);
    renderAfterReceipt();

    expect(await screen.findByText("1 sample received: RM-2026-0501")).toBeTruthy();
    expect(screen.getByText(/Quantity is below the minimum\./)).toBeTruthy();
    expect(await screen.findByRole("dialog", { name: /Print labels/i })).toBeTruthy();
  }, 15000);

  it("says in the received banner which samples are ready and which still need Prepare", async () => {
    vi.mocked(labelService.getStatus).mockResolvedValue([]);
    const state = { received: { samples: [
      { id: 501, referenceNumber: "WT-2612-001", warnings: [], preparationStatus: "Ready" },
      { id: 502, referenceNumber: "WT-2612-002", warnings: [], preparationStatus: "NeedsPreparation" }
    ] } };
    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={[{ pathname: "/receiving", state }]}>
            <ReceivingPage />
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );

    expect(await screen.findByText("2 samples received: WT-2612-001, WT-2612-002")).toBeTruthy();
    expect(screen.getByText("Ready for testing: WT-2612-001")).toBeTruthy();
    expect(screen.getByText("Still to prepare: WT-2612-002. Use \"Prepare\" in the list.")).toBeTruthy();
  }, 15000);

  it("does not open the print dialog when printing is unavailable", async () => {
    vi.mocked(labelService.getStatus).mockResolvedValue([
      { entityType: "Sample", entityId: 501, canPrint: false, blockedReason: "Label printing is disabled.", printCount: 0, defaultCopies: 1 }
    ]);
    renderAfterReceipt();

    expect(await screen.findByText("1 sample received: RM-2026-0501")).toBeTruthy();
    await waitFor(() => expect(labelService.getStatus).toHaveBeenCalled());
    expect(screen.queryByRole("dialog")).toBeNull();
  }, 15000);
});

describe("ReceivingPage export", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(ReceiveService.getRegister).mockResolvedValue(registerPage([createdSample]));
    vi.mocked(exportLogService.log).mockResolvedValue({
      exportId: 77, serverTimeUtc: "2026-11-17T10:00:00Z", timeZoneId: "UTC", exportedBy: "Hana Head"
    });
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("lets a user holding Data.Export select rows and export them, logging the export with the server", async () => {
    const user = userEvent.setup();
    seedPermissions([PERMISSIONS.SAMPLES_RECEIVE, PERMISSIONS.DATA_EXPORT]);
    renderPage();

    await user.click(await screen.findByRole("checkbox", { name: /Select Lactose Monohydrate/ }));
    await user.click(await screen.findByRole("button", { name: "Export selected" }));

    await waitFor(() => expect(exportLogService.log).toHaveBeenCalledTimes(1));
    expect(exportLogService.log).toHaveBeenCalledWith(
      expect.objectContaining({ tableKey: "samples.receiving", rowCount: 1, recordIds: ["501"] })
    );
  });

  it("offers no row selection to a user without Data.Export", async () => {
    seedPermissions([PERMISSIONS.SAMPLES_RECEIVE]);
    renderPage();

    await screen.findByText("Lactose Monohydrate");
    expect(screen.queryByRole("checkbox", { name: /Select Lactose Monohydrate/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Export selected" })).toBeNull();
  });

  it("clears select-all-matching and bulk bar when filter or search changes", async () => {
    const user = userEvent.setup();
    const secondSample: SampleRecord = {
      ...createdSample,
      id: 502,
      sampleId: 502,
      referenceNumber: "RM-2026-0502",
      displayName: "Microcrystalline Cellulose",
    };
    // Two matches, one of them on another page.
    vi.mocked(ReceiveService.getRegister).mockImplementation(async (filter) =>
      filter.pageSize === 100
        ? registerPage([createdSample, secondSample])
        : registerPage([createdSample], { totalCount: 2, matchingCount: 2 }));

    function FilterTrigger() {
      const [, setSearchParams] = useSearchParams();
      return (
        <button type="button" onClick={() => setSearchParams({ q: "Lactose" })}>
          Apply Test Search
        </button>
      );
    }

    seedPermissions([PERMISSIONS.SAMPLES_RECEIVE, PERMISSIONS.DATA_EXPORT]);
    render(
      <ThemeProvider theme={lightTheme}>
        <AuthProvider>
          <MemoryRouter>
            <ReceivingPage />
            <FilterTrigger />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    );

    await user.click(await screen.findByRole("checkbox", { name: /Select Lactose Monohydrate/ }));
    expect(await screen.findByText("1 selected")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Select all 2 that match/i }));
    expect(await screen.findByText("2 selected")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Export selected" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Export selected" }));
    await waitFor(() => expect(exportLogService.log).toHaveBeenCalledWith(
      expect.objectContaining({ rowCount: 2, recordIds: ["501", "502"] })
    ));
    expect(screen.getByText("2 selected")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Apply Test Search" }));

    await waitFor(() => expect(screen.queryByText("2 selected")).toBeNull());
    expect(screen.queryByRole("button", { name: "Export selected" })).toBeNull();
    expect((screen.getByRole("checkbox", { name: /Select Lactose Monohydrate/ }) as HTMLInputElement).checked).toBe(false);
  });
});

describe("ReceivingPage in Arabic", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    seedPermissions([PERMISSIONS.SAMPLES_RECEIVE]);
    vi.mocked(ReceiveService.getRegister).mockResolvedValue(registerPage([createdSample]));
  });

  afterEach(async () => {
    cleanup();
    localStorage.clear();
    await resetLanguage();
  });

  it("lays the page out right to left and keeps the sample identifier left to right", async () => {
    await renderInArabic(
      <AuthProvider>
        <MemoryRouter>
          <ReceivingPage />
        </MemoryRouter>
      </AuthProvider>,
      ["common", "receiving"]
    );

    expect(document.documentElement.dir).toBe("rtl");
    expect(await screen.findByRole("heading", { name: "استلام عينة" })).toBeTruthy();
    const identifier = await screen.findByText("RM-2026-0501");
    expect(identifier.closest("bdi")?.getAttribute("dir")).toBe("ltr");
  });
});

describe("ReceivingPage register", () => {
  const sample: SampleRecord = {
    ...createdSample,
    referenceNumber: "FP-2026-0501",
    category: "FinishedProduct",
    displayName: "Alpha Tablet",
    grade: null,
    sampleQuantity: "20 tablets",
    customerId: null,
    itemId: null,
    dueAt: "2026-11-14T08:00:00Z",
    isOverdue: true,
    canEditDetails: true,
    preparationStatus: "Ready",
    status: "InTesting",
    assignedTests: [
      { testOrderId: 11, sectionId: 1, testCode: "TAMC", status: "Approved", workflowStatus: "Approved", locationCount: 0, assignedAnalystId: 5, assignedAnalystName: "Mona TEST" },
      { testOrderId: 12, sectionId: 2, testCode: "ASSAY", status: "InProgress", workflowStatus: "InProgress", locationCount: 0, assignedAnalystId: null, assignedAnalystName: null }
    ]
  };
  const original: SampleRecord = { ...sample, sampleId: 601, referenceNumber: "FP-2026-0601", displayName: "Beta Capsule", status: "RetestRequested", isOverdue: false };
  const retest: SampleRecord = {
    ...sample, sampleId: 602, referenceNumber: "FP-2026-0601-R1", displayName: "Beta Capsule retest",
    originSampleId: 601, originReferenceNumber: "FP-2026-0601", isOverdue: false
  };
  const section = (sectionId: number, sectionCode: string, sectionName: string) =>
    ({ sectionId, sectionCode, sectionName, departmentId: 1, departmentCode: "QC", departmentName: "Quality Control" });

  const lastAsked = () => vi.mocked(ReceiveService.getRegister).mock.lastCall![0];

  function open(url = "/receiving", permissions: string[] = [PERMISSIONS.SAMPLES_RECEIVE]) {
    seedPermissions(permissions);
    return render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={[url]}>
            <ReceivingPage />
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(ReceiveService.getRegister).mockResolvedValue(registerPage([sample]));
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([
      section(1, "MICRO", "Microbiology Laboratory"),
      section(2, "FP", "Physicochemical Laboratory")
    ]);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("asks the server for the three receiving categories and shows one row with its laboratories", async () => {
    open();

    expect(await screen.findByText("Alpha Tablet")).toBeTruthy();
    expect(await screen.findByText("Micro 1/1 · Physchem 0/1")).toBeTruthy();
    expect(screen.getByText(/Overdue by/)).toBeTruthy();
    expect(screen.getByText("Mona TEST")).toBeTruthy();
    expect(lastAsked()).toEqual(expect.objectContaining({
      categories: "FinishedProduct,RawMaterial,PackagingMaterial", search: "", page: 1, pageSize: 25
    }));
    expect(screen.getByRole("textbox", { name: /Search Receiving Sample Register/i })).toBeTruthy();
  });

  it("shows the server's counts and asks for the status chosen", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.getRegister).mockResolvedValue(registerPage([sample], {
      statusCounts: { all: 24, received: 6, inTesting: 9, underReview: 4, underApproval: 2, approved: 3 }
    }));
    open();

    const tabs = await screen.findByRole("group", { name: "Filter by status" });
    await waitFor(() => expect(within(tabs).getByRole("button", { name: /All\s*24/ })).toBeTruthy());
    expect(within(tabs).getByRole("button", { name: /Pending Approval\s*2/ })).toBeTruthy();

    await user.click(within(tabs).getByRole("button", { name: /Pending Review\s*4/ }));
    await waitFor(() => expect(lastAsked().statusGroup).toBe("UnderReview"));
    await user.click(within(tabs).getByRole("button", { name: /All\s*24/ }));
    await waitFor(() => expect(lastAsked().statusGroup).toBeUndefined());
  });

  it("asks for the type and laboratory chosen", async () => {
    const user = userEvent.setup();
    open();
    await screen.findByText("Alpha Tablet");

    await user.click(screen.getByRole("combobox", { name: /Type/ }));
    await user.click(await screen.findByRole("option", { name: "Raw Material" }));
    await waitFor(() => expect(lastAsked().categories).toBe("RawMaterial"));

    await user.click(screen.getByRole("combobox", { name: /Laboratory/ }));
    await user.click(await screen.findByRole("option", { name: "Physicochemical Laboratory" }));
    await waitFor(() => expect(lastAsked().laboratoryId).toBe(2));
  });

  it("keeps the newest search when an earlier answer arrives after it", async () => {
    const user = userEvent.setup();
    const answers = new Map<string, (page: RegisterPage) => void>();
    vi.mocked(ReceiveService.getRegister).mockImplementation((filter) =>
      new Promise<RegisterPage>((resolve) => { answers.set(filter.search ?? "", resolve); }));
    open();

    const box = await screen.findByRole("textbox", { name: /Search Receiving Sample Register/i });
    await user.type(box, "slow");
    await waitFor(() => expect(answers.has("slow")).toBe(true));
    await user.clear(box);
    await user.type(box, "fast");
    await waitFor(() => expect(answers.has("fast")).toBe(true));

    await act(async () => { answers.get("fast")!(registerPage([{ ...sample, displayName: "Newest answer" }])); });
    await act(async () => { answers.get("slow")!(registerPage([{ ...sample, displayName: "Stale answer" }])); });

    expect(await screen.findByText("Newest answer")).toBeTruthy();
    expect(screen.queryByText("Stale answer")).toBeNull();
    // The search is sent once, after typing stops, not once per letter.
    expect(answers.has("sl")).toBe(false);
  });

  it("says when nothing matches and clears the search and filters", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.getRegister).mockImplementation(async (filter) =>
      registerPage(filter.search ? [] : [sample]));
    open("/receiving?q=zzz");

    expect(await screen.findByText("No samples match the search and filters.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(await screen.findByText("Alpha Tablet")).toBeTruthy();
    expect((screen.getByRole("textbox", { name: /Search Receiving Sample Register/i }) as HTMLInputElement).value).toBe("");
  });

  it("says when nothing has been received", async () => {
    vi.mocked(ReceiveService.getRegister).mockResolvedValue(registerPage([]));
    open();

    expect(await screen.findByText("No samples have been received yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
  });

  it("keeps a load failure on screen until Try again succeeds", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.getRegister).mockRejectedValueOnce(new Error("down"));
    open();

    await user.click(await screen.findByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Alpha Tablet")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("opens the other fields of a row with its arrow", async () => {
    const user = userEvent.setup();
    open();
    expect(screen.queryByText("20 tablets")).toBeNull();

    await user.click(await screen.findByRole("button", { name: "Show details of FP-2026-0501" }));

    expect(screen.getByText("20 tablets")).toBeTruthy();
    expect(screen.getByText("Analyst Alice")).toBeTruthy();
    expect(screen.getByText("#501")).toBeTruthy();
    // The customer is named only to someone who may change it.
    expect(screen.queryByText("Customer")).toBeNull();
    expect(ReceiveService.getSample).not.toHaveBeenCalled();
  });

  it("names the customer to someone who may correct the sample", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.getRegister).mockResolvedValue(registerPage([{ ...sample, customerId: 51 }]));
    vi.mocked(ReceiveService.getSample).mockResolvedValue({ ...sample, customerId: 51, customerCode: "DEMO", customerName: "Demo Customer" });
    open("/receiving", [PERMISSIONS.SAMPLES_CORRECT]);

    await user.click(await screen.findByRole("button", { name: "Show details of FP-2026-0501" }));

    expect(await screen.findByText("DEMO · Demo Customer")).toBeTruthy();
    expect(ReceiveService.getSample).toHaveBeenCalledWith(501);
  });

  it("keeps a retest under its original, opened from the retest count", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.getRegister).mockResolvedValue(registerPage([original, retest]));
    open();
    await screen.findByText("Beta Capsule");
    expect(screen.queryByText("Beta Capsule retest")).toBeNull();

    await user.click(screen.getByRole("button", { name: "1 retest" }));

    const rows = screen.getAllByRole("row").map((row) => row.textContent ?? "");
    const at = rows.findIndex((text) => text.includes("Beta Capsule retest"));
    expect(at).toBeGreaterThan(0);
    expect(rows[at - 1]).toContain("Beta Capsule");
  });

  it("offers a voided sample for reading only", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.getRegister).mockResolvedValue(registerPage([
      { ...sample, status: "Voided", canEditDetails: false, isOverdue: false, dueAt: null }
    ]));
    open("/receiving", [PERMISSIONS.SAMPLES_RECEIVE, PERMISSIONS.SAMPLES_CORRECT]);

    await screen.findByText("Alpha Tablet");
    expect((screen.getByRole("button", { name: /cannot|locked|Edit/i }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: /FP-2026-0501.*actions|actions.*FP-2026-0501/i }));
    expect(screen.queryByRole("menuitem", { name: /Add Laboratory/i })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /Prepare/i })).toBeNull();
  });

  it("sends a header sort to the server", async () => {
    const user = userEvent.setup();
    open();
    await screen.findByText("Alpha Tablet");

    await user.click(screen.getByRole("button", { name: /Assigned to/ }));

    await waitFor(() => expect(lastAsked()).toEqual(expect.objectContaining({ sortBy: "assignedTo", sortDir: "asc" })));
  });
});
