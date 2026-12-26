import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RecordSearchTab } from "./RecordSearchTab";
import { MediaGptReportTab } from "./MediaGptReportTab";
import { ReportingService } from "./services/ReportingService";
import { MediaGptReportService } from "./services/MediaGptReportService";
import { formatUtcDateTime } from "../../utils/formatDate";
import * as fx from "./reportsTestFixtures";
import { showReport, signInSectionHead } from "./reportsTestRender";

vi.mock("./services/ReportingService", () => ({
  ReportingService: { searchResults: vi.fn(), getFilterOptions: vi.fn(), exportCsv: vi.fn(), getResultById: vi.fn() }
}));
vi.mock("./services/MediaGptReportService", () => ({
  MediaGptReportService: { search: vi.fn(), getSummary: vi.fn(), getFilterOptions: vi.fn(), getById: vi.fn() }
}));

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllEnvs(); });

const range = { fromDate: "2026-01-01", toDate: "2026-06-30" };

describe("record search and media reports", () => {
  it("searches with Enter in the search field, under section headings", async () => {
    const user = userEvent.setup();
    signInSectionHead();
    vi.mocked(ReportingService.getFilterOptions).mockResolvedValue({ testCodes: [], subjectNames: [], categories: [] } as never);
    vi.mocked(ReportingService.searchResults).mockResolvedValue(fx.searchResponse([fx.resultRecord]) as never);
    showReport(<RecordSearchTab {...range} />);
    await screen.findByRole("button", { name: "WT-2026-001" });
    expect(screen.getAllByRole("heading", { level: 2 }).length).toBeGreaterThanOrEqual(2);
    await user.type(screen.getByRole("textbox", { name: "Search" }), "loop{Enter}");
    expect(vi.mocked(ReportingService.searchResults).mock.lastCall?.[0]).toMatchObject({ search: "loop", page: 1 });
  });

  it("names the view button of each lot and shows the approval time with its zone", async () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    signInSectionHead();
    vi.mocked(MediaGptReportService.getFilterOptions).mockResolvedValue({ mediaTypes: [], evaluationTypes: [], evaluationOutcomes: [] } as never);
    vi.mocked(MediaGptReportService.search).mockResolvedValue(fx.searchResponse([fx.mediaLot]) as never);
    vi.mocked(MediaGptReportService.getSummary).mockResolvedValue({
      totalLots: 1, conformedLots: 1, nonConformedLots: 0, pendingLots: 0, overallPassRatePercent: 100, mediaTypes: []
    } as never);
    showReport(<MediaGptReportTab {...range} />);
    expect(await screen.findByRole("button", { name: /MED-001$/ })).toBeTruthy();
    expect(screen.getByText(formatUtcDateTime(fx.mediaLot.approvedAt))).toBeTruthy();
    expect(screen.getByRole("region", { name: /./ })).toBeTruthy();
  });
});
