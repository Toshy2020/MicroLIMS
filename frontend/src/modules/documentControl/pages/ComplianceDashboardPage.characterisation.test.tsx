import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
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

function staticTileOf(label: string): HTMLElement {
  const tile = screen.getByText(label).closest(".MuiPaper-root");
  if (!tile) throw new Error(`Tile not found for label: ${label}`);
  return tile as HTMLElement;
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

  it("renders the 4 KPI tiles in order with scoped values, captions, single icon in footer, link href, and warning progress bar below 90%", async () => {
    vi.mocked(trainingMatrixService.getComplianceKpis).mockResolvedValue(KPIS);
    renderPage();

    expect(await screen.findByText("OVERALL COMPLIANCE RATE")).toBeTruthy();

    const overallTile = staticTileOf("OVERALL COMPLIANCE RATE");
    const qualifiedTile = staticTileOf("QUALIFIED & COMPLETED");
    const overdueLink = screen.getByRole("link", { name: /OVERDUE EXCEPTIONS/ });
    const gapsTile = staticTileOf("SUPERSEDED GAPS");

    const ordered = [overallTile, qualifiedTile, overdueLink, gapsTile];
    for (let i = 1; i < ordered.length; i += 1) {
      expect(ordered[i - 1].compareDocumentPosition(ordered[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }

    expect(within(overallTile).getByText("85%")).toBeTruthy();
    expect(within(overallTile).getByText("85 / 100 required training assignments")).toBeTruthy();
    const progress = within(overallTile).getByRole("progressbar");
    expect(progress.getAttribute("aria-valuenow")).toBe("85");
    expect(progress.className).toContain("MuiLinearProgress-colorWarning");

    expect(within(qualifiedTile).getByText("85")).toBeTruthy();
    expect(within(qualifiedTile).getByText("Across 18 personnel & 12 effective documents")).toBeTruthy();

    expect(overdueLink.getAttribute("href")).toBe("/document-control/training-matrix");
    expect(within(overdueLink).getByText("4")).toBeTruthy();
    expect(within(overdueLink).getByText("Action required. Click to filter matrix")).toBeTruthy();
    expect(overdueLink.querySelectorAll("svg")).toHaveLength(1);

    expect(within(gapsTile).getByText("2")).toBeTruthy();
    expect(within(gapsTile).getByText("Qualified on prior revision only")).toBeTruthy();
    expect(gapsTile.querySelectorAll("svg")).toHaveLength(1);
  });

  it("renders success progress bar colour at 90% compliance", async () => {
    vi.mocked(trainingMatrixService.getComplianceKpis).mockResolvedValue({
      ...KPIS,
      completedAssignments: 90,
      overallComplianceRatePercentage: 90
    });
    renderPage();

    const overallTile = staticTileOf((await screen.findByText("OVERALL COMPLIANCE RATE")).textContent ?? "");
    const progress = within(overallTile).getByRole("progressbar");
    expect(progress.getAttribute("aria-valuenow")).toBe("90");
    expect(progress.className).toContain("MuiLinearProgress-colorSuccess");
  });

  it("navigates to the training matrix when Overdue Exceptions link is clicked", async () => {
    const user = userEvent.setup();
    vi.mocked(trainingMatrixService.getComplianceKpis).mockResolvedValue(KPIS);
    renderPage();

    const overdueLink = await screen.findByRole("link", { name: /OVERDUE EXCEPTIONS/ });
    await user.click(overdueLink);
    expect(screen.getByLabelText("Location").textContent).toBe("/document-control/training-matrix");
  });
});
