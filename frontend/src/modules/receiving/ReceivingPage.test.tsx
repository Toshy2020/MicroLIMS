import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "@mui/material/styles";
import { MemoryRouter, useSearchParams } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { publicApiService } from "../../services/publicApiService";
import { lightTheme } from "../../theme";
import { AuthProvider } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import { labelService } from "../../services/labelService";
import { masterDataOptions } from "../../services/masterDataOptions";
import { laboratorySectionService } from "../../services/laboratorySectionService";
import { ReceiveService } from "./services/ReceiveService";
import type { SampleRecord } from "./types/receivingTypes";
import { ReceivingPage } from "./ReceivingPage";
import { exportLogService } from "../../components/lab/table/services/exportLogService";
import { renderInArabic, resetLanguage } from "../../i18n/testUtils";

vi.mock("../../services/publicApiService", () => ({ publicApiService: { activeCustomers: vi.fn() } }));
vi.mock("./services/ReceiveService", () => ({
  ReceiveService: {
    getRecordsPaged: vi.fn(),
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

async function receiveRawMaterialSample(user: ReturnType<typeof userEvent.setup>, chooseCustomer = false) {
  const receiveButton = await screen.findByRole("button", { name: "Receive" });
  await user.click(receiveButton);

  await user.click(await screen.findByText("Raw Material"));
  await user.click(screen.getByRole("button", { name: /Next/i }));

  const itemSelect = await screen.findByLabelText("Sample 1 item");
  await user.click(itemSelect);
  await user.click(await screen.findByRole("option", { name: "Lactose Monohydrate" }));

  const causeSelect = screen.getByLabelText("Sample 1 cause of testing");
  await user.click(causeSelect);
  await user.click(await screen.findByRole("option", { name: "Routine" }));

  const sampledByInput = screen.getByPlaceholderText("Sampled By");
  await user.type(sampledByInput, "Analyst Alice");

  if (chooseCustomer) {
    await user.click(await screen.findByRole("combobox", { name: "Customer for row 1" }));
    await user.click(await screen.findByRole("option", { name: /Demo Customer/ }));
  }
  await user.click(screen.getByRole("button", { name: /Save All Samples/i }));
}

describe("ReceivingPage label printing offer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    seedPermissions([PERMISSIONS.SAMPLES_RECEIVE]);

    vi.mocked(ReceiveService.getRecordsPaged).mockResolvedValue({
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 100,
      totalPages: 0
    });
    vi.mocked(ReceiveService.receiveBatch).mockResolvedValue({
      samples: [{ row: 0, sampleId: 501, referenceNumber: "RM-2026-0501" }]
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

  it("saves the selected customer with the receipt and offers label printing", async () => {
    const user = userEvent.setup();
    vi.mocked(labelService.getStatus).mockResolvedValue([
      {
        entityType: "Sample",
        entityId: 501,
        canPrint: true,
        blockedReason: null,
        printCount: 0,
        defaultCopies: 1
      }
    ]);

    renderPage();
    await receiveRawMaterialSample(user, true);

    expect(await screen.findByText("Print labels")).toBeTruthy();
    expect(ReceiveService.receiveBatch).toHaveBeenCalledWith(expect.objectContaining({
      items: [expect.objectContaining({ customerId: 51, itemId: 11 })],
    }));
    expect(await screen.findByText("RM-2026-0501")).toBeTruthy();
  }, 15000);

  it("does not open the print dialog when printing is unavailable, while keeping the success flow", async () => {
    const user = userEvent.setup();
    vi.mocked(labelService.getStatus).mockResolvedValue([
      {
        entityType: "Sample",
        entityId: 501,
        canPrint: false,
        blockedReason: "Label printing is disabled.",
        printCount: 0,
        defaultCopies: 1
      }
    ]);

    renderPage();
    await receiveRawMaterialSample(user);

    expect(
      await screen.findByText(
        (_c, el) =>
          el?.classList.contains("MuiAlert-message") === true &&
          el.textContent === "Successfully received 1 sample. Test orders generated automatically."
      )
    ).toBeTruthy();
    await waitFor(() => {
      // Initial load (3 categories) + reload after receipt (3 categories)
      expect(vi.mocked(ReceiveService.getRecordsPaged).mock.calls.length).toBeGreaterThanOrEqual(6);
    });
    expect(screen.queryByText("Print labels")).toBeNull();
  }, 15000);
});

describe("ReceivingPage export", () => {
  const rows = (category: string): SampleRecord[] =>
    category === "RawMaterial" ? [createdSample] : [];

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(ReceiveService.getRecordsPaged).mockImplementation(async (filter) => {
      const items = rows(filter?.category ?? "");
      return { items, totalCount: items.length, page: 1, pageSize: 100, totalPages: items.length ? 1 : 0 };
    });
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
    vi.mocked(ReceiveService.getRecordsPaged).mockImplementation(async (filter) => {
      const items = filter?.category === "RawMaterial" ? [createdSample, secondSample] : [];
      return { items, totalCount: items.length, page: 1, pageSize: 100, totalPages: items.length ? 1 : 0 };
    });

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
    vi.mocked(ReceiveService.getRecordsPaged).mockImplementation(async (filter) => {
      const items = filter?.category === "RawMaterial" ? [createdSample] : [];
      return { items, totalCount: items.length, page: 1, pageSize: 100, totalPages: items.length ? 1 : 0 };
    });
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

describe("ReceivingPage URL search (?q=) handoff", () => {
  const sampleA: SampleRecord = {
    ...createdSample,
    id: 501,
    sampleId: 501,
    referenceNumber: "FP-2026-0501",
    displayName: "Alpha Tablet",
    batchNumber: "LOT-ALPHA-1",
    controlNumber: "CTL-ALPHA-1",
    originReferenceNumber: "FP-ORIG-9",
    oosGroupCode: "OOS-GRP-7",
    assignedTests: [
      {
        testOrderId: 11,
        sectionId: 2,
        testCode: "T1",
        status: "Pending",
        locationCount: 0,
        assignedAnalystId: null,
        assignedAnalystName: null
      }
    ]
  };
  const sampleB: SampleRecord = {
    ...createdSample,
    id: 502,
    sampleId: 502,
    referenceNumber: "FP-2026-0502",
    displayName: "Beta Capsule",
    batchNumber: "LOT-BETA-2",
    controlNumber: "CTL-BETA-2",
    assignedTests: []
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    seedPermissions([PERMISSIONS.SAMPLES_RECEIVE]);
    vi.mocked(ReceiveService.getRecordsPaged).mockImplementation(async (filter) => {
      const items = filter?.category === "FinishedProduct" ? [sampleA, sampleB] : [];
      return { items, totalCount: items.length, page: 1, pageSize: 100, totalPages: items.length ? 1 : 0 };
    });
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([
      {
        sectionId: 2,
        sectionCode: "FP",
        sectionName: "Physicochemical Laboratory",
        departmentId: 1,
        departmentCode: "QC",
        departmentName: "Quality Control"
      }
    ]);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("hides the search box and skips section lookup when no ?q= is present", async () => {
    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/receiving"]}>
            <ReceivingPage />
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );
    expect(await screen.findByText("Alpha Tablet")).toBeTruthy();
    expect(screen.getByText("Beta Capsule")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: /Search/i })).toBeNull();
    expect(laboratorySectionService.getSections).not.toHaveBeenCalled();
  });

  it("shows the search box and filters with the pilot rule when ?q= is present, and clearing restores all rows", async () => {
    const user = userEvent.setup();
    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/receiving?q=FP-2026-0501"]}>
            <ReceivingPage />
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );
    const searchInput = await screen.findByRole("textbox", { name: /Search Receiving Sample Register/i });
    expect((searchInput as HTMLInputElement).value).toBe("FP-2026-0501");
    expect(await screen.findByText("Alpha Tablet")).toBeTruthy();
    expect(screen.queryByText("Beta Capsule")).toBeNull();

    // Clearing keeps the search input visible and restores both rows
    await user.clear(searchInput);
    expect(await screen.findByText("Beta Capsule")).toBeTruthy();
    expect(screen.getByText("Alpha Tablet")).toBeTruthy();

    // Origin, OOS group code, batch, control, and laboratory name all match
    await user.type(searchInput, "FP-ORIG-9");
    expect(screen.getByText("Alpha Tablet")).toBeTruthy();
    expect(screen.queryByText("Beta Capsule")).toBeNull();

    await user.clear(searchInput);
    await user.type(searchInput, "OOS-GRP-7");
    expect(screen.getByText("Alpha Tablet")).toBeTruthy();
    expect(screen.queryByText("Beta Capsule")).toBeNull();

    await user.clear(searchInput);
    await user.type(searchInput, "Physicochemical");
    expect(screen.getByText("Alpha Tablet")).toBeTruthy();
    expect(screen.queryByText("Beta Capsule")).toBeNull();
  });
});
