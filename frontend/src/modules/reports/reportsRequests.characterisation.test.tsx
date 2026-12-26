import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { ReactElement } from "react";
import { apiClient } from "../../services/apiClient";
import { getSignatureMeanings, type SignatureMeaningCatalogue } from "../../services/signatureMeaningService";
import { AuthProvider } from "../../contexts/AuthContext";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { PERMISSIONS } from "../../routes/routes";
import { OverviewTab } from "./components/OverviewTab";
import { RecordSearchTab } from "./RecordSearchTab";
import { MediaGptReportTab } from "./MediaGptReportTab";
import { ReferenceStrainReportTab } from "./ReferenceStrainReportTab";
import { CompareDialog } from "./components/CompareDialog";
import { ControlChartTab } from "./components/controlChart/ControlChartTab";
import { ControlChartService } from "./services/ControlChartService";
import { ReportingService } from "./services/ReportingService";
import { MediaGptReportService } from "./services/MediaGptReportService";
import { ReferenceStrainReportService } from "./services/ReferenceStrainReportService";
import { DEFAULT_SETTINGS } from "./types/controlChartTypes";
import * as fx from "./reportsTestFixtures";

// What every Reports screen asks the server for. Written before W5-3.3a and unchanged by it.

vi.mock("../../services/apiClient", () => ({ apiClient: { get: vi.fn(), post: vi.fn() } }));
vi.mock("../../services/signatureMeaningService", () => ({ getSignatureMeanings: vi.fn() }));
vi.mock("../../services/masterDataOptions", () => ({
  masterDataOptions: { getDepartments: vi.fn().mockResolvedValue([{ id: 1, name: "Production", rooms: [{ id: 2, name: "Filling Room" }] }]) }
}));

const answers: Record<string, unknown> = {
  "/reporting/overview": fx.overviewDto,
  "/reporting/filter-options": { testCodes: [], subjectNames: [], categories: [] },
  "/reporting/results": fx.searchResponse([fx.resultRecord]),
  "/reporting/control-chart": fx.chartResult(),
  "/reporting/control-chart/limit-review": fx.reviewResult(),
  "/reporting/qualitative-events": { events: [] },
  "/reporting/compare": { testCode: "TAMC", testDisplayName: "TAMC", isNumeric: true, subjects: [] },
  "/reporting/media-gpt": fx.searchResponse([fx.mediaLot]),
  "/reporting/media-gpt/summary": null,
  "/reporting/media-gpt/filter-options": { mediaTypes: [] },
  "/reporting/reference-strains": fx.searchResponse([]),
  "/reporting/reference-strains/filter-options": { organisms: [] }
};

beforeEach(() => {
  startNewLabsSession();
  localStorage.setItem("microlims_role", "SectionHead");
  localStorage.setItem("microlims_full_name", "Head One");
  localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.MASTER_DATA_MANAGE]));
  vi.mocked(apiClient.get).mockImplementation((url: string) =>
    Promise.resolve({ data: url.includes("/export") ? new Blob(["x"]) : { success: true, data: answers[url] }, headers: {} }));
  vi.mocked(apiClient.post).mockImplementation((url: string) =>
    Promise.resolve({ data: url.endsWith("apply-limits") ? { success: true, data: [] } : new Blob(["x"]), headers: {} }));
  vi.mocked(getSignatureMeanings).mockResolvedValue({ MasterDataChanged: "Master data changed" } as SignatureMeaningCatalogue);
  URL.createObjectURL = vi.fn(() => "blob:x");
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

const show = (ui: ReactElement) =>
  render(<AuthProvider><PinnedLightTheme><MemoryRouter>{ui}</MemoryRouter></PinnedLightTheme></AuthProvider>);

const got = (url: string, params: Record<string, unknown>) =>
  waitFor(() => expect(apiClient.get).toHaveBeenLastCalledWith(url, expect.objectContaining({ params })));
const gotOnce = (url: string, params: Record<string, unknown>) =>
  waitFor(() => expect(apiClient.get).toHaveBeenCalledWith(url, expect.objectContaining({ params })));

const range = { fromDate: "2026-01-01T00:00:00.000Z", toDate: "2026-06-30T23:59:59.999Z" };
const settingsParams = { ...DEFAULT_SETTINGS, rules: "1,2" };
const applyBody = {
  testCode: "EM_TAMC", category: "EnvironmentalMonitoring", ...range, approvedOnly: false, settings: DEFAULT_SETTINGS,
  items: [{ kind: "RoomTestConfiguration", configurationId: 7, version: 3, subjectName: "Filling Room", alertLimit: 12, actionLimit: 17 }],
  reason: "Annual review", password: "pw-1"
};

async function signApply(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/Reason for change/), "Annual review");
  await user.click(screen.getByRole("button", { name: /Sign & apply/ }));
  await screen.findByText("Master data changed");
  await user.type(screen.getByLabelText(/^Password/), "pw-1");
  await user.click(screen.getByRole("button", { name: "Sign & apply (1)" }));
}

describe("Reports requests", () => {
  it("overview", async () => {
    show(<OverviewTab {...range} onNavigateTab={vi.fn()} />);
    await gotOnce("/reporting/overview", range);
  });

  it("result search and its CSV export", async () => {
    const user = userEvent.setup();
    show(<RecordSearchTab {...range} />);
    const base = { ...range, page: 1, pageSize: 25, sortBy: "ResultEnteredAt", sortDescending: true };
    await got("/reporting/results", base);
    expect(vi.mocked(apiClient.get).mock.calls.map((c) => c[0])).toContain("/reporting/filter-options");
    await user.type(screen.getByRole("textbox", { name: "Search" }), "loop");
    await user.click(screen.getByRole("button", { name: "Search Records" }));
    await got("/reporting/results", { ...base, search: "loop" });
    await screen.findByText("WT-2026-001");
    await user.click(screen.getByRole("button", { name: "Export CSV" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await got("/reporting/results/export", { ...base, search: "loop" });
  });

  it("control chart, its CSV and apply-limits from the chart", async () => {
    const user = userEvent.setup();
    fx.storeChartSession();
    show(<ControlChartTab />);
    await gotOnce("/reporting/control-chart", {
      testCode: "EM_TAMC", subjectName: "Filling Room", category: "EnvironmentalMonitoring", ...range,
      calculationFrom: undefined, calculationTo: undefined, approvedOnly: false, capabilityBasis: "SpecLimit",
      customLsl: undefined, customUsl: undefined, ...settingsParams
    });
    await user.click(await screen.findByRole("button", { name: "Download points (CSV)" }));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith("/reporting/control-chart/export/csv",
      expect.objectContaining({ testCode: "EM_TAMC", subjectName: "Filling Room", ...range, settings: DEFAULT_SETTINGS }),
      expect.objectContaining({ responseType: "blob" })));
    await user.click(screen.getByRole("button", { name: "Apply to configuration" }));
    await signApply(user);
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith("/reporting/control-chart/apply-limits", applyBody));
  });

  it("limit review, its CSV and apply-limits from the review", async () => {
    const user = userEvent.setup();
    fx.storeChartSession();
    show(<ControlChartTab />);
    await user.click(screen.getByRole("tab", { name: /Limit review/ }));
    await gotOnce("/reporting/control-chart/limit-review", {
      testCode: "EM_TAMC", category: "EnvironmentalMonitoring", ...range, approvedOnly: false, ...settingsParams
    });
    await user.click(await screen.findByRole("button", { name: "CSV" }));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith("/reporting/control-chart/limit-review/export/csv",
      { testCode: "EM_TAMC", category: "EnvironmentalMonitoring", ...range, approvedOnly: false, settings: DEFAULT_SETTINGS },
      expect.objectContaining({ responseType: "blob" })));
    await user.click(screen.getByRole("checkbox", { name: "Select Filling Room" }));
    await user.click(screen.getByRole("button", { name: /Apply selected/ }));
    await signApply(user);
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith("/reporting/control-chart/apply-limits", applyBody));
  });

  it("detection events", async () => {
    const user = userEvent.setup();
    fx.storeChartSession();
    show(<ControlChartTab />);
    await user.click(screen.getByRole("tab", { name: "Detection events" }));
    await gotOnce("/reporting/qualitative-events", {
      testCode: "EM_TAMC", subjectName: "Filling Room", category: "EnvironmentalMonitoring", ...range
    });
  });

  it("combined report download", async () => {
    await ControlChartService.downloadReport("Title", " ", true, "Pdf", [{
      id: "a", title: "Chart", chartKind: "imr", chartLabel: "I-MR chart", subjectName: "Filling Room",
      testDisplayName: "T", criteria: fx.criteria, settings: DEFAULT_SETTINGS, image: "data:x"
    }]);
    expect(apiClient.post).toHaveBeenCalledWith("/reporting/control-chart/report", {
      title: "Title", notes: null, format: "Pdf", includeSummary: true,
      sections: [{
        testCode: "EM_TAMC", subjectName: "Filling Room", category: "EnvironmentalMonitoring", ...range,
        calculationFrom: null, calculationTo: null, approvedOnly: false, settings: DEFAULT_SETTINGS,
        capabilityBasis: "SpecLimit", customLsl: null, customUsl: null, chartType: "I-MR chart", title: "Chart", imagePng: "data:x"
      }]
    }, { responseType: "blob" });
  });

  it("result, media and strain exports", async () => {
    const signal = new AbortController().signal;
    const filters = { page: 1, pageSize: 25 } as never;
    await ReportingService.exportPdf(filters, null, "page", signal);
    await ReportingService.exportSelectedCsv(filters, [1], signal);
    await MediaGptReportService.exportPdf(filters, null, signal);
    await ReferenceStrainReportService.exportPdf(filters, [2], signal);
    await MediaGptReportService.exportCsv(filters);
    await ReferenceStrainReportService.exportCsv(filters);
    const blob = { responseType: "blob", signal };
    expect(vi.mocked(apiClient.post).mock.calls).toEqual([
      ["/reporting/results/export/pdf", { filters, recordIds: null, mode: "page" }, blob],
      ["/reporting/results/export/selected-csv", { filters, recordIds: [1], mode: "selected" }, blob],
      ["/reporting/media-gpt/export/pdf", { filters, recordIds: null }, blob],
      ["/reporting/reference-strains/export/pdf", { filters, recordIds: [2] }, blob]
    ]);
    expect(apiClient.get).toHaveBeenCalledWith("/reporting/media-gpt/export", { params: filters, responseType: "blob" });
    expect(apiClient.get).toHaveBeenCalledWith("/reporting/reference-strains/export", { params: filters, responseType: "blob" });
  });

  it("media search and summary", async () => {
    show(<MediaGptReportTab {...range} />);
    await got("/reporting/media-gpt/summary", { ...range, mediaType: undefined });
    expect(apiClient.get).toHaveBeenCalledWith("/reporting/media-gpt", expect.objectContaining({
      params: { ...range, evaluationType: "GrowthPromotion", page: 1, pageSize: 25, sortBy: "PreparedAt", sortDescending: true }
    }));
  });

  it("strain search", async () => {
    show(<ReferenceStrainReportTab />);
    await gotOnce("/reporting/reference-strains", { page: 1, pageSize: 25, sortBy: "PreparedAt", sortDescending: true });
    expect(vi.mocked(apiClient.get).mock.calls.map((c) => c[0])).toContain("/reporting/reference-strains/filter-options");
  });

  it("compare", async () => {
    show(<CompareDialog open onClose={vi.fn()} testCode="TAMC" category="Water" fromDate={range.fromDate} toDate={range.toDate} />);
    await gotOnce("/reporting/compare", { testCode: "TAMC", category: "Water", ...range });
  });
});
