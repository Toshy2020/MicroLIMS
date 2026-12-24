import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { AuthProvider } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import { getBadgeTexts, getMetaPairText } from "../../components/lab/recordHeaderTestUtils";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";
import { labelService } from "../../services/labelService";
import { SolutionPreparationService } from "./services/SolutionPreparationService";
import type { SolutionPreparationResponse } from "./types";
import { PreparationRecordPage } from "./PreparationRecordPage";

vi.mock("./services/SolutionPreparationService", () => ({
  SolutionPreparationService: {
    getById: vi.fn(),
    cancel: vi.fn(),
    discard: vi.fn()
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

const baseRecord: SolutionPreparationResponse = {
  id: 12,
  version: 2,
  sectionId: 2,
  sectionName: "Physicochemical",
  code: "SP-2026-0012",
  solutionMasterId: 5,
  solutionMasterName: "Phosphate Buffer pH 6.8",
  type: "MobilePhase",
  hplcMethodId: 3,
  hplcMethodAbbreviation: "AMX-01",
  status: "Prepared",
  effectiveStatus: "Prepared",
  startedByUserId: 1,
  startedByUserName: "Ada Analyst",
  startedAt: "2026-11-13T07:00:00Z",
  preparedByUserId: 2,
  preparedByUserName: "Ben Builder",
  preparedAt: "2026-11-13T08:00:00Z",
  expiresAt: "2026-11-20T08:00:00Z",
  finalVolumeMl: 1000,
  measuredPh: 6.8,
  approvalStatus: "PendingReview",
  releasedByUserId: null,
  releasedByUserName: null,
  releasedAt: null,
  releaseComment: null,
  recipeSnapshotJson: JSON.stringify({
    name: "Phosphate Buffer pH 6.8",
    type: "MobilePhase",
    phTarget: 6.8,
    phTolerance: 0.1,
    releaseRequired: true,
    sterilizationRequired: false,
    shelfLifeValue: 7,
    shelfLifeUnit: "Days",
    storageCondition: "Room temp",
    instructions: "Dissolve salts thoroughly."
  }),
  components: [],
  statusHistory: []
};

function renderPage(permissions: string[]) {
  seedPermissions(permissions);
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={["/preparation/12"]}>
          <Routes>
            <Route path="/preparation/:id" element={<PreparationRecordPage />} />
            <Route path="/preparation" element={<p>Preparation list</p>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

describe("PreparationRecordPage record header characterisation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(SolutionPreparationService.getById).mockResolvedValue(baseRecord);
    vi.mocked(labelService.getStatus).mockResolvedValue([
      {
        entityType: "SolutionPreparation",
        entityId: 12,
        canPrint: true,
        blockedReason: null,
        printCount: 0,
        defaultCopies: 1
      }
    ]);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("renders h1 code, subtitle, badge, all metadata pairs with timezone, header actions and release banner", async () => {
    const user = userEvent.setup();
    renderPage([PERMISSIONS.SOLUTIONS_PREPARE, PERMISSIONS.SOLUTIONS_RELEASE, PERMISSIONS.LABELS_REPRINT]);

    const heading = await screen.findByRole("heading", { level: 1, name: "SP-2026-0012" });
    expect(heading.textContent).toBe("SP-2026-0012");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText("Mobile Phase · Recipe: Phosphate Buffer pH 6.8 · Method: AMX-01")).toBeTruthy();

    expect(getBadgeTexts(document.body)[0]).toBe("Prepared");

    expect(getMetaPairText(document.body, "Code")).toBe("SP-2026-0012");
    expect(getMetaPairText(document.body, "Started By / At")).toBe(
      `Ada Analyst ${formatDateTimeWithTimeZone(baseRecord.startedAt)}`
    );
    expect(getMetaPairText(document.body, "Prepared By / At")).toBe(
      `Ben Builder ${formatDateTimeWithTimeZone(baseRecord.preparedAt!)}`
    );
    expect(getMetaPairText(document.body, "Expires At")).toContain(
      formatDateTimeWithTimeZone(baseRecord.expiresAt!)
    );

    // Release banner rendered for PendingReview.
    expect(screen.getByText("Awaiting release")).toBeTruthy();

    // Header actions in order: Print label, Back to List.
    const printBtn = await screen.findByRole("button", { name: "Print label" });
    const backBtn = screen.getByRole("button", { name: "Back to List" });
    expect(printBtn.compareDocumentPosition(backBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Footer actions for Prepared + PendingReview + SOLUTIONS_RELEASE.
    const releaseBtn = screen.getByRole("button", { name: "Release" });
    const discardBtn = screen.getByRole("button", { name: "Discard Solution" });
    expect(releaseBtn.compareDocumentPosition(discardBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Status history is inline; no signature section exists.
    expect(screen.getByText("Status History")).toBeTruthy();

    await waitFor(() => expect((printBtn as HTMLButtonElement).disabled).toBe(false));
    await user.click(backBtn);
    expect(await screen.findByText("Preparation list")).toBeTruthy();
  });

  it.each([
    { approvalStatus: "Rejected" as const, severity: "error", comment: "pH out of range" },
    { approvalStatus: "Approved" as const, severity: "success", comment: null }
  ])("shows the $approvalStatus release notice with name and time as $severity", async ({ approvalStatus, severity, comment }) => {
    const releasedAt = "2026-11-13T09:00:00Z";
    vi.mocked(SolutionPreparationService.getById).mockResolvedValue({
      ...baseRecord, approvalStatus, releasedByUserId: 7, releasedByUserName: "Sam Head", releasedAt, releaseComment: comment
    });
    renderPage([PERMISSIONS.SOLUTIONS_PREPARE]);

    await screen.findByRole("heading", { level: 1, name: "SP-2026-0012" });
    const alert = screen.getByRole("alert");
    expect(alert.className).toContain(`Alert-color${severity[0].toUpperCase()}${severity.slice(1)}`);
    expect(alert.textContent).toContain("Sam Head");
    expect(alert.textContent).toContain(formatDateTimeWithTimeZone(releasedAt));
    if (comment) expect(alert.textContent).toContain(comment);
    expect(getMetaPairText(document.body, "Expires At")).toContain("Shelf life: 7 Days");
  });

  it("handles in-progress record with no code, not yet prepared, and Cancel/Resume buttons", async () => {
    vi.mocked(SolutionPreparationService.getById).mockResolvedValue({
      ...baseRecord,
      code: "",
      effectiveStatus: "InProgress",
      status: "InProgress",
      hplcMethodAbbreviation: null,
      preparedByUserName: null,
      preparedAt: null,
      expiresAt: null,
      approvalStatus: null
    });
    renderPage([PERMISSIONS.SOLUTIONS_PREPARE]);

    const heading = await screen.findByRole("heading", { level: 1, name: "Phosphate Buffer pH 6.8" });
    expect(heading.textContent).toBe("Phosphate Buffer pH 6.8");
    expect(screen.getByText("Mobile Phase · Recipe: Phosphate Buffer pH 6.8")).toBeTruthy();
    expect(getMetaPairText(document.body, "Code")).toBe("In progress (no code yet)");
    expect(getMetaPairText(document.body, "Prepared By / At")).toBe("— Not yet prepared");
    expect(getMetaPairText(document.body, "Expires At")).toContain("—");

    const cancelBtn = screen.getByRole("button", { name: "Cancel Preparation" });
    const resumeBtn = screen.getByRole("button", { name: "Resume Preparation" });
    expect(cancelBtn.compareDocumentPosition(resumeBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Release" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Discard Solution" })).toBeNull();
  });
});
