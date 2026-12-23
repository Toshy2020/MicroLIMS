import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material/styles";
import { getTheme } from "../../theme";
import { SummaryTiles as ReExportedSummaryTiles } from "../configHierarchy/SummaryTiles";
import { KpiStrip, SummaryTiles } from "./index";
import { summaryTilesGridColumns } from "./SummaryTiles";

afterEach(cleanup);

function renderStrip(ui: React.ReactElement) {
  return render(
    <ThemeProvider theme={getTheme("light")}>
      <MemoryRouter>{ui}</MemoryRouter>
    </ThemeProvider>
  );
}

describe("KpiStrip / SummaryTiles shared component", () => {
  it("re-exports the moved SummaryTiles component from configHierarchy", () => {
    expect(ReExportedSummaryTiles).toBe(SummaryTiles);
  });

  it("renders variant='tabs' as a nav landmark with non-breaking space null values and no 'Filtering' in accessible name", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    renderStrip(
      <KpiStrip
        variant="tabs"
        ariaLabel="Work queue tabs"
        tiles={[
          { id: "all", label: "All samples", value: null, hint: "All items", active: true, onClick: vi.fn() },
          { id: "ready", label: "Ready", value: 4, tone: "purple", hint: "Ready for reading", active: false, onClick: onSelect }
        ]}
      />
    );

    const nav = screen.getByRole("navigation", { name: "Work queue tabs" });
    const buttons = within(nav).getAllByRole("button");
    expect(buttons).toHaveLength(2);
    expect(buttons[0].getAttribute("aria-pressed")).toBe("true");
    expect(buttons[1].getAttribute("aria-pressed")).toBe("false");
    expect(buttons[0].getAttribute("aria-label")).toBe("All samples. All items");
    expect(buttons[0].getAttribute("aria-label")).not.toContain("null");
    expect(buttons[0].getAttribute("aria-label")).not.toContain("Filtering");
    expect(buttons[0].textContent).toContain("\u00A0");
    expect(buttons[0].textContent).not.toContain("0");
    expect(buttons[1].getAttribute("aria-label")).toBe("Ready: 4. Ready for reading");
    expect(buttons[1].getAttribute("title")).toBeNull();

    await user.click(buttons[1]);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("includes label, value, caption, hint, and active state for plain filter tiles, but never 'Filtering' on id='all'", () => {
    renderStrip(
      <KpiStrip
        tiles={[
          { id: "all", label: "All", value: 12, active: true, onClick: vi.fn() },
          {
            id: "overdue",
            label: "Overdue",
            value: 3,
            caption: "samples",
            hint: "Past SLA deadline",
            active: true,
            onClick: vi.fn()
          },
          {
            id: "open",
            label: "Open",
            value: 9,
            caption: "tests",
            hint: "View open tests",
            to: "/open"
          }
        ]}
      />
    );

    const allBtn = screen.getByRole("button", { name: /All/ });
    expect(allBtn.textContent).not.toContain("Filtering");
    expect(allBtn.getAttribute("aria-label")).toBeNull();

    const filterBtn = screen.getByRole("button", { name: "Overdue: 3 samples. Past SLA deadline. Filtering" });
    expect(filterBtn.getAttribute("aria-pressed")).toBe("true");
    expect(filterBtn.getAttribute("title")).toBeNull();
    expect(within(filterBtn).getByText("Filtering")).toBeTruthy();

    const link = screen.getByRole("link", { name: "Open: 9 tests. View open tests" });
    expect(link.getAttribute("href")).toBe("/open");
    expect(link.getAttribute("title")).toBeNull();
  });

  it("keeps delta/footer visible to screen readers (no hiding aria-label) and uses valid span HTML inside buttons and links", () => {
    renderStrip(
      <KpiStrip
        tiles={[
          {
            id: "tile-a",
            label: "Review Queue",
            value: 5,
            hint: "Click to inspect",
            onClick: vi.fn(),
            delta: <span>+2 vs prior</span>,
            footer: <span>Footer A</span>
          },
          {
            id: "tile-b",
            label: "Library",
            value: 9,
            to: "/library",
            footer: <span>Footer B</span>
          }
        ]}
      />
    );

    const btn = screen.getByRole("button", { name: /Review Queue/ });
    expect(btn.getAttribute("aria-label")).toBeNull();
    expect(within(btn).getByText("Footer A")).toBeTruthy();
    expect(within(btn).getByText("+2 vs prior")).toBeTruthy();
    expect(btn.querySelectorAll("div, p")).toHaveLength(0);

    const link = screen.getByRole("link", { name: /Library/ });
    expect(link.getAttribute("aria-label")).toBeNull();
    expect(within(link).getByText("Footer B")).toBeTruthy();
    expect(link.querySelectorAll("div, p")).toHaveLength(0);
  });

  it("keeps explicit ariaLabel while linking footer via aria-describedby and leaving title for MUI Tooltip describeChild", () => {
    renderStrip(
      <KpiStrip
        tiles={[
          {
            id: "tat",
            label: "Sample TAT",
            value: "4.2 days",
            ariaLabel: "Sample TAT: 4.2 days. Show records",
            tooltip: "Days from receipt to approval.",
            onClick: vi.fn(),
            footer: <span>n = 31</span>
          }
        ]}
      />
    );

    const btn = screen.getByRole("button", { name: "Sample TAT: 4.2 days. Show records" });
    const descId = btn.getAttribute("aria-describedby");
    expect(descId).toBeTruthy();
    expect(document.getElementById(descId!)?.textContent).toContain("n = 31");
    expect(btn.getAttribute("title")).toBe("Days from receipt to approval.");
  });

  it("exposes static tile tooltip/hint inside the tile without tabIndex", () => {
    renderStrip(
      <KpiStrip
        tiles={[
          { id: "oos", label: "Out of spec", value: 2, tone: "detected", tooltip: "Quality signal note" }
        ]}
      />
    );

    const paper = screen.getByText("Out of spec").closest(".MuiPaper-root") as HTMLElement;
    expect(paper.getAttribute("tabindex")).toBeNull();
    expect(paper.textContent).toContain("Quality signal note");
  });

  it("uses fluid auto-fit columns with minimum widths and keeps label wrapping whole words with icon wrap-reverse", () => {
    expect(summaryTilesGridColumns(10, undefined, true)).toBe("repeat(auto-fit, minmax(min(100%, max(150px, calc((100% - 48px) / 5))), 1fr))");
    expect(summaryTilesGridColumns(6, undefined, false)).toBe("repeat(auto-fit, minmax(min(100%, max(140px, calc((100% - 60px) / 6))), 1fr))");
    const capped = summaryTilesGridColumns(6, { xs: 1, md: 6 }, false);
    expect(capped).toEqual({
      xs: "minmax(0, 1fr)",
      md: "repeat(auto-fit, minmax(min(100%, max(140px, calc((100% - 60px) / 6))), 1fr))"
    });

    renderStrip(
      <KpiStrip
        noMargin
        tiles={[
          { id: "long", label: "LongUnbrokenLabelCheck", value: 4, icon: <span>*</span> }
        ]}
      />
    );

    const label = screen.getByText("LongUnbrokenLabelCheck");
    expect(getComputedStyle(label).overflowWrap).toBe("break-word");
    const header = label.parentElement as HTMLElement;
    expect(getComputedStyle(header).flexWrap).toBe("wrap-reverse");
    const card = label.closest(".MuiPaper-root") as HTMLElement;
    expect(getComputedStyle(card).justifyContent).toBe("flex-start");
  });

  it("uses loadingLabel={null} to suppress role='status' in both variants and puts role='status' on hidden span otherwise", () => {
    const { rerender } = renderStrip(
      <KpiStrip loading tiles={[{ id: "a", label: "A", value: 1 }, { id: "b", label: "B", value: 2 }]} />
    );
    expect(screen.getByRole("status").tagName).toBe("SPAN");

    rerender(
      <ThemeProvider theme={getTheme("light")}>
        <MemoryRouter>
          <KpiStrip loading loadingLabel={null} tiles={[{ id: "a", label: "A", value: 1 }]} />
        </MemoryRouter>
      </ThemeProvider>
    );
    expect(screen.queryByRole("status")).toBeNull();

    rerender(
      <ThemeProvider theme={getTheme("light")}>
        <MemoryRouter>
          <KpiStrip loading variant="tabs" ariaLabel="Queues" loadingLabel="Loading queues" tiles={[{ id: "a", label: "A", value: null }]} />
        </MemoryRouter>
      </ThemeProvider>
    );
    const nav = screen.getByRole("navigation", { name: "Queues" });
    expect(within(nav).getByRole("status").tagName).toBe("SPAN");

    rerender(
      <ThemeProvider theme={getTheme("light")}>
        <MemoryRouter>
          <KpiStrip loading variant="tabs" ariaLabel="Queues" loadingLabel={null} tiles={[{ id: "a", label: "A", value: null }]} />
        </MemoryRouter>
      </ThemeProvider>
    );
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("applies stripe only for positive numbers or string values with alarm=true, and does not dim zero tiles with opacity", () => {
    renderStrip(
      <KpiStrip
        tiles={[
          { id: "zero", label: "Zero Alert", value: 0, tone: "detected", onClick: vi.fn() },
          { id: "pos", label: "Positive Alert", value: 2, tone: "detected" },
          { id: "str-off", label: "String Off", value: "2", tone: "detected" },
          { id: "str-on", label: "String On", value: "2", tone: "detected", alarm: true },
          { id: "nodata", label: "Empty KPI", value: "No data", valueSize: "text" }
        ]}
      />
    );

    const zeroBtn = screen.getByRole("button", { name: /Zero Alert/ });
    expect(getComputedStyle(zeroBtn).opacity).toBe("1");
    expect(getComputedStyle(zeroBtn).borderInlineStartWidth).not.toBe("4px");

    const posPaper = screen.getByText("Positive Alert").closest(".MuiPaper-root") as HTMLElement;
    expect(getComputedStyle(posPaper).borderInlineStartWidth).toBe("4px");

    const strOffPaper = screen.getByText("String Off").closest(".MuiPaper-root") as HTMLElement;
    expect(getComputedStyle(strOffPaper).borderInlineStartWidth).not.toBe("4px");

    const strOnPaper = screen.getByText("String On").closest(".MuiPaper-root") as HTMLElement;
    expect(getComputedStyle(strOnPaper).borderInlineStartWidth).toBe("4px");

    const noDataEl = screen.getByText("No data");
    expect(getComputedStyle(noDataEl).fontSize).toBe("20px");
  });

  it("uses stable id keys without duplicate-key warnings when labels repeat", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      renderStrip(
        <KpiStrip
          tiles={[
            { id: "tile-a", label: "Count", value: 10 },
            { id: "tile-b", label: "Count", value: 20 }
          ]}
        />
      );
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });
});
