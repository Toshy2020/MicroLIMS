import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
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
  makeDoc({ id: 3, companyDocumentCode: "SOP-003", nextReviewDate: "2099-01-01T00:00:00Z", hasControlledPdf: true }),
  makeDoc({
    id: 4,
    companyDocumentCode: "SOP-004",
    currentEffectiveRevisionId: null,
    currentRevisionStatus: "Draft",
    hasControlledPdf: false
  }),
  makeDoc({
    id: 5,
    companyDocumentCode: "SOP-005",
    currentEffectiveRevisionId: null,
    currentRevisionStatus: "Draft",
    hasControlledPdf: false
  }),
  makeDoc({
    id: 6,
    companyDocumentCode: "SOP-006",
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

  it("renders all 6 KPI tiles as links with scoped values, captions, order, and valid HTML", async () => {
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

    const expected = [
      { label: "Total Documents", value: "120", caption: "In system catalog" },
      { label: "Effective Records", value: "3", caption: "Active & released" },
      { label: "Review Overdue", value: "1", caption: "Action Required" },
      { label: "Draft Revisions", value: "2", caption: "Pending publication" },
      { label: "File Pending", value: "3", caption: "No PDF attached" },
      { label: "Voided Masters", value: "1", caption: "Retired records" }
    ];

    const links = expected.map((e) => screen.getByRole("link", { name: new RegExp(e.label) }));
    for (let i = 1; i < links.length; i += 1) {
      expect(links[i - 1].compareDocumentPosition(links[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }

    expected.forEach((e, idx) => {
      const link = links[idx];
      expect(link.getAttribute("href")).toBe("/document-control/library");
      expect(within(link).getByText(e.value)).toBeTruthy();
      expect(within(link).getByText(e.caption)).toBeTruthy();
      expect(link.querySelectorAll("div, p")).toHaveLength(0);
    });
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

    const overdueLink = await screen.findByRole("link", { name: /Review Overdue/ });
    expect(within(overdueLink).getByText("All current")).toBeTruthy();
    await user.click(screen.getByRole("link", { name: /Total Documents/ }));
    expect(screen.getByLabelText("Location").textContent).toBe("/document-control/library");
  });
});
