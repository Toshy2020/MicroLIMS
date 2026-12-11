import { toast } from "sonner";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { renderInArabic, resetLanguage } from "../../../i18n/testUtils";
import { ReferenceStrainReportService } from "../services/ReferenceStrainReportService";
import type {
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
afterEach(() => { cleanup(); localStorage.clear(); });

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
      "Cryovial Code",
      "Manufacturer",
      "Receipt Date",
      "Prep Date",
      "Expiry Date",
      "Vials Remaining",
      "Storage",
      "Approval Status",
      "Prepared By",
      "Approved By",
      "GPT Usage",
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
});
