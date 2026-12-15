import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { ReleasePreparationDialog } from "./ReleasePreparationDialog";
import { SolutionPreparationService } from "../services/SolutionPreparationService";

vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn().mockResolvedValue({ Approved: "Recorded Approved", Rejected: "Recorded Rejected" })
}));

vi.mock("../services/SolutionPreparationService", () => ({
  SolutionPreparationService: { release: vi.fn() }
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const renderDialog = (onSuccess = vi.fn(), onClose = vi.fn()) =>
  render(
    <MemoryRouter><AuthProvider><PinnedLightTheme>
      <ReleasePreparationDialog
        open
        preparationId={31}
        code="DL-PB01/11/2026"
        solutionName="Phosphate buffer"
        onClose={onClose}
        onSuccess={onSuccess}
      />
    </PinnedLightTheme></AuthProvider></MemoryRouter>
  );

const signIn = async (code: "Approved" | "Rejected", context: string) => {
  await userEvent.click(screen.getByRole("button", { name: "Continue to sign" }));
  expect((await screen.findByText(`Recorded ${code}`)).closest('[role="alert"]')).toBeTruthy();
  expect(screen.getByText(context).closest('[role="alert"]')).toBeNull();
  await userEvent.type(await screen.findByLabelText(/Password/), "secret");
  await userEvent.click(screen.getByRole("button", { name: "Sign" }));
};

describe("ReleasePreparationDialog", () => {
  it("signs an approval and posts the decision", async () => {
    vi.mocked(SolutionPreparationService.release).mockResolvedValue({} as never);
    const onSuccess = vi.fn();
    const onClose = vi.fn();
    renderDialog(onSuccess, onClose);

    await signIn("Approved", "I am releasing Phosphate buffer (DL-PB01/11/2026) for use.");

    await waitFor(() =>
      expect(SolutionPreparationService.release).toHaveBeenCalledWith(31, { approved: true, comment: null, password: "secret" })
    );
    expect(onSuccess).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("shows the server's message when a rejection has no comment", async () => {
    vi.mocked(SolutionPreparationService.release).mockRejectedValue({
      response: { data: { message: "A comment is required to reject a preparation." } }
    });
    const onSuccess = vi.fn();
    renderDialog(onSuccess);

    await userEvent.click(screen.getByLabelText("Reject"));
    await signIn("Rejected", "I am rejecting Phosphate buffer (DL-PB01/11/2026); it can't be used.");

    expect(await screen.findByText("A comment is required to reject a preparation.")).toBeTruthy();
    expect(SolutionPreparationService.release).toHaveBeenCalledWith(31, { approved: false, comment: null, password: "secret" });
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("sends the trimmed comment with a rejection", async () => {
    vi.mocked(SolutionPreparationService.release).mockResolvedValue({} as never);
    renderDialog();

    await userEvent.click(screen.getByLabelText("Reject"));
    await userEvent.type(screen.getByLabelText(/^Comment/), "  Turbid  ");
    await signIn("Rejected", "I am rejecting Phosphate buffer (DL-PB01/11/2026); it can't be used. Comment: Turbid");

    await waitFor(() =>
      expect(SolutionPreparationService.release).toHaveBeenCalledWith(31, { approved: false, comment: "Turbid", password: "secret" })
    );
  });
});
