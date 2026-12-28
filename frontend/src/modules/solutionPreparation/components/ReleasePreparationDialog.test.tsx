import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { ReleasePreparationDialog } from "./ReleasePreparationDialog";
import { SolutionPreparationService } from "../services/SolutionPreparationService";

vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn().mockResolvedValue({ Approved: "Recorded Approved", "Rejected:SolutionPreparation": "Recorded Rejected" })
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

const signIn = async (code: "Approved" | "Rejected", reason?: string) => {
  const approved = code === "Approved";
  const step = approved ? "Approve solution release" : "Reject solution release";
  const button = approved ? "Sign and approve" : "Sign and reject";
  await userEvent.click(screen.getByRole("button", { name: "Continue to sign" }));
  const dialog = await screen.findByRole("dialog", { name: new RegExp(`^Electronic signature\\s*${step}$`) });
  expect(dialog.textContent).toContain(`Recorded ${code}`);
  expect(dialog.textContent).toContain("Phosphate buffer");
  expect(dialog.textContent).toContain("DL-PB01/11/2026");
  expect(dialog.textContent).toContain(approved ? "Approve" : "Reject");
  if (reason) expect(dialog.textContent).toContain(reason);
  expect(dialog.textContent).not.toContain("I am releasing");
  expect(dialog.textContent).not.toContain("I am rejecting");
  await userEvent.type(await screen.findByLabelText(/Password/), "secret");
  await userEvent.click(screen.getByRole("button", { name: button }));
};

describe("ReleasePreparationDialog", () => {
  it("signs an approval and posts the decision", async () => {
    vi.mocked(SolutionPreparationService.release).mockResolvedValue({} as never);
    const onSuccess = vi.fn();
    const onClose = vi.fn();
    renderDialog(onSuccess, onClose);

    await signIn("Approved");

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
    await signIn("Rejected");

    expect(await screen.findByText("A comment is required to reject a preparation.")).toBeTruthy();
    expect(SolutionPreparationService.release).toHaveBeenCalledWith(31, { approved: false, comment: null, password: "secret" });
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("sends the trimmed comment with a rejection", async () => {
    vi.mocked(SolutionPreparationService.release).mockResolvedValue({} as never);
    renderDialog();

    await userEvent.click(screen.getByLabelText("Reject"));
    await userEvent.type(screen.getByLabelText(/^Comment/), "  Turbid  ");
    await signIn("Rejected", "Turbid");

    await waitFor(() =>
      expect(SolutionPreparationService.release).toHaveBeenCalledWith(31, { approved: false, comment: "Turbid", password: "secret" })
    );
  });
});
