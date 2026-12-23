import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "@mui/material/styles";
import { lightTheme } from "../../../theme";
import { ItemFilterBar } from "./components/ItemFilterBar";

afterEach(cleanup);

describe("ItemFilterBar characterization", () => {
  it("renders search, category and status filters and hides reset when nothing is active", () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <ItemFilterBar
          searchQuery=""
          onSearchChange={vi.fn()}
          categoryFilter="ALL"
          onCategoryChange={vi.fn()}
          statusFilter="ALL"
          onStatusChange={vi.fn()}
          onReset={vi.fn()}
        />
      </ThemeProvider>
    );

    expect((screen.getByRole("textbox", { name: "Search items" }) as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("combobox", { name: "Filter by category" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Filter by status" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();
  });

  it("calls callbacks for category, status, search and reset", async () => {
    const user = userEvent.setup();
    const onSearchChange = vi.fn();
    const onCategoryChange = vi.fn();
    const onStatusChange = vi.fn();
    const onReset = vi.fn();

    render(
      <ThemeProvider theme={lightTheme}>
        <ItemFilterBar
          searchQuery="abc"
          onSearchChange={onSearchChange}
          categoryFilter="RawMaterial"
          onCategoryChange={onCategoryChange}
          statusFilter="Active"
          onStatusChange={onStatusChange}
          onReset={onReset}
        />
      </ThemeProvider>
    );

    const search = screen.getByRole("textbox", { name: "Search items" });
    await user.type(search, "d");
    await waitFor(() => expect(onSearchChange).toHaveBeenCalledExactlyOnceWith("abcd"));

    await user.click(screen.getByRole("combobox", { name: "Filter by category" }));
    await user.click(await screen.findByRole("option", { name: "Product" }));
    expect(onCategoryChange).toHaveBeenCalledExactlyOnceWith("FinishedProduct");

    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(await screen.findByRole("option", { name: "Frozen" }));
    expect(onStatusChange).toHaveBeenCalledExactlyOnceWith("Frozen");

    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(onReset).toHaveBeenCalledTimes(1);
  });
});
