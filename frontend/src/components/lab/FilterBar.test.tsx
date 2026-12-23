import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "@mui/material/styles";
import { lightTheme } from "../../theme";
import { FilterBar, type FilterChip } from "./FilterBar";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("FilterBar", () => {
  it("exposes role=search landmark with custom label", () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <FilterBar label="Filter equipment" search="" onSearch={vi.fn()} placeholder="Search equipment" />
      </ThemeProvider>
    );
    expect(screen.getByRole("search", { name: "Filter equipment" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Search equipment" })).toBeTruthy();
  });

  it("submits search immediately on Enter without waiting for debounce", async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    render(
      <ThemeProvider theme={lightTheme}>
        <FilterBar search="" onSearch={onSearch} placeholder="Search" />
      </ThemeProvider>
    );

    const input = screen.getByRole("textbox", { name: "Search" });
    await user.type(input, "abc{Enter}");
    expect(onSearch).toHaveBeenCalledWith("abc");
  });

  it("never overwrites text the user is typing when an older search prop arrives", async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    const { rerender } = render(
      <ThemeProvider theme={lightTheme}>
        <FilterBar search="" onSearch={onSearch} placeholder="Search" />
      </ThemeProvider>
    );

    const input = screen.getByRole("textbox", { name: "Search" }) as HTMLInputElement;
    await user.type(input, "a");
    await waitFor(() => expect(onSearch).toHaveBeenCalledWith("a"));

    // Simulate user typing further while parent responds slowly with the older value "a".
    await user.type(input, "bc");
    rerender(
      <ThemeProvider theme={lightTheme}>
        <FilterBar search="a" onSearch={onSearch} placeholder="Search" />
      </ThemeProvider>
    );
    expect(input.value).toBe("abc");

    // Simulate stale empty prop arriving while debounce is still pending.
    rerender(
      <ThemeProvider theme={lightTheme}>
        <FilterBar search="old-server-value" onSearch={onSearch} placeholder="Search" />
      </ThemeProvider>
    );
    expect(input.value).toBe("abc");
  });

  it("follows an external reset when the user is not actively typing", () => {
    const { rerender } = render(
      <ThemeProvider theme={lightTheme}>
        <FilterBar search="initial" onSearch={vi.fn()} placeholder="Search" />
      </ThemeProvider>
    );
    const input = screen.getByRole("textbox", { name: "Search" }) as HTMLInputElement;
    expect(input.value).toBe("initial");

    rerender(
      <ThemeProvider theme={lightTheme}>
        <FilterBar search="" onSearch={vi.fn()} placeholder="Search" />
      </ThemeProvider>
    );
    expect(input.value).toBe("");
  });

  it("shows onReset only when something is active and calls onReset", async () => {
    const user = userEvent.setup();
    const onReset = vi.fn();
    const { rerender } = render(
      <ThemeProvider theme={lightTheme}>
        <FilterBar search="" onSearch={vi.fn()} onReset={onReset} />
      </ThemeProvider>
    );
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();

    rerender(
      <ThemeProvider theme={lightTheme}>
        <FilterBar search="abc" onSearch={vi.fn()} onReset={onReset} />
      </ThemeProvider>
    );
    const btn = screen.getByRole("button", { name: "Reset" });
    await user.click(btn);
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it("opens moreFilters inline with active count, closes on Escape and returns focus", async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider theme={lightTheme}>
        <FilterBar
          search=""
          onSearch={vi.fn()}
          moreFilters={{
            activeCount: 2,
            content: <input aria-label="Secondary filter" />
          }}
        />
      </ThemeProvider>
    );

    const toggle = screen.getByRole("button", { name: "More filters (2)" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("textbox", { name: "Secondary filter" })).toBeNull();

    await user.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const secondary = await screen.findByRole("textbox", { name: "Secondary filter" });
    await user.click(secondary);
    await user.keyboard("{Escape}");

    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(toggle);
  });

  it("removes chips by keyboard and shifts focus to next chip, then back to search box", async () => {
    const user = userEvent.setup();
    function ChipHarness() {
      const [active, setActive] = useState<string[]>(["status", "type"]);
      const defs: Record<string, string> = { status: "Status: Active", type: "Type: Reagent" };
      const chips: FilterChip[] = active.map((key) => ({
        key,
        label: defs[key],
        onRemove: () => setActive((prev) => prev.filter((k) => k !== key))
      }));
      return <FilterBar search="" onSearch={vi.fn()} placeholder="Search items" chips={chips} />;
    }

    render(
      <ThemeProvider theme={lightTheme}>
        <ChipHarness />
      </ThemeProvider>
    );

    const firstChip = screen.getByRole("button", { name: "Remove filter: Status: Active" });
    firstChip.focus();
    await user.keyboard("{Delete}");

    const remainingChip = await screen.findByRole("button", { name: "Remove filter: Type: Reagent" });
    expect(document.activeElement).toBe(remainingChip);

    await user.keyboard("{Backspace}");
    expect(screen.queryByRole("button", { name: /Remove filter/ })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Search items" }));
  });

  it("suppresses live-region result announcements while loading and announces once settled", () => {
    vi.useFakeTimers();
    const { rerender } = render(
      <ThemeProvider theme={lightTheme}>
        <FilterBar search="" onSearch={vi.fn()} resultCount={5} loading />
      </ThemeProvider>
    );

    const live = screen.getByRole("status");
    expect(live.textContent).toBe("");

    rerender(
      <ThemeProvider theme={lightTheme}>
        <FilterBar search="" onSearch={vi.fn()} resultCount={12} loading={false} />
      </ThemeProvider>
    );
    // Not announced immediately before settling.
    expect(live.textContent).toBe("");

    act(() => {
      vi.advanceTimersByTime(450);
    });
    expect(live.textContent).toBe("12 results");

    // Going back to loading suppresses announcement again.
    rerender(
      <ThemeProvider theme={lightTheme}>
        <FilterBar search="" onSearch={vi.fn()} resultCount={12} loading />
      </ThemeProvider>
    );
    expect(live.textContent).toBe("");
  });
});
