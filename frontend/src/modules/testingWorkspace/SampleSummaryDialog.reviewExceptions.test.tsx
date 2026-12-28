import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { AuthProvider } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import { actionAvailabilityService } from "../../services/actionAvailabilityService";
import { oosInvestigationService } from "../../services/oosInvestigationService";
import { labelService } from "../../services/labelService";
import { evidencePhotoService } from "../../services/evidencePhotoService";
import {
  reviewExceptionService,
  type ReviewExceptionItemDto,
  type ReviewExceptionListDto
} from "../../services/reviewExceptionService";
import { SampleSummaryDialog } from "./SampleSummaryDialog";
import type { SampleSummary } from "./types/sampleSummaryTypes";

const mockGetSummary = vi.fn();
const mockCompleteReview = vi.fn();

// Network boundaries only: the services the dialog calls. The panel, the hook and the dialog are real.
vi.mock("../../services/identificationService", () => ({
  identificationService: { getRequirements: vi.fn(async () => []) }
}));
vi.mock("../../services/actionAvailabilityService", () => ({ actionAvailabilityService: { get: vi.fn() } }));
vi.mock("../../services/oosInvestigationService", () => ({
  oosInvestigationService: { getForSample: vi.fn(), openManually: vi.fn() }
}));
vi.mock("../../services/reviewExceptionService", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/reviewExceptionService")>()),
  reviewExceptionService: { getExceptions: vi.fn(), setTick: vi.fn() }
}));
vi.mock("./services/SampleSummaryService", () => ({
  SampleSummaryService: {
    getSummary: (...args: unknown[]) => mockGetSummary(...args),
    getSampleVersion: vi.fn(),
    completeReview: (...args: unknown[]) => mockCompleteReview(...args),
    exportPdf: vi.fn(),
    returnTestToAnalyst: vi.fn(),
    decideApproval: vi.fn()
  }
}));
vi.mock("../users/services/UserService", () => ({
  UserService: { getEligibleAnalysts: vi.fn().mockResolvedValue([]) }
}));
vi.mock("../../services/labelService", () => ({
  labelService: { getStatus: vi.fn(), print: vi.fn(), getFormats: vi.fn(), updateFormat: vi.fn(), resolveScan: vi.fn() }
}));

const getExceptions = vi.mocked(reviewExceptionService.getExceptions);
const setTick = vi.mocked(reviewExceptionService.setTick);

function item(key: string, group: string, kind: string, over: Partial<ReviewExceptionItemDto> = {}): ReviewExceptionItemDto {
  return {
    key, group, kind, testOrderId: 1, testCode: "TAMC", summary: `Summary of ${key}`, details: {},
    evidenceRef: null, seen: false, comment: null, tickedAtUtc: null, ...over
  };
}

function list(exceptions: ReviewExceptionItemDto[]): ReviewExceptionListDto {
  return { exceptions, total: exceptions.length, seen: exceptions.filter((e) => e.seen).length };
}

const THREE = [
  item("a", "Values", "ManualValueEntered"),
  item("b", "Values", "ReasonedAuditEntry"),
  item("c", "Incubation", "ReadOutsideWindow", { testOrderId: 2, testCode: "TYMC" })
];

const sample = (): SampleSummary => ({
  reviewSignature: { meaning: "Reviewed", meaningText: "Review statement from the service." },
  sampleId: 77, referenceNumber: "FP0926077", category: "FinishedProduct", displayName: "Tablet", productionStage: null,
  causeOfTesting: "Routine", batchNumber: "B1", grade: null, retentionQuantity: null, retentionQuantityUnit: null,
  controlNumber: "C1", status: "UnderReview", statusDisplay: "Under review", receivedByName: "R",
  receivedAt: "2026-10-26T08:00:00Z", sampledBy: "QC", sampleQuantity: "10 g", mfgDate: "2026-01-01T00:00:00Z",
  expDate: "2028-01-01T00:00:00Z", waterSamplingPointCode: null, waterSamplingPointLocation: null,
  storageCondition: null, storageTimeHours: null, reviewedByName: null, reviewedAt: null, approvedByName: null,
  approvedAt: null, approvalDecision: null, certificateRemarks: null, preparation: null, signatures: [],
  testOrders: [], timeline: [],
  certificate: { sample: { matrix: null, simple: null, supportingRows: [], complies: false, conclusionText: "", resultDate: null }, sections: [] },
  sections: [{
    sectionId: 10, sectionCode: "MICRO", sectionName: "Microbiology", status: "UnderReview", canView: true,
    reviewedByName: null, reviewedAt: null, approvedByName: null, approvedAt: null, approvalDecision: null,
    certificateRemarks: null, coaAvailable: false, closedByName: null, closedAt: null, closeReason: null, signatures: []
  }],
  overallStatus: "InProgress", combinedCoaAvailable: false, allSectionsVisible: true
});

function refusal(code: string, message: string) {
  return { response: { status: 400, data: { success: false, message, errorDetails: [{ code, message }] } } };
}

const onClose = vi.fn();
function mount() {
  return render(
    <PinnedLightTheme>
      <MemoryRouter>
        <AuthProvider>
          <SampleSummaryDialog open sampleId={77} onClose={onClose} />
        </AuthProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

beforeEach(() => {
  localStorage.setItem("microlims_role", "Reviewer");
  localStorage.setItem("microlims_full_name", "QC Reviewer");
  localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB]));
  onClose.mockReset();
  mockGetSummary.mockReset();
  mockGetSummary.mockResolvedValue(sample());
  mockCompleteReview.mockReset();
  getExceptions.mockReset();
  setTick.mockReset();
  vi.mocked(actionAvailabilityService.get).mockReset();
  vi.mocked(actionAvailabilityService.get).mockResolvedValue([]);
  vi.mocked(oosInvestigationService.getForSample).mockResolvedValue([]);
  vi.mocked(labelService.getStatus).mockResolvedValue([]);
  vi.spyOn(evidencePhotoService, "listForSample").mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const panel = () => within(screen.getByRole("region", { name: "Review exceptions" }));
const completeReview = () => screen.findByRole("button", { name: /Submit Review/i });

describe("SampleSummaryDialog review exceptions", () => {
  it("FS-REV-016 links to the specific OOS investigation", async () => {
    getExceptions.mockResolvedValue(list([item("oos", "ResultsHistory", "OutOfSpecification", { evidenceRef: "oosInvestigation:37" })]));
    mount();
    expect((await screen.findByRole("link", { name: /investigation.*37/i })).getAttribute("href")).toBe("/oos-tracking/37");
  });

  it("shows the exceptions grouped by group, with a counter that announces", async () => {
    getExceptions.mockResolvedValue(list(THREE));
    mount();

    expect(await screen.findByRole("heading", { name: "Values" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Incubation" })).toBeTruthy();
    expect(screen.getAllByRole("checkbox", { name: /^Seen:/ })).toHaveLength(3);
    // The accessible name carries the test code and the kind.
    expect(screen.getByRole("checkbox", { name: "Seen: TYMC, Read outside the incubation window" })).toBeTruthy();
    const counter = screen.getByRole("status", { name: "" });
    expect(counter.textContent).toBe("Seen 0 of 3");
    expect(counter.getAttribute("aria-live")).toBe("polite");
    expect(getExceptions).toHaveBeenCalledWith(77, 10, expect.any(AbortSignal));
  });

  it("shows an empty state when the section has no exceptions", async () => {
    getExceptions.mockResolvedValue(list([]));
    mount();
    expect(await screen.findByText("No exceptions in this section")).toBeTruthy();
    expect(screen.queryByText(/left$/)).toBeNull();
  });

  it("shows a tick as checked only after the server confirms it", async () => {
    const user = userEvent.setup();
    getExceptions.mockResolvedValue(list(THREE));
    let confirm: (tick: { seen: boolean; comment: string | null; tickedAtUtc: string }) => void = () => {};
    setTick.mockReturnValue(new Promise((resolve) => { confirm = resolve; }));
    mount();

    const box = await screen.findByRole("checkbox", { name: "Seen: TAMC, Value entered by hand" });
    await user.click(box);

    // In flight: still unchecked, disabled, and the counter has not moved.
    expect((box as HTMLInputElement).checked).toBe(false);
    expect((box as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByRole("progressbar", { name: "Saving" })).toBeTruthy();
    expect(screen.getByText("Seen 0 of 3")).toBeTruthy();
    expect(setTick).toHaveBeenCalledWith(77, 10, "a", true, null, expect.any(AbortSignal));

    confirm({ seen: true, comment: null, tickedAtUtc: "2026-12-11T09:30:00Z" });
    await waitFor(() => expect((box as HTMLInputElement).checked).toBe(true));
    expect((box as HTMLInputElement).disabled).toBe(false);
    expect(screen.getByText("Seen 1 of 3")).toBeTruthy();
  });

  it("keeps a failed tick unchecked and keeps the error until it is dismissed", async () => {
    const user = userEvent.setup();
    getExceptions.mockResolvedValue(list(THREE));
    setTick.mockRejectedValue({ response: { status: 500, data: { message: "The tick service is down." } } });
    mount();

    const box = await screen.findByRole("checkbox", { name: "Seen: TAMC, Value entered by hand" });
    await user.click(box);

    await screen.findByText("The tick service is down.");
    const alert = panel().getByRole("alert");
    expect((box as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText("Seen 0 of 3")).toBeTruthy();
    await user.click(within(alert).getByRole("button", { name: /close/i }));
    expect(screen.queryByText("The tick service is down.")).toBeNull();
  });

  it("reloads the list when the server says the item is no longer present", async () => {
    const user = userEvent.setup();
    getExceptions.mockResolvedValueOnce(list(THREE)).mockResolvedValueOnce(list([THREE[1], THREE[2]]));
    setTick.mockRejectedValue(refusal("Review.ExceptionNoLongerPresent", "This item is no longer on the review list."));
    mount();

    await user.click(await screen.findByRole("checkbox", { name: "Seen: TAMC, Value entered by hand" }));

    await waitFor(() => expect(screen.getByText("Seen 0 of 2")).toBeTruthy());
    expect(screen.queryByRole("checkbox", { name: "Seen: TAMC, Value entered by hand" })).toBeNull();
    // The explanation stays on screen after the reload.
    expect(panel().getByRole("alert").textContent).toContain("no longer on the review list");
  });

  it("holds Complete review with its reason until every exception is seen, then lets it through", async () => {
    const user = userEvent.setup();
    getExceptions.mockResolvedValue(list(THREE));
    setTick.mockResolvedValue({ seen: true, comment: null, tickedAtUtc: "2026-12-11T09:30:00Z" });
    mount();

    const button = await completeReview();
    await screen.findByRole("checkbox", { name: "Seen: TAMC, Value entered by hand" });
    expect(await screen.findByText("Mark every exception as seen: 3 left")).toBeTruthy();
    expect(button.getAttribute("aria-disabled")).toBe("true");
    await user.click(button);
    expect(screen.queryByRole("button", { name: "Sign review" })).toBeNull();

    for (const name of ["Seen: TAMC, Value entered by hand", "Seen: TAMC, Change with a reason", "Seen: TYMC, Read outside the incubation window"]) {
      await user.click(screen.getByRole("checkbox", { name }));
      await waitFor(() => expect((screen.getByRole("checkbox", { name }) as HTMLInputElement).checked).toBe(true));
    }

    await waitFor(() => expect(button.getAttribute("aria-disabled")).toBeNull());
    expect(screen.queryByText(/Mark every exception as seen/)).toBeNull();
    await user.click(button);
    expect(await screen.findByRole("button", { name: "Sign review" })).toBeTruthy();
  });

  it("on a refusal at signing marks the unseen items, moves focus to the first and never shows the raw sentence", async () => {
    const user = userEvent.setup();
    const seenA = item("a", "Values", "ManualValueEntered", { seen: true, tickedAtUtc: "2026-12-11T09:30:00Z" });
    const lateB = item("b", "ResultsHistory", "CompetencyOverrideUsed");
    getExceptions.mockResolvedValueOnce(list([seenA])).mockResolvedValue(list([seenA, lateB]));
    mockCompleteReview.mockRejectedValue(refusal(
      "Review.ExceptionsNotSeen",
      "Exceptions not yet seen: 1. Reload the list and tick each new item before completing the review. Items: 9f3a."
    ));
    mount();

    await screen.findByRole("checkbox", { name: "Seen: TAMC, Value entered by hand" });
    await waitFor(async () => expect((await completeReview()).getAttribute("aria-disabled")).toBeNull());
    await user.click(await completeReview());
    await user.type(await screen.findByLabelText(/^Password/i), "secret123");
    await user.click(screen.getByRole("button", { name: "Sign review" }));

    // The new item is on the list, marked in words, and holds focus; the signature dialog is gone.
    const late = await screen.findByRole("checkbox", { name: "Seen: TAMC, Competency override used" });
    await waitFor(() => expect(document.activeElement).toBe(late));
    const row = screen.getByTestId("review-exception-b");
    expect(within(row).getByText("Not yet seen")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign review" })).toBeNull();

    expect(panel().getByRole("alert").textContent).toContain("Exceptions not yet marked as seen: 1");
    expect(screen.queryByText(/Items:/)).toBeNull();
    expect(screen.queryByText(/9f3a/)).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("Mark every exception as seen: 1 left")).toBeTruthy();
  });

  it("unticks a seen item only after the server confirms, and holds Complete review again", async () => {
    const user = userEvent.setup();
    getExceptions.mockResolvedValue(list([item("a", "Values", "ManualValueEntered", { seen: true, tickedAtUtc: "2026-12-11T09:30:00Z" })]));
    setTick.mockResolvedValue({ seen: false, comment: null, tickedAtUtc: null });
    mount();

    const box = await screen.findByRole("checkbox", { name: "Seen: TAMC, Value entered by hand" });
    expect((box as HTMLInputElement).checked).toBe(true);
    await user.click(box);

    await waitFor(() => expect(setTick).toHaveBeenCalledWith(77, 10, "a", false, null, expect.any(AbortSignal)));
    await waitFor(() => expect((box as HTMLInputElement).checked).toBe(false));
    expect(await screen.findByText("Mark every exception as seen: 1 left")).toBeTruthy();
  });

  it("saves a typed comment with the tick", async () => {
    const user = userEvent.setup();
    getExceptions.mockResolvedValue(list(THREE));
    setTick.mockResolvedValue({ seen: true, comment: "Checked the log", tickedAtUtc: "2026-12-11T09:30:00Z" });
    mount();

    await user.type(await screen.findByRole("textbox", { name: "Comment (optional) for TAMC, Value entered by hand" }), "Checked the log");
    expect(screen.getByText("15 / 1000")).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: "Seen: TAMC, Value entered by hand" }));

    await waitFor(() => expect(setTick).toHaveBeenCalledWith(77, 10, "a", true, "Checked the log", expect.any(AbortSignal)));
    await waitFor(() => expect((screen.getByRole("checkbox", { name: "Seen: TAMC, Value entered by hand" }) as HTMLInputElement).checked).toBe(true));
  });

  it("asks before closing with a typed but unsaved comment, and closes only on discard", async () => {
    const user = userEvent.setup();
    getExceptions.mockResolvedValue(list(THREE));
    mount();

    await user.type(await screen.findByRole("textbox", { name: "Comment (optional) for TAMC, Value entered by hand" }), "draft");
    await user.click(screen.getByRole("button", { name: "Close dialog" }));

    expect(await screen.findByText("Discard unsaved comments?")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).not.toHaveBeenCalled();
    // The typed text is still there once the confirmation has closed.
    const comment = await screen.findByRole("textbox", { name: "Comment (optional) for TAMC, Value entered by hand" });
    expect((comment as HTMLInputElement).value).toBe("draft");

    await user.click(screen.getByRole("button", { name: "Close dialog" }));
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes at once when there is no unsaved comment", async () => {
    const user = userEvent.setup();
    getExceptions.mockResolvedValue(list(THREE));
    mount();
    await screen.findByRole("checkbox", { name: "Seen: TAMC, Value entered by hand" });
    await user.click(screen.getByRole("button", { name: "Close dialog" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("holds Complete review with a reason when the list cannot be loaded, and retries", async () => {
    const user = userEvent.setup();
    getExceptions.mockRejectedValueOnce({ response: { status: 500, data: { message: "Server error." } } }).mockResolvedValue(list([]));
    mount();

    expect(await screen.findByText("Server error.")).toBeTruthy();
    expect((await completeReview()).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText(/could not be loaded, so the review cannot be completed yet/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(async () => expect((await completeReview()).getAttribute("aria-disabled")).toBeNull());
  });

  it("does not ask for exceptions when the server says the reviewer may not complete the review", async () => {
    vi.mocked(actionAvailabilityService.get).mockResolvedValue([
      { action: "review.complete", allowed: false, reason: "You recorded this work." } as never
    ]);
    getExceptions.mockResolvedValue(list(THREE));
    mount();
    await screen.findByText("You recorded this work.");
    expect(screen.queryByRole("heading", { name: "Review exceptions" })).toBeNull();
  });
});
