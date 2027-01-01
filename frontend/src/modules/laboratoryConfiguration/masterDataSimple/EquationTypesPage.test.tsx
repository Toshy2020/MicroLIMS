import { AxiosError, AxiosHeaders } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { masterDataOptions, type EquationTypeDto } from "../../../services/masterDataOptions";
import { EquationTypesPage } from "./EquationTypesPage";

vi.mock("../../../services/masterDataOptions", () => ({
  masterDataOptions: {
    getEquationTypes: vi.fn()
  }
}));

const EQUATIONS: EquationTypeDto[] = [
  {
    code: "ASSAY",
    name: "Assay by HPLC",
    formulaText: "(At / As) * (Cs / Ct) * P",
    requiredInputs: ["At", "As", "Cs", "Ct", "P"]
  }
];

function makeError(message: string) {
  const headers = new AxiosHeaders();
  return new AxiosError(message, "ERR_BAD_RESPONSE", undefined, undefined, {
    status: 500,
    statusText: "Error",
    headers,
    config: { headers },
    data: { message }
  });
}

function renderPage() {
  return render(
    <PinnedLightTheme>
      <MemoryRouter>
        <EquationTypesPage />
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe("EquationTypesPage", () => {
  it("loads equation types with an AbortSignal and filters by search", async () => {
    const user = userEvent.setup();
    vi.mocked(masterDataOptions.getEquationTypes).mockResolvedValue(EQUATIONS);

    renderPage();

    expect(await screen.findByText("Assay by HPLC")).toBeTruthy();
    expect(masterDataOptions.getEquationTypes).toHaveBeenCalledWith(expect.any(AbortSignal));

    const search = screen.getByRole("textbox", { name: /search name, code or formula/i });
    await user.type(search, "zzz");
    expect(await screen.findByText("No matching equation types")).toBeTruthy();
  });

  it("shows failed load alert without showing empty state and retries", async () => {
    const user = userEvent.setup();
    vi.mocked(masterDataOptions.getEquationTypes)
      .mockRejectedValueOnce(makeError("Equations unavailable"))
      .mockResolvedValueOnce(EQUATIONS);

    renderPage();

    expect(await screen.findByText("Equations unavailable")).toBeTruthy();
    expect(screen.queryByText("No equation types found")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Assay by HPLC")).toBeTruthy();
  });
});
