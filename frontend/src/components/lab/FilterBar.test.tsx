import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "@mui/material/styles";
import { lightTheme } from "../../theme";
import { FilterBar } from "./FilterBar";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("FilterBar", () => {
  it("exposes distinct role=search landmarks when two bars share a page", () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <FilterBar label="Equipment" search="" onSearch={vi.fn()} placeholder="Search equipment" />
        <FilterBar label="Materials" search="" onSearch={vi.fn()} placeholder="Search materials" />
      </ThemeProvider>
    );
    expect(screen.getByRole("search", { name: "Equipment" })).toBeTruthy();
    expect(screen.getByRole("search", { name: "Materials" })).toBeTruthy();
  });

  it("submits search once on Enter without waiting for debounce, and ignores unchanged Enter", async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    render(
      <StrictMode>
        <ThemeProvider theme={lightTheme}>
          <FilterBar search="" onSearch={onSearch} placeholder="Search" />
        </ThemeProvider>
      </StrictMode>
    );

    const input = screen.getByRole("textbox", { name: "Search" });
    await user.click(input);
    await user.keyboard("{Enter}");
    expect(onSearch).not.toHaveBeenCalled();

    await user.type(input, "abc{Enter}");
    expect(onSearch).toHaveBeenCalledExactlyOnceWith("abc");

    await user.keyboard("{Enter}");
    expect(onSearch).toHaveBeenCalledExactlyOnceWith("abc");
  });

  it("never overwrites newer typing with a late echo of an earlier value we sent", async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    const { rerender } = render(
      <StrictMode>
        <ThemeProvider theme={lightTheme}>
          <FilterBar search="" onSearch={onSearch} placeholder="Search" />
        </ThemeProvider>
      </StrictMode>
    );

    const input = screen.getByRole("textbox", { name: "Search" }) as HTMLInputElement;
    await user.type(input, "a");
    await waitFor(() => expect(onSearch).toHaveBeenCalledExactlyOnceWith("a"));

    await user.type(input, "bc");
    // Parent delivers the earlier sent value "a" after user typed "abc".
    rerender(
      <StrictMode>
        <ThemeProvider theme={lightTheme}>
          <FilterBar search="a" onSearch={onSearch} placeholder="Search" />
        </ThemeProvider>
      </StrictMode>
    );
    expect(input.value).toBe("abc");
  });

  it("applies an external change immediately even during the 250 ms debounce window", async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    const { rerender } = render(
      <StrictMode>
        <ThemeProvider theme={lightTheme}>
          <FilterBar search="initial" onSearch={onSearch} placeholder="Search" />
        </ThemeProvider>
      </StrictMode>
    );
    const input = screen.getByRole("textbox", { name: "Search" }) as HTMLInputElement;
    expect(input.value).toBe("initial");

    await user.type(input, "x");
    expect(input.value).toBe("initialx");

    // External reset / saved view / Back wins immediately.
    rerender(
      <StrictMode>
        <ThemeProvider theme={lightTheme}>
          <FilterBar search="" onSearch={onSearch} placeholder="Search" />
        </ThemeProvider>
      </StrictMode>
    );
    expect(input.value).toBe("");
  });

  it("shows onReset as soon as local text is non-empty, even when resetVisible is false", async () => {
    const user = userEvent.setup();
    const onReset = vi.fn();
    render(
      <ThemeProvider theme={lightTheme}>
        <FilterBar search="" onSearch={vi.fn()} onReset={onReset} resetVisible={false} placeholder="Search" />
      </ThemeProvider>
    );
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();

    await user.type(screen.getByRole("textbox", { name: "Search" }), "q");
    const btn = screen.getByRole("button", { name: "Reset" });
    await user.click(btn);
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it("clears live count during loading and announces only the new settled count once (10 -> loading -> 3)", () => {
    vi.useFakeTimers();
    const { rerender } = render(
      <ThemeProvider theme={lightTheme}>
        <FilterBar search="" onSearch={vi.fn()} resultCount={undefined} />
      </ThemeProvider>
    );

    // Live element stays mounted even when resultCount is undefined.
    const live = screen.getByRole("status");
    expect(live.textContent).toBe("");

    rerender(
      <ThemeProvider theme={lightTheme}>
        <FilterBar search="" onSearch={vi.fn()} resultCount={10} loading={false} />
      </ThemeProvider>
    );
    expect(live.textContent).toBe("");
    act(() => vi.advanceTimersByTime(450));
    expect(live.textContent).toBe("10 results");

    // Start loading: live count cleared immediately.
    rerender(
      <ThemeProvider theme={lightTheme}>
        <FilterBar search="" onSearch={vi.fn()} resultCount={10} loading />
      </ThemeProvider>
    );
    expect(live.textContent).toBe("");

    // Loading finishes with 3 results: silent until settled, then announces "3 results".
    rerender(
      <ThemeProvider theme={lightTheme}>
        <FilterBar search="" onSearch={vi.fn()} resultCount={3} loading={false} />
      </ThemeProvider>
    );
    expect(live.textContent).toBe("");
    act(() => vi.advanceTimersByTime(450));
    expect(live.textContent).toBe("3 results");
  });

  it("mounts the live region empty, then says the first count once", () => {
    vi.useFakeTimers();
    render(
      <ThemeProvider theme={lightTheme}>
        <FilterBar search="" onSearch={vi.fn()} resultCount={3} />
      </ThemeProvider>
    );
    const live = screen.getByRole("status");
    expect(live.textContent).toBe("");
    act(() => vi.advanceTimersByTime(450));
    expect(live.textContent).toBe("3 results");
  });
});
