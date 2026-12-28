import { toast } from "sonner";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { ReportingService } from "../services/ReportingService";
import type {
  ResultRecordItem,
  ResultRecordSearchParams,
  ResultRecordSearchResponse,
} from "../types/reportingTypes";
import { ReportResultsTable } from "./ReportResultsTable";

vi.mock("../services/ReportingService", () => ({
  ReportingService: {
    exportPdf: vi.fn(),
    exportSelectedCsv: vi.fn(),
    exportCsv: vi.fn(),
  },
}));

function makeRecord(overrides: Partial<ResultRecordItem> & { id: number; referenceNumber: string }): ResultRecordItem {
  return {
    sampleId: overrides.id,
    testOrderId: overrides.id * 10,
    sourceTable: "CountTestReading",
    sourceId: overrides.id,
    round: 1,
    category: "FinishedProduct",
    subjectName: "Paracetamol 500mg",
    subjectDetail: "Line 1",
    batchNumber: "B-100",
    controlNumber: "C-100",
    testCode: "TAMC",
    testDisplayName: "Total Aerobic Microbial Count",
    resultKind: "Quantitative",
    numericValue: 10,
    reportedValue: "10",
    unit: "CFU/g",
    isBelowDetectionLimit: false,
    detectionLimit: null,
    alertLimit: "50",
    actionLimit: "100",
    specLimit: "1000",
    resultLevel: "WithinLimit",
    resultEnteredAt: "2026-10-01T10:15:00Z",
    resultEnteredByUserId: 1,
    resultEnteredByName: "Analyst One",
    sampleStatus: "Approved",
    approvalStatus: "Approved",
    approvedByUserId: 2,
    approvedByName: "Reviewer One",
    approvedAt: "2026-10-02T12:00:00Z",
    ...overrides,
  };
}

const APPLIED_PARAMS: ResultRecordSearchParams = {
  search: "TAMC",
  category: "FinishedProduct",
  page: 1,
  pageSize: 25,
  sortBy: "ResultEnteredAt",
  sortDescending: true,
};

function renderTable(
  response: ResultRecordSearchResponse,
  params: ResultRecordSearchParams = APPLIED_PARAMS
) {
  localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.DATA_EXPORT]));
  localStorage.setItem("microlims_fullname", "Dr. Ada");
  return render(
    <PinnedLightTheme>
      <MemoryRouter>
        <AuthProvider>
          <ReportResultsTable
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
afterEach(() => { cleanup(); localStorage.clear(); });

describe("ReportResultsTable", () => {
  it("renders all columns in order and toggles column visibility from the Columns menu", async () => {
    const user = userEvent.setup();
    const items = [makeRecord({ id: 1, referenceNumber: "FP-001" })];
    renderTable({ items, totalCount: 1, page: 1, pageSize: 25 });

    const headers = screen
      .getAllByRole("columnheader")
      .map((h) => h.textContent?.trim() ?? "")
      .filter((t) => t.length > 0 && t !== "Actions");

    expect(headers).toEqual([
      "Sample / Entered",
      "Item/Location",
      "Type / Test",
      "Result (unit)",
      "Result Level / Status",
      "Approved By / Date",
    ]);
    expect(screen.getByText("10 CFU/g")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Columns" }));
    await user.click(screen.getByRole("menuitem", { name: "Unit" }));
    await user.keyboard("{Escape}");

    const afterHideUnit = screen
      .getAllByRole("columnheader")
      .map((h) => h.textContent?.trim() ?? "")
      .filter((t) => t.length > 0 && t !== "Actions");
    expect(afterHideUnit).toContain("Result");
    expect(afterHideUnit).not.toContain("Result (unit)");
    expect(screen.getByText("10")).toBeTruthy();
    expect(screen.queryByText("10 CFU/g")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Columns" }));
    await user.click(screen.getByRole("menuitem", { name: "Result" }));
    await user.keyboard("{Escape}");

    const afterHideBoth = screen
      .getAllByRole("columnheader")
      .map((h) => h.textContent?.trim() ?? "")
      .filter((t) => t.length > 0 && t !== "Actions");
    expect(afterHideBoth).not.toContain("Result");
    expect(afterHideBoth).not.toContain("Result (unit)");
  });

  it("preserves row sort order from results", () => {
    const items = [
      makeRecord({ id: 2, referenceNumber: "FP-002" }),
      makeRecord({ id: 1, referenceNumber: "FP-001" }),
      makeRecord({ id: 3, referenceNumber: "FP-003" }),
    ];
    renderTable({ items, totalCount: 3, page: 1, pageSize: 25 });

    const rows = screen.getAllByRole("row").slice(1);
    expect(within(rows[0]).getByText("FP-002")).toBeTruthy();
    expect(within(rows[1]).getByText("FP-001")).toBeTruthy();
    expect(within(rows[2]).getByText("FP-003")).toBeTruthy();
  });

  it("rows are selectable only when approvalStatus === Approved", async () => {
    const user = userEvent.setup();
    const items = [
      makeRecord({ id: 101, referenceNumber: "FP-101", approvalStatus: "Approved" }),
      makeRecord({ id: 102, referenceNumber: "FP-102", approvalStatus: "Pending" }),
      makeRecord({ id: 103, referenceNumber: "FP-103", approvalStatus: "Rejected" }),
    ];
    renderTable({ items, totalCount: 3, page: 1, pageSize: 25 });

    const cb101 = screen.getByRole("checkbox", { name: "Select row 101" }) as HTMLInputElement;
    const cb102 = screen.getByRole("checkbox", { name: "Select row 102" }) as HTMLInputElement;
    const cb103 = screen.getByRole("checkbox", { name: "Select row 103" }) as HTMLInputElement;

    expect(cb101.disabled).toBe(false);
    expect(cb102.disabled).toBe(true);
    expect(cb103.disabled).toBe(true);

    const selectAllOnPage = screen.getByRole("checkbox", { name: /select all rows/i });
    await user.click(selectAllOnPage);

    expect(cb101.checked).toBe(true);
    expect(cb102.checked).toBe(false);
    expect(cb103.checked).toBe(false);
    expect(screen.getByText(/1 selected/i)).toBeTruthy();
  });

  it("requests a server PDF for all matching results", async () => {
    const user = userEvent.setup();
    renderTable({ items: [makeRecord({ id: 1, referenceNumber: "FP-1" })], totalCount: 110, page: 1, pageSize: 25 });
    await user.click(screen.getByRole("checkbox", { name: /select all rows/i }));
    await user.click(screen.getByRole("button", { name: /^select all .* matching/i }));
    await user.click(screen.getByRole("button", { name: "Export Selected PDF" }));
    expect(ReportingService.exportPdf).toHaveBeenCalledWith(APPLIED_PARAMS, null, "all", expect.any(AbortSignal));
  });

  it("server export call ReportingService.exportCsv(appliedParams) is unchanged", async () => {
    const user = userEvent.setup();
    vi.mocked(ReportingService.exportCsv).mockResolvedValue(undefined);
    const items = [makeRecord({ id: 1, referenceNumber: "FP-001" })];
    renderTable({ items, totalCount: 1, page: 1, pageSize: 25 }, APPLIED_PARAMS);

    await user.click(screen.getByRole("button", { name: "Export CSV" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(ReportingService.exportCsv).toHaveBeenCalledTimes(1);
    });
    expect(ReportingService.exportCsv).toHaveBeenCalledWith(APPLIED_PARAMS);
  });

  it("requests a server PDF for the page and separately for selected records", async () => {
    const user = userEvent.setup();
    const items = [makeRecord({ id: 101, referenceNumber: "FP-101" }), makeRecord({ id: 102, referenceNumber: "FP-102" })];
    renderTable({ items, totalCount: 2, page: 1, pageSize: 25 });
    await user.click(screen.getByRole("button", { name: "Export PDF" }));
    expect(ReportingService.exportPdf).toHaveBeenCalledWith(APPLIED_PARAMS, null, "page", expect.any(AbortSignal));
    await user.click(screen.getByRole("checkbox", { name: "Select row 101" }));
    await user.click(screen.getByRole("button", { name: "Export Selected PDF" }));
    expect(ReportingService.exportPdf).toHaveBeenCalledWith(APPLIED_PARAMS, [101], "selected", expect.any(AbortSignal));
  });

  it("shows the server error when a PDF request fails", async () => {
    const reportError = vi.spyOn(toast, "error").mockImplementation(() => "");
    try {
      vi.mocked(ReportingService.exportPdf).mockRejectedValueOnce(new Error("Report unavailable"));
      renderTable({ items: [makeRecord({ id: 1, referenceNumber: "FP-1" })], totalCount: 1, page: 1, pageSize: 25 });
      await userEvent.setup().click(screen.getByRole("button", { name: "Export PDF" }));
      await waitFor(() => expect(reportError).toHaveBeenCalledWith("Report unavailable"));
    } finally {
      reportError.mockRestore();
    }
  });

  it("requests server CSV using the scoped record IDs", async () => {
    const user = userEvent.setup();
    const items = [makeRecord({ id: 101, referenceNumber: "FP-101" })];
    renderTable({ items, totalCount: 1, page: 1, pageSize: 25 });
    await user.click(screen.getByRole("checkbox", { name: "Select row 101" }));
    await user.click(screen.getByRole("button", { name: "Export Selected CSV" }));
    expect(ReportingService.exportSelectedCsv).toHaveBeenCalledWith(APPLIED_PARAMS, [101], expect.any(AbortSignal));
  });

  it("renders all 50 rows when pageSize is 50 and shows exactly one pagination", async () => {
    const user = userEvent.setup();
    const items = Array.from({ length: 50 }, (_, i) =>
      makeRecord({ id: i + 1, referenceNumber: `FP-ROW-${i + 1}` })
    );
    const onPageChange = vi.fn();
    const onPageSizeChange = vi.fn();
    localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.DATA_EXPORT]));
    localStorage.setItem("microlims_fullname", "Dr. Ada");
    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <AuthProvider>
            <ReportResultsTable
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
    expect(screen.getByText("FP-ROW-50")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /next page/i })).toHaveLength(1);
    expect(screen.getAllByRole("combobox", { name: /rows per page/i })).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: /next page/i }));
    expect(onPageChange).toHaveBeenCalledWith(2);

    await user.click(screen.getByRole("combobox", { name: /rows per page/i }));
    await user.click(screen.getByRole("option", { name: "100" }));
    expect(onPageSizeChange).toHaveBeenCalledWith(100);
  });

  it("ignores double clicks without aborting, shows busy spinner while running, then clears", async () => {
    const user = userEvent.setup();
    let finish!: () => void;
    let capturedSignal: AbortSignal | undefined;
    vi.mocked(ReportingService.exportPdf).mockImplementationOnce((_f, _ids, _m, signal) => {
      capturedSignal = signal;
      return new Promise<void>((resolve) => { finish = resolve; });
    });

    renderTable({ items: [makeRecord({ id: 1, referenceNumber: "FP-1" })], totalCount: 1, page: 1, pageSize: 25 });
    const button = screen.getByRole("button", { name: "Export PDF" }) as HTMLButtonElement;
    await user.dblClick(button);

    expect(ReportingService.exportPdf).toHaveBeenCalledTimes(1);
    expect(capturedSignal?.aborted).toBe(false);
    expect(button.disabled).toBe(true);
    expect(within(button).getByRole("progressbar")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Export PDF" })).toBe(button);

    finish();
    await waitFor(() => expect(button.disabled).toBe(false));
    expect(within(button).queryByRole("progressbar")).toBeNull();
  });

  it("shows result entered and approval times in UTC", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    try {
      renderTable({
        items: [makeRecord({
          id: 1, referenceNumber: "FP-UTC",
          resultEnteredAt: "2026-10-01T22:15:00Z",
          approvedAt: "2026-10-02T23:30:00Z"
        })],
        totalCount: 1, page: 1, pageSize: 25
      });
      expect(screen.getByText("01 Oct 2026, 22:15 UTC")).toBeTruthy();
      expect(screen.getByText("02 Oct 2026, 23:30 UTC")).toBeTruthy();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
