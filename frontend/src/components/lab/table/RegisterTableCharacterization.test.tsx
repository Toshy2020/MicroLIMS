import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "sonner";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { RegisterTable, type RegisterColumn } from "../RegisterTable";
import type { BulkAction } from "./BulkActionBar";
import { exportLogService } from "./services/exportLogService";
import { tableViewService, type TableViewDto } from "./services/tableViewService";
import { TableToolbar } from "./TableToolbar";
import { useRowSelection } from "./useRowSelection";
import { useTableState } from "./useTableState";

vi.mock("./services/exportLogService", () => ({
  exportLogService: {
    log: vi.fn(),
  },
}));

vi.mock("./services/tableViewService", () => ({
  tableViewService: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    setDefault: vi.fn(),
  },
}));

const mockedLog = vi.mocked(exportLogService.log);
const mockedViewsList = vi.mocked(tableViewService.list);

interface EquipmentRow {
  code: string;
  instrumentType: string;
  status: string;
  location: string | null;
  sortRank?: number | null;
  exportNote?: string;
}

const COLUMNS: RegisterColumn<EquipmentRow>[] = [
  { key: "code", label: "Code", sortable: true, nowrap: true },
  { key: "instrumentType", label: "Type", sortable: true, exportLabel: "Instrument Type" },
  { key: "status", label: "Status", sortable: true, exportValue: (r) => r.exportNote ?? r.status },
  { key: "location", label: "Location", sortable: true },
];

function makeEquipmentRows(count: number): EquipmentRow[] {
  return Array.from({ length: count }, (_, i) => ({
    code: `EQ-${String(i + 1).padStart(3, "0")}`,
    instrumentType: i % 2 === 0 ? "HPLC" : "Balance",
    status: i % 3 === 0 ? "Due" : "Active",
    location: `Lab ${String.fromCharCode(65 + (i % 5))}`,
    sortRank: count - i,
    exportNote: `${i % 3 === 0 ? "Due" : "Active"} (note ${i + 1})`,
  }));
}

function renderWithProviders(
  ui: React.ReactElement,
  initialEntries: string[] = ["/"],
  permissions: string[] = [PERMISSIONS.DATA_EXPORT]
) {
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
  return render(
    <PinnedLightTheme>
      <MemoryRouter initialEntries={initialEntries}>
        <AuthProvider>
          <Toaster />
          {ui}
        </AuthProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

function EquipmentHarness({
  rows,
  bulkActions,
  loadAllMatching,
  totalMatching,
  exportLabel,
  isSelectable,
  alwaysSelectable,
  showToolbar = true,
  filterRows = false,
}: {
  rows: EquipmentRow[];
  bulkActions?: BulkAction<string | number>[];
  loadAllMatching?: () => Promise<EquipmentRow[]>;
  totalMatching?: number;
  exportLabel?: string;
  isSelectable?: (row: EquipmentRow) => boolean;
  alwaysSelectable?: boolean;
  showToolbar?: boolean;
  filterRows?: boolean;
}) {
  const ts = useTableState("inventory.equipment", {
    columns: ["code", "instrumentType", "status", "location"],
  });
  const selection = useRowSelection<string | number>(
    `${JSON.stringify(ts.state.filters)}|${ts.state.search}`
  );
  const displayedRows = filterRows
    ? rows.filter((r) => {
        const statusFilter = ts.state.filters.status;
        if (typeof statusFilter === "string" && statusFilter && r.status !== statusFilter) {
          return false;
        }
        const q = ts.state.search.trim().toLowerCase();
        if (q && !`${r.code} ${r.instrumentType} ${r.status} ${r.location ?? ""}`.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      })
    : rows;

  return (
    <RegisterTable
      tableKey="inventory.equipment"
      tableState={ts}
      toolbar={showToolbar ? <TableToolbar tableKey="inventory.equipment" tableState={ts} /> : undefined}
      columns={COLUMNS}
      rows={displayedRows}
      getRowId={(r) => r.code}
      empty={{ title: "No equipment" }}
      selection={selection}
      isSelectable={isSelectable}
      bulkActions={bulkActions}
      totalMatching={totalMatching}
      loadAllMatching={loadAllMatching}
      exportLabel={exportLabel}
      alwaysSelectable={alwaysSelectable}
    />
  );
}

let downloadedBlobs: Blob[] = [];
let createObjectUrlSpy: ReturnType<typeof vi.spyOn>;
let revokeObjectUrlSpy: ReturnType<typeof vi.spyOn>;
let anchorClickSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  mockedViewsList.mockResolvedValue([]);
  downloadedBlobs = [];
  createObjectUrlSpy = vi
    .spyOn(URL, "createObjectURL")
    .mockImplementation((obj: Blob | MediaSource) => {
      if (obj instanceof Blob) downloadedBlobs.push(obj);
      return "blob:mock-url";
    });
  revokeObjectUrlSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  createObjectUrlSpy.mockRestore();
  revokeObjectUrlSpy.mockRestore();
  anchorClickSpy.mockRestore();
});

async function readBlobText(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
}

describe("RegisterTable characterization", () => {
  describe("sorting edge cases", () => {
    it("keeps empty, null and undefined values last in both ascending and descending order", async () => {
      const user = userEvent.setup();
      const rows: EquipmentRow[] = [
        { code: "EQ-1", instrumentType: "HPLC", status: "Active", location: null },
        { code: "EQ-2", instrumentType: "HPLC", status: "Active", location: "Lab B" },
        { code: "EQ-3", instrumentType: "HPLC", status: "Active", location: "" },
        { code: "EQ-4", instrumentType: "HPLC", status: "Active", location: "Lab A" },
        { code: "EQ-5", instrumentType: "HPLC", status: "Active" } as EquipmentRow,
      ];

      renderWithProviders(
        <RegisterTable
          columns={COLUMNS}
          rows={rows}
          getRowId={(r) => r.code}
          empty={{ title: "No equipment" }}
        />
      );

      const locationSort = within(screen.getByRole("columnheader", { name: "Location" })).getByRole("button");
      const getCodes = () =>
        screen.getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[0].textContent);

      await user.click(locationSort);
      expect(getCodes()).toEqual(["EQ-4", "EQ-2", "EQ-1", "EQ-3", "EQ-5"]);

      await user.click(locationSort);
      expect(getCodes()).toEqual(["EQ-2", "EQ-4", "EQ-1", "EQ-3", "EQ-5"]);
    });

    it("uses numeric comparison and custom sortValue, and resets direction when switching columns", async () => {
      const user = userEvent.setup();
      const rows: Array<{ id: number; code: string; value: number }> = [
        { id: 1, code: "A-10", value: 100 },
        { id: 2, code: "A-2", value: 2 },
        { id: 3, code: "A-1", value: 50 },
      ];
      const cols: RegisterColumn<{ id: number; code: string; value: number }>[] = [
        { key: "code", label: "Code", sortable: true },
        { key: "value", label: "Value", sortable: true, numeric: true, sortValue: (r) => -r.value },
      ];

      renderWithProviders(
        <RegisterTable columns={cols} rows={rows} getRowId={(r) => r.id} empty={{ title: "None" }} />
      );

      const getCodes = () =>
        screen.getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[0].textContent);

      const codeSort = within(screen.getByRole("columnheader", { name: "Code" })).getByRole("button");
      await user.click(codeSort);
      expect(getCodes()).toEqual(["A-1", "A-2", "A-10"]);

      await user.click(codeSort);
      expect(getCodes()).toEqual(["A-10", "A-2", "A-1"]);

      const valueSort = within(screen.getByRole("columnheader", { name: "Value" })).getByRole("button");
      await user.click(valueSort);
      expect(screen.getByRole("columnheader", { name: "Value" }).getAttribute("aria-sort")).toBe("ascending");
      // sortValue is the negative of the shown value, so the largest value comes first.
      expect(getCodes()).toEqual(["A-10", "A-1", "A-2"]);
    });
  });

  describe("selection across pages and bulk actions", () => {
    it("preserves individual selections when paging forward and back and scopes header checkbox to current page", async () => {
      const user = userEvent.setup();
      const rows = makeEquipmentRows(30);
      renderWithProviders(<EquipmentHarness rows={rows} />);

      await user.click(screen.getByRole("checkbox", { name: "Select row EQ-001" }));
      expect(screen.getByRole("status").textContent).toContain("1");

      await user.click(screen.getByRole("button", { name: "Go to next page" }));
      expect(screen.getByText("26–30 of 30")).toBeTruthy();

      const page2Header = screen.getByRole("checkbox", { name: "Select all rows on page" }) as HTMLInputElement;
      expect(page2Header.checked).toBe(false);
      expect(page2Header.indeterminate).toBe(false);

      await user.click(screen.getByRole("checkbox", { name: "Select row EQ-026" }));
      expect(page2Header.indeterminate).toBe(true);
      expect(screen.getByRole("status").textContent).toContain("2");

      await user.click(screen.getByRole("button", { name: "Go to previous page" }));
      expect((screen.getByRole("checkbox", { name: "Select row EQ-001" }) as HTMLInputElement).checked).toBe(true);
      expect((screen.getByRole("checkbox", { name: "Select row EQ-002" }) as HTMLInputElement).checked).toBe(false);
    });

    it("skips unselectable rows when toggling page and respects alwaysSelectable without permissions", async () => {
      const user = userEvent.setup();
      const rows = makeEquipmentRows(3);
      const { unmount } = renderWithProviders(
        <EquipmentHarness rows={rows} isSelectable={(r) => r.code !== "EQ-002"} />
      );

      expect((screen.getByRole("checkbox", { name: "Select row EQ-002" }) as HTMLInputElement).disabled).toBe(true);
      await user.click(screen.getByRole("checkbox", { name: "Select all rows on page" }));
      expect((screen.getByRole("checkbox", { name: "Select row EQ-001" }) as HTMLInputElement).checked).toBe(true);
      expect((screen.getByRole("checkbox", { name: "Select row EQ-002" }) as HTMLInputElement).checked).toBe(false);
      expect((screen.getByRole("checkbox", { name: "Select row EQ-003" }) as HTMLInputElement).checked).toBe(true);
      unmount();

      renderWithProviders(<EquipmentHarness rows={rows} alwaysSelectable />, ["/"], []);
      expect(screen.getByRole("checkbox", { name: "Select all rows on page" })).toBeTruthy();
    });
  });

  describe("export with filters, search, exportLabel, exportValue and loadAllMatching", () => {
    it("passes active filters and search to exportLogService and CSV header, and uses exportLabel and exportValue", async () => {
      const user = userEvent.setup();
      mockedLog.mockResolvedValue({
        exportId: 42,
        serverTimeUtc: "2026-12-23T09:00:00Z",
        timeZoneId: "UTC",
        exportedBy: "Test User",
      });
      const rows = makeEquipmentRows(3);
      renderWithProviders(
        <EquipmentHarness rows={rows} exportLabel="Download CSV" filterRows />,
        ["/?f.status=Due&q=EQ-001"]
      );

      await user.click(screen.getByRole("checkbox", { name: "Select row EQ-001" }));
      await user.click(screen.getByRole("button", { name: "Download CSV" }));

      await waitFor(() => expect(downloadedBlobs).toHaveLength(1));
      expect(mockedLog).toHaveBeenCalledWith(
        expect.objectContaining({
          tableKey: "inventory.equipment",
          filterJson: JSON.stringify({ filters: { status: "Due" }, search: "EQ-001" }),
          rowCount: 1,
          recordIds: ["EQ-001"],
        })
      );

      const text = await readBlobText(downloadedBlobs[0]);
      const lines = text.slice(1).split("\r\n");
      expect(lines[3]).toBe("Filters,status=Due; q=EQ-001");
      expect(lines[7]).toBe("Code,Instrument Type,Status,Location");
      expect(lines[8]).toBe("EQ-001,HPLC,Due (note 1),Lab A");
    });

    it("calls loadAllMatching when exporting all matching rows", async () => {
      const user = userEvent.setup();
      mockedLog.mockResolvedValue({
        exportId: 77,
        serverTimeUtc: "2026-12-23T09:00:00Z",
        timeZoneId: "UTC",
        exportedBy: "Test User",
      });
      const pageRows = makeEquipmentRows(2);
      const allRows = makeEquipmentRows(5);
      const loadAllMatching = vi.fn().mockResolvedValue(allRows);

      renderWithProviders(
        <EquipmentHarness rows={pageRows} totalMatching={5} loadAllMatching={loadAllMatching} />
      );

      await user.click(screen.getByRole("checkbox", { name: "Select all rows on page" }));
      await user.click(screen.getByRole("button", { name: /Select all 5 that match/i }));
      await user.click(screen.getByRole("button", { name: "Export CSV" }));

      await waitFor(() => expect(downloadedBlobs).toHaveLength(1));
      expect(loadAllMatching).toHaveBeenCalledTimes(1);
      expect(mockedLog).toHaveBeenCalledWith(
        expect.objectContaining({
          rowCount: 5,
          recordIds: ["EQ-001", "EQ-002", "EQ-003", "EQ-004", "EQ-005"],
        })
      );
    });
  });

  describe("saved views and density persistence via RegisterTable", () => {
    it("applies default saved view columns, sort and density on mount", async () => {
      const defaultView: TableViewDto = {
        id: 10,
        tableKey: "inventory.equipment",
        name: "Default Compact View",
        scope: "Personal",
        isDefault: true,
        isMine: true,
        ownerName: "Owner",
        sectionId: null,
        sectionName: null,
        canEdit: true,
        stateJson: JSON.stringify({
          v: 1,
          filters: {},
          search: "",
          sort: { key: "code", direction: "desc" },
          pageSize: 25,
          columns: ["code", "status"],
          density: "compact",
        }),
      };
      mockedViewsList.mockResolvedValue([defaultView]);

      renderWithProviders(
        <RegisterTable
          tableKey="inventory.equipment"
          columns={COLUMNS}
          rows={makeEquipmentRows(3)}
          getRowId={(r) => r.code}
          empty={{ title: "No equipment" }}
        />
      );

      await waitFor(() => {
        expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Code", "Status"]);
        // The columns come from the table's own state and the sort from the URL, which the router applies
        // in a later render.
        expect(screen.getByRole("columnheader", { name: "Code" }).getAttribute("aria-sort")).toBe("descending");
      });
      const firstRowCode = within(screen.getAllByRole("row")[1]).getAllByRole("cell")[0].textContent;
      expect(firstRowCode).toBe("EQ-003");
      const saved = JSON.parse(localStorage.getItem("microlims.table.inventory.equipment") ?? "{}");
      expect(saved.density).toBe("compact");
    });

    it("persists chosen density in localStorage and restores it on remount", async () => {
      const user = userEvent.setup();
      const rows = makeEquipmentRows(2);
      const { unmount } = renderWithProviders(<EquipmentHarness rows={rows} />);

      await user.click(screen.getByRole("button", { name: /compact/i }));
      const stored = JSON.parse(localStorage.getItem("microlims.table.inventory.equipment") ?? "{}");
      expect(stored.density).toBe("compact");

      const firstCellCompact = within(screen.getAllByRole("row")[1]).getAllByRole("cell")[1];
      const compactClasses = firstCellCompact.className;
      expect(compactClasses).toContain("MuiTableCell-sizeSmall");
      unmount();

      renderWithProviders(<EquipmentHarness rows={rows} />);
      const restoredBtn = screen.getByRole("button", { name: /compact/i });
      expect(restoredBtn.getAttribute("aria-pressed")).toBe("true");
      expect(within(screen.getAllByRole("row")[1]).getAllByRole("cell")[1].className).toContain("MuiTableCell-sizeSmall");
    });
  });

  describe("keyboard, focus, leadingCell, rowTone, expandable and phone details", () => {
    it("Space on a focused desktop row triggers onRowClick, and Enter on an inner button still activates that button", async () => {
      const user = userEvent.setup();
      const onRowClick = vi.fn();
      const onInner = vi.fn();
      const rows = makeEquipmentRows(2);

      renderWithProviders(
        <RegisterTable
          columns={COLUMNS}
          rows={rows}
          getRowId={(r) => r.code}
          onRowClick={onRowClick}
          trailingCell={{
            label: "Act",
            render: (r) => (
              <button type="button" onClick={() => onInner(r.code)}>
                Open {r.code}
              </button>
            ),
          }}
          empty={{ title: "None" }}
        />
      );

      const firstRow = screen.getAllByRole("row")[1];
      firstRow.focus();
      await user.keyboard(" ");
      expect(onRowClick).toHaveBeenCalledTimes(1);
      expect(onRowClick).toHaveBeenCalledWith(rows[0]);

      const innerBtn = screen.getByRole("button", { name: "Open EQ-001" });
      innerBtn.focus();
      await user.keyboard("{Enter}");
      // Button click bubbles to onRowClick only for Space/Enter native button activation -> click event, not handleRowKey.
      expect(onInner).toHaveBeenCalledWith("EQ-001");
      expect(onRowClick).toHaveBeenCalledTimes(2);
    });

    it("keeps the typed search text and the running bulk action when the window crosses the phone width", async () => {
      const user = userEvent.setup();
      let phone = false;
      const listeners = new Set<() => void>();
      vi.stubGlobal("matchMedia", (query: string) => ({
        get matches() { return phone && query.includes("max-width:599"); },
        media: query,
        addEventListener: (_: string, fn: () => void) => listeners.add(fn),
        removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
        addListener: (fn: () => void) => listeners.add(fn),
        removeListener: (fn: () => void) => listeners.delete(fn),
      }));
      let finish: () => void = () => {};
      const run = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
      renderWithProviders(
        <EquipmentHarness
          rows={makeEquipmentRows(3)}
          bulkActions={[{ key: "assign", label: "Assign", run }]}
        />
      );
      const search = screen.getByRole("textbox", { name: "Search Equipment Inventory" });
      await user.type(search, "EQ");
      await user.click(screen.getByRole("checkbox", { name: "Select row EQ-001" }));
      await user.click(screen.getByRole("button", { name: "Assign" }));

      act(() => { phone = true; listeners.forEach((fn) => fn()); });

      expect(screen.queryByRole("table")).toBeNull();
      expect(screen.getByRole("textbox", { name: "Search Equipment Inventory" })).toBe(search);
      expect((search as HTMLInputElement).value).toBe("EQ");
      const assign = screen.getByRole<HTMLButtonElement>("button", { name: "Assign" });
      expect(assign.disabled || assign.getAttribute("aria-disabled") === "true").toBe(true);
      expect(run).toHaveBeenCalledTimes(1);
      await act(async () => finish());
    });

    it("records focus position after paging to next page and back", async () => {
      const user = userEvent.setup();
      const rows = makeEquipmentRows(30);
      renderWithProviders(
        <RegisterTable
          columns={COLUMNS}
          rows={rows}
          getRowId={(r) => r.code}
          empty={{ title: "None" }}
        />
      );

      const nextBtn = screen.getByRole("button", { name: "Go to next page" });
      await user.click(nextBtn);
      expect(screen.getByText("26–30 of 30")).toBeTruthy();
      // MUI 9 TablePagination moves focus from the disabled Next button to Previous.
      const prevBtn = screen.getByRole("button", { name: "Go to previous page" });
      expect(document.activeElement).toBe(prevBtn);

      await user.click(prevBtn);
      expect(screen.getByText("1–25 of 30")).toBeTruthy();
      // Returning to page 1 moves focus from the disabled Previous button back to Next.
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Go to next page" }));
    });

    it("restores focus to row actions button when Escape closes the menu", async () => {
      const user = userEvent.setup();
      renderWithProviders(
        <RegisterTable
          columns={COLUMNS}
          rows={makeEquipmentRows(1)}
          getRowId={(r) => r.code}
          rowActions={() => [{ label: "Inspect", onClick: vi.fn() }]}
          empty={{ title: "None" }}
        />
      );

      const trigger = screen.getByRole("button", { name: "Row actions for EQ-001" });
      await user.click(trigger);
      expect(screen.getByRole("menu")).toBeTruthy();
      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      expect(document.activeElement).toBe(trigger);
    });

    it("renders scrollableRegionLabel, leadingCell, rowTone, dense={false} and custom expandLabel", async () => {
      const user = userEvent.setup();
      function ExpandHarness() {
        const [expanded, setExpanded] = useState<ReadonlySet<string | number>>(() => new Set());
        return (
          <RegisterTable
            columns={COLUMNS}
            rows={makeEquipmentRows(2)}
            getRowId={(r) => r.code}
            dense={false}
            scrollableRegionLabel="Equipment list"
            leadingCell={{ label: "Lab", render: (r) => <span>{r.location}</span> }}
            rowTone={(r) => (r.code === "EQ-001" ? "pending" : undefined)}
            renderExpanded={(r) => <div>Expanded {r.code}</div>}
            expandedIds={expanded}
            onToggleExpand={(id) =>
              setExpanded((prev) => {
                const next = new Set(prev);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              })
            }
            expandLabel={(r) => ({ expand: `Show ${r.code}`, collapse: `Hide ${r.code}` })}
            empty={{ title: "None" }}
          />
        );
      }

      renderWithProviders(<ExpandHarness />);
      const region = screen.getByRole("region", { name: "Equipment list" });
      expect(region.getAttribute("tabindex")).toBe("0");
      expect(screen.getByRole("columnheader", { name: "Lab" })).toBeTruthy();
      const [, tonedRow, plainRow] = screen.getAllByRole("row");
      expect(within(tonedRow).getByText("Lab A", { selector: "span" })).toBeTruthy();
      expect(tonedRow.className).not.toBe(plainRow.className);
      expect(within(screen.getAllByRole("row")[1]).getAllByRole("cell")[2].className).toContain("MuiTableCell-sizeMedium");

      await user.click(screen.getByRole("button", { name: "Show EQ-001" }));
      expect(screen.getByText("Expanded EQ-001")).toBeTruthy();
      await user.click(screen.getByRole("button", { name: "Hide EQ-001" }));
      expect(screen.queryByText("Expanded EQ-001")).toBeNull();
    });

    it("desktop loading skeleton omits the expand cell (known quirk)", () => {
      renderWithProviders(
        <RegisterTable
          columns={COLUMNS}
          rows={[]}
          loading
          getRowId={(r: EquipmentRow) => r.code}
          renderExpanded={() => <div />}
          empty={{ title: "None" }}
        />
      );
      const headerCells = screen.getAllByRole("columnheader");
      const firstSkeletonCells = within(screen.getAllByRole("row")[1]).getAllByRole("cell");
      // Header has 5 cells (expand + 4 columns), skeleton row has 4 cells (missing expand cell).
      expect(headerCells).toHaveLength(5);
      expect(firstSkeletonCells).toHaveLength(4);
    });

    it("phone cards render leadingCell, renderPhoneDetails and support keyboard activation", async () => {
      const user = userEvent.setup();
      vi.stubGlobal(
        "matchMedia",
        vi.fn().mockImplementation((query: string) => ({
          matches: true,
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }))
      );
      const onRowClick = vi.fn();
      const rows = makeEquipmentRows(1);

      renderWithProviders(
        <RegisterTable
          columns={COLUMNS}
          rows={rows}
          getRowId={(r) => r.code}
          leadingCell={{ label: "Scope", render: () => <span>Micro</span> }}
          renderPhoneDetails={(r) => <span>Details for {r.code}</span>}
          onRowClick={onRowClick}
          empty={{ title: "None" }}
        />
      );

      expect(screen.getByText("Scope")).toBeTruthy();
      expect(screen.getByText("Micro")).toBeTruthy();
      expect(screen.getByText("Details for EQ-001")).toBeTruthy();

      const card = screen.getByRole("listitem");
      card.focus();
      await user.keyboard("{Enter}");
      expect(onRowClick).toHaveBeenCalledWith(rows[0]);
      await user.keyboard(" ");
      expect(onRowClick).toHaveBeenCalledTimes(2);
    });

    it("serverPaged with totalCount 0 hides pagination and controlled pageSizeOptions are used", async () => {
      const user = userEvent.setup();
      const { rerender } = renderWithProviders(
        <RegisterTable
          columns={COLUMNS}
          rows={[]}
          getRowId={(r: EquipmentRow) => r.code}
          serverPaged={{ totalCount: 0, page: 0, pageSize: 10, pageSizeOptions: [10, 20] }}
          empty={{ title: "Empty server" }}
        />
      );
      expect(screen.queryByRole("button", { name: /next page/i })).toBeNull();
      expect(screen.getByText("Empty server")).toBeTruthy();

      rerender(
        <PinnedLightTheme>
          <MemoryRouter>
            <AuthProvider>
              <Toaster />
              <RegisterTable
                columns={COLUMNS}
                rows={makeEquipmentRows(5)}
                getRowId={(r) => r.code}
                serverPaged={{ totalCount: 50, page: 0, pageSize: 10, pageSizeOptions: [10, 20] }}
                empty={{ title: "Empty server" }}
              />
            </AuthProvider>
          </MemoryRouter>
        </PinnedLightTheme>
      );

      await user.click(screen.getByRole("combobox", { name: /rows per page/i }));
      const listbox = screen.getByRole("listbox");
      expect(within(listbox).getByRole("option", { name: "10" })).toBeTruthy();
      expect(within(listbox).getByRole("option", { name: "20" })).toBeTruthy();
    });
  });
});
