import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "@mui/material/styles";
import { MemoryRouter, useLocation } from "react-router-dom";
import { lightTheme } from "../../theme";
import { AuthProvider } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import { labelService } from "../../services/labelService";
import { masterDataOptions } from "../../services/masterDataOptions";
import { ReceiveService } from "../receiving/services/ReceiveService";
import type { SampleRecord } from "../receiving/types/receivingTypes";
import { ReceivingTestingWorkspacePage } from "./ReceivingTestingWorkspacePage";

vi.mock("../receiving/services/ReceiveService", () => ({
  ReceiveService: {
    getRecordsPaged: vi.fn(),
    getWorkloadCounts: vi.fn(),
    getSample: vi.fn(),
    receiveBatch: vi.fn(),
    receiveAfterCleaning: vi.fn(),
    receiveItemBased: vi.fn(),
    receiveWater: vi.fn(),
    receiveEM: vi.fn(),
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

vi.mock("../../services/labelService", () => ({
  labelService: {
    getStatus: vi.fn(),
    print: vi.fn(),
    getFormats: vi.fn(),
    updateFormat: vi.fn(),
    resolveScan: vi.fn()
  }
}));

function seedPermissions(permissions: string[]) {
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  const token = `${b64({ alg: "none" })}.${b64({ role: "Analyst", permission: permissions })}.x`;
  localStorage.setItem("microlims_token", token);
}

const createdSample: SampleRecord = {
  id: 612,
  sampleId: 612,
  referenceNumber: "RM-2026-0612",
  category: "RawMaterial",
  displayName: "Starch",
  departmentId: null,
  machineId: null,
  waterDepartmentId: null,
  productionStage: null,
  causeOfTesting: "Routine",
  batchNumber: "LOT-ST-01",
  controlNumber: "CTRL-02",
  status: "Received",
  preparationStatus: "NotRequired",
  receivedAt: "2026-11-13T08:00:00Z",
  sampledBy: "Analyst Bob",
  assignedTests: []
};

const received = { samples: [{ id: 612, referenceNumber: "RM-2026-0612", warnings: [] }] };

function WhereAmI() {
  const location = useLocation();
  return <output data-testid="path">{`${location.pathname}${location.search}`}</output>;
}

function renderWorkspace(state?: unknown) {
  return render(
    <ThemeProvider theme={lightTheme}>
      <AuthProvider>
        <MemoryRouter initialEntries={[{ pathname: "/physchem/rmpm", state }]}>
          <ReceivingTestingWorkspacePage
            lab={{ sectionId: 2, code: "FP", name: "Physicochemical Laboratory", area: "rmpm" }}
          />
          <WhereAmI />
        </MemoryRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}

describe("ReceivingTestingWorkspacePage label printing offer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    seedPermissions([PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB]);

    vi.mocked(ReceiveService.getRecordsPaged).mockResolvedValue({
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 50,
      totalPages: 0
    });
    vi.mocked(ReceiveService.getWorkloadCounts).mockResolvedValue({
      needsPreparation: 0,
      readyToRead: 0,
      awaitingReview: 0,
      overdue: 0,
      mine: 0,
      unassigned: 0
    });
    vi.mocked(ReceiveService.receiveBatch).mockResolvedValue({
      samples: [{ row: 0, sampleId: 612, referenceNumber: "RM-2026-0612", preparationStatus: "NeedsPreparation" }]
    });
    vi.mocked(ReceiveService.receiveItemBased).mockResolvedValue(createdSample);
    vi.mocked(ReceiveService.itemGrades).mockResolvedValue([]);

    vi.mocked(masterDataOptions.getCausesOfTesting).mockResolvedValue([{ id: 1, name: "Routine" }]);
    vi.mocked(masterDataOptions.getSamplers).mockResolvedValue([{ id: 1, name: "Analyst Bob" }]);
    vi.mocked(masterDataOptions.getProductionStages).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getWaterSamplingPoints).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getWaterDepartments).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getDepartments).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getMachines).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getItems).mockResolvedValue([
      { id: 19, name: "Starch", category: "RawMaterial" }
    ]);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("opens the New samples page for this laboratory", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await user.click(await screen.findByRole("button", { name: /\+ New Sample/i }));
    expect(screen.getByTestId("path").textContent).toBe("/receiving/new?from=rmpm");
  });

  it("hides + New Sample without the own-laboratory receiving permission", async () => {
    localStorage.clear();
    seedPermissions([PERMISSIONS.SAMPLES_RECEIVE]);
    renderWorkspace();
    await waitFor(() => expect(ReceiveService.getRecordsPaged).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: /New Sample/i })).toBeNull();
  });

  it("offers label printing for what the New samples page recorded", async () => {
    vi.mocked(labelService.getStatus).mockResolvedValue([
      { entityType: "Sample", entityId: 612, canPrint: true, blockedReason: null, printCount: 0, defaultCopies: 1 }
    ]);
    renderWorkspace({ received });

    expect(await screen.findByText("1 sample received: RM-2026-0612")).toBeTruthy();
    expect(await screen.findByRole("dialog", { name: /Print labels/i })).toBeTruthy();
  }, 15000);

  it("does not open the print dialog when printing is unavailable", async () => {
    vi.mocked(labelService.getStatus).mockResolvedValue([
      { entityType: "Sample", entityId: 612, canPrint: false, blockedReason: "Label printing is disabled.", printCount: 0, defaultCopies: 1 }
    ]);
    renderWorkspace({ received });

    expect(await screen.findByText("1 sample received: RM-2026-0612")).toBeTruthy();
    await waitFor(() => expect(labelService.getStatus).toHaveBeenCalled());
    expect(screen.queryByRole("dialog")).toBeNull();
  }, 15000);
});
