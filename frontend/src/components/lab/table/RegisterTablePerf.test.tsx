import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { RegisterTable, type RegisterColumn } from "../RegisterTable";
import { tableViewService } from "./services/tableViewService";
import { TableToolbar } from "./TableToolbar";
import { useRowSelection } from "./useRowSelection";
import { useTableState } from "./useTableState";

vi.mock("./services/tableViewService", () => ({
  tableViewService: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    setDefault: vi.fn(),
  },
}));

const mockedViewsList = vi.mocked(tableViewService.list);

interface Row {
  code: string;
  instrumentType: string;
  status: string;
}

const ROWS: Row[] = Array.from({ length: 30 }, (_, i) => ({
  code: `EQ-${String(i + 1).padStart(3, "0")}`,
  instrumentType: i % 2 === 0 ? "HPLC" : "Balance",
  status: i % 3 === 0 ? "Due" : "Active",
}));

function ProbeHarness({ onCellRender }: { onCellRender: (code: string) => void }) {
  const ts = useTableState("inventory.equipment", {
    columns: ["code", "instrumentType", "status"],
  });
  const selection = useRowSelection<string | number>(
    `${JSON.stringify(ts.state.filters)}|${ts.state.search}`
  );
  const q = ts.state.search.trim().toLowerCase();
  const filtered = q
    ? ROWS.filter((r) => `${r.code} ${r.instrumentType} ${r.status}`.toLowerCase().includes(q))
    : ROWS;
  const columns: RegisterColumn<Row>[] = [
    {
      key: "code",
      label: "Code",
      sortable: true,
      render: (r) => {
        onCellRender(r.code);
        return r.code;
      },
    },
    { key: "instrumentType", label: "Type", sortable: true },
    { key: "status", label: "Status" },
  ];

  return (
    <RegisterTable
      tableKey="inventory.equipment"
      tableState={ts}
      toolbar={<TableToolbar tableKey="inventory.equipment" tableState={ts} />}
      columns={columns}
      rows={filtered}
      getRowId={(r) => r.code}
      empty={{ title: "No equipment" }}
      selection={selection}
    />
  );
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.DATA_EXPORT]));
  mockedViewsList.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

describe("RegisterTable row render probe", () => {
  it("counts cell renders for search typing, selecting one row and paging", async () => {
    const user = userEvent.setup();
    let cellRenders = 0;
    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <AuthProvider>
            <ProbeHarness onCellRender={() => { cellRenders += 1; }} />
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    await act(async () => {}); // saved views have loaded
    const afterMount = cellRenders;

    cellRenders = 0;
    const searchInput = screen.getByRole("textbox", { name: "Search Equipment Inventory" });
    await user.type(searchInput, "001");
    expect(screen.getAllByRole("row")).toHaveLength(2);
    const afterSearch = cellRenders;

    await user.clear(searchInput);
    cellRenders = 0;
    await user.click(screen.getByRole("checkbox", { name: "Select row EQ-001" }));
    const afterSelectOne = cellRenders;
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Select row EQ-001" }).checked).toBe(true);

    cellRenders = 0;
    await user.click(screen.getByRole("button", { name: "Go to next page" }));
    const afterPageNext = cellRenders;
    expect(screen.getByText("26–30 of 30")).toBeTruthy();

    // Upper bounds, measured on the table before it was split. Fewer renders are welcome.
    expect(afterMount).toBeLessThanOrEqual(75);
    expect(afterSearch).toBeLessThanOrEqual(95);
    expect(afterSelectOne).toBeLessThanOrEqual(25);
    expect(afterPageNext).toBeLessThanOrEqual(5);
  });
});
