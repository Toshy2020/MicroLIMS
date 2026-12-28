import { toast } from "sonner";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { PointerEventsCheckLevel } from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { renderInArabic, resetLanguage } from "../../../i18n/testUtils";
import { formatDateTimeWithTimeZone, formatUtcDateTime } from "../../../utils/formatDate";
import { ReferenceStrainReportService } from "../services/ReferenceStrainReportService";
import type {
  ReferenceStrainDetail,
  ReferenceStrainListItem,
  ReferenceStrainSearchParams,
  ReferenceStrainSearchResponse,
} from "../types/referenceStrainTypes";
import { ReferenceStrainResultsTable } from "./ReferenceStrainResultsTable";

vi.mock("../services/ReferenceStrainReportService", () => ({
  ReferenceStrainReportService: {
    getById: vi.fn(),
    exportCsv: vi.fn(),
    exportPdf: vi.fn(),
  },
}));

const mockedExportCsv = vi.mocked(ReferenceStrainReportService.exportCsv);

function makeStrain(
  overrides: Partial<ReferenceStrainListItem> & { id: number; cryovialCode: string }
): ReferenceStrainListItem {
  return {
    strainName: "Staphylococcus aureus",
    atccNumber: "6538",
    manufacturerName: "Microbiologics",
    sourceMaterialName: "KWIK-STIK",
    sourceMaterialBatchNumber: "M-100",
    receiptDate: "2026-09-01T00:00:00Z",
    preparedAt: "2026-09-10T00:00:00Z",
    expiryDate: "2027-09-10T00:00:00Z",
    numberOfVialsPrepared: 10,
    vialsRemaining: 8,
    storageCondition: "-80°C Freezer",
    approvalStatus: "Approved",
    isDestroyed: false,
    preparedByName: "Analyst One",
    approvedByName: "Reviewer One",
    approvedAt: "2026-09-11T00:00:00Z",
    directUsageCount: 4,
    ...overrides,
  };
}

const APPLIED_PARAMS: ReferenceStrainSearchParams = {
  search: "aureus",
  approvalStatus: "Approved",
  page: 1,
  pageSize: 25,
  sortBy: "PreparedAt",
  sortDescending: true,
};

function renderTable(
  response: ReferenceStrainSearchResponse,
  params: ReferenceStrainSearchParams = APPLIED_PARAMS
) {
  localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.DATA_EXPORT]));
  localStorage.setItem("microlims_fullname", "Dr. Ada");
  return render(
    <PinnedLightTheme>
      <MemoryRouter>
        <AuthProvider>
          <ReferenceStrainResultsTable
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

describe("ReferenceStrainResultsTable", () => {
  it("renders all columns in order", () => {
    const items = [makeStrain({ id: 1, cryovialCode: "CRYO-001" })];
    renderTable({ items, totalCount: 1, page: 1, pageSize: 25 });

    const headers = screen
      .getAllByRole("columnheader")
      .map((h) => h.textContent?.trim() ?? "")
      .filter((t) => t.length > 0);

    expect(headers).toEqual([
      "Strain / ATCC",
      "Cryovial / Mfr Batch",
      "Prepared / Expiry · Receipt",
      "Vials / Storage",
      "Status / GPT Usage",
      "Prepared / Approved",
      "Actions",
    ]);
  });

  it("preserves row sort order from results", () => {
    const items = [
      makeStrain({ id: 2, cryovialCode: "CRYO-2" }),
      makeStrain({ id: 1, cryovialCode: "CRYO-1" }),
      makeStrain({ id: 3, cryovialCode: "CRYO-3" }),
    ];
    renderTable({ items, totalCount: 3, page: 1, pageSize: 25 });

    const rows = screen.getAllByRole("row").slice(1);
    expect(within(rows[0]).getByText("CRYO-2")).toBeTruthy();
    expect(within(rows[1]).getByText("CRYO-1")).toBeTruthy();
    expect(within(rows[2]).getByText("CRYO-3")).toBeTruthy();
  });

  it("server export call ReferenceStrainReportService.exportCsv(appliedParams) is unchanged", async () => {
    const user = userEvent.setup();
    mockedExportCsv.mockResolvedValue(undefined);
    const items = [makeStrain({ id: 1, cryovialCode: "CRYO-001" })];
    renderTable({ items, totalCount: 1, page: 1, pageSize: 25 }, APPLIED_PARAMS);

    await user.click(screen.getByRole("button", { name: "Export CSV" }));

    await waitFor(() => {
      expect(mockedExportCsv).toHaveBeenCalledTimes(1);
    });
    expect(mockedExportCsv).toHaveBeenCalledWith(APPLIED_PARAMS);
  });

  it("PDF export receives only the selected records", async () => {
    const user = userEvent.setup();
    const items = [
      makeStrain({ id: 1, cryovialCode: "CRYO-SEL-001" }),
      makeStrain({ id: 2, cryovialCode: "CRYO-UNSEL-002" }),
    ];
    renderTable({ items, totalCount: 2, page: 1, pageSize: 25 });

    await user.click(screen.getByRole("checkbox", { name: "Select row 1" }));
    const pdfButton = screen.getByRole("button", { name: /Print \/ PDF View \(1\)/i });
    await user.click(pdfButton);

    expect(ReferenceStrainReportService.exportPdf).toHaveBeenCalledWith(APPLIED_PARAMS, [1], expect.any(AbortSignal));
  });

  it("renders Arabic title and column headers when language is Arabic", async () => {
    localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.DATA_EXPORT]));
    localStorage.setItem("microlims_fullname", "Dr. Ada");
    await renderInArabic(
      <MemoryRouter>
        <AuthProvider>
          <ReferenceStrainResultsTable
            results={{ items: [makeStrain({ id: 1, cryovialCode: "CRYO-AR-1" })], totalCount: 1, page: 1, pageSize: 25 }}
            loading={false}
            error={null}
            appliedParams={APPLIED_PARAMS}
            onPageChange={vi.fn()}
            onPageSizeChange={vi.fn()}
            onClearFilters={vi.fn()}
          />
        </AuthProvider>
      </MemoryRouter>,
      ["common", "reports"]
    );

    try {
      expect(document.documentElement.dir).toBe("rtl");
      expect(screen.getByText("السلالات المرجعية ودفعات مزارع العمل")).toBeTruthy();
      expect(screen.getByRole("button", { name: "تصدير CSV" })).toBeTruthy();
    } finally {
      await resetLanguage();
    }
  });

  it("renders all 50 rows when pageSize is 50 and shows exactly one pagination", async () => {
    const user = userEvent.setup();
    const items = Array.from({ length: 50 }, (_, i) =>
      makeStrain({ id: i + 1, cryovialCode: `CRYO-ROW-${i + 1}` })
    );
    const onPageChange = vi.fn();
    const onPageSizeChange = vi.fn();
    localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.DATA_EXPORT]));
    localStorage.setItem("microlims_fullname", "Dr. Ada");
    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <AuthProvider>
            <ReferenceStrainResultsTable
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
    expect(screen.getByText("CRYO-ROW-50")).toBeTruthy();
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
    vi.mocked(ReferenceStrainReportService.exportPdf)
      .mockImplementationOnce((_p, _ids, signal) => {
        signalRef = signal;
        return new Promise<void>((resolve) => { finish = resolve; });
      })
      .mockRejectedValueOnce(new Error("Strain PDF failed"));

    renderTable({ items: [makeStrain({ id: 1, cryovialCode: "CRYO-001" })], totalCount: 1, page: 1, pageSize: 25 });
    const pdfButton = screen.getByRole("button", { name: "Print / PDF View" }) as HTMLButtonElement;
    await user.dblClick(pdfButton);

    expect(ReferenceStrainReportService.exportPdf).toHaveBeenCalledTimes(1);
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
      await waitFor(() => expect(errorSpy).toHaveBeenCalledWith("Strain PDF failed"));
      expect(pdfButton.disabled).toBe(false);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("keeps CSV button name with spinner while exporting", async () => {
    const user = userEvent.setup();
    let finish!: () => void;
    mockedExportCsv.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));

    renderTable({ items: [makeStrain({ id: 1, cryovialCode: "CRYO-001" })], totalCount: 1, page: 1, pageSize: 25 });
    const csvButton = screen.getByRole("button", { name: "Export CSV" }) as HTMLButtonElement;
    await user.dblClick(csvButton);

    expect(mockedExportCsv).toHaveBeenCalledTimes(1);
    expect(csvButton.disabled).toBe(true);
    expect(within(csvButton).getByRole("progressbar")).toBeTruthy();

    finish();
    await waitFor(() => expect(csvButton.disabled).toBe(false));
    expect(within(csvButton).queryByRole("progressbar")).toBeNull();
  });

  it("shows a persistent error naming the cryovial with retry, and detail displays incubation time with zone, calendar dates, and UTC approval/read times under America/Los_Angeles", async () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const user = userEvent.setup();
    const strain = makeStrain({ id: 9, cryovialCode: "CRYO-FAIL-9" });
    const detail: ReferenceStrainDetail = {
      id: 9, cryovialCode: "CRYO-FAIL-9", strainName: "Staphylococcus aureus", atccNumber: "6538",
      sourceMaterialName: "KWIK-STIK", sourceMaterialBatchNumber: "M-100",
      sourceMaterialReceivingDate: "2026-09-01T00:00:00Z", sourceMaterialQuantityReceived: 5,
      manufacturerName: "Microbiologics", preparedAt: "2026-09-10T02:30:00Z", expiryDate: "2027-09-10T00:00:00Z",
      numberOfVialsPrepared: 10, vialsRemaining: 8, storageCondition: "-80°C",
      physicalCheckConfirmed: true, physicalCheckText: "OK",
      approvalStatus: "Approved", isDestroyed: false, preparedByName: "Analyst One",
      approvedByName: "Reviewer One", approvedAt: "2026-09-11T23:20:00Z",
      identityConfirmations: [{
        id: 1, mediaLotNumber: "TSA-1", mediaName: "TSA", incubatorName: "INC-1",
        incubationStart: "2026-09-10T09:15:00Z", incubationEnd: "2026-09-11T09:45:00Z", observationText: "Typical"
      }],
      thawHistory: [{ id: 1, thawedAt: "2026-09-12T07:30:00Z", thawedByName: "Analyst Two", notes: "GPT" }],
      directUsageLog: [{
        challengeId: 1, mediaId: 2, mediaLotNumber: "TSA-2", mediaType: "TSA", evaluationType: "GPT",
        challengeRole: "Primary", outcome: "Conform", readByName: "Reader One", readAt: "2026-09-13T22:05:00Z",
        evaluationStatus: "Completed"
      }],
      indirectUsageSummary: "None", distinctQualifiedMediaLotsCount: 1, indirectTestOrdersCount: 0
    };
    vi.mocked(ReferenceStrainReportService.getById)
      .mockRejectedValueOnce(new Error("Server error"))
      .mockResolvedValueOnce(detail);

    renderTable({ items: [strain], totalCount: 1, page: 1, pageSize: 25 });
    await user.click(screen.getByRole("button", { name: /CRYO-FAIL-9$/ }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("CRYO-FAIL-9");
    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    const dialog = await screen.findByRole("dialog");
    expect(ReferenceStrainReportService.getById).toHaveBeenCalledTimes(2);
    expect(within(dialog).getByText(/01 Sept 2026/)).toBeTruthy();
    expect(within(dialog).getByText(/Exp: 10 Sept 2027/)).toBeTruthy();
    expect(within(dialog).getByText(`${formatDateTimeWithTimeZone("2026-09-10T09:15:00Z")} – ${formatDateTimeWithTimeZone("2026-09-11T09:45:00Z")}`)).toBeTruthy();
    expect(within(dialog).getByText(formatDateTimeWithTimeZone("2026-09-12T07:30:00Z"))).toBeTruthy();
    expect(within(dialog).getByText(/11 Sept 2026, 23:20 UTC/)).toBeTruthy();
    expect(within(dialog).getByText(/13 Sept 2026, 22:05 UTC/)).toBeTruthy();
  });

  it("ignores a late older detail response so it does not open or replace the newer cryovial", async () => {
    const user = userEvent.setup();
    let resolveFirst!: (value: ReferenceStrainDetail) => void;
    let resolveSecond!: (value: ReferenceStrainDetail) => void;
    const makeDetail = (id: number, cryovialCode: string): ReferenceStrainDetail => ({
      id, cryovialCode, strainName: "E. coli", atccNumber: "8739",
      sourceMaterialName: "KWIK-STIK", sourceMaterialBatchNumber: "M-1",
      sourceMaterialReceivingDate: "2026-09-01T00:00:00Z", sourceMaterialQuantityReceived: 5,
      manufacturerName: "Microbiologics", preparedAt: "2026-09-10T08:00:00Z", expiryDate: "2027-09-10T00:00:00Z",
      numberOfVialsPrepared: 10, vialsRemaining: 8, storageCondition: "-80°C",
      physicalCheckConfirmed: true, physicalCheckText: "",
      approvalStatus: "Approved", isDestroyed: false, preparedByName: "Analyst One",
      approvedByName: null, approvedAt: null,
      identityConfirmations: [], thawHistory: [], directUsageLog: [],
      indirectUsageSummary: "", distinctQualifiedMediaLotsCount: 0, indirectTestOrdersCount: 0
    });
    vi.mocked(ReferenceStrainReportService.getById)
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }))
      .mockImplementationOnce(() => new Promise((r) => { resolveSecond = r; }));

    renderTable({
      items: [makeStrain({ id: 1, cryovialCode: "CRYO-OLD" }), makeStrain({ id: 2, cryovialCode: "CRYO-NEW" })],
      totalCount: 2, page: 1, pageSize: 25
    });

    await user.click(screen.getByRole("button", { name: /CRYO-OLD$/ }));
    await user.click(screen.getByRole("button", { name: /CRYO-NEW$/ }));

    await act(async () => {
      resolveSecond(makeDetail(2, "CRYO-NEW"));
      await Promise.resolve();
    });
    expect(within(await screen.findByRole("dialog")).getByText("CRYO-NEW")).toBeTruthy();

    await act(async () => {
      resolveFirst(makeDetail(1, "CRYO-OLD"));
      await Promise.resolve();
    });
    expect(within(screen.getByRole("dialog")).getByText("CRYO-NEW")).toBeTruthy();
    expect(within(screen.getByRole("dialog")).queryByText("CRYO-OLD")).toBeNull();
  });

  it("shows receipt and expiry dates as calendar days under America/Los_Angeles, preparedAt with zone, and approvedAt in UTC", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const strain = makeStrain({
      id: 1, cryovialCode: "CRYO-TZ",
      receiptDate: "2026-09-01T00:00:00Z",
      preparedAt: "2026-09-10T02:30:00Z",
      expiryDate: "2027-09-10T00:00:00Z",
      approvedAt: "2026-09-11T23:15:00Z"
    });
    renderTable({ items: [strain], totalCount: 1, page: 1, pageSize: 25 });

    expect(screen.getByText("01 Sept 2026")).toBeTruthy();
    expect(screen.getByText("10 Sept 2027")).toBeTruthy();
    expect(screen.getByText(formatDateTimeWithTimeZone(strain.preparedAt))).toBeTruthy();
    expect(screen.getByText(formatUtcDateTime(strain.approvedAt))).toBeTruthy();
    expect(screen.getByText("11 Sept 2026, 23:15 UTC")).toBeTruthy();
  });

  it("renders a dash for 0001 sentinel dates in ReferenceStrainDetailDialog", async () => {
    const user = userEvent.setup();
    const strain = makeStrain({
      id: 15, cryovialCode: "CRYO-ZERO",
      receiptDate: "0001-01-01T00:00:00Z",
      preparedAt: "0001-01-01T00:00:00Z",
      expiryDate: "0001-01-01T00:00:00Z",
      approvedAt: null
    });
    const detail: ReferenceStrainDetail = {
      id: 15, cryovialCode: "CRYO-ZERO", strainName: "E. coli", atccNumber: "8739",
      sourceMaterialName: "KWIK-STIK", sourceMaterialBatchNumber: "M-1",
      sourceMaterialReceivingDate: "0001-01-01T00:00:00Z", sourceMaterialQuantityReceived: 5,
      manufacturerName: "Microbiologics", preparedAt: "0001-01-01T00:00:00Z", expiryDate: "0001-01-01T00:00:00Z",
      numberOfVialsPrepared: 10, vialsRemaining: 8, storageCondition: "-80°C",
      physicalCheckConfirmed: true, physicalCheckText: "",
      approvalStatus: "PendingReview", isDestroyed: false, preparedByName: "Analyst One",
      approvedByName: null, approvedAt: null,
      identityConfirmations: [{
        id: 1, mediaLotNumber: "TSA-1", mediaName: "TSA", incubatorName: "INC-1",
        incubationStart: "0001-01-01T00:00:00Z", incubationEnd: "0001-01-01T00:00:00Z", observationText: "OK"
      }],
      thawHistory: [], directUsageLog: [],
      indirectUsageSummary: "", distinctQualifiedMediaLotsCount: 0, indirectTestOrdersCount: 0
    };
    vi.mocked(ReferenceStrainReportService.getById).mockResolvedValueOnce(detail);

    renderTable({ items: [strain], totalCount: 1, page: 1, pageSize: 25 });
    await user.click(screen.getByRole("button", { name: /CRYO-ZERO$/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("— • Exp: —")).toBeTruthy();
    expect(within(dialog).getByText("— – —")).toBeTruthy();
    expect(dialog.textContent).not.toContain("0001");
  });

  it.each([
    ["search", { ...APPLIED_PARAMS, search: "other" }],
    ["page", { ...APPLIED_PARAMS, page: 2 }],
    ["pageSize", { ...APPLIED_PARAMS, pageSize: 50 }],
    ["sort", { ...APPLIED_PARAMS, sortBy: "ExpiryDate" }],
  ] as const)("drops a running detail request and clears an old error when %s changes", async (_label, nextParams) => {
    const user = userEvent.setup();
    let resolvePending!: (value: ReferenceStrainDetail) => void;
    let rejectPending!: (err: unknown) => void;
    const detail: ReferenceStrainDetail = {
      id: 1, cryovialCode: "CRYO-SLOW", strainName: "E. coli", atccNumber: "8739",
      sourceMaterialName: "KWIK-STIK", sourceMaterialBatchNumber: "M-1",
      sourceMaterialReceivingDate: "2026-09-01T00:00:00Z", sourceMaterialQuantityReceived: 5,
      manufacturerName: "Microbiologics", preparedAt: "2026-09-10T08:00:00Z", expiryDate: "2027-09-10T00:00:00Z",
      numberOfVialsPrepared: 10, vialsRemaining: 8, storageCondition: "-80°C",
      physicalCheckConfirmed: true, physicalCheckText: "",
      approvalStatus: "Approved", isDestroyed: false, preparedByName: "Analyst One",
      approvedByName: null, approvedAt: null,
      identityConfirmations: [], thawHistory: [], directUsageLog: [],
      indirectUsageSummary: "", distinctQualifiedMediaLotsCount: 0, indirectTestOrdersCount: 0
    };
    const response = { items: [makeStrain({ id: 1, cryovialCode: "CRYO-SLOW" })], totalCount: 1, page: 1, pageSize: 25 };

    // 1. Old error clears when query changes
    vi.mocked(ReferenceStrainReportService.getById).mockRejectedValueOnce(new Error("fail"));
    const view = renderTable(response, APPLIED_PARAMS);
    await user.click(screen.getByRole("button", { name: /CRYO-SLOW$/ }));
    expect(await screen.findByRole("alert")).toBeTruthy();

    view.rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <AuthProvider>
            <ReferenceStrainResultsTable
              results={response} loading={false} error={null} appliedParams={nextParams}
              onPageChange={vi.fn()} onPageSizeChange={vi.fn()} onClearFilters={vi.fn()}
            />
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );
    expect(screen.queryByRole("alert")).toBeNull();

    // 2. Slow success arriving after query change does not open dialog
    vi.mocked(ReferenceStrainReportService.getById).mockImplementationOnce(() => new Promise((r) => { resolvePending = r; }));
    await user.click(screen.getByRole("button", { name: /CRYO-SLOW$/ }));
    view.rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <AuthProvider>
            <ReferenceStrainResultsTable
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
    vi.mocked(ReferenceStrainReportService.getById).mockImplementationOnce(() => new Promise((_r, j) => { rejectPending = j; }));
    await user.click(screen.getByRole("button", { name: /CRYO-SLOW$/ }));
    view.rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <AuthProvider>
            <ReferenceStrainResultsTable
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
    const makeDetail = (id: number, cryovialCode: string): ReferenceStrainDetail => ({
      id, cryovialCode, strainName: "E. coli", atccNumber: "8739",
      sourceMaterialName: "KWIK-STIK", sourceMaterialBatchNumber: "M-1",
      sourceMaterialReceivingDate: "2026-09-01T00:00:00Z", sourceMaterialQuantityReceived: 5,
      manufacturerName: "Microbiologics", preparedAt: "2026-09-10T08:00:00Z", expiryDate: "2027-09-10T00:00:00Z",
      numberOfVialsPrepared: 10, vialsRemaining: 8, storageCondition: "-80°C",
      physicalCheckConfirmed: true, physicalCheckText: "",
      approvalStatus: "Approved", isDestroyed: false, preparedByName: "Analyst One",
      approvedByName: null, approvedAt: null,
      identityConfirmations: [], thawHistory: [], directUsageLog: [],
      indirectUsageSummary: "", distinctQualifiedMediaLotsCount: 0, indirectTestOrdersCount: 0
    });
    let resolveSlow!: (value: ReferenceStrainDetail) => void;
    vi.mocked(ReferenceStrainReportService.getById)
      .mockResolvedValueOnce(makeDetail(1, "CRYO-ONE"))
      .mockImplementationOnce(() => new Promise((r) => { resolveSlow = r; }));

    const view = renderTable({
      items: [makeStrain({ id: 1, cryovialCode: "CRYO-ONE" }), makeStrain({ id: 2, cryovialCode: "CRYO-TWO" })],
      totalCount: 2, page: 1, pageSize: 25
    });

    await user.click(screen.getByRole("button", { name: /CRYO-ONE$/ }));
    const dialog = await screen.findByRole("dialog");
    const bgUser = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    void bgUser.click(screen.getByRole("button", { name: /CRYO-TWO$/, hidden: true }));
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await act(async () => {
      resolveSlow(makeDetail(2, "CRYO-TWO"));
      await Promise.resolve();
    });
    expect(screen.queryByRole("dialog")).toBeNull();

    let resolveUnmount!: (value: ReferenceStrainDetail) => void;
    vi.mocked(ReferenceStrainReportService.getById).mockImplementationOnce(() => new Promise((r) => { resolveUnmount = r; }));
    await user.click(screen.getByRole("button", { name: /CRYO-ONE$/ }));
    view.unmount();
    await act(async () => {
      resolveUnmount(makeDetail(1, "CRYO-ONE"));
      await Promise.resolve();
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows Destroyed in red with ended icon and Conform/NonConform outcomes in green/red with icons in detail dialog", async () => {
    const user = userEvent.setup();
    const detail: ReferenceStrainDetail = {
      id: 20, cryovialCode: "CRYO-DEST", strainName: "E. coli", atccNumber: "8739",
      sourceMaterialName: "KWIK-STIK", sourceMaterialBatchNumber: "M-1",
      sourceMaterialReceivingDate: "2026-09-01T00:00:00Z", sourceMaterialQuantityReceived: 5,
      manufacturerName: "Microbiologics", preparedAt: "2026-09-10T08:00:00Z", expiryDate: "2027-09-10T00:00:00Z",
      numberOfVialsPrepared: 10, vialsRemaining: 0, storageCondition: "-80°C",
      physicalCheckConfirmed: true, physicalCheckText: "",
      approvalStatus: "Approved", isDestroyed: true, preparedByName: "Analyst One",
      approvedByName: null, approvedAt: null,
      identityConfirmations: [], thawHistory: [],
      directUsageLog: [
        {
          challengeId: 1, mediaId: 2, mediaLotNumber: "TSA-1", mediaType: "TSA", evaluationType: "GPT",
          challengeRole: "Primary", outcome: "Conform", readByName: "Reader One", readAt: "2026-09-13T22:05:00Z",
          evaluationStatus: "Completed"
        },
        {
          challengeId: 2, mediaId: 3, mediaLotNumber: "TSA-2", mediaType: "TSA", evaluationType: "GPT",
          challengeRole: "Primary", outcome: "NonConform", readByName: "Reader One", readAt: "2026-09-14T22:05:00Z",
          evaluationStatus: "Completed"
        }
      ],
      indirectUsageSummary: "", distinctQualifiedMediaLotsCount: 0, indirectTestOrdersCount: 0
    };
    vi.mocked(ReferenceStrainReportService.getById).mockResolvedValueOnce(detail);

    renderTable({
      items: [makeStrain({ id: 20, cryovialCode: "CRYO-DEST", isDestroyed: true, vialsRemaining: 0 })],
      totalCount: 1, page: 1, pageSize: 25
    });

    await user.click(screen.getByRole("button", { name: /CRYO-DEST$/ }));
    const dialog = await screen.findByRole("dialog");

    const destroyedBadge = within(dialog).getByText("Destroyed").closest("[data-status-tone]")!;
    expect(destroyedBadge.getAttribute("data-status-tone")).toBe("detected");
    expect(destroyedBadge.querySelector('[data-status-shape="ended"]')).toBeTruthy();

    const conformBadge = within(dialog).getByText("Conform").closest("[data-status-tone]")!;
    expect(conformBadge.getAttribute("data-status-tone")).toBe("notDetected");
    expect(conformBadge.querySelector('[data-status-shape="done"]')).toBeTruthy();

    const nonConformBadge = within(dialog).getByText("NonConform").closest("[data-status-tone]")!;
    expect(nonConformBadge.getAttribute("data-status-tone")).toBe("detected");
    expect(nonConformBadge.querySelector('[data-status-shape="failed"]')).toBeTruthy();
  });
});
