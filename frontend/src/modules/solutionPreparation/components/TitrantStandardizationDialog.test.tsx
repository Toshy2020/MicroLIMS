import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { TitrantStandardizationDialog } from "./TitrantStandardizationDialog";
import type { SolutionPreparationResponse } from "../types";

vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn().mockResolvedValue({ TitrantStandardized: "Recorded TitrantStandardized" })
}));

vi.mock("../services/SolutionPreparationService", () => ({
  SolutionPreparationService: { getStandardLotOptions: vi.fn().mockResolvedValue([{ materialId: 5, usable: true, purity: 99, lotLabel: "STD-5" }]) }
}));

afterEach(cleanup);

it("shows the recorded meaning and the details of the action", async () => {
  const user = userEvent.setup();
  const preparation = {
    id: 31,
    code: "T-31",
    solutionMasterName: "0.1M HCl",
    recipeSnapshotJson: JSON.stringify({ replicateCount: 1 })
  } as SolutionPreparationResponse;
  render(
    <MemoryRouter><AuthProvider><PinnedLightTheme>
      <TitrantStandardizationDialog open preparation={preparation} onClose={vi.fn()} onSuccess={vi.fn()} />
    </PinnedLightTheme></AuthProvider></MemoryRouter>
  );
  await user.type(await screen.findByLabelText(/weight.*mg/i), "5");
  await user.type(screen.getByLabelText(/titrant vol/i), "10");
  await user.click(screen.getByRole("button", { name: /sign.*submit/i }));
  const dialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Standardize titrant$/ });
  expect(dialog.textContent).toContain("Recorded TitrantStandardized");
  expect(dialog.textContent).toContain("0.1M HCl");
  expect(dialog.textContent).toContain("T-31");
  expect(dialog.textContent).toContain("5 mg / 10 mL");
  expect(dialog.textContent).not.toContain("I confirm that this titrant was standardized");
  expect(screen.getByRole("button", { name: "Sign and submit" })).toBeTruthy();
});
