import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { ApprovalSignaturesCard } from "./ApprovalSignaturesCard";
import type { SampleSummary, SampleSectionSummaryDetail } from "../types/sampleSummaryTypes";

afterEach(cleanup);

const mockSummary = (over: Partial<SampleSummary> = {}): SampleSummary => ({
  sampleId: 101,
  referenceNumber: "RM2610001",
  category: "RawMaterial",
  displayName: "Sodium Chloride USP",
  productionStage: null,
  causeOfTesting: "Routine",
  batchNumber: "BN-999",
  controlNumber: "CN-999",
  status: "UnderReview",
  statusDisplay: "Under review",
  receivedByName: "John Doe",
  receivedAt: "2026-10-26T10:00:00Z",
  sampledBy: "QC",
  sampleQuantity: "100 g",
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
  certificate: { sample: { matrix: null, simple: null } } as never,
  sections: [],
  overallStatus: "InProgress",
  combinedCoaAvailable: false,
  allSectionsVisible: true,
  ...over
});

// "The server has not answered": the buttons stay usable, as before.
const unknownAvailability = { get: () => null, loading: false, failed: false, refresh: vi.fn() };

const defaultProps = {
  canReview: true,
  canApprove: false,
  reviewAvailability: unknownAvailability,
  approvalAvailability: unknownAvailability,
  comment: "",
  setComment: vi.fn(),
  decision: "Approve" as const,
  setDecision: vi.fn(),
  certificateRemarks: "",
  setCertificateRemarks: vi.fn(),
  selectedTestOrderIds: [],
  setSelectedTestOrderIds: vi.fn(),
  analysts: [],
  analystsLoadFailed: false,
  newSampleAnalystOneId: "" as const,
  setNewSampleAnalystOneId: vi.fn(),
  newSampleAnalystTwoId: "" as const,
  setNewSampleAnalystTwoId: vi.fn(),
  onReviewClick: vi.fn(),
  onApproveClick: vi.fn(),
  approvableSections: [],
  approvalSectionId: "" as const,
  onApprovalSectionChange: vi.fn(),
  effectiveApprovalSectionId: undefined,
  canCloseTesting: false,
  closableSections: [],
  closingSectionId: "" as const,
  onClosingSectionChange: vi.fn(),
  onCloseTestingClick: vi.fn()
};

describe("ApprovalSignaturesCard retention requirement at review", () => {
  const fpSection: SampleSectionSummaryDetail = {
    sectionId: 1,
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
  };

  const microSection: SampleSectionSummaryDetail = {
    sectionId: 2,
    sectionCode: "MICRO",
    sectionName: "Microbiology",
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
  };

  it("shows retention quantity and unit fields for RawMaterial with FP review section", () => {
    const summary = mockSummary({ category: "RawMaterial" });
    render(
      <PinnedLightTheme>
        <ApprovalSignaturesCard
          {...defaultProps}
          summary={summary}
          reviewableSections={[fpSection]}
          reviewSectionId={1}
          onReviewSectionChange={vi.fn()}
          retentionQuantity=""
          setRetentionQuantity={vi.fn()}
          retentionQuantityUnit=""
          setRetentionQuantityUnit={vi.fn()}
        />
      </PinnedLightTheme>
    );

    expect(screen.getByLabelText(/Retention quantity/i)).toBeTruthy();
    expect(screen.getByLabelText(/Unit/i)).toBeTruthy();
  });

  it("disables Submit Review button when retention quantity or unit is invalid for RawMaterial FP", () => {
    const summary = mockSummary({ category: "RawMaterial" });
    const { rerender } = render(
      <PinnedLightTheme>
        <ApprovalSignaturesCard
          {...defaultProps}
          summary={summary}
          reviewableSections={[fpSection]}
          reviewSectionId={1}
          onReviewSectionChange={vi.fn()}
          retentionQuantity=""
          setRetentionQuantity={vi.fn()}
          retentionQuantityUnit=""
          setRetentionQuantityUnit={vi.fn()}
        />
      </PinnedLightTheme>
    );

    const submitBtn = screen.getByRole("button", { name: /Submit Review/i });
    expect((submitBtn as HTMLButtonElement).disabled).toBe(true);

    // Quantity <= 0 with valid unit is still disabled
    rerender(
      <PinnedLightTheme>
        <ApprovalSignaturesCard
          {...defaultProps}
          summary={summary}
          reviewableSections={[fpSection]}
          reviewSectionId={1}
          onReviewSectionChange={vi.fn()}
          retentionQuantity="0"
          setRetentionQuantity={vi.fn()}
          retentionQuantityUnit="g"
          setRetentionQuantityUnit={vi.fn()}
        />
      </PinnedLightTheme>
    );
    expect((submitBtn as HTMLButtonElement).disabled).toBe(true);

    // Valid quantity > 0 and valid unit enables Submit Review
    rerender(
      <PinnedLightTheme>
        <ApprovalSignaturesCard
          {...defaultProps}
          summary={summary}
          reviewableSections={[fpSection]}
          reviewSectionId={1}
          onReviewSectionChange={vi.fn()}
          retentionQuantity="50"
          setRetentionQuantity={vi.fn()}
          retentionQuantityUnit="g"
          setRetentionQuantityUnit={vi.fn()}
        />
      </PinnedLightTheme>
    );
    expect((submitBtn as HTMLButtonElement).disabled).toBe(false);
  });

  it("does NOT show retention fields for FinishedProduct even when section is FP", () => {
    const summary = mockSummary({ category: "FinishedProduct" });
    render(
      <PinnedLightTheme>
        <ApprovalSignaturesCard
          {...defaultProps}
          summary={summary}
          reviewableSections={[fpSection]}
          reviewSectionId={1}
          onReviewSectionChange={vi.fn()}
          retentionQuantity=""
          setRetentionQuantity={vi.fn()}
          retentionQuantityUnit=""
          setRetentionQuantityUnit={vi.fn()}
        />
      </PinnedLightTheme>
    );

    expect(screen.queryByLabelText(/Retention quantity/i)).toBeNull();
    const submitBtn = screen.getByRole("button", { name: /Submit Review/i });
    expect((submitBtn as HTMLButtonElement).disabled).toBe(false);
  });

  it("does NOT show retention fields for RawMaterial when section is MICRO", () => {
    const summary = mockSummary({ category: "RawMaterial" });
    render(
      <PinnedLightTheme>
        <ApprovalSignaturesCard
          {...defaultProps}
          summary={summary}
          reviewableSections={[microSection]}
          reviewSectionId={2}
          onReviewSectionChange={vi.fn()}
          retentionQuantity=""
          setRetentionQuantity={vi.fn()}
          retentionQuantityUnit=""
          setRetentionQuantityUnit={vi.fn()}
        />
      </PinnedLightTheme>
    );

    expect(screen.queryByLabelText(/Retention quantity/i)).toBeNull();
    const submitBtn = screen.getByRole("button", { name: /Submit Review/i });
    expect((submitBtn as HTMLButtonElement).disabled).toBe(false);
  });

  it("does not display retention under signatures in ApprovalSignaturesCard (kept in SummaryCards)", () => {
    const summary = mockSummary({
      status: "Approved",
      reviewedByName: "Jane Reviewer",
      reviewedAt: "2026-10-26T12:00:00Z",
      retentionQuantity: 25.5,
      retentionQuantityUnit: "g"
    });

    render(
      <PinnedLightTheme>
        <ApprovalSignaturesCard
          {...defaultProps}
          canReview={false}
          summary={summary}
          reviewableSections={[]}
          reviewSectionId=""
          onReviewSectionChange={vi.fn()}
        />
      </PinnedLightTheme>
    );

    expect(screen.queryByText(/Retention/i)).toBeNull();
  });
});

describe("ApprovalSignaturesCard review hold and tests with no specification", () => {
  const section: SampleSectionSummaryDetail = {
    sectionId: 1, sectionCode: "FP", sectionName: "Physicochemical", status: "UnderApproval", canView: true,
    reviewedByName: null, reviewedAt: null, approvedByName: null, approvedAt: null, approvalDecision: null,
    certificateRemarks: null, coaAvailable: false, closedByName: null, closedAt: null, closeReason: null, signatures: []
  };
  const row = (testOrderId: number, testCode: string, over: Record<string, unknown> = {}) => ({
    kind: "Tested", sectionId: 1, testOrderId, testCode, testDisplayName: `${testCode} name`, specification: null,
    result: "5", analystName: "A", analystAt: null, conform: true, limitsNotConfigured: false, noResult: false, ...over
  });

  it("flags each tested result that has no specification, in words", () => {
    const certificate = {
      sample: { matrix: null, simple: null },
      sections: [{
        sectionId: 1, sectionName: "Physicochemical",
        scope: { matrix: null, simple: { overallComplies: true, rows: [row(1, "ASSAY"), row(2, "PH", { limitsNotConfigured: true })] } }
      }]
    } as never;
    render(
      <PinnedLightTheme>
        <ApprovalSignaturesCard
          {...defaultProps}
          canReview={false}
          canApprove
          summary={mockSummary({ status: "UnderApproval", certificate, sections: [section] })}
          reviewableSections={[]}
          reviewSectionId=""
          onReviewSectionChange={vi.fn()}
          approvableSections={[section]}
          approvalSectionId={1}
          effectiveApprovalSectionId={1}
        />
      </PinnedLightTheme>
    );
    const list = screen.getByRole("region", { name: "Tests with no specification" });
    expect(within(list).getByText(/PH name/)).toBeTruthy();
    expect(within(list).getByText("No specification")).toBeTruthy();
    expect(within(list).queryByText(/ASSAY name/)).toBeNull();
  });

  it("shows no flag list when every tested result has limits", () => {
    const certificate = {
      sample: { matrix: null, simple: null },
      sections: [{ sectionId: 1, sectionName: "Physicochemical", scope: { matrix: null, simple: { overallComplies: true, rows: [row(1, "ASSAY")] } } }]
    } as never;
    render(
      <PinnedLightTheme>
        <ApprovalSignaturesCard
          {...defaultProps} canReview={false} canApprove
          summary={mockSummary({ status: "UnderApproval", certificate, sections: [section] })}
          reviewableSections={[]} reviewSectionId="" onReviewSectionChange={vi.fn()}
          approvableSections={[section]} approvalSectionId={1} effectiveApprovalSectionId={1}
        />
      </PinnedLightTheme>
    );
    expect(screen.queryByRole("region", { name: "Tests with no specification" })).toBeNull();
  });

  it("holds Complete review while a reason is given, keeping it focusable and describing it", async () => {
    const user = userEvent.setup();
    const onReviewClick = vi.fn();
    render(
      <PinnedLightTheme>
        <ApprovalSignaturesCard
          {...defaultProps}
          onReviewClick={onReviewClick}
          reviewBlockedReason="Mark every exception as seen: 2 left"
          summary={mockSummary({ category: "FinishedProduct" })}
          reviewableSections={[{ ...section, status: "UnderReview" }]}
          reviewSectionId={1}
          onReviewSectionChange={vi.fn()}
        />
      </PinnedLightTheme>
    );
    const button = screen.getByRole("button", { name: /Submit Review/i });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.getAttribute("aria-describedby")).toBeTruthy();
    expect(screen.getByText("Mark every exception as seen: 2 left")).toBeTruthy();
    await user.click(button);
    expect(onReviewClick).not.toHaveBeenCalled();
  });

  it("lets Complete review through when nothing holds it", async () => {
    const user = userEvent.setup();
    const onReviewClick = vi.fn();
    render(
      <PinnedLightTheme>
        <ApprovalSignaturesCard
          {...defaultProps}
          onReviewClick={onReviewClick}
          reviewBlockedReason={null}
          summary={mockSummary({ category: "FinishedProduct" })}
          reviewableSections={[{ ...section, status: "UnderReview" }]}
          reviewSectionId={1}
          onReviewSectionChange={vi.fn()}
        />
      </PinnedLightTheme>
    );
    await user.click(screen.getByRole("button", { name: /Submit Review/i }));
    expect(onReviewClick).toHaveBeenCalledTimes(1);
  });

  it("shows hidden signature count and section names with proper plurals when server withholds signatures", () => {
    const { rerender } = render(
      <PinnedLightTheme>
        <ApprovalSignaturesCard
          {...defaultProps}
          canReview={false}
          summary={mockSummary({
            status: "Rejected",
            allSectionsVisible: false,
            signatures: [],
            hiddenSignatureCount: 3,
            hiddenSignatureSections: ["Microbiology", "Chemistry"]
          })}
          reviewableSections={[]}
          reviewSectionId=""
          onReviewSectionChange={vi.fn()}
        />
      </PinnedLightTheme>
    );
    expect(screen.getByText("3 signatures not shown: you do not have access to Microbiology, Chemistry.")).toBeTruthy();
    expect(screen.queryByText("No formal signatures recorded.")).toBeNull();

    rerender(
      <PinnedLightTheme>
        <ApprovalSignaturesCard
          {...defaultProps}
          canReview={false}
          summary={mockSummary({
            status: "Rejected",
            allSectionsVisible: false,
            signatures: [],
            hiddenSignatureCount: 1,
            hiddenSignatureSections: ["Microbiology"]
          })}
          reviewableSections={[]}
          reviewSectionId=""
          onReviewSectionChange={vi.fn()}
        />
      </PinnedLightTheme>
    );
    expect(screen.getByText("1 signature not shown: you do not have access to Microbiology.")).toBeTruthy();
  });

  it("shows neutral unlinked wording separately from access-denied signatures", () => {
    render(
      <PinnedLightTheme>
        <ApprovalSignaturesCard
          {...defaultProps}
          canReview={false}
          summary={mockSummary({
            status: "UnderReview",
            allSectionsVisible: false,
            signatures: [],
            hiddenSignatureCount: 0,
            hiddenUnlinkedSignatureCount: 2,
            hiddenSignatureSections: null
          } as never)}
          reviewableSections={[]}
          reviewSectionId=""
          onReviewSectionChange={vi.fn()}
        />
      </PinnedLightTheme>
    );
    expect(screen.getByText("2 signatures not shown: not linked to a laboratory.")).toBeTruthy();
    expect(screen.queryByText(/do not have access/i)).toBeNull();
    expect(screen.queryByText("No formal signatures recorded.")).toBeNull();
  });

  it("shows neutral partial notice when flat names are empty and hidden counts are 0 or missing (item 13)", () => {
    render(
      <PinnedLightTheme>
        <ApprovalSignaturesCard
          {...defaultProps}
          canReview={false}
          summary={mockSummary({
            status: "Approved",
            allSectionsVisible: false,
            reviewedByName: null,
            approvedByName: null,
            signatures: [],
            hiddenSignatureCount: 0,
            hiddenSignatureSections: null
          })}
          reviewableSections={[]}
          reviewSectionId=""
          onReviewSectionChange={vi.fn()}
        />
      </PinnedLightTheme>
    );
    expect(screen.getByText(/partial view/i)).toBeTruthy();
    expect(screen.queryByText("No formal signatures recorded.")).toBeNull();
  });
});
