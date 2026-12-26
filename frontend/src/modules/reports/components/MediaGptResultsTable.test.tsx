import { toast } from "sonner";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { PointerEventsCheckLevel } from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { formatDateTimeWithTimeZone, formatUtcDateTime } from "../../../utils/formatDate";
import { MediaGptReportService } from "../services/MediaGptReportService";
import type {
  MediaGptDetail,
  MediaGptListItem,
  MediaGptSearchParams,
  MediaGptSearchResponse,
} from "../types/mediaGptTypes";
import { MediaGptResultsTable } from "./MediaGptResultsTable";

vi.mock("../services/MediaGptReportService", () => ({
  MediaGptReportService: {
    getById: vi.fn(),
    exportCsv: vi.fn(),
    exportPdf: vi.fn(),
  },
}));

const mockedExportCsv = vi.mocked(MediaGptReportService.exportCsv);

function makeLot(overrides: Partial<MediaGptListItem> & { id: number; lotNumber: string }): MediaGptListItem {
  return {
    mediaType: "Tryptic Soy Agar (TSA)",
    preparedAt: "2026-10-01T08:00:00Z",
    expiryDate: "2026-11-01T08:00:00Z",
    evaluationType: "GrowthPromotion",
    evaluationStatus: "Completed",
    evaluationOutcome: "Conform",
    approvalStatus: "Approved",
    isReleasedForUse: true,
    preparedByName: "Analyst One",
    approvedByName: "Reviewer One",
    approvedAt: "2026-10-02T10:00:00Z",
    challengeCount: 3,
    conformedChallengeCount: 3,
    ...overrides,
  };
}

const APPLIED_PARAMS: MediaGptSearchParams = {
  evaluationType: "GrowthPromotion",
  mediaType: "Tryptic Soy Agar (TSA)",
  page: 1,
  pageSize: 25,
  sortBy: "PreparedAt",
  sortDescending: true,
};

function renderTable(
  response: MediaGptSearchResponse,
  params: MediaGptSearchParams = APPLIED_PARAMS
) {
  localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.DATA_EXPORT]));
  localStorage.setItem("microlims_fullname", "Dr. Ada");
  return render(
    <PinnedLightTheme>
      <MemoryRouter>
        <AuthProvider>
          <MediaGptResultsTable
            results={response}
            loading={false}
            error={null}
            appliedParams={params}
            onPageChange={vi.fn()}
            onPageSizeChange={vi.fn()}
            onClearFilters={vi.fn()}
          />
        </AuthProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); });
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllEnvs(); });

describe("MediaGptResultsTable", () => {
  it("renders all columns in order", () => {
    const items = [makeLot({ id: 1, lotNumber: "LOT-001" })];
    renderTable({ items, totalCount: 1, page: 1, pageSize: 25 });

    const headers = screen
      .getAllByRole("columnheader")
      .map((h) => h.textContent?.trim() ?? "")
      .filter((t) => t.length > 0);

    expect(headers).toEqual([
      "Lot / Media Type",
      "Prepared / Expiry",
      "Evaluation / Outcome",
      "Approval Status",
      "Prepared / Approved",
      "Actions",
    ]);
  });

  it("preserves row sort order from results", () => {
    const items = [
      makeLot({ id: 2, lotNumber: "LOT-B" }),
      makeLot({ id: 1, lotNumber: "LOT-A" }),
      makeLot({ id: 3, lotNumber: "LOT-C" }),
    ];
    renderTable({ items, totalCount: 3, page: 1, pageSize: 25 });

    const rows = screen.getAllByRole("row").slice(1);
    expect(within(rows[0]).getByText("LOT-B")).toBeTruthy();
    expect(within(rows[1]).getByText("LOT-A")).toBeTruthy();
    expect(within(rows[2]).getByText("LOT-C")).toBeTruthy();
  });

  it("server export call MediaGptReportService.exportCsv(appliedParams) is unchanged", async () => {
    const user = userEvent.setup();
    mockedExportCsv.mockResolvedValue(undefined);
    const items = [makeLot({ id: 1, lotNumber: "LOT-001" })];
    renderTable({ items, totalCount: 1, page: 1, pageSize: 25 }, APPLIED_PARAMS);

    await user.click(screen.getByRole("button", { name: "Export CSV (Flattened)" }));

    await waitFor(() => {
      expect(mockedExportCsv).toHaveBeenCalledTimes(1);
    });
    expect(mockedExportCsv).toHaveBeenCalledWith(APPLIED_PARAMS);
  });

  it("PDF export receives only the selected records", async () => {
    const user = userEvent.setup();
    const items = [
      makeLot({ id: 1, lotNumber: "LOT-SEL-001" }),
      makeLot({ id: 2, lotNumber: "LOT-UNSEL-002" }),
    ];
    renderTable({ items, totalCount: 2, page: 1, pageSize: 25 });

    await user.click(screen.getByRole("checkbox", { name: "Select row 1" }));
    const pdfButton = screen.getByRole("button", { name: /Print \/ PDF View \(1\)/i });
    await user.click(pdfButton);

    expect(MediaGptReportService.exportPdf).toHaveBeenCalledWith(APPLIED_PARAMS, [1], expect.any(AbortSignal));
  });

  it("renders all 50 rows when pageSize is 50 and shows exactly one pagination", async () => {
    const user = userEvent.setup();
    const items = Array.from({ length: 50 }, (_, i) =>
      makeLot({ id: i + 1, lotNumber: `LOT-ROW-${i + 1}` })
    );
    const onPageChange = vi.fn();
    const onPageSizeChange = vi.fn();
    localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.DATA_EXPORT]));
    localStorage.setItem("microlims_fullname", "Dr. Ada");
    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <AuthProvider>
            <MediaGptResultsTable
              results={{ items, totalCount: 120, page: 1, pageSize: 50 }}
              loading={false}
              error={null}
              appliedParams={{ ...APPLIED_PARAMS, page: 1, pageSize: 50 }}
              onPageChange={onPageChange}
              onPageSizeChange={onPageSizeChange}
              onClearFilters={vi.fn()}
            />
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    const dataRows = screen.getAllByRole("row").slice(1);
    expect(dataRows).toHaveLength(50);
    expect(screen.getByText("LOT-ROW-50")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /next page/i })).toHaveLength(1);
    expect(screen.getAllByRole("combobox", { name: /rows per page/i })).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: /next page/i }));
    expect(onPageChange).toHaveBeenCalledWith(2);

    await user.click(screen.getByRole("combobox", { name: /rows per page/i }));
    await user.click(screen.getByRole("option", { name: "100" }));
    expect(onPageSizeChange).toHaveBeenCalledWith(100);
  });

  it("ignores double clicks, keeps button name with spinner while busy, and shows toast on error", async () => {
    const user = userEvent.setup();
    let finish!: () => void;
    let signalRef: AbortSignal | undefined;
    vi.mocked(MediaGptReportService.exportPdf)
      .mockImplementationOnce((_p, _ids, signal) => {
        signalRef = signal;
        return new Promise<void>((resolve) => { finish = resolve; });
      })
      .mockRejectedValueOnce(new Error("PDF failed"));

    renderTable({ items: [makeLot({ id: 1, lotNumber: "LOT-001" })], totalCount: 1, page: 1, pageSize: 25 });
    const pdfButton = screen.getByRole("button", { name: "Print / PDF View" }) as HTMLButtonElement;
    await user.dblClick(pdfButton);

    expect(MediaGptReportService.exportPdf).toHaveBeenCalledTimes(1);
    expect(signalRef?.aborted).toBe(false);
    expect(pdfButton.disabled).toBe(true);
    expect(within(pdfButton).getByRole("progressbar")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Print / PDF View" })).toBe(pdfButton);

    finish();
    await waitFor(() => expect(pdfButton.disabled).toBe(false));
    expect(within(pdfButton).queryByRole("progressbar")).toBeNull();

    const errorSpy = vi.spyOn(toast, "error").mockImplementation(() => "");
    try {
      await user.click(pdfButton);
      await waitFor(() => expect(errorSpy).toHaveBeenCalledWith("PDF failed"));
      expect(pdfButton.disabled).toBe(false);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("keeps CSV button name with spinner while exporting", async () => {
    const user = userEvent.setup();
    let finish!: () => void;
    mockedExportCsv.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));

    renderTable({ items: [makeLot({ id: 1, lotNumber: "LOT-001" })], totalCount: 1, page: 1, pageSize: 25 });
    const csvButton = screen.getByRole("button", { name: "Export CSV (Flattened)" }) as HTMLButtonElement;
    await user.dblClick(csvButton);

    expect(mockedExportCsv).toHaveBeenCalledTimes(1);
    expect(csvButton.disabled).toBe(true);
    expect(within(csvButton).getByRole("progressbar")).toBeTruthy();

    finish();
    await waitFor(() => expect(csvButton.disabled).toBe(false));
    expect(within(csvButton).queryByRole("progressbar")).toBeNull();
  });

  it("shows a persistent error naming the lot with retry when detail loading fails, and retries cleanly under America/Los_Angeles", async () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const user = userEvent.setup();
    const lot = makeLot({ id: 7, lotNumber: "LOT-FAIL-7" });
    const detail: MediaGptDetail = {
      id: 7, lotNumber: "LOT-FAIL-7", mediaType: "TSA", manufacturerName: "Oxoid",
      manufacturerLot: "ML-7", preparedAt: "2026-10-01T02:30:00Z", expiryDate: "2026-11-01T00:00:00Z",
      totalWeight: 40, totalVolume: "1 L", autoclaveName: "Auto 1", autoclaveProgram: "P1", loadType: "Liquid",
      temperature: 121, cycleTime: 15, cycleNumber: 3, ph: 7.3,
      approvalStatus: "Approved", isReleasedForUse: true, preparedByName: "Analyst One",
      approvedByName: "Reviewer One", approvedAt: "2026-10-02T22:15:00Z",
      evaluationType: "GrowthPromotion", evaluationStatus: "Completed", evaluationOutcome: "Conform",
      evaluationCompletedByName: "Analyst Two", evaluationCompletedAt: "2026-10-02T23:30:00Z",
      challenges: [{
        id: 1, organismName: "E. coli", atccNumber: "8739", challengeRole: "Primary",
        strainSource: "CV-1", initialInoculum: "50 CFU", recoveryPercent: 95,
        newMediaCount: 48, oldMediaCount: 50, referenceMediaLot: "REF-1",
        expectedMinRecoveryPercent: 50, expectedMaxRecoveryPercent: 200,
        growthObserved: null, observedDescription: null, expectedDescription: null, isTurbid: null,
        outcome: "Conform", readByName: "Reader One", readAt: "2026-10-02T21:45:00Z"
      }]
    };
    vi.mocked(MediaGptReportService.getById)
      .mockRejectedValueOnce(new Error("Boom"))
      .mockResolvedValueOnce(detail);

    renderTable({ items: [lot], totalCount: 1, page: 1, pageSize: 25 });
    await user.click(screen.getByRole("button", { name: /LOT-FAIL-7$/ }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("LOT-FAIL-7");
    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    const dialog = await screen.findByRole("dialog");
    expect(MediaGptReportService.getById).toHaveBeenCalledTimes(2);
    expect(within(dialog).getByText(/Exp: 01 Nov 2026/)).toBeTruthy();
    expect(within(dialog).getByText(/02 Oct 2026, 22:15 UTC/)).toBeTruthy();
    expect(within(dialog).getByText(/02 Oct 2026, 23:30 UTC/)).toBeTruthy();
    expect(within(dialog).getByText("02 Oct 2026, 21:45 UTC")).toBeTruthy();
  });

  it("ignores a late older detail response so it does not open or replace the newer lot", async () => {
    const user = userEvent.setup();
    let resolveFirst!: (value: MediaGptDetail) => void;
    let resolveSecond!: (value: MediaGptDetail) => void;
    const makeDetail = (id: number, lotNumber: string): MediaGptDetail => ({
      id, lotNumber, mediaType: "TSA", manufacturerName: "Oxoid",
      manufacturerLot: "ML", preparedAt: "2026-10-01T08:00:00Z", expiryDate: "2026-11-01T00:00:00Z",
      totalWeight: 40, totalVolume: "1 L", autoclaveName: "Auto 1", autoclaveProgram: "P1", loadType: "Liquid",
      temperature: 121, cycleTime: 15, cycleNumber: 3, ph: 7.3,
      approvalStatus: "Approved", isReleasedForUse: true, preparedByName: "Analyst One",
      approvedByName: "Reviewer One", approvedAt: "2026-10-02T10:00:00Z",
      evaluationType: "GrowthPromotion", evaluationStatus: "Completed", evaluationOutcome: "Conform",
      evaluationCompletedByName: null, evaluationCompletedAt: null, challenges: []
    });
    vi.mocked(MediaGptReportService.getById)
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }))
      .mockImplementationOnce(() => new Promise((r) => { resolveSecond = r; }));

    renderTable({
      items: [makeLot({ id: 1, lotNumber: "LOT-OLD" }), makeLot({ id: 2, lotNumber: "LOT-NEW" })],
      totalCount: 2, page: 1, pageSize: 25
    });

    await user.click(screen.getByRole("button", { name: /LOT-OLD$/ }));
    await user.click(screen.getByRole("button", { name: /LOT-NEW$/ }));

    await act(async () => {
      resolveSecond(makeDetail(2, "LOT-NEW"));
      await Promise.resolve();
    });
    expect(within(await screen.findByRole("dialog")).getByText("LOT-NEW")).toBeTruthy();

    await act(async () => {
      resolveFirst(makeDetail(1, "LOT-OLD"));
      await Promise.resolve();
    });
    expect(within(screen.getByRole("dialog")).getByText("LOT-NEW")).toBeTruthy();
    expect(within(screen.getByRole("dialog")).queryByText("LOT-OLD")).toBeNull();
  });

  it("shows approvedAt in UTC, preparedAt as working time with zone, and expiryDate as a calendar day under America/Los_Angeles", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const lot = makeLot({
      id: 1, lotNumber: "LOT-TZ",
      preparedAt: "2026-10-01T02:30:00Z",
      expiryDate: "2026-11-01T00:00:00Z",
      approvedAt: "2026-10-02T22:15:00Z"
    });
    renderTable({ items: [lot], totalCount: 1, page: 1, pageSize: 25 });

    expect(screen.getByText(formatDateTimeWithTimeZone(lot.preparedAt))).toBeTruthy();
    expect(screen.getByText("01 Nov 2026")).toBeTruthy();
    expect(screen.getByText(formatUtcDateTime(lot.approvedAt))).toBeTruthy();
    expect(screen.getByText("02 Oct 2026, 22:15 UTC")).toBeTruthy();
  });

  it("renders a dash for 0001 sentinel dates in MediaGptResultsTable and MediaGptDetailDialog", async () => {
    const user = userEvent.setup();
    const lot = makeLot({
      id: 12, lotNumber: "LOT-ZERO",
      preparedAt: "0001-01-01T00:00:00Z",
      expiryDate: "0001-01-01T00:00:00Z",
      approvedAt: null
    });
    const detail: MediaGptDetail = {
      id: 12, lotNumber: "LOT-ZERO", mediaType: "TSA", manufacturerName: "Oxoid",
      manufacturerLot: "ML", preparedAt: "0001-01-01T00:00:00Z", expiryDate: "0001-01-01T00:00:00Z",
      totalWeight: 40, totalVolume: "1 L", autoclaveName: "Auto 1", autoclaveProgram: "P1", loadType: "Liquid",
      temperature: 121, cycleTime: 15, cycleNumber: 1, ph: 7.3,
      approvalStatus: "PendingReview", isReleasedForUse: false, preparedByName: "Analyst One",
      approvedByName: null, approvedAt: null,
      evaluationType: "GrowthPromotion", evaluationStatus: "Pending", evaluationOutcome: null,
      evaluationCompletedByName: null, evaluationCompletedAt: null, challenges: []
    };
    vi.mocked(MediaGptReportService.getById).mockResolvedValueOnce(detail);

    renderTable({ items: [lot], totalCount: 1, page: 1, pageSize: 25 });
    const row = screen.getAllByRole("row")[1];
    expect(row.textContent).not.toContain("0001");

    await user.click(screen.getByRole("button", { name: /LOT-ZERO$/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("— • Exp: —")).toBeTruthy();
    expect(dialog.textContent).not.toContain("0001");
  });

  it.each([
    ["search", { ...APPLIED_PARAMS, search: "other" }],
    ["page", { ...APPLIED_PARAMS, page: 2 }],
    ["pageSize", { ...APPLIED_PARAMS, pageSize: 50 }],
    ["sort", { ...APPLIED_PARAMS, sortBy: "ExpiryDate" }],
  ] as const)("drops a running detail request and clears an old error when %s changes", async (_label, nextParams) => {
    const user = userEvent.setup();
    let resolvePending!: (value: MediaGptDetail) => void;
    let rejectPending!: (err: unknown) => void;
    const detail: MediaGptDetail = {
      id: 1, lotNumber: "LOT-SLOW", mediaType: "TSA", manufacturerName: "Oxoid",
      manufacturerLot: "ML", preparedAt: "2026-10-01T08:00:00Z", expiryDate: "2026-11-01T00:00:00Z",
      totalWeight: 40, totalVolume: "1 L", autoclaveName: "Auto 1", autoclaveProgram: "P1", loadType: "Liquid",
      temperature: 121, cycleTime: 15, cycleNumber: 1, ph: 7.3,
      approvalStatus: "Approved", isReleasedForUse: true, preparedByName: "Analyst One",
      approvedByName: null, approvedAt: null,
      evaluationType: "GrowthPromotion", evaluationStatus: "Completed", evaluationOutcome: "Conform",
      evaluationCompletedByName: null, evaluationCompletedAt: null, challenges: []
    };
    const response = { items: [makeLot({ id: 1, lotNumber: "LOT-SLOW" })], totalCount: 1, page: 1, pageSize: 25 };

    // 1. Old error clears when query changes
    vi.mocked(MediaGptReportService.getById).mockRejectedValueOnce(new Error("fail"));
    const view = renderTable(response, APPLIED_PARAMS);
    await user.click(screen.getByRole("button", { name: /LOT-SLOW$/ }));
    expect(await screen.findByRole("alert")).toBeTruthy();

    view.rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <AuthProvider>
            <MediaGptResultsTable
              results={response} loading={false} error={null} appliedParams={nextParams}
              onPageChange={vi.fn()} onPageSizeChange={vi.fn()} onClearFilters={vi.fn()}
            />
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );
    expect(screen.queryByRole("alert")).toBeNull();

    // 2. Slow success arriving after query change does not open dialog
    vi.mocked(MediaGptReportService.getById).mockImplementationOnce(() => new Promise((r) => { resolvePending = r; }));
    await user.click(screen.getByRole("button", { name: /LOT-SLOW$/ }));
    view.rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <AuthProvider>
            <MediaGptResultsTable
              results={response} loading={false} error={null} appliedParams={APPLIED_PARAMS}
              onPageChange={vi.fn()} onPageSizeChange={vi.fn()} onClearFilters={vi.fn()}
            />
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );
    await act(async () => {
      resolvePending(detail);
      await Promise.resolve();
    });
    expect(screen.queryByRole("dialog")).toBeNull();

    // 3. Slow failure arriving after query change does not show alert over new results
    vi.mocked(MediaGptReportService.getById).mockImplementationOnce(() => new Promise((_r, j) => { rejectPending = j; }));
    await user.click(screen.getByRole("button", { name: /LOT-SLOW$/ }));
    view.rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <AuthProvider>
            <MediaGptResultsTable
              results={response} loading={false} error={null} appliedParams={nextParams}
              onPageChange={vi.fn()} onPageSizeChange={vi.fn()} onClearFilters={vi.fn()}
            />
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );
    await act(async () => {
      rejectPending(new Error("late boom"));
      await Promise.resolve();
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("drops a running detail request when the detail dialog is closed or the table unmounts", async () => {
    const user = userEvent.setup();
    const makeDetail = (id: number, lotNumber: string): MediaGptDetail => ({
      id, lotNumber, mediaType: "TSA", manufacturerName: "Oxoid",
      manufacturerLot: "ML", preparedAt: "2026-10-01T08:00:00Z", expiryDate: "2026-11-01T00:00:00Z",
      totalWeight: 40, totalVolume: "1 L", autoclaveName: "Auto 1", autoclaveProgram: "P1", loadType: "Liquid",
      temperature: 121, cycleTime: 15, cycleNumber: 1, ph: 7.3,
      approvalStatus: "Approved", isReleasedForUse: true, preparedByName: "Analyst One",
      approvedByName: null, approvedAt: null,
      evaluationType: "GrowthPromotion", evaluationStatus: "Completed", evaluationOutcome: "Conform",
      evaluationCompletedByName: null, evaluationCompletedAt: null, challenges: []
    });
    let resolveSlow!: (value: MediaGptDetail) => void;
    vi.mocked(MediaGptReportService.getById)
      .mockResolvedValueOnce(makeDetail(1, "LOT-ONE"))
      .mockImplementationOnce(() => new Promise((r) => { resolveSlow = r; }));

    const view = renderTable({
      items: [makeLot({ id: 1, lotNumber: "LOT-ONE" }), makeLot({ id: 2, lotNumber: "LOT-TWO" })],
      totalCount: 2, page: 1, pageSize: 25
    });

    await user.click(screen.getByRole("button", { name: /LOT-ONE$/ }));
    const dialog = await screen.findByRole("dialog");
    // Start a slow request for LOT-TWO while LOT-ONE dialog is closing
    const bgUser = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    void bgUser.click(screen.getByRole("button", { name: /LOT-TWO$/, hidden: true }));
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await act(async () => {
      resolveSlow(makeDetail(2, "LOT-TWO"));
      await Promise.resolve();
    });
    expect(screen.queryByRole("dialog")).toBeNull();

    // Unmount drops running request
    let resolveUnmount!: (value: MediaGptDetail) => void;
    vi.mocked(MediaGptReportService.getById).mockImplementationOnce(() => new Promise((r) => { resolveUnmount = r; }));
    await user.click(screen.getByRole("button", { name: /LOT-ONE$/ }));
    view.unmount();
    await act(async () => {
      resolveUnmount(makeDetail(1, "LOT-ONE"));
      await Promise.resolve();
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows Conform in green with done icon and NonConform in red with failed icon in table and detail dialog", async () => {
    const user = userEvent.setup();
    const detail: MediaGptDetail = {
      id: 2, lotNumber: "LOT-NC", mediaType: "TSA", manufacturerName: "Oxoid",
      manufacturerLot: "ML", preparedAt: "2026-10-01T08:00:00Z", expiryDate: "2026-11-01T00:00:00Z",
      totalWeight: 40, totalVolume: "1 L", autoclaveName: "Auto 1", autoclaveProgram: "P1", loadType: "Liquid",
      temperature: 121, cycleTime: 15, cycleNumber: 1, ph: 7.3,
      approvalStatus: "PendingReview", isReleasedForUse: false, preparedByName: "Analyst One",
      approvedByName: null, approvedAt: null,
      evaluationType: "GrowthPromotion", evaluationStatus: "Completed", evaluationOutcome: "NonConform",
      evaluationCompletedByName: null, evaluationCompletedAt: null,
      challenges: [
        {
          id: 1, organismName: "E. coli", atccNumber: "8739", challengeRole: "Primary",
          strainSource: "CV-1", initialInoculum: "50 CFU", recoveryPercent: 95,
          newMediaCount: 48, oldMediaCount: 50, referenceMediaLot: "REF-1",
          expectedMinRecoveryPercent: 50, expectedMaxRecoveryPercent: 200,
          growthObserved: null, observedDescription: null, expectedDescription: null, isTurbid: null,
          outcome: "Conform", readByName: "Reader One", readAt: "2026-10-02T21:45:00Z"
        },
        {
          id: 2, organismName: "S. aureus", atccNumber: "6538", challengeRole: "Primary",
          strainSource: "CV-2", initialInoculum: "50 CFU", recoveryPercent: 10,
          newMediaCount: 5, oldMediaCount: 50, referenceMediaLot: "REF-1",
          expectedMinRecoveryPercent: 50, expectedMaxRecoveryPercent: 200,
          growthObserved: null, observedDescription: null, expectedDescription: null, isTurbid: null,
          outcome: "NonConform", readByName: "Reader One", readAt: "2026-10-02T21:45:00Z"
        }
      ]
    };
    vi.mocked(MediaGptReportService.getById).mockResolvedValueOnce(detail);

    renderTable({
      items: [
        makeLot({ id: 1, lotNumber: "LOT-C", evaluationOutcome: "Conform" }),
        makeLot({ id: 2, lotNumber: "LOT-NC", evaluationOutcome: "NonConform" })
      ],
      totalCount: 2, page: 1, pageSize: 25
    });

    const conformBadge = screen.getByText("Conform").closest("[data-status-tone]")!;
    expect(conformBadge.getAttribute("data-status-tone")).toBe("notDetected");
    expect(conformBadge.querySelector('[data-status-shape="done"]')).toBeTruthy();

    const nonConformBadge = screen.getByText("NonConform").closest("[data-status-tone]")!;
    expect(nonConformBadge.getAttribute("data-status-tone")).toBe("detected");
    expect(nonConformBadge.querySelector('[data-status-shape="failed"]')).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /LOT-NC$/ }));
    const dialog = await screen.findByRole("dialog");
    const headerNonConform = within(dialog).getAllByText("NonConform")[0].closest("[data-status-tone]")!;
    expect(headerNonConform.getAttribute("data-status-tone")).toBe("detected");
    expect(headerNonConform.querySelector('[data-status-shape="failed"]')).toBeTruthy();

    const challengeConform = within(dialog).getByText("Conform").closest("[data-status-tone]")!;
    expect(challengeConform.getAttribute("data-status-tone")).toBe("notDetected");
    expect(challengeConform.querySelector('[data-status-shape="done"]')).toBeTruthy();
  });
});
