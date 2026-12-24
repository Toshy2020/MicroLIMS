import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "@mui/material/styles";
import { lightTheme } from "../../theme";
import { DetailTable, type DetailColumn } from "./DetailTable";
import { TrendTable } from "./TrendTable";

afterEach(cleanup);

interface Row {
  id: number;
  name: string;
  count: number | null;
  status: "ok" | "bad";
}

const rows: Row[] = [
  { id: 1, name: "Plate A", count: 12, status: "ok" },
  { id: 2, name: "Plate B", count: null, status: "bad" }
];

const columns: DetailColumn<Row>[] = [
  { key: "name", label: "Name", rowHeader: true, render: (r) => r.name },
  { key: "count", label: "Count", numeric: true, render: (r) => (r.count === null ? "—" : r.count) },
  { key: "status", label: "Status", render: (r) => (r.status === "ok" ? "Pass" : "Fail") },
  { key: "actions", label: "Actions", hiddenLabel: true, render: (r) => <button type="button">Inspect {r.name}</button> }
];

describe("DetailTable", () => {
  it("renders loading skeletons and one status text when loading with no rows", () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <DetailTable label="Detail demo" columns={columns} rows={[]} loading />
      </ThemeProvider>
    );
    const statuses = screen.getAllByRole("status");
    expect(statuses).toHaveLength(1);
    expect(statuses[0].textContent).toBe("Loading");
    expect(screen.getByRole("table", { name: "Detail demo" }).getAttribute("aria-busy")).toBe("true");
  });

  it("suppresses loading status text when announceLoading is false", () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <DetailTable label="Quiet loading" columns={columns} rows={[]} loading announceLoading={false} />
      </ThemeProvider>
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("table", { name: "Quiet loading" }).getAttribute("aria-busy")).toBe("true");
  });

  it("keeps existing rows and footer visible during a refresh of the same query", () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <DetailTable
          label="Refresh demo"
          columns={columns}
          rows={rows}
          getRowId={(r) => r.id}
          loading
          footer={[
            {
              key: "total",
              cells: [
                { key: "label", content: "Total", rowHeader: true },
                { key: "sum", content: 12, numeric: true },
                { key: "rest", content: "Server total", colSpan: 2 }
              ]
            }
          ]}
        />
      </ThemeProvider>
    );
    const table = screen.getByRole("table", { name: "Refresh demo" });
    expect(table.getAttribute("aria-busy")).toBe("true");
    expect(within(table).getByRole("rowheader", { name: "Plate A" })).toBeTruthy();
    expect(within(table).getByRole("rowheader", { name: "Total" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Loading");
  });

  it("renders LoadErrorAlert with retry when error occurs with no rows", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    render(
      <ThemeProvider theme={lightTheme}>
        <DetailTable
          label="Error demo"
          columns={columns}
          rows={[]}
          error="Could not load details."
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(screen.getByRole("alert").textContent).toContain("Could not load details.");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("renders LoadErrorAlert above existing rows when a refresh fails", () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <DetailTable
          label="Partial error demo"
          columns={columns}
          rows={rows}
          getRowId={(r) => r.id}
          error="Refresh failed."
        />
      </ThemeProvider>
    );
    expect(screen.getByRole("alert").textContent).toContain("Refresh failed.");
    expect(screen.getByRole("rowheader", { name: "Plate A" })).toBeTruthy();
  });

  it("renders EmptyState when emptyTitle is provided, and keeps headings + 'No records' row when omitted", () => {
    const { rerender } = render(
      <ThemeProvider theme={lightTheme}>
        <DetailTable
          label="Empty state demo"
          columns={columns}
          rows={[]}
          emptyTitle="Nothing here"
          emptyDescription="Add a record to see details."
        />
      </ThemeProvider>
    );
    expect(screen.getByText("Nothing here")).toBeTruthy();
    expect(screen.getByText("Add a record to see details.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();

    rerender(
      <ThemeProvider theme={lightTheme}>
        <DetailTable label="Empty row demo" columns={columns} rows={[]} />
      </ThemeProvider>
    );
    const table = screen.getByRole("table", { name: "Empty row demo" });
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent?.trim())).toEqual([
      "Name",
      "Count",
      "Status",
      "Actions"
    ]);
    const bodyRow = within(table).getAllByRole("row")[1];
    const cell = within(bodyRow).getByRole("cell");
    expect(cell.getAttribute("colspan")).toBe("4");
    expect(cell.textContent).toBe("No records");
  });

  it("supports scope=col, scope=row, hiddenLabel, numeric alignment, missing values, rowTone, aria-current and footer", () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <DetailTable
          label="Full options"
          columns={columns}
          rows={rows}
          getRowId={(r) => r.id}
          rowTone={(r) => (r.status === "bad" ? "detected" : "notDetected")}
          selectedRowId={2}
          stickyHeader
          maxHeight={300}
          footer={[
            {
              key: "total",
              cells: [
                { key: "label", content: "Total", rowHeader: true },
                { key: "sum", content: 12, numeric: true },
                { key: "rest", content: "Server total", colSpan: 2 }
              ]
            }
          ]}
        />
      </ThemeProvider>
    );

    // Without overflow, the wrapper is a plain box (no role="region" / tabindex).
    expect(screen.queryByRole("region", { name: "Full options" })).toBeNull();

    const table = screen.getByRole("table", { name: "Full options" });
    const colHeaders = within(table).getAllByRole("columnheader");
    expect(colHeaders.map((h) => h.getAttribute("scope"))).toEqual(["col", "col", "col", "col"]);
    expect(colHeaders.map((h) => h.textContent?.trim())).toEqual(["Name", "Count", "Status", "Actions"]);
    expect(getComputedStyle(colHeaders[1]).textAlign).toBe("end");
    // Actions heading is visually hidden.
    const hiddenSpan = colHeaders[3].querySelector("span");
    expect(hiddenSpan?.textContent).toBe("Actions");

    const row1 = within(table).getAllByRole("row")[1];
    expect(within(row1).getByRole("rowheader").getAttribute("scope")).toBe("row");
    expect(within(row1).getByRole("rowheader").textContent).toBe("Plate A");
    expect(row1.getAttribute("data-tone")).toBe("notDetected");
    expect(row1.getAttribute("aria-current")).toBeNull();
    expect(row1.getAttribute("aria-selected")).toBeNull();
    expect(within(row1).getAllByRole("cell")[0].textContent).toBe("12");

    const row2 = within(table).getAllByRole("row")[2];
    expect(within(row2).getByRole("rowheader").textContent).toBe("Plate B");
    expect(row2.getAttribute("data-tone")).toBe("detected");
    expect(row2.getAttribute("aria-current")).toBe("true");
    expect(row2.getAttribute("aria-selected")).toBeNull();
    // Missing value must stay "—", never 0.
    expect(within(row2).getAllByRole("cell")[0].textContent).toBe("—");

    const footerRow = within(table).getAllByRole("row")[3];
    expect(within(footerRow).getByRole("rowheader").textContent).toBe("Total");
    expect(within(footerRow).getAllByRole("cell")[0].textContent).toBe("12");
    expect(within(footerRow).getAllByRole("cell")[1].textContent).toBe("Server total");
  });

  it("supports hideHeader while keeping th scope=col elements inside thead", () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <DetailTable label="Hidden head" columns={columns.slice(0, 3)} rows={rows} getRowId={(r) => r.id} hideHeader />
      </ThemeProvider>
    );
    const table = screen.getByRole("table", { name: "Hidden head" });
    const thead = table.querySelector("thead");
    expect(thead).not.toBeNull();
    const headers = within(thead as HTMLElement).getAllByRole("columnheader");
    expect(headers.map((h) => h.textContent?.trim())).toEqual(["Name", "Count", "Status"]);
    expect(headers.every((h) => h.getAttribute("scope") === "col")).toBe(true);
    expect(getComputedStyle(thead as HTMLElement).position).not.toBe("absolute");
  });

  it("supports labelledBy when label is omitted", () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <h2 id="tbl-heading">Section Heading Table</h2>
        <DetailTable labelledBy="tbl-heading" columns={columns.slice(0, 2)} rows={rows} getRowId={(r) => r.id} />
      </ThemeProvider>
    );
    expect(screen.getByRole("table", { name: "Section Heading Table" })).toBeTruthy();
  });

  it("supports column colSpan with 0 omitting covered cells", () => {
    const spanCols: DetailColumn<Row>[] = [
      { key: "name", label: "Name", rowHeader: true, render: (r) => r.name },
      {
        key: "count",
        label: "Count",
        colSpan: (r) => (r.id === 1 ? 2 : 1),
        render: (r) => (r.id === 1 ? "Merged instruction" : (r.count ?? "—"))
      },
      {
        key: "status",
        label: "Status",
        colSpan: (r) => (r.id === 1 ? 0 : 1),
        render: (r) => (r.status === "ok" ? "Pass" : "Fail")
      }
    ];
    render(
      <ThemeProvider theme={lightTheme}>
        <DetailTable label="ColSpan demo" columns={spanCols} rows={rows} getRowId={(r) => r.id} />
      </ThemeProvider>
    );
    const table = screen.getByRole("table", { name: "ColSpan demo" });
    const row1Cells = within(within(table).getAllByRole("row")[1]).getAllByRole("cell");
    expect(row1Cells).toHaveLength(1);
    expect(row1Cells[0].getAttribute("colspan")).toBe("2");
    expect(row1Cells[0].textContent).toBe("Merged instruction");

    const row2Cells = within(within(table).getAllByRole("row")[2]).getAllByRole("cell");
    expect(row2Cells).toHaveLength(2);
    expect(row2Cells[0].textContent).toBe("—");
    expect(row2Cells[1].textContent).toBe("Fail");
  });

  it("keeps focus while typing in entry grid cells", async () => {
    const user = userEvent.setup();
    function EntryHarness() {
      const [vals, setVals] = useState<Record<number, string>>({ 1: "", 2: "" });
      const entryCols: DetailColumn<Row>[] = [
        { key: "name", label: "Name", rowHeader: true, render: (r) => r.name },
        {
          key: "val",
          label: "Measured value",
          render: (r) => (
            <input
              aria-label={`Measured value for ${r.name}`}
              value={vals[r.id] ?? ""}
              onChange={(e) => setVals((prev) => ({ ...prev, [r.id]: e.target.value }))}
            />
          )
        }
      ];
      return <DetailTable label="Entry grid" columns={entryCols} rows={rows} getRowId={(r) => r.id} />;
    }

    render(
      <ThemeProvider theme={lightTheme}>
        <EntryHarness />
      </ThemeProvider>
    );

    const input = screen.getByRole("textbox", { name: "Measured value for Plate A" }) as HTMLInputElement;
    await user.click(input);
    await user.type(input, "12.34");
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("12.34");
  });

  it("TrendTable hides old rows while loading so stale values never show under a new heading", () => {
    const { rerender } = render(
      <ThemeProvider theme={lightTheme}>
        <TrendTable
          label="Trend demo"
          emptyTitle="No trends"
          columns={[
            { key: "name", label: "Group A", render: (r) => r.name },
            { key: "count", label: "Count", numeric: true, render: (r) => r.count ?? "—" }
          ]}
          rows={rows}
          getRowId={(r) => r.id}
        />
      </ThemeProvider>
    );
    expect(screen.getByText("Plate A")).toBeTruthy();

    rerender(
      <ThemeProvider theme={lightTheme}>
        <TrendTable
          label="Trend demo"
          emptyTitle="No trends"
          columns={[
            { key: "name", label: "Group B", render: (r) => r.name },
            { key: "count", label: "Count", numeric: true, render: (r) => r.count ?? "—" }
          ]}
          rows={rows}
          getRowId={(r) => r.id}
          loading
        />
      </ThemeProvider>
    );
    expect(screen.queryByText("Plate A")).toBeNull();
    expect(screen.queryByText("12")).toBeNull();
    expect(screen.getByRole("columnheader", { name: "Group B" })).toBeTruthy();
  });
});

describe("scroll container", () => {
  it("becomes a named tab stop when the content grows wider than the container, and stops being one", () => {
    const callbacks: (() => void)[] = [];
    const observed: Element[] = [];
    class FakeResizeObserver {
      constructor(cb: () => void) { callbacks.push(cb); }
      observe(el: Element) { observed.push(el); }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    let scrollWidth = 300;
    const width = vi.spyOn(Element.prototype, "scrollWidth", "get").mockImplementation(() => scrollWidth);
    const client = vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(300);
    try {
      render(
        <ThemeProvider theme={lightTheme}>
          <DetailTable label="Runs" columns={[{ key: "a", label: "A", render: (r: string) => r }]} rows={["x"]} />
        </ThemeProvider>
      );
      expect(screen.queryByRole("region", { name: "Runs" })).toBeNull();
      expect(observed).toContain(screen.getByRole("table", { name: "Runs" }));

      scrollWidth = 900;
      act(() => callbacks.forEach((cb) => cb()));
      expect(screen.getByRole("region", { name: "Runs" }).tabIndex).toBe(0);

      scrollWidth = 300;
      act(() => callbacks.forEach((cb) => cb()));
      expect(screen.queryByRole("region", { name: "Runs" })).toBeNull();
    } finally {
      width.mockRestore();
      client.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
