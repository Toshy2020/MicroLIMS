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

function renderStrip(ui: React.ReactElement, bench = false) {
  return render(
    <ThemeProvider theme={getTheme("light", bench)}>
      <MemoryRouter>{ui}</MemoryRouter>
    </ThemeProvider>
  );
}

describe("KpiStrip / SummaryTiles shared component", () => {
  it("re-exports the moved SummaryTiles component from configHierarchy", () => {
    expect(ReExportedSummaryTiles).toBe(SummaryTiles);
  });

  it("renders variant='tabs' as a nav landmark with aria-label, pressed state, and blank null values", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    renderStrip(
      <KpiStrip
        variant="tabs"
        ariaLabel="Work queue tabs"
        tiles={[
          { id: "pending", label: "Pending", value: null, hint: "Items waiting", active: false, onClick: vi.fn() },
          { id: "ready", label: "Ready", value: 4, tone: "purple", hint: "Ready for reading", active: true, onClick: onSelect }
        ]}
      />
    );

    const nav = screen.getByRole("navigation", { name: "Work queue tabs" });
    const buttons = within(nav).getAllByRole("button");
    expect(buttons).toHaveLength(2);
    expect(buttons[0].getAttribute("aria-pressed")).toBe("false");
    expect(buttons[1].getAttribute("aria-pressed")).toBe("true");
    expect(buttons[0].getAttribute("aria-label")).toBe("Pending. Items waiting");
    expect(buttons[0].getAttribute("aria-label")).not.toContain("null");
    expect(screen.queryByText("0", { selector: "p, span:not([aria-hidden])" })).toBeNull();
    expect(buttons[1].getAttribute("aria-label")).toBe("Ready: 4. Ready for reading. Filtering");

    await user.click(buttons[1]);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("includes label, value, caption, hint, and active state in interactive tile accessible name", () => {
    renderStrip(
      <KpiStrip
        tiles={[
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

    const filterBtn = screen.getByRole("button", { name: "Overdue: 3 samples. Past SLA deadline. Filtering" });
    expect(filterBtn.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("Filtering")).toBeTruthy();

    const link = screen.getByRole("link", { name: "Open: 9 tests. View open tests" });
    expect(link.getAttribute("href")).toBe("/open");
  });

  it("renders delta and footer slots cleanly and uses stable id keys even with duplicate labels", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      renderStrip(
        <KpiStrip
          tiles={[
            {
              id: "tile-a",
              label: "Count",
              value: 10,
              delta: <span>+2 vs prior</span>,
              footer: <span>Footer A</span>
            },
            {
              id: "tile-b",
              label: "Count",
              value: 20,
              footer: <span>Footer B</span>
            }
          ]}
        />
      );

      expect(screen.getByText("+2 vs prior")).toBeTruthy();
      expect(screen.getByText("Footer A")).toBeTruthy();
      expect(screen.getByText("Footer B")).toBeTruthy();
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("uses matching responsive columns including sm and exposes role='status' while loading", () => {
    expect(summaryTilesGridColumns(4)).toEqual({
      xs: "repeat(2, minmax(0, 1fr))",
      sm: "repeat(3, minmax(0, 1fr))",
      md: "repeat(4, minmax(0, 1fr))"
    });

    const { rerender } = renderStrip(
      <KpiStrip
        loading
        tiles={[
          { id: "a", label: "A", value: 1 },
          { id: "b", label: "B", value: 2 },
          { id: "c", label: "C", value: 3 },
          { id: "d", label: "D", value: 4 }
        ]}
      />
    );

    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Loading");

    rerender(
      <ThemeProvider theme={getTheme("light")}>
        <MemoryRouter>
          <KpiStrip
            loading
            variant="tabs"
            ariaLabel="Loading queues"
            loadingLabel="Loading queues"
            tiles={[
              { id: "a", label: "A", value: null },
              { id: "b", label: "B", value: null }
            ]}
          />
        </MemoryRouter>
      </ThemeProvider>
    );

    const tabsNav = screen.getByRole("navigation", { name: "Loading queues" });
    expect(within(tabsNav).getByRole("status").textContent).toContain("Loading queues");
  });

  it("gives alarming tiles without icons a non-colour inline-start accent border", () => {
    renderStrip(
      <KpiStrip
        tiles={[
          { id: "oos", label: "Out of spec", value: 2, tone: "detected" }
        ]}
      />
    );

    const label = screen.getByText("Out of spec");
    const paper = label.closest(".MuiPaper-root") as HTMLElement;
    expect(getComputedStyle(paper).borderInlineStartWidth).toBe("4px");
  });

  it("keeps bench-mode tabs at least 48px high", () => {
    renderStrip(
      <KpiStrip
        variant="tabs"
        ariaLabel="Bench queues"
        tiles={[{ id: "q1", label: "Queue 1", value: 2, active: false, onClick: vi.fn() }]}
      />,
      true
    );

    const tab = screen.getByRole("button", { name: /Queue 1/ });
    expect(parseFloat(getComputedStyle(tab).minHeight)).toBeGreaterThanOrEqual(48);
  });
});

describe("alarm stripe", () => {
  const stripe = (value: number | null) => {
    const { unmount } = renderStrip(
      <KpiStrip tiles={[{ label: "Overdue", value, tone: "detected", hint: "h", onClick: () => {} }]} />
    );
    const width = getComputedStyle(screen.getByRole("button", { name: /Overdue/ })).borderInlineStartWidth;
    unmount();
    return width;
  };

  it("marks an alarming tile only when its count is above zero", () => {
    expect(stripe(3)).toBe("4px");
    expect(stripe(0)).not.toBe("4px");
    expect(stripe(null)).not.toBe("4px");
  });
});
