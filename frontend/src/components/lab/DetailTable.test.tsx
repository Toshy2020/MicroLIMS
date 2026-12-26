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

function mockMatchMedia(matchesQuery: (query: string) => boolean) {
  const original = window.matchMedia;
  const mock = vi.fn().mockImplementation((query: string) => ({
    matches: matchesQuery(query),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false
  }));
  Object.defineProperty(window, "matchMedia", { writable: true, configurable: true, value: mock });
  return () => {
    Object.defineProperty(window, "matchMedia", { writable: true, configurable: true, value: original });
  };
}

describe("DetailTable phone cards below sm", () => {
  it("renders list cards with row header titles, all values, rowTone, selected state, footer, and working actions", async () => {
    const restore = mockMatchMedia((q) => q.includes("max-width"));
    const user = userEvent.setup();
    const onInspect = vi.fn();
    try {
      const actionColumns: DetailColumn<Row>[] = [
        { key: "name", label: "Name", rowHeader: true, render: (r) => r.name },
        { key: "count", label: "Count", numeric: true, render: (r) => (r.count === null ? "—" : r.count) },
        { key: "status", label: "Status", render: (r) => (r.status === "ok" ? "Pass" : "Fail") },
        {
          key: "actions",
          label: "Actions",
          hiddenLabel: true,
          render: (r) => (
            <button type="button" onClick={() => onInspect(r.id)}>
              Inspect {r.name}
            </button>
          )
        }
      ];

      render(
        <ThemeProvider theme={lightTheme}>
          <DetailTable
            label="Plates"
            columns={actionColumns}
            rows={rows}
            getRowId={(r) => r.id}
            rowTone={(r) => (r.status === "bad" ? "detected" : "notDetected")}
            selectedRowId={2}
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

      expect(screen.queryByRole("table")).toBeNull();
      const list = screen.getByRole("list", { name: "Plates" });
      const items = within(list).getAllByRole("listitem");
      expect(items).toHaveLength(2);

      expect(items[0].getAttribute("data-tone")).toBe("notDetected");
      expect(items[0].getAttribute("aria-current")).toBeNull();
      expect(within(items[0]).getByText("Plate A")).toBeTruthy();
      expect(within(items[0]).getByText("Count")).toBeTruthy();
      expect(within(items[0]).getByText("12")).toBeTruthy();
      expect(within(items[0]).getByText("Status")).toBeTruthy();
      expect(within(items[0]).getByText("Pass")).toBeTruthy();

      expect(items[1].getAttribute("data-tone")).toBe("detected");
      expect(items[1].getAttribute("aria-current")).toBe("true");
      expect(within(items[1]).getByText("Plate B")).toBeTruthy();
      expect(within(items[1]).getByText("—")).toBeTruthy();
      expect(within(items[1]).getByText("Fail")).toBeTruthy();

      // Footer rows remain visible below the cards.
      expect(screen.getByText("Total")).toBeTruthy();
      expect(screen.getByText("Server total")).toBeTruthy();

      // Actions stay reachable and work.
      await user.click(within(items[1]).getByRole("button", { name: "Inspect Plate B" }));
      expect(onInspect).toHaveBeenCalledWith(2);
    } finally {
      restore();
    }
  });

  it("supports loading, error, emptyTitle, and default No records states on phone", () => {
    const restore = mockMatchMedia((q) => q.includes("max-width"));
    try {
      const { rerender } = render(
        <ThemeProvider theme={lightTheme}>
          <DetailTable label="Phone states" columns={columns} rows={[]} loading />
        </ThemeProvider>
      );
      expect(screen.queryByRole("table")).toBeNull();
      expect(screen.getByRole("list", { name: "Phone states" }).getAttribute("aria-busy")).toBe("true");
      expect(screen.getByRole("status").textContent).toBe("Loading");

      rerender(
        <ThemeProvider theme={lightTheme}>
          <DetailTable label="Phone states" columns={columns} rows={[]} error="Boom" />
        </ThemeProvider>
      );
      expect(screen.getByRole("alert").textContent).toContain("Boom");

      rerender(
        <ThemeProvider theme={lightTheme}>
          <DetailTable label="Phone states" columns={columns} rows={[]} emptyTitle="Nothing here" />
        </ThemeProvider>
      );
      expect(screen.getByText("Nothing here")).toBeTruthy();

      rerender(
        <ThemeProvider theme={lightTheme}>
          <DetailTable label="Phone states" columns={columns} rows={[]} />
        </ThemeProvider>
      );
      expect(screen.getByRole("region", { name: "Phone states" }).textContent).toBe("No records");
    } finally {
      restore();
    }
  });

  it("shows the label of the first value when no column has rowHeader", () => {
    const restore = mockMatchMedia((q) => q.includes("max-width"));
    try {
      const noRowHeaderCols: DetailColumn<Row>[] = [
        { key: "name", label: "Sample Name", render: (r) => r.name },
        { key: "count", label: "Count", numeric: true, render: (r) => r.count ?? "—" }
      ];
      render(
        <ThemeProvider theme={lightTheme}>
          <DetailTable label="No header" columns={noRowHeaderCols} rows={rows} getRowId={(r) => r.id} />
        </ThemeProvider>
      );
      const list = screen.getByRole("list", { name: "No header" });
      const firstCard = within(list).getAllByRole("listitem")[0];
      expect(within(firstCard).getByText("Sample Name")).toBeTruthy();
      expect(within(firstCard).getByText("Plate A")).toBeTruthy();
      expect(within(firstCard).getByText("Count")).toBeTruthy();
      expect(within(firstCard).getByText("12")).toBeTruthy();
    } finally {
      restore();
    }
  });

  it("keeps controlled cell input text and state when resizing across sm and back", async () => {
    const listeners = new Map<string, Set<(e: MediaQueryListEvent) => void>>();
    let isSmall = false;
    const original = window.matchMedia;
    const notify = (nextSmall: boolean) => {
      isSmall = nextSmall;
      listeners.forEach((set, query) => {
        const matches = query.includes("max-width") ? isSmall : false;
        set.forEach((cb) => cb({ matches, media: query } as MediaQueryListEvent));
      });
    };
    const mock = vi.fn().mockImplementation((query: string) => {
      if (!listeners.has(query)) listeners.set(query, new Set());
      return {
        get matches() { return query.includes("max-width") ? isSmall : false; },
        media: query,
        onchange: null,
        addListener: (cb: (e: MediaQueryListEvent) => void) => listeners.get(query)!.add(cb),
        removeListener: (cb: (e: MediaQueryListEvent) => void) => listeners.get(query)!.delete(cb),
        addEventListener: (_: string, cb: (e: MediaQueryListEvent) => void) => listeners.get(query)!.add(cb),
        removeEventListener: (_: string, cb: (e: MediaQueryListEvent) => void) => listeners.get(query)!.delete(cb),
        dispatchEvent: () => false
      };
    });
    Object.defineProperty(window, "matchMedia", { writable: true, configurable: true, value: mock });

    const user = userEvent.setup();
    function ControlledHarness() {
      const [val, setVal] = useState("");
      const [checked, setChecked] = useState(false);
      const entryCols: DetailColumn<Row>[] = [
        { key: "name", label: "Name", rowHeader: true, render: (r) => r.name },
        {
          key: "val",
          label: "Value",
          render: (r) =>
            r.id === 1 ? (
              <input
                aria-label="Measured value"
                value={val}
                onChange={(e) => setVal(e.target.value)}
              />
            ) : (
              "—"
            )
        },
        {
          key: "flag",
          label: "Flag",
          render: (r) =>
            r.id === 1 ? (
              <input
                type="checkbox"
                aria-label="Mark plate"
                checked={checked}
                onChange={(e) => setChecked(e.target.checked)}
              />
            ) : (
              "—"
            )
        }
      ];
      return <DetailTable label="Resize grid" columns={entryCols} rows={rows} getRowId={(r) => r.id} />;
    }

    try {
      render(
        <ThemeProvider theme={lightTheme}>
          <ControlledHarness />
        </ThemeProvider>
      );
      expect(screen.getByRole("table", { name: "Resize grid" })).toBeTruthy();
      await user.type(screen.getByRole("textbox", { name: "Measured value" }), "98.6");
      await user.click(screen.getByRole("checkbox", { name: "Mark plate" }));

      act(() => notify(true));
      expect(screen.queryByRole("table")).toBeNull();
      expect(screen.getByRole("list", { name: "Resize grid" })).toBeTruthy();
      expect((screen.getByRole("textbox", { name: "Measured value" }) as HTMLInputElement).value).toBe("98.6");
      expect((screen.getByRole("checkbox", { name: "Mark plate" }) as HTMLInputElement).checked).toBe(true);

      await user.type(screen.getByRole("textbox", { name: "Measured value" }), "!");

      act(() => notify(false));
      expect(screen.getByRole("table", { name: "Resize grid" })).toBeTruthy();
      expect(screen.queryByRole("list", { name: "Resize grid" })).toBeNull();
      expect((screen.getByRole("textbox", { name: "Measured value" }) as HTMLInputElement).value).toBe("98.6!");
      expect((screen.getByRole("checkbox", { name: "Mark plate" }) as HTMLInputElement).checked).toBe(true);
    } finally {
      Object.defineProperty(window, "matchMedia", { writable: true, configurable: true, value: original });
    }
  });

  it("sets overflow visible in print media on the phone card wrapper", () => {
    const restore = mockMatchMedia((q) => q.includes("max-width"));
    try {
      render(
        <ThemeProvider theme={lightTheme}>
          <DetailTable label="Print wrap" columns={columns} rows={rows} getRowId={(r) => r.id} />
        </ThemeProvider>
      );
      const list = screen.getByRole("list", { name: "Print wrap" });
      const wrapper = list.parentElement as HTMLElement;
      const classes = Array.from(wrapper.classList);
      let foundPrintOverflowVisible = false;
      for (const sheet of Array.from(document.styleSheets)) {
        for (const rule of Array.from(sheet.cssRules)) {
          if (rule instanceof CSSMediaRule && rule.media.mediaText === "print") {
            for (const inner of Array.from(rule.cssRules)) {
              if (
                inner instanceof CSSStyleRule &&
                classes.some((cls) => inner.selectorText.includes(`.${cls}`)) &&
                inner.style.overflow === "visible"
              ) {
                foundPrintOverflowVisible = true;
              }
            }
          }
        }
      }
      expect(foundPrintOverflowVisible).toBe(true);
    } finally {
      restore();
    }
  });

  it("keeps the table layout for hideHeader fact tables, colSpan tables, and print media", () => {
    const restorePhone = mockMatchMedia((q) => q.includes("max-width"));
    try {
      const { rerender } = render(
        <ThemeProvider theme={lightTheme}>
          <DetailTable label="Facts" columns={columns.slice(0, 2)} rows={rows} getRowId={(r) => r.id} hideHeader />
        </ThemeProvider>
      );
      expect(screen.getByRole("table", { name: "Facts" })).toBeTruthy();

      const spanCols: DetailColumn<Row>[] = [
        { key: "name", label: "Name", rowHeader: true, render: (r) => r.name },
        { key: "count", label: "Count", colSpan: () => 1, render: (r) => r.count ?? "—" }
      ];
      rerender(
        <ThemeProvider theme={lightTheme}>
          <DetailTable label="Spanned" columns={spanCols} rows={rows} getRowId={(r) => r.id} />
        </ThemeProvider>
      );
      expect(screen.getByRole("table", { name: "Spanned" })).toBeTruthy();
    } finally {
      restorePhone();
    }

    const restorePrint = mockMatchMedia((q) => q.includes("max-width") || q === "print");
    try {
      render(
        <ThemeProvider theme={lightTheme}>
          <DetailTable label="Printed" columns={columns.slice(0, 3)} rows={rows} getRowId={(r) => r.id} />
        </ThemeProvider>
      );
      expect(screen.getByRole("table", { name: "Printed" })).toBeTruthy();
    } finally {
      restorePrint();
    }
  });

  it("mounts only one layout so inputs keep state and ids are not duplicated", async () => {
    const restore = mockMatchMedia((q) => q.includes("max-width"));
    const user = userEvent.setup();
    function EntryHarness() {
      const [val, setVal] = useState("");
      const entryCols: DetailColumn<Row>[] = [
        { key: "name", label: "Name", rowHeader: true, render: (r) => r.name },
        {
          key: "val",
          label: "Value",
          render: (r) => (
            <input
              id={`detail-input-${r.id}`}
              aria-label={`Value for ${r.name}`}
              value={r.id === 1 ? val : ""}
              onChange={(e) => { if (r.id === 1) setVal(e.target.value); }}
            />
          )
        }
      ];
      return <DetailTable label="Phone entry" columns={entryCols} rows={rows} getRowId={(r) => r.id} />;
    }

    try {
      render(
        <ThemeProvider theme={lightTheme}>
          <EntryHarness />
        </ThemeProvider>
      );
      expect(screen.queryByRole("table")).toBeNull();
      expect(document.querySelectorAll("#detail-input-1")).toHaveLength(1);
      const input = screen.getByRole("textbox", { name: "Value for Plate A" }) as HTMLInputElement;
      await user.click(input);
      await user.type(input, "42");
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe("42");
    } finally {
      restore();
    }
  });
});
