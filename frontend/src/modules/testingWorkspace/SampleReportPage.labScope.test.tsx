import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { SampleReportPage } from "./SampleReportPage";

const mockGetSummary = vi.fn();
const mockGetArchived = vi.fn();

vi.mock("./services/SampleSummaryService", () => ({
  SampleSummaryService: { getSummary: (...args: unknown[]) => mockGetSummary(...args) }
}));
vi.mock("./services/ArchivedRecordsService", () => ({
  ArchivedRecordsService: { getForEntity: (...args: unknown[]) => mockGetArchived(...args) }
}));

const limitedSummary = {
  sampleId: 42,
  referenceNumber: "FP2612042",
  category: "FinishedProduct",
  displayName: "Dual Lab Tablet",
  productionStage: null,
  causeOfTesting: "Routine",
  batchNumber: "B-42",
  controlNumber: "C-42",
  status: "Rejected",
  statusDisplay: "Rejected",
  receivedByName: "Sam Receiver",
  receivedAt: "2026-12-10T08:00:00Z",
  sampledBy: "QC",
  sampleQuantity: "100 g",
  mfgDate: null,
  expDate: null,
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
  allSectionsVisible: false,
  overallStatus: "Rejected",
  combinedCoaAvailable: true,
  hiddenSignatureCount: 2,
  hiddenSignatureSections: ["Microbiology"],
  hiddenUnlinkedSignatureCount: 1,
  sections: [
    {
      sectionId: 1,
      sectionCode: "FP",
      sectionName: "Physicochemical",
      status: "Approved",
      canView: true,
      reviewedByName: "Alpha Reviewer",
      reviewedAt: "2026-12-10T10:00:00Z",
      approvedByName: "Alpha Head",
      approvedAt: "2026-12-10T12:00:00Z",
      approvalDecision: "Approve",
      certificateRemarks: null,
      coaAvailable: true,
      closedByName: null,
      closedAt: null,
      closeReason: null,
      signatures: []
    },
    {
      sectionId: 2,
      sectionCode: "MICRO",
      sectionName: "Microbiology",
      status: "Rejected",
      canView: false,
      reviewedByName: null,
      reviewedAt: null,
      approvedByName: null,
      approvedAt: null,
      approvalDecision: null,
      certificateRemarks: null,
      coaAvailable: false,
      closedByName: null,
      closedAt: null,
      closeReason: null,
      signatures: []
    }
  ],
  signatures: [
    {
      role: "Reviewer",
      printedName: "Alpha Reviewer",
      username: "alpha.rev",
      meaning: "Reviewed",
      meaningText: "I have reviewed the test data and confirm it is complete and accurate.",
      signedAt: "2026-12-10T10:00:00Z",
      comment: null
    }
  ],
  testOrders: [],
  timeline: [
    {
      eventType: "SubmittedForReview",
      performedByName: "",
      timestamp: "2026-12-10T09:00:00Z",
      comment: null,
      decision: null,
      sectionName: "Microbiology",
      detailsHidden: true
    },
    {
      eventType: "ReviewCompleted",
      performedByName: "",
      timestamp: "2026-12-10T09:30:00Z",
      comment: null,
      decision: null,
      detailsHidden: true
    }
  ],
  certificate: { sample: { matrix: null, simple: null, methodDocuments: [], supportingRows: [] }, sections: [] }
};

function renderReport() {
  render(
    <MemoryRouter initialEntries={["/samples/42/report"]}>
      <Routes>
        <Route path="/samples/:id/report" element={<SampleReportPage />} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  mockGetSummary.mockResolvedValue(limitedSummary);
  mockGetArchived.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("SampleReportPage laboratory scope (G42/G44)", () => {
  it("shows partial notice, hidden signature notes, hidden timeline entries, and derives steps from visible sections", async () => {
    renderReport();
    await screen.findAllByText("FP2612042");

    // Partial report notice naming hidden laboratory
    expect(screen.getByText(/partial report/i)).toBeTruthy();
    expect(screen.getAllByText(/Microbiology/).length).toBeGreaterThan(0);

    // Separate hidden signature notices: out-of-scope and unlinked (neutral wording)
    expect(screen.getByText(/2 signatures not shown: you do not have access to Microbiology/i)).toBeTruthy();
    expect(screen.getByText(/1 signature not shown: not linked to a laboratory/i)).toBeTruthy();

    // Hidden timeline entries with distinct wording for access vs laboratory not recorded
    expect(screen.getByText(/Details hidden: you do not have access to this laboratory/i)).toBeTruthy();
    expect(screen.getByText(/Details not shown: laboratory not recorded/i)).toBeTruthy();

    // Steps must come from visible section (Physicochemical Approved), NOT hidden lab's SubmittedForReview
    // and NOT show false pending when flat reviewedAt/approvedAt are null
    const step = (label: string) => {
      const found = Array.from(document.querySelectorAll(".timeline-step")).find((el) => el.textContent?.includes(label));
      if (!found) throw new Error(`No "${label}" step`);
      return { text: found.textContent ?? "", dot: found.querySelector(".step-dot")?.className ?? "" };
    };
    expect(step("Under approval").dot).not.toContain("is-pending");
    // The last step is the visible laboratory's own decision, never the sample's (the hidden laboratory rejected).
    expect(step("Approved").dot).not.toContain("is-pending");
    expect(document.querySelector(".timeline-track")?.textContent).not.toContain("Rejected");
    // The hidden laboratory's submission gives this step neither a tick nor a time, in any time zone.
    expect(step("Under review").dot).toContain("is-pending");
    expect(step("Under review").text).not.toMatch(/\d/);
  });
});
