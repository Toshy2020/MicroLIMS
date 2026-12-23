import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { ThemeProvider } from "@mui/material/styles";
import { getTheme } from "../../../theme";
import { AuthProvider } from "../../../contexts/AuthContext";
import { documentControlService } from "../services/documentControlService";
import type { DocumentMasterSummaryDto } from "../types/documentControlTypes";
import { DocumentControlDashboardPage } from "./DocumentControlDashboardPage";

vi.mock("../services/documentControlService", () => ({
  documentControlService: {
    getLibrary: vi.fn(),
    searchAudit: vi.fn()
  }
}));

function LocationProbe() {
  const location = useLocation();
  return <output aria-label="Location">{location.pathname}</output>;
}

function makeDoc(over: Partial<DocumentMasterSummaryDto>): DocumentMasterSummaryDto {
  return {
    id: 1,
    microLimsDocumentId: "DOC-001",
    companyDocumentCode: "SOP-001",
    title: "Test SOP",
    documentTypeId: 1,
    documentTypeName: "SOP",
    documentTypeCode: "SOP",
    departmentId: 1,
    departmentName: "QC",
    sectionId: 1,
    sectionName: "Micro",
    sectionIds: [1],
    sectionNames: ["Micro"],
    documentOwnerUserId: 1,
    documentOwnerUserName: "Owner",
    confidentiality: "Internal",
    category: null,
    recordOrigin: "Native",
    recordStatus: "Active",
    currentEffectiveRevisionId: 10,
    currentRevisionNumber: "01",
    currentRevisionStatus: "Effective",
    effectiveDate: "2026-01-01T00:00:00Z",
    nextReviewDate: "2099-01-01T00:00:00Z",
    hasControlledPdf: true,
    hasSourceFile: false,
    createdAt: "2026-01-01T00:00:00Z",
    ...over
  };
}

const DOCS: DocumentMasterSummaryDto[] = [
  makeDoc({ id: 1, companyDocumentCode: "SOP-001", nextReviewDate: "2020-01-01T00:00:00Z", hasControlledPdf: true }),
  makeDoc({ id: 2, companyDocumentCode: "SOP-002", nextReviewDate: "2099-01-01T00:00:00Z", hasControlledPdf: false }),
  makeDoc({
    id: 3,
    companyDocumentCode: "SOP-003",
    currentEffectiveRevisionId: null,
    currentRevisionStatus: "Draft",
    hasControlledPdf: false
  }),
  makeDoc({
    id: 4,
    companyDocumentCode: "SOP-004",
    recordStatus: "Void",
    currentEffectiveRevisionId: null,
    currentRevisionStatus: "Effective",
    hasControlledPdf: false
  })
];

function renderPage() {
  return render(
    <ThemeProvider theme={getTheme("light")}>
      <AuthProvider>
        <MemoryRouter initialEntries={["/document-control"]}>
          <DocumentControlDashboardPage />
          <LocationProbe />
        </MemoryRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}

describe("DocumentControlDashboardPage tiles characterization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("renders the 6 KPI tiles in order with exact labels, counts, and captions", async () => {
    vi.mocked(documentControlService.getLibrary).mockResolvedValue({
      items: DOCS,
      totalCount: 120,
      page: 1,
      pageSize: 100,
      totalPages: 2
    });
    vi.mocked(documentControlService.searchAudit).mockResolvedValue({
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 5,
      totalPages: 0
    });
    renderPage();

    expect(await screen.findByText("120")).toBeTruthy();

    const labels = [
      "Total Documents",
      "Effective Records",
      "Review Overdue",
      "Draft Revisions",
      "File Pending",
      "Voided Masters"
    ];
    const elements = labels.map((label) => screen.getByText(label));
    for (let i = 1; i < elements.length; i += 1) {
      expect(elements[i - 1].compareDocumentPosition(elements[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }

    expect(screen.getByText("In system catalog")).toBeTruthy();
    expect(screen.getByText("Active & released")).toBeTruthy();
    expect(screen.getByText("Action Required")).toBeTruthy();
    expect(screen.getByText("Pending publication")).toBeTruthy();
    expect(screen.getByText("No PDF attached")).toBeTruthy();
    expect(screen.getByText("Retired records")).toBeTruthy();

    expect(screen.getByText("120")).toBeTruthy();
    // Effective = 2, File Pending = 2
    expect(screen.getAllByText("2")).toHaveLength(2);
    // Overdue = 1, Draft = 1, Void = 1
    expect(screen.getAllByText("1")).toHaveLength(3);
  });

  it("shows All current caption when overdue count is 0 and navigates to library on tile click", async () => {
    const user = userEvent.setup();
    vi.mocked(documentControlService.getLibrary).mockResolvedValue({
      items: [makeDoc({ id: 1, nextReviewDate: "2099-01-01T00:00:00Z" })],
      totalCount: 1,
      page: 1,
      pageSize: 100,
      totalPages: 1
    });
    vi.mocked(documentControlService.searchAudit).mockResolvedValue({
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 5,
      totalPages: 0
    });
    renderPage();

    expect(await screen.findByText("All current")).toBeTruthy();
    await user.click(screen.getByText("Total Documents"));
    expect(screen.getByLabelText("Location").textContent).toBe("/document-control/library");
  });
});
