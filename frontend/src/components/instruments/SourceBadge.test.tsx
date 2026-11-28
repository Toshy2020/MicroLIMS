import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { SourceBadge } from "./SourceBadge";
import { TestResultCard } from "../../modules/testingWorkspace/TestResultCards";
import { TestResultsSection } from "../../modules/testingWorkspace/sampleSummary/TestResultsSection";
import { HplcReviewPanel } from "../../modules/hplcWorkspace/review/HplcReviewPanel";
import type { ParameterResultDetail, TestOrderSummaryDetail } from "../../modules/testingWorkspace/types/sampleSummaryTypes";

vi.mock("../../services/actionAvailabilityService", () => ({
  actionAvailabilityService: { get: vi.fn().mockResolvedValue({ allowed: false, reasons: [] }) }
}));

vi.mock("../../modules/hplcWorkspace/services/HplcWorkspaceService", () => ({
  HplcWorkspaceService: {
    getTestOrderEvidence: vi.fn().mockResolvedValue([]),
    getEvidenceForTestOrder: vi.fn().mockResolvedValue([])
  }
}));

afterEach(() => {
  cleanup();
});

describe("SourceBadge and review provenance rendering", () => {
  it("renders Instrument, InstrumentOcr, Manual, and Source not recorded labels", () => {
    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <div>
            <SourceBadge provenance={{ source: "Instrument", readingId: 12, equipmentId: 3, route: "Browser" }} />
            <SourceBadge provenance={{ source: "InstrumentOcr", equipmentId: 4 }} />
            <SourceBadge provenance={{ source: "Manual", equipmentId: 3, manualReason: "Scale offline" }} />
            <SourceBadge provenance={null} />
          </div>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    expect(screen.getByText("Instrument")).toBeTruthy();
    expect(screen.getByText("Instrument (read from report image)")).toBeTruthy();
    expect(screen.getByText("Manual")).toBeTruthy();
    expect(screen.getByText("Source not recorded")).toBeTruthy();
  });

  it("shows manual entry count per test and SourceBadge in TestResultsSection and TestResultCard", () => {
    const titrationOrder: TestOrderSummaryDetail = {
      testOrderId: 501,
      testCode: "TITR-1",
      testDisplayName: "Acid Value Titration",
      specificationText: "98.0 - 102.0 %",
      status: "ResultEntered",
      currentStep: "Review",
      isSuperseded: false,
      cancelledAtStep: null,
      cancelledAtStage: null,
      incubations: [],
      results: [],
      countTestReadings: [],
      pathogenObservations: [],
      biochemicalResults: [],
      workflowHistory: [],
      locations: [],
      provenanceSummary: {
        totalCount: 2,
        instrumentCount: 1,
        manualCount: 1,
        instrumentOcrCount: 0,
        entries: [
          {
            fieldKey: "Replicate[1].Weight",
            source: "Instrument",
            readingId: 77,
            equipmentId: 11,
            route: "Browser"
          },
          {
            fieldKey: "Replicate[2].Weight",
            source: "Manual",
            equipmentId: 11,
            manualReason: "Balance disconnected for maintenance"
          }
        ]
      },
      analysis: {
        id: 88,
        testOrderId: 501,
        analysisType: "Titration",
        equipmentId: 11,
        equipmentCode: "BAL-01",
        equipmentName: "Analytical Balance",
        analysedAt: "2026-11-28T10:00:00Z",
        unitAmount: null,
        conditionsJson: null,
        validityRecordType: null,
        validityRecordId: null,
        enteredByName: "Alice Analyst",
        enteredAt: "2026-11-28T10:05:00Z",
        comment: null,
        parameterResults: [
          {
            id: 1,
            specificationId: 10,
            parameterName: "Assay",
            reportedValue: 99.5,
            reportedDisplay: "99.50 %",
            unit: "%",
            specLimit: "98.0 - 102.0",
            resultBasis: "PercentAsIs",
            comparisonStatus: "WithinLimits",
            overRange: false,
            belowLoq: false,
            calculationJson: null,
            stageReached: null,
            readings: [
              { id: 1, kind: "Titration", index: 1, stage: null, timePointMinutes: null, value1: 100.1, value2: 12.5, value3: 12.4, text: null, computedValue: 99.4, passed: true },
              { id: 2, kind: "Titration", index: 2, stage: null, timePointMinutes: null, value1: 100.2, value2: 12.6, value3: 12.5, text: null, computedValue: 99.6, passed: true }
            ]
          }
        ]
      }
    };

    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <div>
            <TestResultsSection testOrders={[titrationOrder]} overallStatus="InProgress" />
            <TestResultCard test={titrationOrder} />
          </div>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    expect(screen.getAllByText(/Manual entries: 1/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("Instrument").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("Manual").length).toBeGreaterThanOrEqual(2);
  });

  it("shows SourceBadge for standard and replicate weights in HplcReviewPanel", () => {
    const param: ParameterResultDetail = {
      id: 9,
      specificationId: 22,
      parameterName: "Assay",
      reportedValue: 100.1,
      reportedDisplay: "100.10 %",
      unit: "%",
      specLimit: "98.0 - 102.0",
      resultBasis: "PercentAsIs",
      comparisonStatus: "WithinLimits",
      overRange: false,
      belowLoq: false,
      stageReached: null,
      readings: [],
      calculationJson: JSON.stringify({
        analyte: "API",
        hplcMethodAnalyteId: 1,
        quantity: "AssayPercent",
        basis: "AsIs",
        thWtStdMg: 50,
        thWtTestMg: 50,
        standardWeightMg: 50.1,
        standardWeightProvenance: { source: "Instrument", readingId: 401, equipmentId: 11, route: "Agent" },
        standardPurityPercent: 99.5,
        standardMoisturePercent: 0.2,
        standardMeanResponse: 1000,
        replicates: [
          {
            replicateNo: 1,
            actualWeightMg: 50.2,
            weightProvenance: { source: "Manual", equipmentId: 11, manualReason: "Manual balance check" },
            response: 1002,
            assayPercent: 100.1
          }
        ],
        reportedValue: 100.1,
        runCode: "RUN-1",
        sstCode: "SST-1",
        hplcMethodId: 3
      })
    };

    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <HplcReviewPanel parameter={param} testOrderId={501} />
        </MemoryRouter>
      </PinnedLightTheme>
    );

    expect(screen.getByText("Instrument")).toBeTruthy();
    expect(screen.getByText("Manual")).toBeTruthy();
  });
});
