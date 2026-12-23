import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { ThemeProvider } from "@mui/material/styles";
import { getTheme } from "../../../theme";
import { AxiosError } from "axios";
import { AuthProvider } from "../../../contexts/AuthContext";
import { documentControlService } from "../services/documentControlService";
import type { DocumentAuditItemDto, DocumentMasterSummaryDto } from "../types/documentControlTypes";
import { DocumentControlDashboardPage } from "./DocumentControlDashboardPage";

function seedAuth(role: string, permissions: string[] = []) {
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  localStorage.setItem("microlims_token", `${b64({ alg: "none" })}.${b64({ role, permission: permissions })}.x`);
  localStorage.setItem("microlims_username", "test.user");
  localStorage.setItem("microlims_user_id", "21");
  localStorage.setItem("microlims_role", role);
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
}

const SAMPLE_AUDIT: DocumentAuditItemDto = {
  id: 101,
  eventUid: "evt-101",
  timestamp: "2026-06-01T10:00:00Z",
  actorType: "User",
  userId: 1,
  userName: "QA Lead",
  systemProcessName: null,
  action: "DocumentRegistered",
  actionCode: "DOC_REGISTERED",
  actionCategory: "Document",
  recordType: "DocumentMaster",
  entityId: "1",
  reason: "Initial registration",
  sourceContext: null,
  correlationId: null,
  documentMasterId: 1,
  documentRevisionId: null,
  changes: []
};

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
    vi.resetAllMocks();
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

  it("shows only the error with Retry after a failed load (no tiles, no All current, no empty-list text)", async () => {
    const user = userEvent.setup();
    vi.mocked(documentControlService.getLibrary)
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({
        items: [makeDoc({ id: 1, nextReviewDate: "2099-01-01T00:00:00Z" })],
        totalCount: 1,
        page: 1,
        pageSize: 100,
        totalPages: 1
      });
    vi.mocked(documentControlService.searchAudit)
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({
        items: [],
        totalCount: 0,
        page: 1,
        pageSize: 5,
        totalPages: 0
      });

    renderPage();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Failed to load dashboard metrics.");
    expect(screen.queryByText("Total Documents")).toBeNull();
    expect(screen.queryByText("Review Overdue")).toBeNull();
    expect(screen.queryByText("All current")).toBeNull();
    expect(screen.queryByText("No documents registered yet.")).toBeNull();
    expect(screen.queryByText("No recent audit activity.")).toBeNull();

    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("link", { name: /Total Documents/ })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("hides empty-list text while loading", () => {
    vi.mocked(documentControlService.getLibrary).mockReturnValue(new Promise(() => {}));
    vi.mocked(documentControlService.searchAudit).mockReturnValue(new Promise(() => {}));

    const { container } = renderPage();

    expect(container.querySelectorAll(".MuiSkeleton-root")).toHaveLength(6);
    expect(screen.queryByText("No documents registered yet.")).toBeNull();
    expect(screen.queryByText("All current")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not call searchAudit for an Analyst and shows the restricted notice instead of empty text", async () => {
    seedAuth("Analyst", []);
    vi.mocked(documentControlService.getLibrary).mockResolvedValue({
      items: [makeDoc({ id: 1, nextReviewDate: "2099-01-01T00:00:00Z" })],
      totalCount: 1,
      page: 1,
      pageSize: 100,
      totalPages: 1
    });

    renderPage();

    expect(await screen.findByRole("link", { name: /Total Documents/ })).toBeTruthy();
    expect(documentControlService.searchAudit).not.toHaveBeenCalled();
    expect(
      screen.getByText("Recent audit activity is shown to reviewers, section heads and users with audit access.")
    ).toBeTruthy();
    expect(screen.queryByText("No recent audit events.")).toBeNull();
  });

  it("keeps the audit panel working when the library request fails", async () => {
    seedAuth("SectionHead", []);
    vi.mocked(documentControlService.getLibrary).mockRejectedValueOnce(new Error("library down"));
    vi.mocked(documentControlService.searchAudit).mockResolvedValueOnce({
      items: [SAMPLE_AUDIT],
      totalCount: 1,
      page: 1,
      pageSize: 5,
      totalPages: 1
    });

    renderPage();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Failed to load dashboard metrics.");
    expect(screen.queryByText("Total Documents")).toBeNull();
    expect(screen.queryByText("All current")).toBeNull();
    expect(screen.queryByText("Recently Registered Documents")).toBeNull();
    expect(await screen.findByText("DOC_REGISTERED")).toBeTruthy();
  });

  it("keeps tiles and documents when the audit request fails, with retry scoped to the audit panel", async () => {
    const user = userEvent.setup();
    seedAuth("SectionHead", []);
    vi.mocked(documentControlService.getLibrary).mockResolvedValue({
      items: [makeDoc({ id: 1, nextReviewDate: "2099-01-01T00:00:00Z" })],
      totalCount: 1,
      page: 1,
      pageSize: 100,
      totalPages: 1
    });
    vi.mocked(documentControlService.searchAudit)
      .mockRejectedValueOnce(new Error("audit down"))
      .mockResolvedValueOnce({
        items: [SAMPLE_AUDIT],
        totalCount: 1,
        page: 1,
        pageSize: 5,
        totalPages: 1
      });

    renderPage();

    expect(await screen.findByRole("link", { name: /Total Documents/ })).toBeTruthy();
    expect(screen.getByText("SOP-001")).toBeTruthy();
    const auditAlert = await screen.findByRole("alert");
    expect(within(auditAlert).getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(screen.queryByText("No recent audit events.")).toBeNull();

    await user.click(within(auditAlert).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("DOC_REGISTERED")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows fallback LoadErrorAlert when the server responds with an empty message string", async () => {
    seedAuth("Analyst", []);
    const emptyMsgErr = new AxiosError(
      "",
      "ERR_BAD_RESPONSE",
      undefined,
      undefined,
      { status: 500, statusText: "Error", headers: {}, config: {} as never, data: { message: "" } }
    );
    vi.mocked(documentControlService.getLibrary).mockRejectedValueOnce(emptyMsgErr);

    renderPage();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Failed to load dashboard metrics.");
    expect(screen.queryByText("Total Documents")).toBeNull();
    expect(screen.queryByText("All current")).toBeNull();
  });

  it("treats a library 200 response with null/missing items as a failed load", async () => {
    seedAuth("Analyst", []);
    vi.mocked(documentControlService.getLibrary).mockResolvedValueOnce({
      items: undefined as never,
      totalCount: 0,
      page: 1,
      pageSize: 100,
      totalPages: 0
    });

    renderPage();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Failed to load dashboard metrics.");
    expect(screen.queryByText("Total Documents")).toBeNull();
  });

  it("shows independent errors with retry when both library and audit fail", async () => {
    seedAuth("SectionHead", []);
    vi.mocked(documentControlService.getLibrary).mockRejectedValueOnce(new Error("library down"));
    vi.mocked(documentControlService.searchAudit).mockRejectedValueOnce(new Error("audit down"));

    renderPage();

    const alerts = await screen.findAllByRole("alert");
    expect(alerts).toHaveLength(2);
    expect(alerts.map((a) => a.textContent)).toEqual([
      expect.stringContaining("Failed to load dashboard metrics."),
      expect.stringContaining("Failed to load recent audit activity.")
    ]);
    expect(screen.queryByText("Total Documents")).toBeNull();
    expect(screen.queryByText("All current")).toBeNull();
    expect(screen.queryByText("No documents registered yet.")).toBeNull();
    expect(screen.queryByText("No recent audit events.")).toBeNull();
  });

  it("moves focus to the page h1 after retrying a failed library load", async () => {
    const user = userEvent.setup();
    seedAuth("Analyst", []);
    vi.mocked(documentControlService.getLibrary)
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({
        items: [makeDoc({ id: 1, nextReviewDate: "2099-01-01T00:00:00Z" })],
        totalCount: 1,
        page: 1,
        pageSize: 100,
        totalPages: 1
      });

    renderPage();

    const alert = await screen.findByRole("alert");
    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("link", { name: /Total Documents/ })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Document Control Dashboard" }));
  });
});
