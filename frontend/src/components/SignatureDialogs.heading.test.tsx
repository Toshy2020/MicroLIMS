import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../contexts/AuthContext";
import { signInForTest } from "../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { SignatureDialog } from "./SignatureDialog";
import { ElectronicSignatureDialog } from "../modules/documentControl/components/ElectronicSignatureDialog";
import { SignOffDialog } from "../modules/workingStandards/qualifications/SignOffDialog";

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

function expectSingleH2NamingDialog(dialogName: string) {
  const dialog = screen.getByRole("dialog", { name: dialogName });
  const headings = within(dialog).getAllByRole("heading");
  expect(headings).toHaveLength(1);
  const heading = headings[0];
  expect(heading.tagName).toBe("H2");
  expect(heading.textContent).toBe(dialogName);
  expect(dialog.getAttribute("aria-labelledby")).toBe(heading.id);
  expect(document.querySelectorAll(`[id="${heading.id}"]`)).toHaveLength(1);
  expect(heading.querySelector("h1, h2, h3, h4, h5, h6")).toBeNull();
  return dialog;
}

describe("signature dialogs heading semantics", () => {
  it("SignatureDialog has one h2 naming it and no nested heading", () => {
    signInForTest(73);
    localStorage.setItem("microlims_username", "actor");
    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <AuthProvider>
            <SignatureDialog
              open
              meaningStatement="I approve this result."
              onCancel={vi.fn()}
              onConfirm={vi.fn()}
            />
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    const dialog = expectSingleH2NamingDialog("Electronic Signature");
    const buttons = within(dialog).getAllByRole("button");
    expect(buttons[buttons.length - 2].textContent).toBe("Cancel");
    expect(buttons[buttons.length - 1].textContent).toBe("Sign");
  });

  it("ElectronicSignatureDialog has one h2 naming it, no close button, and no nested heading", () => {
    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <ElectronicSignatureDialog
            open
            onClose={vi.fn()}
            onConfirm={vi.fn()}
            documentCode="SOP-101"
            documentTitle="Test SOP"
            revisionNumber="01"
            signerFullName="Approver Name"
            signerUsername="approver"
            meaning="Approved"
          />
        </MemoryRouter>
      </PinnedLightTheme>
    );

    const dialog = expectSingleH2NamingDialog("21 CFR Part 11 Electronic Signature");
    expect(within(dialog).queryByRole("button", { name: "Close dialog" })).toBeNull();
    const buttons = within(dialog).getAllByRole("button");
    expect(buttons[buttons.length - 2].textContent).toBe("Cancel");
    expect(buttons[buttons.length - 1].textContent).toBe("Sign & Approve");
  });

  it("ElectronicSignatureDialog signs exactly once when Enter is pressed in the filled password field, and not when it is empty", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn(() => new Promise<void>(() => {}));
    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <ElectronicSignatureDialog
            open
            onClose={vi.fn()}
            onConfirm={onConfirm}
            documentCode="SOP-101"
            documentTitle="Test SOP"
            revisionNumber="01"
            signerFullName="Approver Name"
            signerUsername="approver"
            meaning="Approved"
          />
        </MemoryRouter>
      </PinnedLightTheme>
    );
    const password = screen.getByLabelText(/^Re-enter Your Password to Authenticate/);
    await user.click(password);
    await user.keyboard("{Enter}");
    expect(onConfirm).not.toHaveBeenCalled();
    await user.keyboard("secret-1{Enter}{Enter}");
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("SignOffDialog has one h2 naming it and no nested heading", () => {
    signInForTest(74);
    localStorage.setItem("microlims_username", "qualification-reviewer");
    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <AuthProvider>
            <SignOffDialog
              open
              actionType="approve"
              qualificationId={10}
              qualificationCode="WS-01"
              onClose={vi.fn()}
              onSuccess={vi.fn()}
            />
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    const dialog = expectSingleH2NamingDialog("Approve Qualification WS-01");
    const buttons = within(dialog).getAllByRole("button");
    expect(buttons[buttons.length - 2].textContent).toBe("Cancel");
    expect(buttons[buttons.length - 1].textContent).toBe("Sign & Approve");
  });
});
