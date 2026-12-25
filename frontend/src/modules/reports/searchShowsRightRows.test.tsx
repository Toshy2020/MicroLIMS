import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RecordSearchTab } from "./RecordSearchTab";
import { MediaGptReportTab } from "./MediaGptReportTab";
import { ReferenceStrainReportTab } from "./ReferenceStrainReportTab";
import { CompareDialog } from "./components/CompareDialog";
import { ControlChartTab } from "./components/controlChart/ControlChartTab";
import { ReportingService } from "./services/ReportingService";
import { MediaGptReportService } from "./services/MediaGptReportService";
import { ReferenceStrainReportService } from "./services/ReferenceStrainReportService";
import { ControlChartService } from "./services/ControlChartService";
import type { CompareResult, ResultRecordItem, ResultRecordSearchResponse } from "./types/reportingTypes";
import type { MediaGptSearchResponse } from "./types/mediaGptTypes";
import type { ReferenceStrainSearchResponse } from "./types/referenceStrainTypes";
import * as fx from "./reportsTestFixtures";
import { deferred, showReport, signInSectionHead } from "./reportsTestRender";

vi.mock("./services/ReportingService", () => ({
  ReportingService: {
    getFilterOptions: vi.fn(), searchResults: vi.fn(), getCompare: vi.fn(), getResultById: vi.fn(),
    getQualitativeEvents: vi.fn(), exportCsv: vi.fn()
  }
}));
vi.mock("./services/MediaGptReportService", () => ({
  MediaGptReportService: { getFilterOptions: vi.fn(), search: vi.fn(), getSummary: vi.fn() }
}));
vi.mock("./services/ReferenceStrainReportService", () => ({
  ReferenceStrainReportService: { getFilterOptions: vi.fn(), search: vi.fn() }
}));
vi.mock("./services/ControlChartService", () => ({
  ControlChartService: { getChart: vi.fn(), getLimitReview: vi.fn() }
}));
vi.mock("../../services/masterDataOptions", () => ({
  masterDataOptions: { getDepartments: vi.fn().mockResolvedValue([]) }
}));

beforeEach(() => {
  signInSectionHead();
  vi.mocked(ReportingService.getFilterOptions).mockReset().mockResolvedValue({ testCodes: [], subjectNames: [], categories: [] } as never);
  vi.mocked(MediaGptReportService.getFilterOptions).mockReset().mockResolvedValue({ mediaTypes: [] } as never);
  vi.mocked(MediaGptReportService.getSummary).mockReset().mockResolvedValue(null as never);
  vi.mocked(ReferenceStrainReportService.getFilterOptions).mockReset().mockResolvedValue({ organisms: [] } as never);
  vi.mocked(ReportingService.searchResults).mockReset();
  vi.mocked(MediaGptReportService.search).mockReset();
  vi.mocked(ReferenceStrainReportService.search).mockReset();
  vi.mocked(ReportingService.getCompare).mockReset();
  vi.mocked(ReportingService.getResultById).mockReset();
});
afterEach(() => { cleanup(); sessionStorage.clear(); localStorage.clear(); });

const record = (reference: string) => ({ ...fx.resultRecord, referenceNumber: reference }) as unknown as ResultRecordItem;
const results = (reference: string) => fx.searchResponse([record(reference)]) as unknown as ResultRecordSearchResponse;

describe("a late or failed search never passes for the answer", () => {
  it("record search: keeps the newest answer and aborts the older request", async () => {
    const user = userEvent.setup();
    const older = deferred<ResultRecordSearchResponse>();
    vi.mocked(ReportingService.searchResults).mockResolvedValue(results("FIRST-1"));
    showReport(<RecordSearchTab fromDate={undefined} toDate={undefined} />);
    await screen.findByText("FIRST-1");

    vi.mocked(ReportingService.searchResults).mockReturnValueOnce(older.promise).mockResolvedValueOnce(results("NEW-2"));
    await user.type(screen.getByRole("textbox", { name: "Search" }), "a");
    await user.click(screen.getByRole("button", { name: "Search Records" }));
    // While it runs, the old rows and their count are not shown.
    expect(screen.queryByText("FIRST-1")).toBeNull();
    expect(screen.queryByText(/Records Found/)).toBeNull();
    expect((screen.getByRole("button", { name: "Export CSV" }) as HTMLButtonElement).disabled).toBe(true);
    const signal = vi.mocked(ReportingService.searchResults).mock.lastCall?.[1];

    await user.type(screen.getByRole("textbox", { name: "Search" }), "b");
    await user.click(screen.getByRole("button", { name: "Search Records" }));
    await screen.findByText("NEW-2");
    expect(signal?.aborted).toBe(true);
    await act(async () => older.resolve(results("OLD-1")));
    expect(screen.queryByText("OLD-1")).toBeNull();
    expect(screen.getByText("NEW-2")).toBeTruthy();
    await act(async () => older.reject(new Error("late")));
    expect(screen.queryByText("Could not load results. Please try again.")).toBeNull();

    vi.mocked(ReportingService.searchResults).mockRejectedValueOnce(new Error("down"));
    await user.click(screen.getByRole("button", { name: "Search Records" }));
    await screen.findByText("Could not load results. Please try again.");
    expect(screen.queryByText("NEW-2")).toBeNull();
    expect(screen.queryByText(/Records Found/)).toBeNull();
  });

  it("media: keeps the newest answer and shows no old rows after a failure", async () => {
    const user = userEvent.setup();
    const older = deferred<MediaGptSearchResponse>();
    const lots = (n: string) => fx.searchResponse([{ ...fx.mediaLot, lotNumber: n }]) as unknown as MediaGptSearchResponse;
    vi.mocked(MediaGptReportService.search).mockReturnValue(older.promise);
    showReport(<MediaGptReportTab />);
    vi.mocked(MediaGptReportService.search).mockResolvedValueOnce(lots("NEW-LOT"));
    await user.click(screen.getByRole("button", { name: "Search Media Lots" }));
    await screen.findByText("NEW-LOT");
    await act(async () => older.resolve(lots("OLD-LOT")));
    expect(screen.queryByText("OLD-LOT")).toBeNull();

    vi.mocked(MediaGptReportService.search).mockRejectedValueOnce(new Error("down"));
    await user.click(screen.getByRole("button", { name: "Search Media Lots" }));
    await screen.findByRole("alert");
    expect(screen.queryByText("NEW-LOT")).toBeNull();
  });

  it("reference strains: keeps the newest answer", async () => {
    const user = userEvent.setup();
    const older = deferred<ReferenceStrainSearchResponse>();
    const batches = (n: string) => fx.searchResponse([{ id: 1, cryovialCode: n, preparedAt: "2026-03-01T00:00:00Z" }]) as unknown as ReferenceStrainSearchResponse;
    vi.mocked(ReferenceStrainReportService.search).mockReturnValueOnce(older.promise).mockResolvedValueOnce(batches("NEW-RS"));
    showReport(<ReferenceStrainReportTab />);
    await user.click(screen.getByRole("button", { name: "Search Batches" }));
    await screen.findAllByText("NEW-RS");
    await act(async () => older.resolve(batches("OLD-RS")));
    expect(screen.queryByText("OLD-RS")).toBeNull();
  });

  it("compare: ignores the answer of an older test", async () => {
    const older = deferred<CompareResult>();
    const compare = (name: string) => ({
      testCode: "T", testDisplayName: "T", isNumeric: true,
      subjects: [{ subjectName: name, testsEvaluated: 1, meanValue: 1, alertActionCount: 0, oosCount: 0, compliancePercent: 100 }]
    }) as unknown as CompareResult;
    vi.mocked(ReportingService.getCompare).mockReturnValueOnce(older.promise).mockResolvedValueOnce(compare("New subject"));
    const props = { open: true, onClose: vi.fn(), category: "Water", fromDate: "a", toDate: "b" };
    const view = showReport(<CompareDialog {...props} testCode="OLD" />);
    view.rerender(<CompareDialog {...props} testCode="NEW" />);
    await screen.findByText("New subject");
    await act(async () => older.resolve(compare("Old subject")));
    expect(screen.queryByText("Old subject")).toBeNull();
    expect(screen.getByText("New subject")).toBeTruthy();
  });

  it("control chart drill-down: opens only the record asked for last", async () => {
    const user = userEvent.setup();
    fx.storeChartSession({ category: "FinishedProduct" });
    vi.mocked(ControlChartService.getChart).mockResolvedValue(fx.chartResult({ points: [fx.chartPoint(1, { rules: [1] }), fx.chartPoint(2, { rules: [1] })] }));
    const older = deferred<ResultRecordItem>();
    vi.mocked(ReportingService.getResultById).mockReturnValueOnce(older.promise).mockResolvedValueOnce(record("NEW-REC"));
    showReport(<ControlChartTab />);
    await user.click(await screen.findByText("EM-1"));
    await user.click(screen.getByText("EM-2"));
    await screen.findByRole("dialog");
    await act(async () => older.resolve(record("OLD-REC")));
    expect(screen.queryByText("OLD-REC")).toBeNull();
    await waitFor(() => expect(screen.getAllByText("NEW-REC").length).toBeGreaterThan(0));
  });

  it("aborts the filter-option loads when the screen closes", () => {
    vi.mocked(ReportingService.searchResults).mockReturnValue(new Promise(() => {}));
    vi.mocked(MediaGptReportService.search).mockReturnValue(new Promise(() => {}));
    vi.mocked(ReferenceStrainReportService.search).mockReturnValue(new Promise(() => {}));
    for (const [ui, load] of [
      [<RecordSearchTab fromDate={undefined} toDate={undefined} />, ReportingService.getFilterOptions],
      [<MediaGptReportTab />, MediaGptReportService.getFilterOptions],
      [<ReferenceStrainReportTab />, ReferenceStrainReportService.getFilterOptions],
      [<ControlChartTab />, ReportingService.getFilterOptions]
    ] as const) {
      const spy = vi.mocked(load as (signal?: AbortSignal) => Promise<unknown>);
      spy.mockClear();
      showReport(ui).unmount();
      const signal = spy.mock.lastCall?.[0];
      expect(signal?.aborted).toBe(true);
    }
  });
});

describe("detection events belong to the criteria on screen", () => {
  it("does not list old events while new criteria load or after they failed", async () => {
    const user = userEvent.setup();
    fx.storeChartSession({ category: "FinishedProduct", subjectName: "Tablet A" });
    vi.mocked(ReportingService.getFilterOptions).mockResolvedValue({ testCodes: [], subjectNames: ["Tablet A", "Tablet B"], categories: ["FinishedProduct"] } as never);
    vi.mocked(ControlChartService.getChart).mockResolvedValue(fx.chartResult());
    const events = (reference: string) => ({ testCode: "EM_TAMC", testDisplayName: "Count", events: [record(reference)] }) as never;
    vi.mocked(ReportingService.getQualitativeEvents).mockReset().mockResolvedValueOnce(events("OLD-1"));
    showReport(<ControlChartTab />);
    await user.click(screen.getByRole("tab", { name: /Detection events/ }));
    await screen.findByText("OLD-1");

    const next = deferred<never>();
    vi.mocked(ReportingService.getQualitativeEvents).mockReturnValueOnce(next.promise).mockResolvedValueOnce(events("NEW-2"));
    await user.click(screen.getByRole("combobox", { name: /Product/ }));
    await user.click(screen.getByRole("option", { name: "Tablet B" }));
    expect(screen.queryByText("OLD-1")).toBeNull();
    await waitFor(() => expect(ReportingService.getQualitativeEvents).toHaveBeenCalledTimes(2));
    await act(async () => next.reject(new Error("down")));
    expect(screen.queryByText("OLD-1")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("NEW-2");
  });
});
