import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import {
  emAnalyticsService,
  type EmFloraReport,
  type EmGradeDto,
  type EmTargetsDto,
  type EmTrendBucket
} from "../../services/emAnalyticsService";
import { identificationService, type IsolateDetails } from "../../services/identificationService";
import { masterDataOptions } from "../../services/masterDataOptions";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { FloraPage } from "./FloraPage";
import { TrendsPage } from "./TrendsPage";

const barChartProps: Array<{ data: unknown[] }> = [];

// Thin wrapper stub for recharts: jsdom has no layout engine for ResponsiveContainer SVG sizing.
// Asserts the exact aggregated data passed to BarChart (CLAUDE.md Rule 4.5).
vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="recharts-responsive">{children}</div>
  ),
  BarChart: ({ data, children }: { data: unknown[]; children: React.ReactNode }) => {
    barChartProps.push({ data });
    return (
      <div data-testid="recharts-bar-chart" data-points={data.length}>
        {children}
      </div>
    );
  },
  CartesianGrid: () => null,
  XAxis: () => null,
  YAxis: () => null,
  Tooltip: () => null,
  Legend: () => null,
  Bar: ({ dataKey }: { dataKey: string }) => <span data-testid={`bar-${dataKey}`} />
}));

vi.mock("../../services/emAnalyticsService", () => ({
  emAnalyticsService: {
    getTrends: vi.fn(),
    exportTrends: vi.fn(),
    getFlora: vi.fn(),
    exportFlora: vi.fn(),
    getTargets: vi.fn(),
    listGrades: vi.fn()
  }
}));

vi.mock("../../services/identificationService", () => ({
  identificationService: {
    getIsolate: vi.fn()
  }
}));

vi.mock("../../services/masterDataOptions", () => ({
  masterDataOptions: {
    getOrganisms: vi.fn()
  }
}));

function renderPage(ui: React.ReactNode) {
  localStorage.setItem("microlims_user_id", "12");
  localStorage.setItem("microlims_full_name", "Analyst One");
  localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.EM_ANALYTICS_VIEW]));
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={["/em-analytics"]}>
          <Routes>
            <Route path="*" element={ui} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

const trendBuckets: EmTrendBucket[] = [
  {
    groupKey: "101",
    group: "Filling Suite",
    periodStart: "2026-11-01",
    seasonId: 3,
    season: "Wet",
    sampleCount: 0,
    alertCount: 0,
    actionCount: 0,
    growthCount: 0,
    recoveryRatePercent: null
  },
  {
    groupKey: "102",
    group: "Airlock 2",
    periodStart: "2026-11-01",
    seasonId: 3,
    season: "Wet",
    sampleCount: 8,
    alertCount: 1,
    actionCount: 0,
    growthCount: 2,
    recoveryRatePercent: 25
  }
];

const targetsFixture: EmTargetsDto = {
  rooms: [{ id: 101, name: "Filling Suite", gradeId: 1, gradeName: "Grade A", sectionIds: [1] }],
  waterPoints: [],
  sections: [{ id: 1, name: "Microbiology", code: "MICRO" }]
};

const gradesFixture: EmGradeDto[] = [
  { id: 1, name: "Grade A", order: 1, isActive: true, version: 1 }
];

const floraFixture: EmFloraReport = {
  note: "Only identified plates appear.",
  groups: [
    {
      level: "Organism",
      name: "Bacillus subtilis",
      count: 3,
      links: [{ isolateId: 71, sampleId: 42 }]
    },
    {
      level: "Genus",
      name: "Micrococcus",
      count: 1,
      links: [{ isolateId: 72, sampleId: 43 }]
    }
  ]
};

const isolateDetailsFixture: IsolateDetails = {
  isolate: {
    id: 71,
    number: "ISO-2026-0071",
    testOrderId: 11,
    workflowStepResultId: 22,
    sampleLocationId: 33,
    parentIsolateId: null,
    medium: "TSA",
    plateRef: "P1",
    colonyDescription: "Cream circular",
    pickedByUserId: 12,
    pickedAtUtc: "2026-12-02T09:00:00Z",
    voidedAtUtc: null,
    voidedByUserId: null,
    voidReason: null,
    finalAttemptId: 801,
    finalIdentity: { choice: "Accept", organismOrGenus: "Bacillus subtilis" },
    finalIdentitySignatures: null,
    version: 1
  },
  attempts: [
    {
      id: 801,
      isolateId: 71,
      method: "Vitek2",
      reportedName: "Bacillus subtilis",
      organismId: 5,
      genusOnly: null,
      confidence: 99,
      confidenceText: "99%",
      status: "Accepted",
      analystChoice: "Accept",
      choiceReason: "High confidence match",
      confirmedByUserId: 14,
      confirmedAtUtc: "2026-12-03T10:00:00Z",
      recordedByUserId: 12,
      recordedAtUtc: "2026-12-02T11:00:00Z",
      rawSha256: null,
      ingestVersionId: null,
      entryReason: null,
      kit: null,
      vitek: { cardType: "BCL", bionumber: "1234", probability: 99 },
      simpleTests: [],
      appliedMinConfidence: 90,
      chosenByUserId: 12,
      chosenByName: "Analyst One",
      chosenGenus: null,
      signatures: null,
      version: 2
    }
  ],
  replacementContext: {
    signatureRequired: false,
    qaApprovalRequired: false,
    sampleVersion: 1,
    signatureMeaning: "Confirm"
  }
};

describe("TrendsPage & FloraPage", () => {
  beforeEach(() => {
    barChartProps.length = 0;
    vi.mocked(emAnalyticsService.getTrends).mockResolvedValue(trendBuckets);
    vi.mocked(emAnalyticsService.exportTrends).mockResolvedValue(undefined);
    vi.mocked(emAnalyticsService.getTargets).mockResolvedValue(targetsFixture);
    vi.mocked(emAnalyticsService.listGrades).mockResolvedValue(gradesFixture);
    vi.mocked(emAnalyticsService.getFlora).mockResolvedValue(floraFixture);
    vi.mocked(emAnalyticsService.exportFlora).mockResolvedValue(undefined);
    vi.mocked(identificationService.getIsolate).mockResolvedValue(isolateDetailsFixture);
    vi.mocked(masterDataOptions.getOrganisms).mockResolvedValue([
      { id: 5, scientificName: "Bacillus subtilis", isActive: true, gramReaction: "Positive" }
    ]);
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("TrendsPage renders No data when recoveryRatePercent is null, passes data to chart, updates filters, and exports CSV", async () => {
    const user = userEvent.setup();
    renderPage(<TrendsPage />);

    const table = await screen.findByRole("table", { name: "Environmental monitoring trends" });
    expect(within(table).getByText("No data")).toBeTruthy();
    expect(within(table).getByText("25.0%")).toBeTruthy();
    expect(within(table).queryByText("0%")).toBeNull();
    expect(within(table).queryByText("0.0%")).toBeNull();

    // Chart received the projected buckets
    expect(screen.getByTestId("recharts-bar-chart").getAttribute("data-points")).toBe("2");
    expect(barChartProps[barChartProps.length - 1].data).toEqual([
      { label: "Filling Suite (Wet 2026-11-01)", sampleCount: 0, alertCount: 0, actionCount: 0, growthCount: 0 },
      { label: "Airlock 2 (Wet 2026-11-01)", sampleCount: 8, alertCount: 1, actionCount: 0, growthCount: 2 }
    ]);

    // Change Group by and Period filters
    await user.click(screen.getByRole("combobox", { name: "Group by" }));
    await user.click(await screen.findByRole("option", { name: "Grade" }));
    await user.click(screen.getByRole("combobox", { name: "Period" }));
    await user.click(await screen.findByRole("option", { name: "Season" }));

    await waitFor(() => {
      expect(emAnalyticsService.getTrends).toHaveBeenLastCalledWith(
        expect.objectContaining({ groupBy: "Grade", period: "Season" }),
        expect.any(AbortSignal)
      );
    });

    await user.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(emAnalyticsService.exportTrends).toHaveBeenCalledWith(
      expect.objectContaining({ groupBy: "Grade", period: "Season" })
    );
  });

  it("FloraPage displays identified-plates-only note, organism/genus counts, links, filters, and exports CSV", async () => {
    const user = userEvent.setup();
    renderPage(<FloraPage />);

    expect(await screen.findByText("Only identified plates appear.")).toBeTruthy();
    const table = screen.getByRole("table", { name: "Environmental monitoring flora" });
    expect(within(table).getByText("Bacillus subtilis")).toBeTruthy();
    expect(within(table).getByText("Micrococcus")).toBeTruthy();
    expect(within(table).getByRole("button", { name: "Isolate #71" })).toBeTruthy();
    expect(within(table).getByRole("link", { name: "Sample #42" }).getAttribute("href")).toBe("/samples/42/report");

    await user.click(screen.getByRole("combobox", { name: "Room" }));
    await user.click(await screen.findByRole("option", { name: "Filling Suite" }));
    await waitFor(() => {
      expect(emAnalyticsService.getFlora).toHaveBeenLastCalledWith(
        expect.objectContaining({ roomId: 101, gradeId: null }),
        expect.any(AbortSignal)
      );
    });

    await user.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(emAnalyticsService.exportFlora).toHaveBeenCalledWith(
      expect.objectContaining({ roomId: 101, gradeId: null })
    );
  });

  it("TrendsPage shows load error with retry recovery and passes selected testType filter", async () => {
    const user = userEvent.setup();
    vi.mocked(emAnalyticsService.getTrends).mockRejectedValueOnce(new Error("Trend fail"));
    renderPage(<TrendsPage />);

    expect(await screen.findByText("Could not load trend data.")).toBeTruthy();
    vi.mocked(emAnalyticsService.getTrends).mockResolvedValue(trendBuckets);
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("table", { name: "Environmental monitoring trends" })).toBeTruthy();

    await user.click(screen.getByRole("combobox", { name: "Test type" }));
    await user.click(await screen.findByRole("option", { name: "Active air sample" }));
    await waitFor(() => {
      expect(emAnalyticsService.getTrends).toHaveBeenLastCalledWith(
        expect.objectContaining({ testType: "ActiveAirSample" }),
        expect.any(AbortSignal)
      );
    });
  });

  it("FloraPage shows load error with retry recovery, passes gradeId filter, and opens IsolateDetail", async () => {
    const user = userEvent.setup();
    vi.mocked(emAnalyticsService.getFlora).mockRejectedValueOnce(new Error("Flora fail"));
    renderPage(<FloraPage />);

    expect(await screen.findByText("Could not load flora data.")).toBeTruthy();
    vi.mocked(emAnalyticsService.getFlora).mockResolvedValue(floraFixture);
    await user.click(screen.getByRole("button", { name: "Retry" }));

    const table = await screen.findByRole("table", { name: "Environmental monitoring flora" });
    await user.click(screen.getByRole("combobox", { name: "Grade" }));
    await user.click(await screen.findByRole("option", { name: "Grade A" }));
    await waitFor(() => {
      expect(emAnalyticsService.getFlora).toHaveBeenLastCalledWith(
        expect.objectContaining({ gradeId: 1 }),
        expect.any(AbortSignal)
      );
    });

    await user.click(within(table).getByRole("button", { name: "Isolate #71" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("ISO-2026-0071")).toBeTruthy();
    expect(within(dialog).getByText("High confidence match")).toBeTruthy();
    expect(identificationService.getIsolate).toHaveBeenCalledWith(71, 1, 25, expect.any(AbortSignal));
  });
});
