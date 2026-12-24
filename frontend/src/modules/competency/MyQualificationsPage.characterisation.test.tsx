import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material/styles";
import { lightTheme } from "../../theme";
import { AuthProvider } from "../../contexts/AuthContext";
import { MyQualificationsPage } from "./MyQualificationsPage";
import { competencyService, type CompetencyMatrixDto } from "../../services/competencyService";
import { trainingAssignmentService } from "../documentControl/services/trainingAssignmentService";
import type { DocumentTrainingAssignmentDto } from "../documentControl/types/trainingAssignmentTypes";

vi.mock("../../services/competencyService", () => ({
  competencyService: { getMyMatrix: vi.fn() }
}));
vi.mock("../documentControl/services/trainingAssignmentService", () => ({
  trainingAssignmentService: { getMyAssignments: vi.fn() }
}));

const matrixFixture: CompetencyMatrixDto = {
  sectionId: 1,
  page: 1,
  pageSize: 50,
  totalCount: 2,
  tests: [
    {
      testDefinitionId: 10,
      code: "TAMC",
      displayName: "Total Aerobic Microbial Count",
      sop: { documentCode: "SOP-QC-014", revisionNumber: "3" }
    },
    {
      testDefinitionId: 11,
      code: "TYMC",
      displayName: "Total Yeast and Mould Count",
      sop: null
    }
  ],
  analysts: [
    {
      userId: 101,
      analystName: "Mona Ali",
      cells: [
        { userId: 101, testDefinitionId: 10, status: "ExpiringSoon", expiresOn: "2026-12-15", qualificationId: 101, version: 1 }
      ]
    }
  ]
};

const assignmentsFixture: DocumentTrainingAssignmentDto[] = [
  {
    id: 77,
    documentMasterId: 5,
    microLimsDocumentId: "DOC-005",
    companyDocumentCode: "SOP-QC-014",
    documentTitle: "Microbial Enumeration Procedure",
    documentRevisionId: 9,
    revisionNumber: "3",
    assignedUserId: 101,
    assignedUserName: "Mona Ali",
    assignmentType: "Reading",
    status: "Assigned",
    assignedDateUtc: "2026-11-01T08:00:00Z",
    dueDateUtc: "2026-12-01T08:00:00Z",
    createdByUserId: 1,
    createdByUserName: "Hana Head",
    createdAtUtc: "2026-11-01T08:00:00Z",
    isOverdue: false,
    daysRemainingOrOverdue: 10
  },
  {
    id: 78,
    documentMasterId: 6,
    microLimsDocumentId: "DOC-006",
    companyDocumentCode: "SOP-QC-022",
    documentTitle: "Media Preparation SOP",
    documentRevisionId: 12,
    revisionNumber: "1",
    assignedUserId: 101,
    assignedUserName: "Mona Ali",
    assignmentType: "Reading",
    status: "Overdue",
    assignedDateUtc: "2026-10-01T08:00:00Z",
    dueDateUtc: "",
    createdByUserId: 1,
    createdByUserName: "Hana Head",
    createdAtUtc: "2026-10-01T08:00:00Z",
    isOverdue: true,
    daysRemainingOrOverdue: -5
  }
];

function renderPage() {
  return render(
    <ThemeProvider theme={lightTheme}>
      <AuthProvider>
        <MemoryRouter>
          <MyQualificationsPage />
        </MemoryRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}

describe("MyQualificationsPage characterization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("renders qualifications and SOPs tables with row headers and exact missing values", async () => {
    vi.mocked(competencyService.getMyMatrix).mockResolvedValue(matrixFixture);
    vi.mocked(trainingAssignmentService.getMyAssignments).mockResolvedValue(assignmentsFixture);
    renderPage();

    const qualTable = await screen.findByRole("table", { name: "Test Qualifications" });
    expect(within(qualTable).getAllByRole("columnheader").map((h) => h.textContent?.trim())).toEqual([
      "Test",
      "Status",
      "Expiry Date",
      "Item SOP"
    ]);

    const qualRows = within(qualTable).getAllByRole("row").slice(1);
    expect(qualRows).toHaveLength(2);

    const q1Header = within(qualRows[0]).getByRole("rowheader");
    expect(q1Header.textContent).toContain("TAMC");
    expect(q1Header.textContent).toContain("Total Aerobic Microbial Count");
    const q1Cells = within(qualRows[0]).getAllByRole("cell");
    expect(q1Cells[0].textContent).toBe("Expiring Soon");
    expect(q1Cells[1].textContent).toBe("15 Dec 2026");
    expect(q1Cells[2].textContent).toBe("SOP SOP-QC-014 rev 3");

    const q2Header = within(qualRows[1]).getByRole("rowheader");
    expect(q2Header.textContent).toContain("TYMC");
    expect(q2Header.textContent).toContain("Total Yeast and Mould Count");
    const q2Cells = within(qualRows[1]).getAllByRole("cell");
    expect(q2Cells[0].textContent).toBe("Not Qualified");
    expect(q2Cells[1].textContent).toBe("No expiry");
    expect(q2Cells[2].textContent).toBe("—");

    const sopTable = screen.getByRole("table", { name: "SOPs to Read" });
    expect(within(sopTable).getAllByRole("columnheader").map((h) => h.textContent?.trim())).toEqual([
      "SOP",
      "Status",
      "Due date"
    ]);
    const sopRows = within(sopTable).getAllByRole("row").slice(1);
    expect(sopRows).toHaveLength(2);

    const s1Header = within(sopRows[0]).getByRole("rowheader");
    expect(s1Header.textContent).toContain("SOP-QC-014 — Microbial Enumeration Procedure");
    expect(s1Header.textContent).toContain("SOP SOP-QC-014 rev 3");
    const s1Cells = within(sopRows[0]).getAllByRole("cell");
    expect(s1Cells[0].textContent).toBe("Assigned");
    expect(s1Cells[1].textContent).toBe("Due 01 Dec 2026");

    const s2Header = within(sopRows[1]).getByRole("rowheader");
    expect(s2Header.textContent).toContain("SOP-QC-022 — Media Preparation SOP");
    const s2Cells = within(sopRows[1]).getAllByRole("cell");
    expect(s2Cells[0].textContent).toBe("Overdue");
    expect(s2Cells[1].textContent).toBe("—");

    expect(screen.getByRole("link", { name: "Open My Reading List" }).getAttribute("href")).toBe(
      "/document-control/my-reading-list"
    );
  });

  it("shows empty states when no tests and no pending SOPs exist", async () => {
    vi.mocked(competencyService.getMyMatrix).mockResolvedValue({
      sectionId: 1,
      page: 1,
      pageSize: 50,
      totalCount: 0,
      tests: [],
      analysts: [{ userId: 101, analystName: "Mona Ali", cells: [] }]
    });
    vi.mocked(trainingAssignmentService.getMyAssignments).mockResolvedValue([]);
    renderPage();

    expect(await screen.findByText("No qualifications on record")).toBeTruthy();
    expect(screen.getByText("No pending SOPs to read")).toBeTruthy();
  });

  it("shows partial outage banner when one source fails and keeps the other table", async () => {
    vi.mocked(competencyService.getMyMatrix).mockRejectedValue(new Error("fail"));
    vi.mocked(trainingAssignmentService.getMyAssignments).mockResolvedValue(assignmentsFixture);
    renderPage();

    expect(await screen.findByText(/Some data could not be loaded/)).toBeTruthy();
    expect(screen.getByRole("table", { name: "SOPs to Read" })).toBeTruthy();
  });
});
