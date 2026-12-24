import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material/styles";
import { lightTheme } from "../../theme";
import { AuthProvider } from "../../contexts/AuthContext";
import { PreparationListPage } from "./PreparationListPage";
import { SolutionPreparationService } from "./services/SolutionPreparationService";
import type { SolutionPreparationListItem } from "./types";

vi.mock("./services/SolutionPreparationService", () => ({
  SolutionPreparationService: { getAll: vi.fn() }
}));

const items: SolutionPreparationListItem[] = [
  {
    id: 1,
    code: "MP-2026-0001",
    type: "MobilePhase",
    solutionMasterName: "Phosphate Buffer pH 6.8",
    hplcMethodAbbreviation: "AMX-01",
    effectiveStatus: "Prepared",
    preparedAt: "2026-11-18T08:00:00Z",
    expiresAt: "2026-11-25T08:00:00Z",
    preparedByUserName: "Analyst One",
    approvalStatus: "PendingReview"
  },
  {
    id: 2,
    code: "DL-2026-0002",
    type: "Diluent",
    solutionMasterName: "Methanol Water 50:50",
    hplcMethodAbbreviation: "CIP-02",
    effectiveStatus: "InProgress",
    preparedAt: null,
    expiresAt: null,
    preparedByUserName: "Analyst Two",
    approvalStatus: null
  }
];

function renderPage() {
  return render(
    <ThemeProvider theme={lightTheme}>
      <AuthProvider>
        <MemoryRouter>
          <PreparationListPage />
        </MemoryRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}

describe("PreparationListPage filters characterization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(SolutionPreparationService.getAll).mockResolvedValue(items);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("loads unfiltered initially, sends status/type to server, and filters search/release client-side", async () => {
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText("MP-2026-0001")).toBeTruthy();
    expect(screen.getByText("DL-2026-0002")).toBeTruthy();
    expect(screen.getByText("2 results")).toBeTruthy();
    expect(SolutionPreparationService.getAll).toHaveBeenCalledWith(undefined, undefined);

    // Release filter (client-side)
    await user.click(screen.getByRole("combobox", { name: "Release" }));
    await user.click(await screen.findByRole("option", { name: "Awaiting release" }));
    expect(screen.getByText("MP-2026-0001")).toBeTruthy();
    expect(screen.queryByText("DL-2026-0002")).toBeNull();
    expect(screen.getByText("1 result")).toBeTruthy();

    // Status filter (server call)
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "Prepared" }));
    await waitFor(() =>
      expect(SolutionPreparationService.getAll).toHaveBeenCalledWith("Prepared", undefined)
    );

    // Type filter (server call)
    await user.click(screen.getByRole("combobox", { name: "Type" }));
    await user.click(await screen.findByRole("option", { name: "Mobile Phase" }));
    await waitFor(() =>
      expect(SolutionPreparationService.getAll).toHaveBeenCalledWith("Prepared", "MobilePhase")
    );

    // Search (debounced client-side)
    const search = screen.getByRole("textbox", { name: "Search code, recipe, method, preparer..." });
    await user.type(search, "no-such-prep");
    await waitFor(() => expect(screen.getByText("0 results")).toBeTruthy());

    // Reset clears search and all dropdowns and reloads unfiltered
    await user.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(SolutionPreparationService.getAll).toHaveBeenLastCalledWith(undefined, undefined));
    expect((search as HTMLInputElement).value).toBe("");
    expect(await screen.findByText("MP-2026-0001")).toBeTruthy();
    expect(screen.getByText("DL-2026-0002")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();
  });
});
