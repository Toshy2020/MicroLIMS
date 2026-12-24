import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { BenchModeProvider } from "../../../theme/BenchModeContext";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PermissionRoute } from "../../../routes/PermissionRoute";
import { PERMISSIONS } from "../../../routes/routes";
import { ReceiveService, type PagedResult } from "../services/ReceiveService";
import type { SampleRecord } from "../types/receivingTypes";
import { laboratorySectionService, type LaboratorySection } from "../../../services/laboratorySectionService";
import { SampleSummaryService } from "../../testingWorkspace/services/SampleSummaryService";
import type { SampleSectionSummaryDetail, SampleSummary } from "../../testingWorkspace/types/sampleSummaryTypes";
import { actionAvailabilityService, type ActionAvailabilityDto } from "../../../services/actionAvailabilityService";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { labelService } from "../../../services/labelService";
import { tableViewService } from "../../../components/lab/table/services/tableViewService";
import { getTable } from "../../../components/lab/table/tableRegistry";
import { decodeState } from "../../../components/lab/table/tableUrlCodec";
import { parseViewState } from "../../../components/lab/table/viewState";
import { ReceivingPage } from "../ReceivingPage";
import { ReceivingPilotPage } from "./ReceivingPilotPage";
import { PILOT_REQUIRED_COLUMNS, PILOT_TABLE_KEY } from "./PilotRegister";
import { isKnownPilotStatus } from "./pilotHelpers";

vi.mock("../services/ReceiveService", () => ({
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

vi.mock("../../../services/laboratorySectionService", () => ({
  laboratorySectionService: {
    getSections: vi.fn(),
    getMySections: vi.fn(),
    getUserMemberships: vi.fn(),
    replaceUserMemberships: vi.fn()
  }
}));

vi.mock("../../testingWorkspace/services/SampleSummaryService", () => ({
  SampleSummaryService: {
    getSummary: vi.fn()
  }
}));

vi.mock("../../../services/actionAvailabilityService", () => ({
  actionAvailabilityService: {
    get: vi.fn()
  }
}));

vi.mock("../../../components/lab/table/services/tableViewService", () => ({
  tableViewService: {
    list: vi.fn().mockResolvedValue([]),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    setDefault: vi.fn()
  }
}));

vi.mock("../../../services/masterDataOptions", () => ({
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

vi.mock("../../../services/labelService", () => ({
  labelService: {
    getStatus: vi.fn(),
    print: vi.fn(),
    getFormats: vi.fn(),
    updateFormat: vi.fn(),
    resolveScan: vi.fn()
  }
}));

const ALL_PERMS = Object.values(PERMISSIONS);

const SECTIONS: LaboratorySection[] = [
  {
    sectionId: 1,
    sectionCode: "MICRO",
    sectionName: "Microbiology",
    departmentId: 1,
    departmentCode: "QC",
    departmentName: "Quality Control"
  },
  {
    sectionId: 2,
    sectionCode: "FP",
    sectionName: "Physicochemical",
    departmentId: 1,
    departmentCode: "QC",
    departmentName: "Quality Control",
    physchemAreas: ["fp", "rmpm"]
  }
];

function seedSession(permissions: readonly string[], role = "SectionHead") {
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  const token = `${b64({ alg: "none" })}.${b64({
    "http://schemas.microsoft.com/ws/2008/06/identity/claims/role": role,
    permission: permissions
  })}.sig`;
  localStorage.setItem("microlims_token", token);
  localStorage.setItem("microlims_username", "tester");
  localStorage.setItem("microlims_full_name", "Test User");
  localStorage.setItem("microlims_role", role);
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
}

function makeSample(overrides: Partial<SampleRecord> = {}): SampleRecord {
  return {
    sampleId: 101,
    referenceNumber: "FP-2026-0101",
    category: "FinishedProduct",
    displayName: "Product Q",
    departmentId: null,
    machineId: null,
    waterDepartmentId: null,
    productionStage: null,
    causeOfTesting: "Routine",
    batchNumber: "LOT-2026-0001-ALPHA",
    controlNumber: "CN-2026-0101",
    status: "InTesting",
    preparationStatus: "NotRequired",
    receivedAt: "2026-12-10T09:00:00Z",
    dueAt: "2026-12-11T09:00:00Z",
    isOverdue: false,
    sampledBy: "Dana Reed",
    assignedTests: [
      {
        testOrderId: 1001,
        sectionId: 1,
        testCode: "TAMC",
        status: "InProgress",
        locationCount: 0,
        assignedAnalystId: 5,
        assignedAnalystName: "Maya Chen"
      }
    ],
    ...overrides
  };
}

function makeSection(overrides: Partial<SampleSectionSummaryDetail> = {}): SampleSectionSummaryDetail {
  return {
    sectionId: 1,
    sectionCode: "MICRO",
    sectionName: "Microbiology",
    status: "UnderApproval",
    canView: true,
    reviewedByName: "Eva Stone",
    reviewedAt: "2026-12-10T23:45:00Z",
    approvedByName: null,
    approvedAt: null,
    approvalDecision: null,
    certificateRemarks: null,
    coaAvailable: false,
    closedByName: null,
    closedAt: null,
    closeReason: null,
    signatures: [
      {
        printedName: "Eva Stone",
        username: "eva.stone",
        role: "Reviewer",
        meaning: "Reviewed",
        meaningText: "I confirm the microbiology review is complete.",
        signedAt: "2026-12-10T23:45:00Z",
        comment: "Checked plates"
      }
    ],
    ...overrides
  };
}

function makeSummary(overrides: Partial<SampleSummary> = {}): SampleSummary {
  return {
    sampleId: 101,
    referenceNumber: "FP-2026-0101",
    category: "FinishedProduct",
    displayName: "Product Q",
    productionStage: "Final",
    causeOfTesting: "Routine",
    batchNumber: "LOT-2026-0001-ALPHA",
    controlNumber: "CN-2026-0101",
    status: "UnderReview",
    statusDisplay: "Under Review",
    overallStatus: "InProgress",
    receivedByName: "Dana Reed",
    receivedAt: "2026-12-10T09:00:00Z",
    sampledBy: "Dana Reed",
    sampleQuantity: "20 tablets",
    mfgDate: "2026-11-01",
    expDate: "2028-11-01",
    waterSamplingPointCode: null,
    waterSamplingPointLocation: null,
    storageCondition: null,
    storageTimeHours: null,
    reviewedByName: null,
    reviewedAt: null,
    approvedByName: null,
    approvedAt: null,
    approvalDecision: null,
    certificateRemarks: null,
    allSectionsVisible: true,
    manualEntryCount: 0,
    preparation: {
      amount: 10,
      technique: "Direct",
      filtrationVolume: null,
      washingVolume: null,
      diluent: "Buffer",
      neutralizer: "None",
      preparedByName: "Maya Chen",
      preparedAt: "2026-12-10T10:00:00Z"
    },
    testOrders: [
      {
        testOrderId: 1001,
        testCode: "TAMC",
        testDisplayName: "Total Aerobic Microbial Count",
        specificationText: "NMT 100 CFU/g",
        status: "ResultEntered",
        currentStep: "ResultEntered",
        isSuperseded: false,
        sectionId: 1,
        sectionName: "Microbiology",
        cancelledAtStep: null,
        cancelledAtStage: null,
        incubations: [],
        results: [],
        countTestReadings: [
          {
            id: 55,
            stepName: "Reading",
            plateReadings: "12, 14",
            dilutionFactor: 1,
            average: 13,
            calculatedResult: 13,
            reportedResult: "13 CFU/g",
            alertLimit: "50",
            actionLimit: "80",
            specLimit: "100",
            status: "WithinLimits",
            enteredByName: "Maya Chen",
            enteredAt: "2026-12-10T18:30:00Z"
          }
        ],
        pathogenObservations: [],
        biochemicalResults: [],
        workflowHistory: [],
        locations: [
          {
            sampleLocationId: 9,
            locationKey: "loc-9",
            locationName: "Room A",
            gradeClassification: "C",
            alertLimit: "5",
            actionLimit: "10",
            specLimit: "20",
            cfuResult: 2,
            calculatedResult: 2,
            reportedResult: "2 CFU",
            status: "WithinLimits",
            unit: "CFU",
            enteredByName: "Maya Chen",
            enteredAt: "2026-12-10T18:30:00Z"
          }
        ]
      }
    ],
    timeline: [
      {
        eventType: "ReviewCompleted",
        performedByName: "Eva Stone",
        timestamp: "2026-12-10T23:30:00Z",
        comment: "Secret review note",
        decision: null
      }
    ],
    signatures: [
      {
        printedName: "Dana Reed",
        username: "dana.reed",
        role: "Analyst",
        meaning: "PreparationConfirmed",
        meaningText: "I confirm sample preparation.",
        signedAt: "2026-12-10T10:00:00Z",
        comment: null
      }
    ],
    sections: [makeSection()],
    combinedCoaAvailable: false,
    certificate: {
      sample: {
        matrix: null,
        simple: { rows: [], overallComplies: true },
        supportingRows: [],
        complies: true,
        conclusionText: "Complies",
        resultDate: "2026-12-10",
        methodDocuments: []
      },
      sections: []
    },
    ...overrides
  };
}

function emptyPage(): PagedResult<SampleRecord> {
  return { items: [], totalCount: 0, page: 1, pageSize: 100, totalPages: 0 };
}

function pageOf(items: SampleRecord[]): PagedResult<SampleRecord> {
  return { items, totalCount: items.length, page: 1, pageSize: 100, totalPages: items.length ? 1 : 0 };
}

function Deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function HistoryControls() {
  const navigate = useNavigate();
  return (
    <>
      <button type="button" onClick={() => navigate(-1)}>
        Browser Back
      </button>
      <button type="button" onClick={() => navigate(1)}>
        Browser Forward
      </button>
    </>
  );
}

function SwitchSampleButton({ to }: { to: string }) {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(to)}>
      Switch URL
    </button>
  );
}

function renderPilot(
  initialEntries: string[] = ["/receiving/pilot"],
  extras?: { withHistory?: boolean; switchTo?: string; realReceiving?: boolean }
) {
  return render(
    <BenchModeProvider>
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={initialEntries}>
            <Routes>
              <Route
                element={
                  <PermissionRoute
                    code={[PERMISSIONS.SAMPLES_RECEIVE, PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB]}
                  />
                }
              >
                <Route
                  path="/receiving/pilot"
                  element={
                    <>
                      <ReceivingPilotPage />
                      {extras?.withHistory && <HistoryControls />}
                      {extras?.switchTo && <SwitchSampleButton to={extras.switchTo} />}
                    </>
                  }
                />
                <Route
                  path="/receiving"
                  element={extras?.realReceiving ? <ReceivingPage /> : <h1>Legacy Receiving</h1>}
                />
              </Route>
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    </BenchModeProvider>
  );
}

describe("ReceivingPilotPage (Fix round 1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    seedSession([PERMISSIONS.SAMPLES_RECEIVE]);

    vi.mocked(laboratorySectionService.getSections).mockResolvedValue(SECTIONS);
    vi.mocked(ReceiveService.getRecordsPaged).mockResolvedValue(emptyPage());
    vi.mocked(SampleSummaryService.getSummary).mockResolvedValue(makeSummary());
    vi.mocked(actionAvailabilityService.get).mockResolvedValue([]);
    vi.mocked(labelService.getStatus).mockResolvedValue([]);
    vi.mocked(tableViewService.list).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getCausesOfTesting).mockResolvedValue([{ id: 1, name: "Routine" }]);
    vi.mocked(masterDataOptions.getSamplers).mockResolvedValue([{ id: 1, name: "Dana Reed" }]);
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

  // --- Access, permissions, label print, allowlist (items 34) ---
  it("refuses access without receiving permission and fetches no data", async () => {
    seedSession([PERMISSIONS.SAMPLES_TRACK_ALL]);
    renderPilot();

    expect(await screen.findByText(/Access not available/i)).toBeTruthy();
    expect(ReceiveService.getRecordsPaged).not.toHaveBeenCalled();
    expect(laboratorySectionService.getSections).not.toHaveBeenCalled();
    expect(SampleSummaryService.getSummary).not.toHaveBeenCalled();
  });

  it("allows Samples.ReceiveOwnLab alone and shows the Receive button", async () => {
    seedSession([PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB], "Analyst");
    renderPilot();

    expect(await screen.findByRole("button", { name: "Receive" })).toBeTruthy();
  });

  it("hides the Receive button inside ReceivingPilotPage when the user lacks receive permissions", async () => {
    seedSession([PERMISSIONS.SAMPLES_TRACK_ALL], "Analyst");
    render(
      <BenchModeProvider>
        <PinnedLightTheme>
          <AuthProvider>
            <MemoryRouter initialEntries={["/receiving/pilot"]}>
              <ReceivingPilotPage />
            </MemoryRouter>
          </AuthProvider>
        </PinnedLightTheme>
      </BenchModeProvider>
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Receiving register (pilot)" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Receive" })).toBeNull();
  });

  it("enforces an exact allowlist of buttons on the register and inside the summary even with ALL permissions", async () => {
    seedSession(ALL_PERMS, "SectionHead");
    const sample = makeSample({ sampleId: 901, referenceNumber: "FP-2026-0901" });
    vi.mocked(ReceiveService.getRecordsPaged).mockImplementation(async (filter) =>
      filter?.category === "FinishedProduct" ? pageOf([sample]) : emptyPage()
    );
    vi.mocked(SampleSummaryService.getSummary).mockResolvedValue(makeSummary({ sampleId: 901, referenceNumber: "FP-2026-0901" }));
    vi.mocked(actionAvailabilityService.get).mockResolvedValue([
      { action: "review.complete", allowed: true },
      { action: "approval.approve", allowed: true },
      { action: "sample.void", allowed: true },
      { action: "sample.assign", allowed: true }
    ]);

    renderPilot();
    await screen.findByRole("button", { name: "FP-2026-0901" });

    const registerAllowed = new Set([
      "Refresh",
      "Receive",
      "Sample / Item",
      "Received (UTC)",
      "Batch / Control No.",
      "Laboratories (visible to you)",
      "Status (laboratories you can see)",
      "Due (UTC)",
      "FP-2026-0901",
      "Open summary for FP-2026-0901",
      "Views",
      "Density",
      "Columns",
      "Compact",
      "Comfortable",
      "Compact density",
      "Comfortable density"
    ]);
    for (const btn of screen.getAllByRole("button")) {
      const name = btn.getAttribute("aria-label") || btn.textContent?.trim() || "";
      expect(registerAllowed.has(name), `Unexpected register button: "${name}"`).toBe(true);
    }

    // Open via the reference button (item 34: reference button onClick)
    await userEvent.setup().click(screen.getByRole("button", { name: "FP-2026-0901" }));
    const dialog = await screen.findByRole("dialog");
    expect((await within(dialog).findAllByText(/Total Aerobic Microbial Count/)).length).toBeGreaterThanOrEqual(1);

    const summaryAllowed = new Set([
      "Close dialog",
      "Close",
      "What you can do",
      "History",
      "Signatures",
      "Total Aerobic Microbial Count (TAMC)MicrobiologyResult Entered"
    ]);
    for (const btn of within(dialog).getAllByRole("button")) {
      const name = btn.getAttribute("aria-label") || btn.textContent?.trim() || "";
      expect(
        summaryAllowed.has(name) || name.startsWith("Total Aerobic Microbial Count"),
        `Unexpected summary button: "${name}"`
      ).toBe(true);
    }
  });

  it("offers post-create label print after receiving a sample in the pilot", async () => {
    const user = userEvent.setup();
    vi.mocked(ReceiveService.receiveBatch).mockResolvedValue({
      samples: [{ row: 0, sampleId: 501, referenceNumber: "RM-2026-0501" }]
    });
    vi.mocked(ReceiveService.receiptLabs).mockResolvedValue([
      { sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical", testCount: 1 }
    ]);
    vi.mocked(ReceiveService.itemGrades).mockResolvedValue([]);
    vi.mocked(labelService.getStatus).mockResolvedValue([
      { entityType: "Sample", entityId: 501, canPrint: true, blockedReason: null, printCount: 0, defaultCopies: 1 }
    ]);

    renderPilot();
    await user.click(await screen.findByRole("button", { name: "Receive" }));
    await user.click(await screen.findByText("Raw Material"));
    await user.click(screen.getByRole("button", { name: /Next/i }));
    await user.click(await screen.findByLabelText("Sample 1 item"));
    await user.click(await screen.findByRole("option", { name: "Lactose Monohydrate" }));
    await user.click(screen.getByLabelText("Sample 1 cause of testing"));
    await user.click(await screen.findByRole("option", { name: "Routine" }));
    await user.type(screen.getByPlaceholderText("Sampled By"), "Dana Reed");
    await user.click(screen.getByRole("button", { name: /Save All Samples/i }));

    expect(await screen.findByText("Print labels")).toBeTruthy();
    expect(labelService.getStatus).toHaveBeenCalledWith(
      [expect.objectContaining({ entityType: "Sample", entityId: 501, code: "RM-2026-0501" })],
      expect.any(AbortSignal)
    );
  }, 15000);

  // --- Items 1, 2, 3, 4, 5: Exact SignatureMeaning, propagated outcome, voided section, whole sample, empty text ---
  it.each([
    ["Approve", "Approved", "I approve this section."],
    ["Reject", "Rejected", "I reject this section."],
    ["RetestRetainedSample", "RetestRequested", "I request a retained retest."],
    ["NewSampleRequest", "NewSampleRequested", "I request a new sample."]
  ] as const)("signature matching uses exact meaning %s -> %s (present vs missing)", async (decision, meaning, text) => {
    // Present case (also checks role manifestation & UTC with zone under TZ=Asia/Tokyo)
    vi.mocked(SampleSummaryService.getSummary).mockResolvedValue(
      makeSummary({
        sections: [
          makeSection({
            status: decision === "Approve" ? "Approved" : decision === "Reject" ? "Rejected" : "RetestRequested",
            approvedByName: "Omar Hale",
            approvedAt: "2026-12-11T00:05:00Z",
            approvalDecision: decision,
            signatures: [
              {
                printedName: "Eva Stone",
                username: "eva.stone",
                role: "Reviewer",
                meaning: "Reviewed",
                meaningText: "I confirm review.",
                signedAt: "2026-12-10T23:45:00Z",
                comment: null
              },
              {
                printedName: "Omar Hale",
                username: "omar.hale",
                role: "SectionHead",
                meaning,
                meaningText: text,
                signedAt: "2026-12-11T00:05:00Z",
                comment: null
              }
            ]
          })
        ]
      })
    );
    renderPilot(["/receiving/pilot?sample=101"]);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(text)).toBeTruthy();
    expect(within(dialog).getByText(/Section Head/)).toBeTruthy();
    expect(within(dialog).getByText(/23:45:00 UTC/)).toBeTruthy();
    expect(within(dialog).queryByText(/Signature record unavailable/)).toBeNull();
    cleanup();

    // Missing / near-miss substring case (e.g. meaning "ReviewNotes" must NOT match "Reviewed"!)
    vi.mocked(SampleSummaryService.getSummary).mockResolvedValue(
      makeSummary({
        sections: [
          makeSection({
            status: decision === "Approve" ? "Approved" : decision === "Reject" ? "Rejected" : "RetestRequested",
            reviewedByName: "Eva Stone",
            reviewedAt: "2026-12-10T23:45:00Z",
            approvedByName: "Omar Hale",
            approvedAt: "2026-12-11T00:05:00Z",
            approvalDecision: decision,
            signatures: [
              {
                printedName: "Eva Stone",
                username: "eva.stone",
                role: "Reviewer",
                meaning: "ReviewNotes",
                meaningText: "Not an exact Reviewed meaning.",
                signedAt: "2026-12-10T23:45:00Z",
                comment: null
              }
            ]
          })
        ]
      })
    );
    renderPilot(["/receiving/pilot?sample=101"]);
    const dialog2 = await screen.findByRole("dialog");
    expect(await within(dialog2).findByText(/Technical review: Signature record unavailable/)).toBeTruthy();
    expect(within(dialog2).getByText(/Approval decision: Signature record unavailable/)).toBeTruthy();
  });

  it("handles propagated retest outcome without warning signature unavailable (item 2)", async () => {
    vi.mocked(SampleSummaryService.getSummary).mockResolvedValue(
      makeSummary({
        sections: [
          makeSection({
            status: "Approved",
            approvedByName: "Omar Hale",
            approvedAt: "2026-12-11T01:00:00Z",
            approvalDecision: "RetestRetainedSample",
            signatures: [
              {
                printedName: "Eva Stone",
                username: "eva.stone",
                role: "Reviewer",
                meaning: "Reviewed",
                meaningText: "Reviewed OK.",
                signedAt: "2026-12-10T23:45:00Z",
                comment: null
              },
              {
                printedName: "Omar Hale",
                username: "omar.hale",
                role: "SectionHead",
                meaning: "RetestRequested",
                meaningText: "Retest requested on retained sample.",
                signedAt: "2026-12-11T00:05:00Z",
                comment: null
              }
            ]
          })
        ]
      })
    );
    renderPilot(["/receiving/pilot?sample=101"]);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/Outcome recorded from the retest; no approval signature on this sample\./)).toBeTruthy();
    expect(within(dialog).getByText(/Omar Hale · .*01:00:00 UTC/)).toBeTruthy();
    expect(within(dialog).queryByText(/Signature record unavailable/)).toBeNull();
  });

  it("does not report a missing review on a Voided section, and uses exact empty text (items 3, 5)", async () => {
    vi.mocked(SampleSummaryService.getSummary).mockResolvedValue(
      makeSummary({
        sections: [
          makeSection({
            sectionId: 1,
            sectionName: "Microbiology",
            status: "Voided",
            reviewedByName: "Eva Stone",
            reviewedAt: "2026-12-10T23:45:00Z",
            signatures: []
          }),
          makeSection({
            sectionId: 2,
            sectionName: "Physicochemical",
            status: "InTesting",
            reviewedByName: null,
            reviewedAt: null,
            signatures: []
          })
        ]
      })
    );
    renderPilot(["/receiving/pilot?sample=101"]);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findAllByText("No review, decision or closure signature for this laboratory.")).toHaveLength(2);
    expect(within(dialog).queryByText(/Technical review: Signature record unavailable/)).toBeNull();
  });

  it("shows Whole sample signatures only when allSectionsVisible=true, and never drops unknown meanings (item 4)", async () => {
    vi.mocked(SampleSummaryService.getSummary).mockResolvedValue(
      makeSummary({
        allSectionsVisible: true,
        signatures: [
          {
            printedName: "Dana Reed",
            username: "dana.reed",
            role: "Analyst",
            meaning: "PreparationConfirmed",
            meaningText: "Whole-sample prep signature.",
            signedAt: "2026-12-10T10:00:00Z",
            comment: null
          },
          {
            printedName: "Sam Admin",
            username: "sam.admin",
            role: "SystemAdministrator",
            meaning: "MasterDataChanged",
            meaningText: "Unbound extra signature.",
            signedAt: "2026-12-10T11:00:00Z",
            comment: null
          }
        ]
      })
    );
    renderPilot(["/receiving/pilot?sample=101"]);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Whole-sample prep signature.")).toBeTruthy();
    expect(within(dialog).getByText("Unbound extra signature.")).toBeTruthy();
    cleanup();

    // When allSectionsVisible=false, hide whole-sample signatures and redact section-scoped history (item 10)
    vi.mocked(SampleSummaryService.getSummary).mockResolvedValue(
      makeSummary({
        allSectionsVisible: false,
        timeline: [
          {
            eventType: "ApprovalDecisionMade",
            performedByName: "Hidden Approver",
            timestamp: "2026-12-11T00:05:00Z",
            comment: "Secret approval comment",
            decision: "Reject"
          }
        ],
        signatures: [
          {
            printedName: "Dana Reed",
            username: "dana.reed",
            role: "Analyst",
            meaning: "PreparationConfirmed",
            meaningText: "MUST NOT SHOW WHEN HIDDEN",
            signedAt: "2026-12-10T10:00:00Z",
            comment: null
          }
        ],
        sections: [
          makeSection({ sectionId: 1, canView: true }),
          makeSection({
            sectionId: 2,
            sectionCode: "FP",
            sectionName: "Physicochemical",
            canView: false,
            signatures: [
              {
                printedName: "HIDDEN FP SIGNER",
                username: "hidden.fp",
                role: "SectionHead",
                meaning: "Approved",
                meaningText: "HIDDEN SECTION SIG",
                signedAt: "2026-12-11T00:10:00Z",
                comment: null
              }
            ]
          })
        ]
      })
    );
    renderPilot(["/receiving/pilot?sample=101"]);
    const dialog2 = await screen.findByRole("dialog");
    expect(await within(dialog2).findByText(/Whole-sample signatures are not listed because some laboratories are not visible/)).toBeTruthy();
    expect(within(dialog2).queryByText("MUST NOT SHOW WHEN HIDDEN")).toBeNull();
    expect(within(dialog2).queryByText("HIDDEN SECTION SIG")).toBeNull();
    // Item 10: hidden actor/comment/decision in History
    expect(within(dialog2).getByText("Details hidden: you do not have access to this laboratory")).toBeTruthy();
    expect(within(dialog2).queryByText("Hidden Approver")).toBeNull();
    expect(within(dialog2).queryByText("Secret approval comment")).toBeNull();
    expect(within(dialog2).queryByText("Rejected")).toBeNull();
    // Item 34: hidden section must NOT be queried in actionAvailabilityService
    expect(actionAvailabilityService.get).not.toHaveBeenCalledWith("sample", 101, 2, expect.anything());
  });

  it("prefers server detailsHidden (absent=visible) and hiddenSignatureCount flags over client guesses (G42/G44)", async () => {
    vi.mocked(SampleSummaryService.getSummary).mockResolvedValue(
      makeSummary({
        allSectionsVisible: false,
        hiddenSignatureCount: 2,
        hiddenSignatureSections: ["Physicochemical"],
        hiddenUnlinkedSignatureCount: 1,
        timeline: [
          {
            eventType: "LaboratoryAdded",
            performedByName: "",
            timestamp: "2026-12-11T00:05:00Z",
            comment: null,
            decision: null,
            sectionName: "Physicochemical",
            detailsHidden: true
          },
          {
            eventType: "ReviewCompleted",
            performedByName: "",
            timestamp: "2026-12-11T00:30:00Z",
            comment: null,
            decision: null,
            detailsHidden: true
          },
          {
            eventType: "ApprovalDecisionMade",
            performedByName: "Visible Approver",
            timestamp: "2026-12-11T01:05:00Z",
            comment: "Visible approval note",
            decision: "Approve",
            sectionName: "Microbiology"
            // detailsHidden intentionally omitted: real server payload omits false
          }
        ],
        signatures: [
          {
            printedName: "Dana Reed",
            username: "dana.reed",
            role: "Analyst",
            meaning: "PreparationConfirmed",
            meaningText: "Whole-sample prep signature kept by server.",
            signedAt: "2026-12-10T10:00:00Z",
            comment: null
          }
        ],
        sections: [
          makeSection({ sectionId: 1, canView: true }),
          makeSection({ sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical", canView: false })
        ]
      } as never)
    );
    renderPilot(["/receiving/pilot?sample=101"]);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Whole-sample prep signature kept by server.")).toBeTruthy();

    // Hidden-signature notices are their own item, NOT inside the Whole sample card
    const wholeSampleCard = within(dialog).getByText("Whole sample").closest(".MuiPaper-root") as HTMLElement;
    const outOfScopeNotice = within(dialog).getByText("2 signatures not shown: you do not have access to Physicochemical.");
    const unlinkedNotice = within(dialog).getByText("1 signature not shown: not linked to a laboratory.");
    expect(wholeSampleCard.contains(outOfScopeNotice)).toBe(false);
    expect(wholeSampleCard.contains(unlinkedNotice)).toBe(false);

    // Distinct wording for hidden timeline events
    expect(within(dialog).getByText("Details hidden: you do not have access to this laboratory")).toBeTruthy();
    expect(within(dialog).getByText("Details not shown: laboratory not recorded")).toBeTruthy();

    // Absent detailsHidden MUST be treated as visible when hiddenSignatureCount is a number
    expect(within(dialog).getByText("Visible Approver")).toBeTruthy();
    expect(within(dialog).getByText("Visible approval note")).toBeTruthy();
  });

  it("old-server fallback hides LaboratoryAdded and non-whole-sample signatures when hiddenSignatureCount is missing", async () => {
    vi.mocked(SampleSummaryService.getSummary).mockResolvedValue(
      makeSummary({
        allSectionsVisible: false,
        timeline: [
          {
            eventType: "LaboratoryAdded",
            performedByName: "Legacy AddLab",
            timestamp: "2026-12-11T00:05:00Z",
            comment: "Secret add comment",
            decision: null
          }
        ],
        signatures: [
          {
            printedName: "Tests Selecter",
            username: "tests.sel",
            role: "Analyst",
            meaning: "TestsSelected",
            meaningText: "Tests selected.",
            signedAt: "2026-12-10T10:00:00Z",
            comment: null
          }
        ],
        sections: [
          makeSection({ sectionId: 1, canView: true }),
          makeSection({ sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical", canView: false })
        ]
      })
    );
    renderPilot(["/receiving/pilot?sample=101"]);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Details hidden: you do not have access to this laboratory")).toBeTruthy();
    expect(within(dialog).queryByText("Legacy AddLab")).toBeNull();
    expect(within(dialog).queryByText("Secret add comment")).toBeNull();
    expect(within(dialog).queryByText("Tests Selecter")).toBeNull();
  });

  // --- Overall status: the server's roll-up is recognised, and recorded findings are not hidden behind it ---
  it.each([
    ["a location out of limits", "Out of Specification", { locations: "ActionLimitExceeded" }],
    ["a growth-conforming pathogen observation", "Detected", { pathogen: "GrowthConforming" }]
  ] as const)("shows an open sample with %s as %s above the test results", async (_name, expected, finding) => {
    const order = makeSummary().testOrders[0];
    const testOrders = [
      {
        ...order,
        locations: "locations" in finding ? order.locations.map((l) => ({ ...l, status: finding.locations })) : [],
        pathogenObservations:
          "pathogen" in finding
            ? [{ observation: finding.pathogen } as SampleSummary["testOrders"][number]["pathogenObservations"][number]]
            : []
      }
    ];
    vi.mocked(SampleSummaryService.getSummary).mockResolvedValue(makeSummary({ testOrders }));
    renderPilot(["/receiving/pilot?sample=101"]);
    const dialog = await screen.findByRole("dialog");
    const label = await within(dialog).findByText(/^Overall Status/);
    expect(label.parentElement?.textContent).toContain(expected);
  });

  it("recognises the server's InProgress overall status", async () => {
    vi.mocked(SampleSummaryService.getSummary).mockResolvedValue(makeSummary());
    renderPilot(["/receiving/pilot?sample=101"]);
    const dialog = await screen.findByRole("dialog");
    const label = await within(dialog).findByText("Overall status:");
    const badge = label.parentElement?.querySelector("[data-pilot-status-kind]");
    expect(badge?.getAttribute("data-pilot-status-kind")).toBe("known");
    expect(badge?.textContent).toBe("In Progress");
  });

  // --- Items 6, 7, 8, 9: Evidence, scope notice, manual entry count, Open in current layout ---
  it("shows test traceability, pilot scope notice, manual entry count, and encodes Open in current layout link into ReceivingPage", async () => {
    const user = userEvent.setup();
    const s = makeSample({ sampleId: 101, referenceNumber: "FP-2026-0101", displayName: "Product Q" });
    const other = makeSample({ sampleId: 102, referenceNumber: "FP-2026-0102", displayName: "Unrelated Product Z" });
    vi.mocked(ReceiveService.getRecordsPaged).mockImplementation(async (filter) =>
      filter?.category === "FinishedProduct" ? pageOf([s, other]) : emptyPage()
    );
    vi.mocked(SampleSummaryService.getSummary).mockResolvedValue(
      makeSummary({
        manualEntryCount: 3,
        testOrders: [
          {
            ...makeSummary().testOrders[0],
            oosInvestigationNumber: "OOS-2026-009",
            isOosInvalidated: true,
            sourceSampleReferenceNumber: "FP-2026-0099"
          }
        ]
      })
    );

    renderPilot(["/receiving/pilot?sample=101"], { realReceiving: true });
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/This pilot summary does not show evidence photos/)).toBeTruthy();
    expect(within(dialog).getByText("Manual entries: 3")).toBeTruthy();
    expect(within(dialog).getByText(/OOS-2026-009/)).toBeTruthy();
    expect(within(dialog).getByText("Invalidated by OOS")).toBeTruthy();
    expect(within(dialog).getByText(/FP-2026-0099/)).toBeTruthy();

    const links = within(dialog).getAllByRole("link", { name: "Open FP-2026-0101 in current layout" });
    const href = links[0].getAttribute("href") ?? "";
    const qs = href.split("?")[1] ?? "";
    expect(decodeState(getTable("samples.receiving"), new URLSearchParams(qs)).state.search).toBe("FP-2026-0101");

    // Click through to the real ReceivingPage and verify the sample is filtered to ONLY the target sample
    await user.click(links[0]);
    expect(await screen.findByText("Product Q")).toBeTruthy();
    expect(screen.queryByText("Unrelated Product Z")).toBeNull();
    const searchInput = await screen.findByRole("textbox", { name: /Search Receiving Sample Register/i });
    expect((searchInput as HTMLInputElement).value).toBe("FP-2026-0101");
  });

  // --- Items 11, 12, 14, 15, 16, 17, 29, 30, 32: Right record, retests, headings, statuses, tests progress, due, empty ---
  it("distinguishes origin and two retests with identical item/batch/control, matches origin in search, and shows due/received", async () => {
    const user = userEvent.setup();
    const origin = makeSample({
      sampleId: 1,
      referenceNumber: "FP-ORIG-1",
      displayName: "Same Product",
      batchNumber: "SAME-BATCH",
      controlNumber: "SAME-CTRL",
      dueAt: "2026-12-10T10:00:00Z",
      isOverdue: true
    });
    const retest1 = makeSample({
      sampleId: 2,
      referenceNumber: "FP-RET-1",
      displayName: "Same Product",
      batchNumber: "SAME-BATCH",
      controlNumber: "SAME-CTRL",
      originReferenceNumber: "FP-ORIG-1",
      oosGroupCode: "OOSG-1",
      assignedTests: [],
      awaitingTestSelection: true
    });
    const retest2 = makeSample({
      sampleId: 3,
      referenceNumber: "FP-RET-2",
      displayName: "Same Product",
      batchNumber: "SAME-BATCH",
      controlNumber: "SAME-CTRL",
      originReferenceNumber: "FP-ORIG-1",
      oosGroupCode: "OOSG-2",
      assignedTests: [
        { testOrderId: 1, sectionId: 1, testCode: "T1", status: "Approved", locationCount: 0, assignedAnalystId: null, assignedAnalystName: null },
        { testOrderId: 2, sectionId: 1, testCode: "T2", status: "InProgress", locationCount: 0, assignedAnalystId: null, assignedAnalystName: null },
        { testOrderId: 3, sectionId: 1, testCode: "T3", status: "Rejected", locationCount: 0, assignedAnalystId: null, assignedAnalystName: null }
      ]
    });
    vi.mocked(ReceiveService.getRecordsPaged).mockImplementation(async (filter) =>
      filter?.category === "FinishedProduct" ? pageOf([origin, retest1, retest2]) : emptyPage()
    );

    renderPilot();
    expect(await screen.findByRole("button", { name: "FP-ORIG-1" })).toBeTruthy();
    expect(screen.getAllByText((_c, el) => el?.tagName === "SPAN" && el.textContent === "Retest of FP-ORIG-1").length).toBe(2);
    expect(screen.getByText((_c, el) => el?.tagName === "SPAN" && el.textContent === "OOS group: OOSG-1")).toBeTruthy();
    expect(screen.getByText((_c, el) => el?.tagName === "SPAN" && el.textContent === "OOS group: OOSG-2")).toBeTruthy();
    // Item 15: awaiting test selection with no tests -> Not available yet
    expect(screen.getByText("Not available yet")).toBeTruthy();
    // Item 16 & 29: every assignedTest status counted, Rejected never sliced away
    expect(screen.getByText(/1 Rejected/)).toBeTruthy();
    // Item 34: due content rendered
    expect(screen.getByText(/Overdue by/i)).toBeTruthy();
    // Item 14: headings
    expect(screen.getByRole("button", { name: "Laboratories (visible to you)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Status (laboratories you can see)" })).toBeTruthy();
    expect(screen.getByText("Workflow step")).toBeTruthy();

    // Search matches origin reference (returns both retests; hides unrelated sample) and OOS group code
    const search = screen.getByRole("textbox", { name: /Search Receiving Pilot Sample Register/i });
    await user.type(search, "FP-ORIG-1");
    expect(screen.getByRole("button", { name: "FP-RET-1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "FP-RET-2" })).toBeTruthy();
    await user.clear(search);
    await user.type(search, "OOSG-2");
    expect(screen.queryByRole("button", { name: "FP-RET-1" })).toBeNull();
    expect(screen.getByRole("button", { name: "FP-RET-2" })).toBeTruthy();
  });

  it("treats only real backend statuses as known and uses neutral tone for Closed (item 17)", async () => {
    expect(isKnownPilotStatus("PendingReview", "sample")).toBe(false);
    expect(isKnownPilotStatus("InProgress", "sample")).toBe(false);
    expect(isKnownPilotStatus("PendingReview", "section")).toBe(false);
    expect(isKnownPilotStatus("InProgress", "section")).toBe(false);
    expect(isKnownPilotStatus("Closed", "section")).toBe(true);
    expect(isKnownPilotStatus("Closed", "sample")).toBe(false);

    vi.mocked(SampleSummaryService.getSummary).mockResolvedValue(
      makeSummary({
        sections: [makeSection({ status: "Closed", signatures: [] })]
      })
    );
    const unknown = makeSample({
      sampleId: 301,
      referenceNumber: "UNK-301",
      status: "QuarantineHoldXyz",
      preparationStatus: "NeedsPreparation",
      assignedTests: [
        { testOrderId: 1, sectionId: 1, testCode: "T1", status: "Pending", locationCount: 0, assignedAnalystId: null, assignedAnalystName: null }
      ]
    });
    vi.mocked(ReceiveService.getRecordsPaged).mockImplementation(async (filter) =>
      filter?.category === "FinishedProduct" ? pageOf([unknown]) : emptyPage()
    );

    renderPilot(["/receiving/pilot?sample=301"]);
    const unknownEl = await screen.findByText("QuarantineHoldXyz");
    expect(unknownEl.closest("[data-pilot-status-kind]")?.getAttribute("data-pilot-status-kind")).toBe("unknown");
    // No inferred workflow step for unknown status (item 34)
    const row = unknownEl.closest("tr");
    expect(row ? within(row).queryByText("Prepare") : null).toBeNull();
    expect(row ? within(row).queryByText("Start Test") : null).toBeNull();

    const dialog = await screen.findByRole("dialog");
    const closedEl = await within(dialog).findByText("Closed");
    expect(closedEl.closest("[data-pilot-status-tone]")?.getAttribute("data-pilot-status-tone")).toBe("pending");
  });

  // --- Item 13: Blocking panel wording, retention unmet, review exceptions note ---
  it("shows What you can do with this sample now, unmet retention condition, review note, and never treats loading/failed/null as allowed", async () => {
    const sampleAvail = Deferred<ActionAvailabilityDto[]>();
    vi.mocked(actionAvailabilityService.get).mockImplementation((_kind, _id, sectionId) => {
      if (sectionId === 1) {
        return Promise.resolve([
          {
            action: "review.complete",
            allowed: true,
            retention: { allowed: false, reason: "Retention quantity must be recorded.", code: "Sample.RetentionMissing" }
          },
          { action: "approval.approve", allowed: false, reason: "Sample is still under review." }
        ]);
      }
      return sampleAvail.promise;
    });

    renderPilot(["/receiving/pilot?sample=101"]);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("heading", { level: 2, name: "What you can do with this sample now" })).toBeTruthy();
    expect(within(dialog).getByText("Checking what you can do...")).toBeTruthy();
    expect(within(dialog).getByText("Condition not met")).toBeTruthy();
    expect(within(dialog).getByText("Retention quantity must be recorded.")).toBeTruthy();
    expect(within(dialog).getByText("Unseen review exceptions are checked when the review is signed.")).toBeTruthy();
    expect(within(dialog).getByText("Not available to you")).toBeTruthy();
    expect(within(dialog).getByText("Sample is still under review.")).toBeTruthy();
    expect(within(dialog).getAllByText("Not reported by the server").length).toBeGreaterThanOrEqual(3);
    expect(within(dialog).queryByText("Available to you")).toBeNull();

    sampleAvail.reject(new Error("Network error"));
    expect(await within(dialog).findByText("Could not check what you can do with this sample.")).toBeTruthy();
    expect(within(dialog).queryByText("Available to you")).toBeNull();
  });

  // --- Items 23, 30, 31: ?sample ignored, empty messages, required columns in saved views ---
  it("ignores ?sample= in tableUrlCodec, locks core columns in saved views, and differentiates empty states", async () => {
    const def = getTable(PILOT_TABLE_KEY);
    const decoded = decodeState(def, new URLSearchParams("sample=101"), { ignoreParams: ["sample"] });
    expect(decoded.skipped).toEqual([]);

    const viewCols = parseViewState(def, JSON.stringify({ v: 1, columns: ["tests"] }), PILOT_REQUIRED_COLUMNS);
    for (const req of PILOT_REQUIRED_COLUMNS) {
      expect(viewCols.state.columns).toContain(req);
    }

    // Empty register with no filters and no failed categories
    renderPilot();
    expect(await screen.findByText("No samples received yet")).toBeTruthy();
    cleanup();

    // Empty register with a failed category
    vi.mocked(ReceiveService.getRecordsPaged).mockImplementation(async (filter) => {
      if (filter?.category === "FinishedProduct") throw new Error("boom");
      return emptyPage();
    });
    renderPilot();
    expect(await screen.findByText("No samples in the loaded categories (list is incomplete).")).toBeTruthy();
  });

  // --- Items 28, 34: Total refresh failure keeps rows; initial total failure has one error; AbortSignal forwarded ---
  it("keeps last confirmed rows on total refresh failure and forwards AbortSignal to services", async () => {
    const user = userEvent.setup();
    const s = makeSample({ sampleId: 401, referenceNumber: "KEEP-401", displayName: "Confirmed Row" });
    let phase = 1;
    vi.mocked(ReceiveService.getRecordsPaged).mockImplementation(async (filter, signal) => {
      expect(signal).toBeInstanceOf(AbortSignal);
      if (phase === 2) throw new Error("Offline");
      return filter?.category === "FinishedProduct" ? pageOf([s]) : emptyPage();
    });
    vi.mocked(laboratorySectionService.getSections).mockImplementation(async (signal) => {
      expect(signal).toBeInstanceOf(AbortSignal);
      return SECTIONS;
    });

    renderPilot();
    expect(await screen.findByText("Confirmed Row")).toBeTruthy();

    phase = 2;
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText(/Could not refresh the sample register — showing last loaded data from .* UTC\./)).toBeTruthy();
    expect(screen.getByText("Confirmed Row")).toBeTruthy();
    expect(screen.queryByText(/Some data could not be loaded/)).toBeNull();
  });

  // --- Items 18, 27, 34: null summary payload, out-of-order summary response, jump links, AbortSignal ---
  it("treats null summary payload as error with Retry, ignores out-of-order responses, and jump links move focus", async () => {
    const user = userEvent.setup();
    const firstSlow = Deferred<SampleSummary>();
    const secondFast = Deferred<SampleSummary>();
    vi.mocked(SampleSummaryService.getSummary).mockImplementation((id, opts) => {
      expect(opts?.signal).toBeInstanceOf(AbortSignal);
      if (id === 101) return firstSlow.promise;
      if (id === 202) return secondFast.promise;
      return Promise.resolve(null as unknown as SampleSummary);
    });

    renderPilot(["/receiving/pilot?sample=101"], { switchTo: "/receiving/pilot?sample=202" });
    await user.click(screen.getByRole("button", { name: "Switch URL", hidden: true }));

    secondFast.resolve(makeSummary({ sampleId: 202, referenceNumber: "FAST-202", displayName: "Fast Sample" }));
    const dialog = await screen.findByRole("dialog");
    expect((await within(dialog).findAllByText(/FAST-202/)).length).toBeGreaterThanOrEqual(1);

    // Late answer for 101 must NOT overwrite 202
    firstSlow.resolve(makeSummary({ sampleId: 101, referenceNumber: "LATE-101", displayName: "Late Sample" }));
    await waitFor(() => expect(within(dialog).queryByText(/LATE-101/)).toBeNull());
    expect(within(dialog).getAllByText(/FAST-202/).length).toBeGreaterThanOrEqual(1);

    // Jump link moves focus to Signatures heading
    await user.click(within(dialog).getByRole("button", { name: "Signatures" }));
    expect(document.activeElement).toBe(within(dialog).getByRole("heading", { level: 2, name: "Signatures" }));
    cleanup();

    // Null payload shows error with Retry
    renderPilot(["/receiving/pilot?sample=303"]);
    const nullDialog = await screen.findByRole("dialog");
    expect(await within(nullDialog).findByText("The server returned an empty sample summary.")).toBeTruthy();
    expect(within(nullDialog).getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  // --- Items 19, 20, 25, 26: history back on close, deep link replace, row gone vs filtered ---
  it("closes in-app summary with history back (no reopen on Back), restores focus via onExited, and distinguishes filtered vs missing rows", async () => {
    const user = userEvent.setup();
    const s1 = makeSample({ sampleId: 801, referenceNumber: "ROW-801", displayName: "Sample 801" });
    const s2 = makeSample({ sampleId: 802, referenceNumber: "ROW-802", displayName: "Sample 802" });
    let phase = 1;
    vi.mocked(ReceiveService.getRecordsPaged).mockImplementation(async (filter) => {
      if (filter?.category !== "FinishedProduct") return emptyPage();
      return phase === 1 ? pageOf([s1, s2]) : pageOf([s2]);
    });

    renderPilot(["/receiving/pilot"], { withHistory: true });
    const openBtn = await screen.findByRole("button", { name: "Open summary for ROW-801" });
    await user.click(openBtn);
    expect(await screen.findByRole("dialog")).toBeTruthy();

    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(openBtn));

    // Pressing Back after Close must NOT reopen the summary
    await user.click(screen.getByRole("button", { name: "Browser Back" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // Open again, remove row, close -> "is not in the register" + focus heading
    await user.click(openBtn);
    expect(await screen.findByRole("dialog")).toBeTruthy();
    phase = 2;
    await user.click(screen.getByRole("button", { name: "Refresh", hidden: true }));
    await waitFor(() => expect(screen.queryByText("Sample 801")).toBeNull());
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText(/ROW-801 is not in the register/)).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "Sample register" }))
    );
  });

  it("deep-linked summary replaces URL on close and focuses heading when row is not in register", async () => {
    const user = userEvent.setup();
    vi.mocked(SampleSummaryService.getSummary).mockResolvedValue(
      makeSummary({ sampleId: 777, referenceNumber: "DEEP-777" })
    );
    renderPilot(["/receiving/pilot?sample=777"]);
    const dialog = await screen.findByRole("dialog");
    expect((await within(dialog).findAllByText(/DEEP-777/)).length).toBeGreaterThanOrEqual(1);

    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "Sample register" }))
    );
  });
});
