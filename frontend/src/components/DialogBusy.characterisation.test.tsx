import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Button, TextField } from "@mui/material";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { AuthProvider } from "../contexts/AuthContext";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { AppDialog } from "./AppDialog";
import { FloatingDialog } from "./FloatingDialog";
import { FormDialog } from "./lab/FormDialog";
import { SignatureDialog } from "./SignatureDialog";
import { SignOffDialog } from "../modules/workingStandards/qualifications/SignOffDialog";
import { WorkingStandardService } from "../modules/workingStandards/services/WorkingStandardService";
import type { WorkingStandardQualificationDto } from "../modules/workingStandards/types";

vi.mock("../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn(async () => ({
    Reviewed: "I have reviewed the test data and confirm it is complete and accurate.",
    "Approved:WorkingStandardQualification": "I approve this working standard qualification and release the standard for analytical testing.",
    "Rejected:WorkingStandardQualification": "I reject this working standard qualification.",
    "Approved:DocumentRevision": "I approve this document revision."
  }))
}));

vi.mock("../modules/workingStandards/services/WorkingStandardService", () => ({
  WorkingStandardService: {
    review: vi.fn(),
    approve: vi.fn(),
    rejectAtReview: vi.fn(),
    rejectAtApproval: vi.fn(),
    returnQualification: vi.fn()
  }
}));

function seedAuth() {
  const payload = btoa(
    JSON.stringify({
      "http://schemas.microsoft.com/ws/2008/06/identity/claims/role": "SectionHead",
      permission: "Samples.View"
    })
  );
  localStorage.setItem("microlims_token", `h.${payload}.s`);
  localStorage.setItem("microlims_username", "head");
  localStorage.setItem("microlims_full_name", "Head One");
  localStorage.setItem("microlims_sign_in_method", "Local");
}

function renderWithProviders(ui: React.ReactElement) {
  return render(
    <PinnedLightTheme>
      <MemoryRouter>
        <LanguageProvider>
          <AuthProvider>{ui}</AuthProvider>
        </LanguageProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  seedAuth();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("Shared dialogs current-behaviour characterisation (G62)", () => {
  it("AppDialog idle closes on Escape, backdrop and Close button", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithProviders(
      <AppDialog open title="Idle app dialog" onClose={onClose} actions={<Button onClick={onClose}>Done</Button>}>
        <p>Body</p>
      </AppDialog>
    );

    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Close dialog" }));
    const backdrop = document.querySelector(".MuiBackdrop-root") as HTMLElement;
    await user.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("FloatingDialog forwards title, content, actions and calls onClose when idle", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithProviders(
      <FloatingDialog open title="Idle floating" onClose={onClose} actions={<Button onClick={onClose}>Cancel</Button>}>
        <p>Floating body</p>
      </FloatingDialog>
    );

    expect(screen.getByRole("dialog", { name: "Idle floating" })).toBeTruthy();
    expect(screen.getByText("Floating body")).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("FormDialog submits once with the expected callback count", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    renderWithProviders(
      <FormDialog open title="Characterise form" onClose={onClose} onSubmit={onSubmit} submitLabel="Save">
        <TextField label="Name" required defaultValue="Media A" />
      </FormDialog>
    );

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("SignatureDialog sends password and optional second signer payload unchanged", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    renderWithProviders(
      <SignatureDialog
        open
        meaningStatement="I approve this test record."
        requireSecondSigner
        onCancel={vi.fn()}
        onConfirm={onConfirm}
      />
    );

    await user.type(screen.getByLabelText(/^Password/), "secret-1");
    await user.type(screen.getByLabelText(/^Second signer username/), " reviewer ");
    await user.type(screen.getByLabelText(/^Second signer password/), "secret-2");
    await user.click(screen.getByRole("button", { name: "Sign" }));

    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledTimes(1);
      expect(onConfirm).toHaveBeenCalledWith("secret-1", { username: "reviewer", password: "secret-2" });
    });
  });

  it("SignOffDialog sends exact approve payload and calls onSuccess then onClose", async () => {
    const user = userEvent.setup();
    const dto = { id: 42 } as WorkingStandardQualificationDto;
    const approveSpy = vi.mocked(WorkingStandardService.approve).mockResolvedValue(dto);
    const calls: string[] = [];
    const onSuccess = vi.fn(() => calls.push("success"));
    const onClose = vi.fn(() => calls.push("close"));

    renderWithProviders(
      <SignOffDialog
        open
        actionType="approve"
        qualificationId={42}
        qualificationCode="WSQ-042"
        onClose={onClose}
        onSuccess={onSuccess}
      />
    );

    await user.type(screen.getByLabelText(/Comment/i), "Looks good");
    await user.type(screen.getByLabelText(/^Password/), "pw-42");
    await user.click(screen.getByRole("button", { name: /Approve/i }));

    await waitFor(() => expect(approveSpy).toHaveBeenCalledTimes(1));
    expect(approveSpy).toHaveBeenCalledWith(42, { password: "pw-42", comment: "Looks good" });
    expect(onSuccess).toHaveBeenCalledWith(dto);
    expect(calls).toEqual(["success", "close"]);
  });
});
