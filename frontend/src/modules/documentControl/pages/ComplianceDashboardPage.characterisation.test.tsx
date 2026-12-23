import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { ThemeProvider } from "@mui/material/styles";
import { getTheme } from "../../../theme";
import { trainingMatrixService } from "../services/trainingMatrixService";
import type { ComplianceKpiSummaryDto } from "../types/trainingMatrixTypes";
import { ComplianceDashboardPage } from "./ComplianceDashboardPage";

vi.mock("../services/trainingMatrixService", () => ({
  trainingMatrixService: {
    getComplianceKpis: vi.fn()
  }
}));

function LocationProbe() {
  const location = useLocation();
  return <output aria-label="Location">{location.pathname}</output>;
}

const KPIS: ComplianceKpiSummaryDto = {
  totalTrackedUsers: 18,
  totalEffectiveDocuments: 12,
  totalRequiredAssignments: 100,
  completedAssignments: 85,
  pendingAssignments: 9,
  overdueAssignments: 4,
  supersededGapCount: 2,
  overallComplianceRatePercentage: 85,
  departmentCompliance: [],
  topOverdueDocuments: []
};

function renderPage() {
  return render(
    <ThemeProvider theme={getTheme("light")}>
      <MemoryRouter initialEntries={["/document-control/compliance"]}>
        <ComplianceDashboardPage />
        <LocationProbe />
      </MemoryRouter>
    </ThemeProvider>
  );
}

describe("ComplianceDashboardPage tiles characterization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(cleanup);

  it("shows loading indicator while KPIs are being fetched", () => {
    vi.mocked(trainingMatrixService.getComplianceKpis).mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByRole("progressbar")).toBeTruthy();
  });

  it("renders the 4 KPI tiles in order with exact labels, values, captions, and progress bar", async () => {
    vi.mocked(trainingMatrixService.getComplianceKpis).mockResolvedValue(KPIS);
    renderPage();

    expect(await screen.findByText("OVERALL COMPLIANCE RATE")).toBeTruthy();

    const labels = [
      "OVERALL COMPLIANCE RATE",
      "QUALIFIED & COMPLETED",
      "OVERDUE EXCEPTIONS",
      "SUPERSEDED GAPS"
    ];
    const elements = labels.map((label) => screen.getByText(label));
    for (let i = 1; i < elements.length; i += 1) {
      expect(elements[i - 1].compareDocumentPosition(elements[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }

    expect(screen.getByText("85%")).toBeTruthy();
    expect(screen.getByText("85 / 100 required training assignments")).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("85");
    expect(screen.getByText("85")).toBeTruthy();
    expect(screen.getByText("Across 18 personnel & 12 effective documents")).toBeTruthy();
    expect(screen.getByText("4")).toBeTruthy();
    expect(screen.getByText("Action required. Click to filter matrix")).toBeTruthy();
    expect(screen.getByText("2")).toBeTruthy();
    expect(screen.getByText("Qualified on prior revision only")).toBeTruthy();
  });

  it("navigates to the training matrix when Overdue Exceptions tile is clicked", async () => {
    const user = userEvent.setup();
    vi.mocked(trainingMatrixService.getComplianceKpis).mockResolvedValue(KPIS);
    renderPage();

    const overdue = await screen.findByText("OVERDUE EXCEPTIONS");
    await user.click(overdue);
    expect(screen.getByLabelText("Location").textContent).toBe("/document-control/training-matrix");
  });
});
