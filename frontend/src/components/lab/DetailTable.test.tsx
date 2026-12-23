import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "@mui/material/styles";
import { getTheme, lightTheme } from "../../theme";
import { DetailTable, type DetailColumn } from "./DetailTable";
import { TrendTable } from "./TrendTable";

afterEach(cleanup);

interface Row {
  id: number;
  name: string;
  count: number | null;
  note: string;
  status: "ok" | "bad";
}

const rows: Row[] = [
  { id: 1, name: "Plate A", count: 12, note: "A very long laboratory observation note for overflow checks", status: "ok" },
  { id: 2, name: "Plate B", count: null, note: "Short", status: "bad" }
];

const columns: DetailColumn<Row>[] = [
  { key: "name", label: "Name", rowHeader: true, render: (r) => r.name },
  { key: "count", label: "Count", numeric: true, render: (r) => (r.count === null ? "—" : r.count) },
  { key: "note", label: "Note", truncate: true, render: (r) => r.note },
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

  it("keeps existing rows visible during a refresh while loading", () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <DetailTable label="Refresh demo" columns={columns} rows={rows} getRowId={(r) => r.id} loading />
      </ThemeProvider>
    );
    expect(screen.getByRole("rowheader", { name: "Plate A" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Loading");
    expect(screen.getByRole("table", { name: "Refresh demo" }).getAttribute("aria-busy")).toBe("true");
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

  it("renders EmptyState with title and description when rows are empty", () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <DetailTable
          label="Empty demo"
          columns={columns}
          rows={[]}
          emptyTitle="Nothing here"
          emptyDescription="Add a record to see details."
        />
      </ThemeProvider>
    );
    expect(screen.getByText("Nothing here")).toBeTruthy();
    expect(screen.getByText("Add a record to see details.")).toBeTruthy();
  });

  it("supports scope=col, scope=row, hiddenLabel, numeric alignment, missing values, rowTone, selectedRowId and footer", () => {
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
                { key: "rest", content: "Server total", colSpan: 3 }
              ]
            }
          ]}
        />
      </ThemeProvider>
    );

    const region = screen.getByRole("region", { name: "Full options" });
    expect(region.getAttribute("tabindex")).toBe("0");

    const table = within(region).getByRole("table", { name: "Full options" });
    const colHeaders = within(table).getAllByRole("columnheader");
    expect(colHeaders.map((h) => h.getAttribute("scope"))).toEqual(["col", "col", "col", "col", "col"]);
    expect(colHeaders.map((h) => h.textContent?.trim())).toEqual(["Name", "Count", "Note", "Status", "Actions"]);

    const row1 = within(table).getAllByRole("row")[1];
    expect(within(row1).getByRole("rowheader").getAttribute("scope")).toBe("row");
    expect(within(row1).getByRole("rowheader").textContent).toBe("Plate A");
    expect(row1.getAttribute("data-tone")).toBe("notDetected");
    expect(row1.getAttribute("aria-selected")).toBe("false");
    expect(within(row1).getAllByRole("cell")[0].textContent).toBe("12");

    const row2 = within(table).getAllByRole("row")[2];
    expect(within(row2).getByRole("rowheader").textContent).toBe("Plate B");
    expect(row2.getAttribute("data-tone")).toBe("detected");
    expect(row2.getAttribute("aria-selected")).toBe("true");
    // Missing value must stay "—", never 0.
    expect(within(row2).getAllByRole("cell")[0].textContent).toBe("—");

    const footerRow = within(table).getAllByRole("row")[3];
    expect(within(footerRow).getByRole("rowheader").textContent).toBe("Total");
    expect(within(footerRow).getAllByRole("cell")[0].textContent).toBe("12");
    expect(within(footerRow).getAllByRole("cell")[1].textContent).toBe("Server total");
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

  it("opens truncated cell tooltip on keyboard focus/Enter and closes on Escape", async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider theme={lightTheme}>
        <DetailTable label="Truncate demo" columns={columns} rows={rows} getRowId={(r) => r.id} />
      </ThemeProvider>
    );
    const fullNote = "A very long laboratory observation note for overflow checks";
    const span = screen.getByText(fullNote);
    expect(span.getAttribute("tabindex")).toBe("0");
    span.focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("tooltip")).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  it("renders spanRow instructions cleanly", () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <DetailTable
          label="Span demo"
          columns={columns.slice(0, 3)}
          rows={rows}
          getRowId={(r) => r.id}
          spanRow={(r) => (r.id === 1 ? { leadColumns: 1, content: <em>Instruction text</em> } : null)}
        />
      </ThemeProvider>
    );
    const row1 = within(screen.getByRole("table", { name: "Span demo" })).getAllByRole("row")[1];
    expect(within(row1).getByRole("rowheader").textContent).toBe("Plate A");
    const cells = within(row1).getAllByRole("cell");
    expect(cells).toHaveLength(1);
    expect(cells[0].getAttribute("colspan")).toBe("2");
    expect(cells[0].textContent).toBe("Instruction text");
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

  it("renders cleanly in dark and bench themes", () => {
    const { rerender } = render(
      <ThemeProvider theme={getTheme("dark", false)}>
        <DetailTable label="Themed table" columns={columns} rows={rows} getRowId={(r) => r.id} />
      </ThemeProvider>
    );
    expect(screen.getByRole("table", { name: "Themed table" })).toBeTruthy();

    rerender(
      <ThemeProvider theme={getTheme("light", true)}>
        <DetailTable label="Themed table" columns={columns} rows={rows} getRowId={(r) => r.id} />
      </ThemeProvider>
    );
    expect(screen.getByRole("table", { name: "Themed table" })).toBeTruthy();
  });

  it("TrendTable delegates to DetailTable with same contract", () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <TrendTable
          label="Trend demo"
          emptyTitle="No trends"
          columns={[
            { key: "name", label: "Bucket", render: (r) => r.name },
            { key: "count", label: "Count", numeric: true, render: (r) => r.count ?? "—" }
          ]}
          rows={rows}
          getRowId={(r) => r.id}
        />
      </ThemeProvider>
    );
    const table = screen.getByRole("table", { name: "Trend demo" });
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent?.trim())).toEqual(["Bucket", "Count"]);
    expect(within(table).getAllByRole("row")).toHaveLength(3);
  });
});
