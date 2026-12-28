import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { i18n } from "../../i18n";
import { renderInArabic, resetLanguage } from "../../i18n/testUtils";
import { SampleSummaryService } from "./services/SampleSummaryService";
import { evidencePhotoService } from "../../services/evidencePhotoService";
import { SampleSummaryDialog } from "./SampleSummaryDialog";
import type { SampleSummary } from "./types/sampleSummaryTypes";
import { AuthProvider } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import { labelService } from "../../services/labelService";
import { identificationService } from "../../services/identificationService";
import { actionAvailabilityService } from "../../services/actionAvailabilityService";
import { oosInvestigationService } from "../../services/oosInvestigationService";
import { retentionService } from "../../services/retentionService";

const mockGetSummary = vi.fn();
const mockGetSampleVersion = vi.fn();
const mockCompleteReview = vi.fn();
const mockDecideApproval = vi.fn();

// Network boundary: the server's answer about each gated action.
vi.mock("../../services/identificationService", () => ({
  identificationService: { getRequirements: vi.fn(async () => []) }
}));

vi.mock("../../services/actionAvailabilityService", () => ({
  actionAvailabilityService: { get: vi.fn() }
}));

// Network boundary: the review exception list. These tests are about retention and signing, so it is empty.
vi.mock("../../services/reviewExceptionService", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/reviewExceptionService")>()),
  reviewExceptionService: {
    getExceptions: vi.fn(async () => ({ exceptions: [], total: 0, seen: 0 })),
    setTick: vi.fn()
  }
}));

vi.mock("../../services/oosInvestigationService", () => ({
  oosInvestigationService: {
    getForSample: vi.fn(),
    openManually: vi.fn()
  }
}));

vi.mock("./services/SampleSummaryService", () => ({
  SampleSummaryService: {
    getSummary: (...args: unknown[]) => mockGetSummary(...args),
    getSampleVersion: (...args: unknown[]) => mockGetSampleVersion(...args),
    completeReview: (...args: unknown[]) => mockCompleteReview(...args),
    exportPdf: vi.fn(),
    returnTestToAnalyst: vi.fn(),
    decideApproval: (...args: unknown[]) => mockDecideApproval(...args)
  }
}));

vi.mock("../users/services/UserService", () => ({
  UserService: {
    getEligibleAnalysts: vi.fn().mockResolvedValue([])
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

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const dialog = (
  <MemoryRouter>
    <AuthProvider>
      <SampleSummaryDialog open sampleId={77} onClose={vi.fn()} />
    </AuthProvider>
  </MemoryRouter>
);

function mount() {
  return render(<PinnedLightTheme>{dialog}</PinnedLightTheme>);
}

it("passes the opt-in to PDF export and leaves it off initially", async () => {
  const user = userEvent.setup();
  const photos = vi.spyOn(evidencePhotoService, "listForSample").mockResolvedValue([]);
  const exportPdf = vi.mocked(SampleSummaryService.exportPdf);
  exportPdf.mockReset();
  exportPdf.mockResolvedValue(undefined);
  mockGetSummary.mockResolvedValue(createSample());
  try {
    mount();
    const include = await screen.findByRole("checkbox", { name: "Include photos" });
    const exportButton = screen.getByRole("button", { name: "Export PDF" });
    expect(include).toHaveProperty("checked", false);
    await user.click(exportButton);
    expect(exportPdf).toHaveBeenNthCalledWith(1, 77, "RM0926077", false);
    await user.click(include);
    await user.click(exportButton);
    expect(exportPdf).toHaveBeenNthCalledWith(2, 77, "RM0926077", true);
  } finally {
    photos.mockRestore();
  }
});

async function sign(user: ReturnType<typeof userEvent.setup>, buttonName = "Sign review") {
  const password = await screen.findByLabelText(/^Password/i);
  const signButton = screen.getByRole("button", { name: buttonName });
  expect(signButton).toHaveProperty("disabled", true);
  await user.type(password, "secret123");
  await user.click(signButton);
}

beforeEach(() => {
  localStorage.setItem("microlims_role", "Reviewer");
  localStorage.setItem("microlims_full_name", "QC Reviewer");
  localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB]));

  mockGetSummary.mockReset();
  mockGetSampleVersion.mockReset();
  mockGetSampleVersion.mockResolvedValue(5);
  mockCompleteReview.mockReset();
  mockDecideApproval.mockReset();
  vi.mocked(actionAvailabilityService.get).mockReset();
  vi.mocked(actionAvailabilityService.get).mockResolvedValue([]);
  vi.mocked(oosInvestigationService.getForSample).mockReset();
  vi.mocked(oosInvestigationService.getForSample).mockResolvedValue([]);
  vi.mocked(oosInvestigationService.openManually).mockReset();
  vi.mocked(labelService.getStatus).mockReset();
  vi.mocked(labelService.getStatus).mockResolvedValue([]);
});

const createSample = (over: Partial<SampleSummary> = {}): SampleSummary => ({
  reviewSignature: { meaning: "Reviewed", meaningText: "Review statement from the service." },
  decisionSignatures: {
    Approve: { meaning: "Approved", meaningText: "Approval statement from the service." },
    Reject: { meaning: "Rejected", meaningText: "Rejection statement from the service." }
  },
  sampleId: 77,
  referenceNumber: "RM0926077",
  category: "RawMaterial",
  displayName: "Microcrystalline Cellulose",
  productionStage: null,
  causeOfTesting: "Routine",
  batchNumber: "LOT-MCC-01",
  grade: "NF",
  retentionQuantity: null,
  retentionQuantityUnit: null,
  controlNumber: "CTRL-01",
  status: "UnderReview",
  statusDisplay: "Under review",
  receivedByName: "Receiver",
  receivedAt: "2026-10-26T08:00:00Z",
  sampledBy: "QC",
  sampleQuantity: "500 g",
  mfgDate: "2026-01-01T00:00:00Z",
  expDate: "2028-01-01T00:00:00Z",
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
  preparation: null,
  signatures: [],
  testOrders: [],
  timeline: [],
  certificate: {
    sample: {
      matrix: null,
      simple: null,
      supportingRows: [],
      complies: false,
      conclusionText: "",
      resultDate: null
    },
    sections: []
  },
  sections: [
    {
      sectionId: 10,
      sectionCode: "FP",
      sectionName: "Physicochemical",
      status: "UnderReview",
      canView: true,
      reviewedByName: null,
      reviewedAt: null,
      approvedByName: null,
      approvedAt: null,
      approvalDecision: null,
      certificateRemarks: null,
      coaAvailable: false,
      closedByName: null,
      closedAt: null,
      closeReason: null, signatures: []
    }
  ],
  overallStatus: "InProgress",
  combinedCoaAvailable: false,
  allSectionsVisible: true,
  ...over
});

describe("SampleSummaryDialog review flow", () => {
  it("sends retentionQuantity and retentionQuantityUnit when completing review for RawMaterial FP", async () => {
    const user = userEvent.setup();
    const sample = createSample({ category: "RawMaterial" });
    mockGetSummary.mockResolvedValue(sample);
    mockCompleteReview.mockResolvedValue(undefined);

    mount();

    // Fill retention quantity and select unit
    await user.type(await screen.findByLabelText(/Retention quantity/i), "50");
    await user.click(screen.getByRole("combobox", { name: /Unit/i }));
    await user.click(screen.getByRole("option", { name: "g" }));

    // Click Submit Review
    const submitReviewBtn = await screen.findByRole("button", { name: /Submit Review/i });
    await user.click(submitReviewBtn);

    const signing = within(screen.getByRole("dialog", { name: /Electronic signature/ }));
    expect(signing.getByText("Review statement from the service.")).toBeTruthy();
    expect(signing.getByText("Physicochemical")).toBeTruthy();
    expect(signing.getByText("RM0926077")).toBeTruthy();
    expect(signing.queryByText(/By submitting, I confirm/)).toBeNull();
    await sign(user);

    await waitFor(() => expect(mockCompleteReview).toHaveBeenCalledTimes(1));
    expect(mockCompleteReview).toHaveBeenCalledWith(
      77,
      "secret123",
      undefined,
      10,
      50,
      "g"
    );
  }, 15000);

  it("uses the server retention check and submits the sample version on a FinishedProduct review", async () => {
    const user = userEvent.setup();
    const sample = createSample({ category: "FinishedProduct", version: 41 });
    mockGetSummary.mockResolvedValue(sample);
    mockCompleteReview.mockResolvedValue(undefined);
    vi.mocked(actionAvailabilityService.get).mockResolvedValue([{
      action: "review.complete",
      allowed: true,
      retention: { allowed: false, code: "Sample.RetentionQuantityRequired", reason: "Enter the retention quantity kept for this sample." }
    }]);

    mount();

    await user.type(await screen.findByLabelText(/Retention quantity/i), "25");
    await user.click(screen.getByRole("combobox", { name: /Unit/i }));
    await user.click(screen.getByRole("option", { name: "g" }));
    await user.click(await screen.findByRole("button", { name: /Submit Review/i }));
    await sign(user);

    await waitFor(() => expect(mockCompleteReview).toHaveBeenCalledWith(77, "secret123", undefined, 10, 25, "g", 41));
  }, 15000);

  it("disables review submission when retention quantity is 0", async () => {
    const user = userEvent.setup();
    const sample = createSample({ category: "RawMaterial" });
    mockGetSummary.mockResolvedValue(sample);

    mount();

    const quantity = await screen.findByLabelText(/Retention quantity/i);
    await user.type(quantity, "0");
    expect(quantity).toHaveProperty("value", "0");
    await user.click(screen.getByRole("combobox", { name: /Unit/i }));
    await user.click(screen.getByRole("option", { name: "g" }));

    const submitReviewBtn = screen.getByRole("button", { name: /Submit Review/i });
    expect((submitReviewBtn as HTMLButtonElement).disabled).toBe(true);
    expect(mockCompleteReview).not.toHaveBeenCalled();
  }, 15000);

  it("disables review submission when retention quantity is negative", async () => {
    const user = userEvent.setup();
    const sample = createSample({ category: "RawMaterial" });
    mockGetSummary.mockResolvedValue(sample);

    mount();

    const quantity = await screen.findByLabelText(/Retention quantity/i);
    await user.type(quantity, "-5");
    expect(quantity).toHaveProperty("value", "-5");
    await user.click(screen.getByRole("combobox", { name: /Unit/i }));
    await user.click(screen.getByRole("option", { name: "g" }));

    const submitReviewBtn = screen.getByRole("button", { name: /Submit Review/i });
    expect((submitReviewBtn as HTMLButtonElement).disabled).toBe(true);
    expect(mockCompleteReview).not.toHaveBeenCalled();
  }, 15000);

  it("disables review submission when retention unit is empty", async () => {
    const user = userEvent.setup();
    const sample = createSample({ category: "RawMaterial" });
    mockGetSummary.mockResolvedValue(sample);

    mount();

    const quantity = await screen.findByLabelText(/Retention quantity/i);
    await user.type(quantity, "50");
    expect(quantity).toHaveProperty("value", "50");

    const submitReviewBtn = screen.getByRole("button", { name: /Submit Review/i });
    expect((submitReviewBtn as HTMLButtonElement).disabled).toBe(true);
    expect(mockCompleteReview).not.toHaveBeenCalled();
  }, 15000);

  it("shows the print label button with the record's code", async () => {
    const user = userEvent.setup();
    const sample = createSample();
    mockGetSummary.mockResolvedValue(sample);
    vi.mocked(labelService.getStatus).mockResolvedValue([
      {
        entityType: "Sample",
        entityId: 77,
        canPrint: true,
        blockedReason: null,
        printCount: 0,
        defaultCopies: 1
      }
    ]);

    mount();

    const printBtn = await screen.findByRole("button", { name: "Print label" });
    await waitFor(() => {
      expect((printBtn as HTMLButtonElement).disabled).toBe(false);
    });

    await user.click(printBtn);

    const printDialog = await screen.findByRole("dialog", { name: "Print labels" });
    expect(await within(printDialog).findByText("RM0926077")).toBeTruthy();
  });
});

// R3 tests (OOS banner, retest availability, gated actions) render with the real AuthProvider
// and the permissions a reviewer/approver holds, read from localStorage like the rest of this file.
function mountAt(sampleId = 77) {
  localStorage.setItem("microlims_permissions", JSON.stringify([
    PERMISSIONS.SAMPLES_REVIEW,
    PERMISSIONS.SAMPLES_APPROVE,
    PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB,
    PERMISSIONS.LABELS_REPRINT,
    PERMISSIONS.OOS_MANAGE
  ]));
  return render(dialogAt(sampleId));
}

function dialogAt(sampleId: number) {
  return (
    <MemoryRouter>
      <AuthProvider>
        <PinnedLightTheme>
          <SampleSummaryDialog open={true} sampleId={sampleId} onClose={vi.fn()} />
        </PinnedLightTheme>
      </AuthProvider>
    </MemoryRouter>
  );
}

describe("SampleSummaryDialog gated actions", () => {
  it("a reviewer who performed a test sees Complete review disabled with the server's sentence", async () => {
    const sentence = "You performed a test on this sample, so you cannot review it.";
    mockGetSummary.mockResolvedValue(createSample({ category: "FinishedProduct" }));
    vi.mocked(actionAvailabilityService.get).mockResolvedValue([
      { action: "review.complete", allowed: false, reason: sentence }
    ]);
    const user = userEvent.setup();

    mountAt();

    const reason = await screen.findByText(sentence);
    const button = screen.getByRole("button", { name: /Submit Review/i });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(button.getAttribute("aria-describedby") ?? "")?.contains(reason)).toBe(true);
    expect(vi.mocked(actionAvailabilityService.get)).toHaveBeenCalledWith("sample", 77, 10, expect.any(AbortSignal));

    await user.click(button);
    expect(screen.queryByLabelText(/^Password/i)).toBeNull();
    expect(mockCompleteReview).not.toHaveBeenCalled();
  }, 15000);

  it("an analyst sees Approve disabled with the role sentence", async () => {
    const sentence = "Your role does not include this action.";
    mockGetSummary.mockResolvedValue(
      createSample({
        status: "UnderApproval",
        sections: (createSample().sections ?? []).map((section) => ({ ...section, status: "UnderApproval" }))
      })
    );
    vi.mocked(actionAvailabilityService.get).mockResolvedValue([
      { action: "approval.approve", allowed: false, reason: sentence },
      { action: "approval.reject", allowed: true, reason: null }
    ]);
    const user = userEvent.setup();

    mountAt();

    expect((await screen.findAllByText(sentence)).length).toBeGreaterThan(0);
    const button = screen.getByRole("button", { name: /Submit Decision/i });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    await user.click(button);
    expect(screen.queryByLabelText(/^Password/i)).toBeNull();
    expect(mockDecideApproval).not.toHaveBeenCalled();

    // The same screen gates Not Conform on its own action: allowed here, so the sentence goes away.
    await user.click(screen.getByRole("radio", { name: /Not Conform/i }));
    await waitFor(() => expect(screen.queryByText(sentence)).toBeNull());
    expect(screen.getByRole("button", { name: /Submit Decision/i }).getAttribute("aria-disabled")).toBeNull();
  }, 15000);

  it("when allowed, the release decision request payload is unchanged", async () => {
    mockGetSummary.mockResolvedValue(
      createSample({
        status: "UnderApproval",
        sections: (createSample().sections ?? []).map((section) => ({ ...section, status: "UnderApproval" }))
      })
    );
    mockDecideApproval.mockResolvedValue(undefined);
    vi.mocked(actionAvailabilityService.get).mockResolvedValue([
      { action: "approval.approve", allowed: true, reason: null },
      { action: "approval.reject", allowed: true, reason: null }
    ]);
    const user = userEvent.setup();

    mountAt();

    await user.click(await screen.findByRole("button", { name: /Submit Decision/i }));
    await sign(user, "Sign decision");
    await waitFor(() => expect(mockDecideApproval).toHaveBeenCalledTimes(1));
    expect(mockDecideApproval).toHaveBeenCalledWith(
      77, "secret123", "Approve", undefined, undefined, undefined, undefined, undefined, 10
    );
  }, 15000);

  it("keeps approval enabled and signable while identifications are still open (decision F)", async () => {
    mockGetSummary.mockResolvedValue(
      createSample({
        status: "UnderApproval",
        sections: (createSample().sections ?? []).map((section) => ({ ...section, status: "UnderApproval" }))
      })
    );
    mockDecideApproval.mockResolvedValue(undefined);
    vi.mocked(identificationService.getRequirements).mockResolvedValue([
      { sampleId: 77, testOrderId: 8, source: "EmRoom", sourceRef: 9, requiredCount: 1, identifiedCount: 0 }
    ]);
    vi.mocked(actionAvailabilityService.get).mockResolvedValue([
      { action: "approval.approve", allowed: true, reason: null },
      { action: "approval.reject", allowed: true, reason: null }
    ]);
    const user = userEvent.setup();

    mountAt();

    expect(await screen.findByText("1 open identification item. Sample approval is handled independently.")).toBeTruthy();
    const submit = await screen.findByRole("button", { name: /Submit Decision/i });
    expect(submit.getAttribute("aria-disabled")).toBeNull();
    await user.click(submit);
    await sign(user, "Sign decision");
    await waitFor(() => expect(mockDecideApproval).toHaveBeenCalledTimes(1));
    vi.mocked(identificationService.getRequirements).mockResolvedValue([]);
  }, 15000);

  it("blocks review and approval via action-availability for Sample.CannotReviewOverrode / Sample.CannotApproveOverrode and shows override time with timezone and ended text", async () => {
    const reviewRefusal = "You overrode competency for a test on this sample, so you cannot review it.";
    const approveRefusal = "You overrode competency for a test on this sample, so you cannot approve it.";
    const base = createSample({ category: "FinishedProduct" });
    const overriddenOrder = {
      testOrderId: 101,
      testCode: "TAMC",
      testDisplayName: "Total Aerobic Microbial Count",
      specificationText: "< 100 CFU/g",
      sectionName: "Physicochemical",
      status: "ResultEntered",
      currentStep: "ResultEntered",
      isSuperseded: false,
      outsourcedToLab: null,
      cancelledAtStep: null,
      cancelledAtStage: null,
      locations: [],
      incubations: [],
      results: [],
      countTestReadings: [],
      pathogenObservations: [],
      biochemicalResults: [],
      workflowHistory: [],
      analysis: null,
      competencyOverrides: [
        {
          analystName: "Amina Analyst",
          grantedByFullName: "Hana Head",
          grantedAtUtc: "2026-11-24T09:00:00Z",
          meaning: "I grant a one-time competency override for this test order, for the reason stated.",
          reason: "Supervised batch release",
          endedAtUtc: "2026-11-24T11:00:00Z"
        }
      ]
    };
    mockGetSummary.mockResolvedValue({
      ...base,
      testOrders: [overriddenOrder]
    });
    vi.mocked(actionAvailabilityService.get).mockResolvedValue([
      {
        action: "review.complete",
        allowed: false,
        reasonCode: "Sample.CannotReviewOverrode",
        reason: reviewRefusal
      }
    ]);
    const user = userEvent.setup();

    mountAt();

    const reviewReason = await screen.findByText(reviewRefusal);
    const reviewButton = screen.getByRole("button", { name: /Submit Review/i });
    expect(reviewButton.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(reviewButton.getAttribute("aria-describedby") ?? "")?.contains(reviewReason)).toBe(true);
    expect(vi.mocked(actionAvailabilityService.get)).toHaveBeenCalledWith("sample", 77, 10, expect.any(AbortSignal));
    await user.click(reviewButton);
    expect(mockCompleteReview).not.toHaveBeenCalled();

    // TestResultsSection renders override time with timezone and ended text
    const { formatDateTimeWithTimeZone } = await import("../../utils/formatDate");
    const expectedGranted = formatDateTimeWithTimeZone("2026-11-24T09:00:00Z", { seconds: true });
    const expectedEnded = formatDateTimeWithTimeZone("2026-11-24T11:00:00Z", { seconds: true });
    expect(screen.getByText(expectedGranted)).toBeTruthy();
    expect(screen.getByText(/Ended/)).toBeTruthy();
    expect(screen.getByText(expectedEnded)).toBeTruthy();

    cleanup();
    mockGetSummary.mockResolvedValue({
      ...base,
      status: "UnderApproval",
      certificate: { sample: { matrix: null, simple: null }, sections: [] } as never,
      sections: (base.sections ?? []).map((section) => ({ ...section, status: "UnderApproval" })),
      testOrders: [
        {
          ...overriddenOrder,
          status: "Reviewed"
        }
      ]
    });
    vi.mocked(actionAvailabilityService.get).mockResolvedValue([
      {
        action: "approval.approve",
        allowed: false,
        reasonCode: "Sample.CannotApproveOverrode",
        reason: approveRefusal
      },
      {
        action: "approval.reject",
        allowed: false,
        reasonCode: "Sample.CannotApproveOverrode",
        reason: approveRefusal
      }
    ]);

    mountAt();

    expect((await screen.findAllByText(approveRefusal)).length).toBeGreaterThan(0);
    const approveButton = screen.getByRole("button", { name: /Submit Decision/i });
    expect(approveButton.getAttribute("aria-disabled")).toBe("true");
    await user.click(approveButton);
    expect(mockDecideApproval).not.toHaveBeenCalled();
  }, 15000);
});

it.each([
  ["Approve: Results conform to specifications", "Approval statement from the service."],
  ["Not Conform (Final Conclusion): Close this sample", "Rejection statement from the service."]
])("shows the served statement for %s with the decision outside it", async (label, statement) => {
  const user = userEvent.setup();
  const sample = createSample({ status: "UnderApproval" });
  mockGetSummary.mockResolvedValue({ ...sample, sections: sample.sections?.map(s => ({ ...s, status: "UnderApproval" })) });
  mount();
  await user.click(await screen.findByRole("radio", { name: label }));
  await user.click(await screen.findByRole("button", { name: "Submit Decision" }));
  const signing = within(screen.getByRole("dialog", { name: /Electronic signature/ }));
  expect(signing.getByText(statement)).toBeTruthy();
  expect(signing.getByText("Physicochemical")).toBeTruthy();
  expect(signing.getByText(label)).toBeTruthy();
});

it("blocks signing by button and Enter when the served review statement is missing", async () => {
  const user = userEvent.setup();
  mockGetSummary.mockResolvedValue(createSample({ category: "FinishedProduct", reviewSignature: undefined }));
  mount();
  const submit = await screen.findByRole("button", { name: "Submit Review" });
  await waitFor(() => expect(submit.getAttribute("aria-disabled")).toBeNull());
  await user.click(submit);
  const signing = within(screen.getByRole("dialog", { name: /Electronic signature/ }));
  expect(signing.getByRole("alert").textContent).toMatch(/statement is unavailable/);
  await user.type(signing.getByLabelText(/^Password/), "password{Enter}");
  expect(signing.getByRole("button", { name: "Sign review" })).toHaveProperty("disabled", true);
  expect(mockCompleteReview).not.toHaveBeenCalled();
});

describe("SampleSummaryDialog in Arabic RTL", () => {
  afterEach(async () => {
    await resetLanguage();
  });

  it.each(["translated", "missing", "identical"])("shows one recorded statement with the %s meaning-code translation", async mode => {
    const user = userEvent.setup();
    const statement = "I have reviewed the test data and confirm it is complete and accurate.";
    mockGetSummary.mockResolvedValue(createSample({ category: "FinishedProduct", reviewSignature: { meaning: "Reviewed", meaningText: statement } }));
    await renderInArabic(dialog, ["common", "testingWorkspace"]);
    const resources = i18n.getResourceBundle("ar", "testingWorkspace");
    const original = resources.sampleSummary.signatureMeanings;
    const ar = i18n.getFixedT("ar", "testingWorkspace");
    const translated = ar("sampleSummary.approval.confirmReviewSample");
    try {
      resources.sampleSummary.signatureMeanings = mode === "missing" ? {} : { Reviewed: mode === "translated" ? translated : statement };
      const submit = await screen.findByRole("button", { name: ar("sampleSummary.approval.submitReview") });
      await waitFor(() => expect(submit.getAttribute("aria-disabled")).toBeNull());
      await user.click(submit);
      const signing = within(screen.getByRole("dialog", { name: new RegExp(i18n.t("signature.heading")) }));
      expect(signing.getAllByText(statement)).toHaveLength(1);
      expect(signing.getByRole("note").textContent).toBe(i18n.t("signature.englishRecorded"));
      expect(signing.queryAllByText(translated)).toHaveLength(mode === "translated" ? 1 : 0);
      expect(signing.queryAllByRole("region", { name: i18n.t("signature.arabicTranslation") })).toHaveLength(mode === "translated" ? 1 : 0);
    } finally {
      if (original === undefined) delete resources.sampleSummary.signatureMeanings;
      else resources.sampleSummary.signatureMeanings = original;
    }
  });

  it("renders RTL layout, Arabic heading, and sample identifier in LTR bdi", async () => {
    mockGetSummary.mockResolvedValue(createSample());
    await renderInArabic(dialog, ["common", "testingWorkspace"]);

    expect(document.documentElement.dir).toBe("rtl");
    expect(await screen.findByText("ملخص العينة")).toBeTruthy();
    const refNodes = await screen.findAllByText("RM0926077");
    expect(refNodes.some((node) => node.closest("bdi")?.getAttribute("dir") === "ltr")).toBe(true);
  }, 15000);
});

describe("SampleSummaryDialog OOS banner and retest options", () => {
  it("shows banner link, disables approval with server reason, and hides retest/new-sample options when investigation exists", async () => {
    mockGetSummary.mockResolvedValue(
      createSample({
        status: "UnderApproval",
        certificate: { sample: { matrix: null, simple: null }, sections: [] } as never,
        sections: (createSample().sections ?? []).map((section) => ({ ...section, status: "UnderApproval" }))
      })
    );
    vi.mocked(actionAvailabilityService.get).mockResolvedValue([
      { action: "approval.approve", allowed: false, reason: "OOS investigation OOS-2026-0042 is open." },
      { action: "approval.reject", allowed: false, reason: "OOS investigation OOS-2026-0042 is open." },
      {
        action: "approval.retestRetainedSample",
        allowed: false,
        reasonCode: "Oos.RetestNeedsApprovedPlan",
        reason: "A retest needs an approved retest plan."
      },
      {
        action: "approval.newSampleRequest",
        allowed: false,
        reasonCode: "Oos.RetestNeedsApprovedPlan",
        reason: "A retest needs an approved retest plan."
      }
    ]);
    vi.mocked(oosInvestigationService.getForSample).mockResolvedValue([
      {
        id: 42,
        number: "OOS-2026-0042",
        kind: "Oos",
        status: "PhaseOne",
        sampleId: 77,
        sampleReferenceNumber: "RM0926077",
        sampleDisplayName: "Microcrystalline Cellulose",
        batchNumber: null,
        sectionId: 10,
        sectionName: "Microbiology",
        openedAtUtc: "2026-11-20T10:00:00Z",
        openedByName: "Reviewer",
        phaseOneDueDate: null,
        dueDate: null,
        isOverdue: false,
        conclusion: null,
        concludedAtUtc: null,
        rootCauseCategoryName: null,
        testCodes: ["TAMC"],
        version: 1
      }
    ]);

    mountAt();

    const link = await screen.findByRole("link", { name: /OOS-2026-0042/i });
    expect(link.getAttribute("href")).toBe("/oos-tracking/42");
    expect((await screen.findAllByText("OOS investigation OOS-2026-0042 is open.")).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /Submit Decision/i }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.queryByRole("radio", { name: /Retest Retained Sample/i })).toBeNull();
    expect(screen.queryByRole("radio", { name: /New Sample Required/i })).toBeNull();
  }, 15000);

  it("never offers Investigation or OOS Investigation as approval decision options", async () => {
    const base = createSample();
    mockGetSummary.mockResolvedValue(
      createSample({
        status: "UnderApproval",
        certificate: { sample: { matrix: null, simple: null }, sections: [] } as never,
        sections: [{ ...base.sections![0], status: "UnderApproval" }]
      })
    );

    mountAt(77);

    expect(await screen.findByRole("radio", { name: /Approve/i })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Not Conform/i })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Retest Retained Sample/i })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /New Sample Required/i })).toBeTruthy();
    expect(screen.queryByRole("radio", { name: /^Investigation$/i })).toBeNull();
    expect(screen.queryByRole("radio", { name: /OOS Investigation/i })).toBeNull();
  }, 15000);

  it("follows server availability for retest and new-sample options regardless of client investigation list", async () => {
    mockGetSummary.mockResolvedValue(
      createSample({
        status: "UnderApproval",
        certificate: { sample: { matrix: null, simple: null }, sections: [] } as never,
        sections: (createSample().sections ?? []).map((section) => ({ ...section, status: "UnderApproval" }))
      })
    );
    vi.mocked(oosInvestigationService.getForSample).mockResolvedValue([
      {
        id: 42,
        number: "OOS-2026-0042",
        kind: "Oos",
        status: "PhaseOne",
        sampleId: 77,
        sampleReferenceNumber: "RM0926077",
        sampleDisplayName: "Microcrystalline Cellulose",
        batchNumber: null,
        sectionId: 10,
        sectionName: "Microbiology",
        openedAtUtc: "2026-11-20T10:00:00Z",
        openedByName: "Reviewer",
        phaseOneDueDate: null,
        dueDate: null,
        isOverdue: false,
        conclusion: null,
        concludedAtUtc: null,
        rootCauseCategoryName: null,
        testCodes: ["TAMC"],
        version: 1
      }
    ]);
    vi.mocked(actionAvailabilityService.get).mockResolvedValue([
      { action: "approval.approve", allowed: true, reason: null },
      { action: "approval.reject", allowed: true, reason: null },
      { action: "approval.retestRetainedSample", allowed: true, reason: null },
      { action: "approval.newSampleRequest", allowed: true, reason: null }
    ]);

    const { rerender } = mountAt();

    expect(await screen.findByRole("radio", { name: /Retest Retained Sample/i })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /New Sample Required/i })).toBeTruthy();

    vi.mocked(oosInvestigationService.getForSample).mockResolvedValue([]);
    vi.mocked(actionAvailabilityService.get).mockResolvedValue([
      {
        action: "approval.approve",
        allowed: false,
        reasonCode: "Oos.InvestigationOpen",
        reasonParams: { number: "OOS-2026-0099" },
        reason: "OOS investigation OOS-2026-0099 is open."
      },
      {
        action: "approval.reject",
        allowed: false,
        reasonCode: "Oos.InvestigationOpen",
        reasonParams: { number: "OOS-2026-0099" },
        reason: "OOS investigation OOS-2026-0099 is open."
      },
      {
        action: "approval.retestRetainedSample",
        allowed: false,
        reasonCode: "Oos.RetestNeedsApprovedPlan",
        reason: "A retest needs an approved retest plan."
      },
      {
        action: "approval.newSampleRequest",
        allowed: false,
        reasonCode: "Oos.RetestNeedsApprovedPlan",
        reason: "A retest needs an approved retest plan."
      }
    ]);

    rerender(dialogAt(78));

    expect((await screen.findAllByText("OOS investigation OOS-2026-0099 is open.")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("radio", { name: /Retest Retained Sample/i })).toBeNull();
    expect(screen.queryByRole("radio", { name: /New Sample Required/i })).toBeNull();
  }, 15000);

  it("clears an unavailable selected retest decision instead of resetting to Approve when server availability changes", async () => {
    const user = userEvent.setup();
    const base = createSample();
    const sectionOne = base.sections![0];
    const sectionTwo = { ...sectionOne, sectionId: 20, sectionCode: "MB", sectionName: "Microbiology" };
    mockGetSummary.mockResolvedValue(
      createSample({
        status: "UnderApproval",
        certificate: { sample: { matrix: null, simple: null }, sections: [] } as never,
        sections: [
          { ...sectionOne, status: "UnderApproval" },
          { ...sectionTwo, status: "UnderApproval" }
        ]
      })
    );
    vi.mocked(oosInvestigationService.getForSample).mockResolvedValue([]);
    vi.mocked(actionAvailabilityService.get).mockImplementation(async (_kind, _id, sectionId) => {
      if (sectionId === 20) {
        return [
          {
            action: "approval.approve",
            allowed: false,
            reasonCode: "Oos.InvestigationOpen",
            reasonParams: { number: "OOS-2026-0100" },
            reason: "OOS investigation OOS-2026-0100 is open."
          },
          {
            action: "approval.retestRetainedSample",
            allowed: false,
            reasonCode: "Oos.RetestNeedsApprovedPlan",
            reason: "A retest needs an approved retest plan."
          },
          {
            action: "approval.newSampleRequest",
            allowed: false,
            reasonCode: "Oos.RetestNeedsApprovedPlan",
            reason: "A retest needs an approved retest plan."
          }
        ];
      }
      return [
        { action: "approval.approve", allowed: true, reason: null },
        { action: "approval.reject", allowed: true, reason: null },
        { action: "approval.retestRetainedSample", allowed: true, reason: null },
        { action: "approval.newSampleRequest", allowed: true, reason: null }
      ];
    });

    mountAt();

    const sectionInput = await screen.findByRole("combobox", { name: /Laboratory Section/i });
    await user.click(sectionInput);
    await user.click(await screen.findByRole("option", { name: "Physicochemical" }));

    const retestRadio = await screen.findByRole("radio", { name: /Retest Retained Sample/i });
    await user.click(retestRadio);
    expect((retestRadio as HTMLInputElement).checked).toBe(true);

    await user.click(screen.getByRole("combobox", { name: /Laboratory Section/i }));
    await user.click(await screen.findByRole("option", { name: "Microbiology" }));

    await waitFor(() => {
      expect(screen.queryByRole("radio", { name: /Retest Retained Sample/i })).toBeNull();
    });
    // M3: never silently fall back to Approve when the chosen decision becomes unavailable.
    expect((screen.getByRole("radio", { name: /Approve/i }) as HTMLInputElement).checked).toBe(false);
    expect((await screen.findAllByText("OOS investigation OOS-2026-0100 is open.")).length).toBeGreaterThan(0);
  }, 15000);

  it("keeps retest and new-sample options present when no investigation exists and allows manual open on blocked approval", async () => {
    const user = userEvent.setup();
    mockGetSummary.mockResolvedValue(
      createSample({
        status: "UnderApproval",
        certificate: { sample: { matrix: null, simple: null }, sections: [] } as never,
        sections: (createSample().sections ?? []).map((section) => ({ ...section, status: "UnderApproval" }))
      })
    );
    vi.mocked(actionAvailabilityService.get).mockResolvedValue([
      {
        action: "approval.approve",
        allowed: false,
        reason: "This sample has an out-of-specification result without an investigation.",
        reasonCode: "Oos.FailingResultWithoutInvestigation"
      }
    ]);
    vi.mocked(oosInvestigationService.getForSample).mockResolvedValue([]);
    vi.mocked(oosInvestigationService.openManually).mockResolvedValue({
      id: 55,
      number: "OOS-2026-0055",
      version: 1
    });

    mountAt();

    expect(await screen.findByRole("radio", { name: /Retest Retained Sample/i })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /New Sample Required/i })).toBeTruthy();
    expect((await screen.findAllByText("This sample has an out-of-specification result without an investigation.")).length).toBeGreaterThan(0);

    await user.click(await screen.findByRole("button", { name: /Open investigation/i }));
    await waitFor(() =>
      expect(oosInvestigationService.openManually).toHaveBeenCalledWith(77, 10, 5)
    );
  }, 15000);

  it("hides Open investigation for other block codes and shows manual-open server refusal", async () => {
    const user = userEvent.setup();
    mockGetSummary.mockResolvedValue(
      createSample({
        status: "UnderApproval",
        certificate: { sample: { matrix: null, simple: null }, sections: [] } as never,
        sections: (createSample().sections ?? []).map((section) => ({ ...section, status: "UnderApproval" }))
      })
    );
    vi.mocked(actionAvailabilityService.get).mockResolvedValue([
      {
        action: "approval.approve",
        allowed: false,
        reason: "This section cannot be approved because OOS was confirmed.",
        reasonCode: "Oos.ConfirmedCannotBeApproved"
      }
    ]);

    const { rerender } = mountAt();
    expect((await screen.findAllByText("This section cannot be approved because OOS was confirmed.")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /Open investigation/i })).toBeNull();

    vi.mocked(actionAvailabilityService.get).mockResolvedValue([
      {
        action: "approval.approve",
        allowed: false,
        reason: "This sample has an out-of-specification result without an investigation.",
        reasonCode: "Oos.FailingResultWithoutInvestigation"
      }
    ]);
    vi.mocked(oosInvestigationService.openManually).mockRejectedValue({
      response: { data: { message: "Manual opening requires a reviewed failing section without an investigation." } }
    });

    rerender(dialogAt(78));
    await user.click(await screen.findByRole("button", { name: /Open investigation/i }));
    const refusal = await screen.findByText(
      "Manual opening requires a reviewed failing section without an investigation."
    );
    expect(refusal.closest('[role="alert"]')).toBeTruthy();
  }, 15000);

  it("passes an AbortSignal to getForSample and ignores stale responses when sampleId changes", async () => {
    let resolveFirst!: (val: never[]) => void;
    const firstPromise = new Promise<never[]>((resolve) => {
      resolveFirst = resolve;
    });
    vi.mocked(oosInvestigationService.getForSample)
      .mockReturnValueOnce(firstPromise as never)
      .mockResolvedValueOnce([]);
    mockGetSummary.mockResolvedValue(createSample({ status: "UnderApproval" }));

    const { rerender } = mountAt(77);
    expect(oosInvestigationService.getForSample).toHaveBeenCalledWith(77, expect.any(AbortSignal));
    const firstSignal = vi.mocked(oosInvestigationService.getForSample).mock.calls[0][1] as AbortSignal;
    expect(firstSignal.aborted).toBe(false);

    rerender(dialogAt(78));
    expect(firstSignal.aborted).toBe(true);
    expect(oosInvestigationService.getForSample).toHaveBeenCalledWith(78, expect.any(AbortSignal));

    resolveFirst([
      {
        id: 999,
        number: "OOS-STALE-001",
        kind: "Oos",
        status: "PhaseOne",
        sampleId: 77,
        sampleReferenceNumber: "RM0926077",
        sampleDisplayName: "Stale",
        batchNumber: null,
        sectionId: 10,
        sectionName: "Microbiology",
        openedAtUtc: "2026-11-20T10:00:00Z",
        openedByName: "Reviewer",
        phaseOneDueDate: null,
        dueDate: null,
        isOverdue: false,
        conclusion: null,
        concludedAtUtc: null,
        rootCauseCategoryName: null,
        testCodes: ["TAMC"],
        version: 1
      } as never
    ]);

    await waitFor(() => expect(mockGetSummary).toHaveBeenCalledWith(78, expect.objectContaining({ signal: expect.any(AbortSignal) })));
    expect(screen.queryByText("OOS-STALE-001")).toBeNull();
  }, 15000);
});

describe("SampleSummaryDialog retained sample lookup and registration", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("looks up retained sample via getSampleBySampleId (no search collision), shows chip, and surfaces load errors", async () => {
    localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.RETENTION_VIEW, PERMISSIONS.RETENTION_MOVE]));
    const listSamplesSpy = vi.spyOn(retentionService, "listSamples");
    const bySampleSpy = vi
      .spyOn(retentionService, "getSampleBySampleId")
      .mockResolvedValueOnce({
        id: 10,
        number: "RS-2026-00010",
        sampleId: 77,
        sampleReferenceNumber: "RM0926077",
        sampleCategory: "RawMaterial",
        itemName: "Microcrystalline Cellulose",
        batchNumber: "LOT-MCC-01",
        controlNumber: "CTRL-01",
        initialQuantity: 50,
        remainingQuantity: 40,
        unit: "g",
        locationId: 2,
        locationCode: "BX-01",
        locationName: "Box A",
        position: "A1",
        status: "InStorage",
        retentionEndDate: "2027-06-30",
        lastCheckedOutAtUtc: null,
        lastCheckedOutByUserId: null,
        lastCheckedOutByName: null,
        createdAtUtc: "2026-06-30T10:00:00Z",
        version: 4,
        sectionId: 10
      })
      .mockRejectedValueOnce({ response: { data: { message: "Retention lookup failed." } } });

    mockGetSummary.mockResolvedValue(createSample({ status: "Approved" }));
    const { rerender } = mount();

    const chip = await screen.findByRole("link", { name: /Retained: RS-2026-00010 · 40 g/i });
    expect(chip.getAttribute("href")).toBe("/retention/samples/10");
    expect(bySampleSpy).toHaveBeenCalledWith(77, expect.any(AbortSignal));
    expect(listSamplesSpy).not.toHaveBeenCalled();

    // Error is surfaced, never swallowed
    mockGetSummary.mockResolvedValue(createSample({ sampleId: 78, referenceNumber: "RM09260770", status: "Approved" }));
    rerender(dialogAt(78));
    expect(await screen.findByText("Retention lookup failed.")).toBeTruthy();
    expect(listSamplesSpy).not.toHaveBeenCalled();
  });

  it("offers Register retained portion when absent (even with reference prefix collision) and registers", async () => {
    const user = userEvent.setup();
    localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.RETENTION_VIEW, PERMISSIONS.RETENTION_MOVE]));
    const listSamplesSpy = vi.spyOn(retentionService, "listSamples");
    vi.spyOn(retentionService, "getSampleBySampleId").mockResolvedValue(null);
    vi.spyOn(retentionService, "getWritableSectionsForSample").mockResolvedValue([
      { id: 10, code: "FP", name: "Physicochemical" }
    ]);
    vi.spyOn(retentionService, "listLocations").mockResolvedValue([]);
    const registerSpy = vi.spyOn(retentionService, "registerSample").mockResolvedValue({
      summary: {
        id: 15,
        number: "RS-2026-00015",
        sampleId: 77,
        sampleReferenceNumber: "RM0926077",
        sampleCategory: "RawMaterial",
        itemName: "Microcrystalline Cellulose",
        batchNumber: "LOT-MCC-01",
        controlNumber: "CTRL-01",
        initialQuantity: 25,
        remainingQuantity: 25,
        unit: "g",
        locationId: null,
        locationCode: null,
        locationName: null,
        position: null,
        status: "InStorage",
        retentionEndDate: null,
        lastCheckedOutAtUtc: null,
        lastCheckedOutByUserId: null,
        lastCheckedOutByName: null,
        createdAtUtc: "2026-06-30T10:00:00Z",
        version: 1,
        sectionId: 10
      },
      events: []
    });

    mockGetSummary.mockResolvedValue(createSample({ status: "Approved" }));
    mount();

    const registerBtn = await screen.findByRole("button", { name: "Register retained portion" });
    expect(listSamplesSpy).not.toHaveBeenCalled();

    await user.click(registerBtn);
    const regDialog = within(await screen.findByRole("dialog", { name: "Register retained portion" }));
    await user.type(regDialog.getByRole("spinbutton", { name: /Quantity/i }), "25");
    await user.click(regDialog.getByRole("button", { name: "Register" }));

    expect(registerSpy).toHaveBeenCalledWith({
      sampleId: 77,
      quantity: 25,
      unit: "g",
      locationId: null,
      position: null,
      sectionId: 10
    });
  });
});

describe("SampleSummaryDialog laboratory scope redaction (G42/G44)", () => {
  it("shows hidden notice for redacted timeline events and hidden signature count without leaking actor, decision, or comment", async () => {
    mockGetSummary.mockResolvedValue(
      createSample({
        allSectionsVisible: false,
        hiddenSignatureCount: 2,
        hiddenSignatureSections: ["Microbiology"],
        hiddenUnlinkedSignatureCount: 1,
        timeline: [
          {
            eventType: "ApprovalDecisionMade",
            performedByName: "Secret LabB Actor",
            timestamp: "2026-12-10T12:00:00Z",
            comment: "Secret LabB Comment",
            decision: "Reject",
            sectionName: "Microbiology",
            detailsHidden: true
          },
          {
            eventType: "ReviewCompleted",
            performedByName: "Secret Unlinked Actor",
            timestamp: "2026-12-10T12:30:00Z",
            comment: "Secret Unlinked Comment",
            decision: "Approve",
            detailsHidden: true
          }
        ],
        signatures: []
      } as never)
    );
    mount();

    // Short partial label in dialog header
    expect(await screen.findByText(/Partial view/i)).toBeTruthy();

    // Distinct wording for out-of-scope vs laboratory not recorded
    expect(screen.getByText("Details hidden: you do not have access to this laboratory")).toBeTruthy();
    expect(screen.getByText("Details not shown: laboratory not recorded")).toBeTruthy();
    expect(screen.getByText("Microbiology")).toBeTruthy();

    // Non-empty actor, decision and comment supplied on hidden events must NEVER be rendered
    expect(screen.queryByText("Secret LabB Actor")).toBeNull();
    expect(screen.queryByText(/Secret LabB Comment/)).toBeNull();
    expect(screen.queryByText("Secret Unlinked Actor")).toBeNull();
    expect(screen.queryByText(/Secret Unlinked Comment/)).toBeNull();
    expect(screen.queryByText(/Rejected/)).toBeNull();

    // Hidden timeline entries must get a neutral icon, not CheckCircleOutlineIcon
    const hiddenIcons = document.querySelectorAll('[data-testid="VisibilityOffOutlinedIcon"]');
    expect(hiddenIcons.length).toBeGreaterThanOrEqual(2);

    // Separate hidden signature counts with pluralization and neutral wording for unlinked
    expect(screen.getByText("2 signatures not shown: you do not have access to Microbiology.")).toBeTruthy();
    expect(screen.getByText("1 signature not shown: not linked to a laboratory.")).toBeTruthy();
    expect(screen.queryByText("No formal signatures recorded.")).toBeNull();
  });
});
