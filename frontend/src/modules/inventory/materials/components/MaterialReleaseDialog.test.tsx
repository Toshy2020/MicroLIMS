import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { startNewLabsSession } from "../../../../hooks/myLabsCache";
import { getSignatureMeanings, type SignatureMeaningCatalogue } from "../../../../services/signatureMeaningService";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import { MaterialReleaseDialog } from "./MaterialReleaseDialog";
import { MaterialService } from "../services/MaterialService";
import type { MaterialItem } from "../types/materialTypes";

vi.mock("../../../../contexts/AuthContext", () => ({
  useAuth: () => ({ fullName: "Head One", username: "head", role: "SectionHead" })
}));
vi.mock("../../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn()
}));
vi.mock("../services/MaterialService", () => ({
  MaterialService: { release: vi.fn() }
}));

beforeEach(() => {
  startNewLabsSession();
  vi.mocked(getSignatureMeanings).mockResolvedValue({
    Approved: "I approve the release of this record for its intended use.",
    "Rejected:Material": "I reject this record; it does not conform to specification."
  } as SignatureMeaningCatalogue);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const lot = {
  id: 12, materialName: "Egg Yolk Tellurite Emulsion", batchNumber: "L-77", categoryName: "Supplement", approvalStatus: "PendingReview"
} as MaterialItem;

const renderDialog = (onSuccess = vi.fn(), onClose = vi.fn()) =>
  render(
    <PinnedLightTheme>
      <MaterialReleaseDialog open material={lot} onClose={onClose} onSuccess={onSuccess} />
    </PinnedLightTheme>
  );

const continueButton = () => screen.getByRole("button", { name: /^(Choose a decision|Continue to (approve|reject))$/ }) as HTMLButtonElement;

describe("MaterialReleaseDialog", () => {
  it("needs a comment to reject, but not to approve", async () => {
    renderDialog();
    // Nothing is chosen for the signer.
    expect(screen.getAllByRole("radio").map((r) => (r as HTMLInputElement).checked)).toEqual([false, false]);
    expect(continueButton().textContent).toBe("Choose a decision");
    expect(continueButton().disabled).toBe(true);

    await userEvent.click(screen.getByLabelText("Approve"));
    expect(continueButton().textContent).toBe("Continue to approve");
    expect(continueButton().disabled).toBe(false);

    await userEvent.click(screen.getByLabelText("Reject"));
    expect(continueButton().textContent).toBe("Continue to reject");
    expect(continueButton().disabled).toBe(true);

    await userEvent.type(screen.getByLabelText(/^Comment/), "Seal was broken");
    expect(continueButton().disabled).toBe(false);
  });

  it("signs an approval with the password and reports success", async () => {
    vi.mocked(MaterialService.release).mockResolvedValue({});
    const onSuccess = vi.fn();
    const onClose = vi.fn();
    renderDialog(onSuccess, onClose);

    await userEvent.click(screen.getByLabelText("Approve"));
    await userEvent.click(continueButton());
    const dialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Approve material lot release$/ });
    expect(dialog.textContent).toContain("I approve the release of this record for its intended use.");
    expect(dialog.textContent).toContain("Egg Yolk Tellurite Emulsion");
    expect(dialog.textContent).toContain("L-77");
    expect(dialog.textContent).toContain("Supplement");
    expect(dialog.textContent).toContain("Approve");
    expect(dialog.textContent).not.toContain("I am releasing Egg Yolk");
    await userEvent.type(screen.getByLabelText(/Password/), "secret");
    await userEvent.click(screen.getByRole("button", { name: "Sign and approve" }));

    await waitFor(() => expect(MaterialService.release).toHaveBeenCalledWith(12, { password: "secret", approved: true, comment: null }, undefined));
    expect(onSuccess).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("shows the server's refusal and stays open", async () => {
    vi.mocked(MaterialService.release).mockRejectedValue({
      response: { data: { message: "The person who received this lot can't release it." } }
    });
    const onSuccess = vi.fn();
    renderDialog(onSuccess);

    await userEvent.click(screen.getByLabelText("Reject"));
    await userEvent.type(screen.getByLabelText(/^Comment/), "Seal was broken");
    await userEvent.click(continueButton());
    const dialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Reject material lot release$/ });
    expect(dialog.textContent).toContain("I reject this record; it does not conform to specification.");
    expect(dialog.textContent).toContain("Egg Yolk Tellurite Emulsion");
    expect(dialog.textContent).toContain("L-77");
    expect(dialog.textContent).toContain("Seal was broken");
    expect(dialog.textContent).not.toContain("I am rejecting Egg Yolk");
    await userEvent.type(screen.getByLabelText(/Password/), "secret");
    await userEvent.click(screen.getByRole("button", { name: "Sign and reject" }));

    expect(await screen.findByText("The person who received this lot can't release it.")).toBeTruthy();
    expect(MaterialService.release).toHaveBeenCalledWith(12, { password: "secret", approved: false, comment: "Seal was broken" }, undefined);
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
