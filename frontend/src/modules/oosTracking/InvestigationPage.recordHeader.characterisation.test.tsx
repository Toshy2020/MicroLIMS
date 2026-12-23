import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { AuthProvider } from "../../contexts/AuthContext";
import { getBadgeTexts, getMetaPairText } from "../../components/lab/recordHeaderTestUtils";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";
import { InvestigationPage } from "./InvestigationPage";
import {
  oosInvestigationService,
  type OosInvestigationDetailDto
} from "../../services/oosInvestigationService";
import { UserService } from "../users/services/UserService";
import { OosTrackingService } from "./services/OosTrackingService";

vi.mock("./services/OosTrackingService", () => ({
  OosTrackingService: {
    getDocuments: vi.fn(),
    uploadDocument: vi.fn(),
    downloadDocument: vi.fn(),
    supersedeDocument: vi.fn(),
    voidDocument: vi.fn()
  }
}));

vi.mock("../../services/oosInvestigationService", () => ({
  oosInvestigationService: {
    getById: vi.fn(),
    getFacts: vi.fn(),
    listCategories: vi.fn(),
    downloadPdf: vi.fn(),
    addAnalystStatement: vi.fn()
  }
}));

vi.mock("../users/services/UserService", () => ({
  UserService: {
    getEligibleAnalysts: vi.fn()
  }
}));

const baseDetail: OosInvestigationDetailDto = {
  id: 42,
  number: "OOS1126042",
  kind: "Oos",
  status: "Concluded",
  sampleId: 7,
  sampleReferenceNumber: "S-2026-0007",
  sampleCategory: "FinishedProduct",
  sampleDisplayName: "Paracetamol 500mg",
  batchNumber: "B-42",
  sectionId: 1,
  sectionName: "Microbiology",
  openedAtUtc: "2026-11-20T09:00:00Z",
  openedByUserId: 2,
  openedByName: "Rita Reviewer",
  phaseOneDueDate: "2026-11-24",
  dueDate: "2026-12-01",
  isOverdue: true,
  phaseOneAssessment: null,
  phaseOneCauseCategoryId: null,
  phaseOneCauseCategoryName: null,
  phaseOneCauseDescription: null,
  phaseOneSignedAtUtc: null,
  phaseOneSignedByUserId: null,
  phaseOneSignedByName: null,
  conclusion: "Confirmed",
  rootCauseCategoryId: null,
  rootCauseCategoryName: null,
  rootCauseDescription: null,
  conclusionSummary: "Root cause verified",
  concludedAtUtc: null,
  concludedByUserId: null,
  concludedByName: null,
  version: 3,
  checklistItems: [],
  results: [],
  entries: [],
  retestPlans: [],
  reopenings: [],
  deviationRequests: [],
  timeline: []
};

function renderPage(permissions: string[]) {
  localStorage.setItem("microlims_username", "viewer");
  localStorage.setItem("microlims_role", "Reviewer");
  localStorage.setItem("microlims_full_name", "Vera Viewer");
  localStorage.setItem("microlims_user_id", "9");
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));

  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={["/oos-tracking/42"]}>
          <Routes>
            <Route path="/oos-tracking/:id" element={<InvestigationPage />} />
            <Route path="/oos-tracking" element={<p>OOS register</p>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

describe("InvestigationPage record header characterisation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(oosInvestigationService.getById).mockResolvedValue(baseDetail);
    vi.mocked(oosInvestigationService.getFacts).mockResolvedValue({ version: 3, orders: [] });
    vi.mocked(oosInvestigationService.listCategories).mockResolvedValue({
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 100
    });
    vi.mocked(oosInvestigationService.downloadPdf).mockResolvedValue(new Blob(["%PDF"]));
    vi.mocked(UserService.getEligibleAnalysts).mockResolvedValue([]);
    vi.mocked(OosTrackingService.getDocuments).mockResolvedValue([]);
    URL.createObjectURL = vi.fn(() => "blob:oos");
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("renders h1 identifier, subtitle, ordered badges, all metadata pairs with timezone, and actions", async () => {
    const user = userEvent.setup();
    renderPage(["Oos.View"]);

    const heading = await screen.findByRole("heading", { level: 1, name: "OOS1126042" });
    expect(heading.textContent).toBe("OOS1126042");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText("Paracetamol 500mg (Microbiology)")).toBeTruthy();

    const badges = getBadgeTexts(document.body);
    expect(badges.slice(0, 4)).toEqual(["OOS", "Concluded", "OOS Confirmed", "Overdue"]);

    expect(getMetaPairText(document.body, "Sample")).toBe("S-2026-0007");
    expect(getMetaPairText(document.body, "Batch")).toBe("B-42");
    expect(getMetaPairText(document.body, "Section")).toBe("Microbiology");
    expect(getMetaPairText(document.body, "Opened By")).toBe(
      `Rita Reviewer · ${formatDateTimeWithTimeZone(baseDetail.openedAtUtc)}`
    );
    expect(getMetaPairText(document.body, "Phase I Due")).toBe("2026-11-24");
    expect(getMetaPairText(document.body, "Due Date")).toBe("2026-12-01");

    const backLink = screen.getByRole("link", { name: "Back to OOS Register" });
    expect(backLink.getAttribute("href")).toBe("/oos-tracking");
    const exportBtn = screen.getByRole("button", { name: "Export PDF" });
    expect(backLink.compareDocumentPosition(exportBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(screen.getByText(/Read-only view/)).toBeTruthy();
    expect(screen.getByRole("region", { name: "Signed Timeline" })).toBeTruthy();

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await user.click(exportBtn);
    await waitFor(() => expect(oosInvestigationService.downloadPdf).toHaveBeenCalledWith(42));
    clickSpy.mockRestore();
  });

  it("omits optional batch, phaseOneDue, dueDate, conclusion and overdue when absent", async () => {
    vi.mocked(oosInvestigationService.getById).mockResolvedValue({
      ...baseDetail,
      status: "PhaseOne",
      batchNumber: null,
      phaseOneDueDate: null,
      dueDate: null,
      conclusion: null,
      isOverdue: false
    });
    renderPage(["Oos.View", "Oos.Contribute"]);

    await screen.findByRole("heading", { level: 1, name: "OOS1126042" });
    expect(getBadgeTexts(document.body).slice(0, 2)).toEqual(["OOS", "Phase I"]);
    expect(screen.queryByText("Batch")).toBeNull();
    expect(screen.queryByText("Phase I Due")).toBeNull();
    expect(screen.queryByText("Due Date")).toBeNull();
    expect(screen.queryByText(/Read-only view/)).toBeNull();
  });
});
