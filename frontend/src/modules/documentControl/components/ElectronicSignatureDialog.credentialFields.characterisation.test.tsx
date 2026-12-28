import { AuthProvider } from "../../../contexts/AuthContext";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { pinCredentialField } from "../../../components/credentialField.testUtils";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { ElectronicSignatureDialog } from "./ElectronicSignatureDialog";

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn(async () => ({
    Reviewed: "I have reviewed the test data and confirm it is complete and accurate.",
    "Approved:WorkingStandardQualification": "I approve this working standard qualification and release the standard for analytical testing.",
    "Rejected:WorkingStandardQualification": "I reject this working standard qualification.",
    "Approved:DocumentRevision": "I approve this document revision."
  }))
}));

it("pins the document approval password at current-password, masked by default, revealed by the toggle, with paste and copy intact", async () => {
  const user = userEvent.setup();
  localStorage.setItem("microlims_full_name", "Assigned Approver");
  render(<PinnedLightTheme><MemoryRouter>
    <AuthProvider>
    <ElectronicSignatureDialog open onClose={vi.fn()} onConfirm={vi.fn()} documentCode="SOP-CRED" documentTitle="Credential SOP"
      revisionNumber="02" />
    </AuthProvider>
  </MemoryRouter></PinnedLightTheme>);
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText("Assigned Approver")).toBeInstanceOf(HTMLElement);
  const password = () => dialog.getByLabelText(/^Password/) as HTMLInputElement;
  expect(dialog.queryByRole("textbox")).toBeNull();
  await pinCredentialField(user, password(), {
    type: "password", autocomplete: "current-password", label: "Password", name: null, id: null,
    ariaLabel: null, required: true,
  });
  await user.click(dialog.getByRole("button", { name: "Show password" }));
  expect(password().getAttribute("type")).toBe("text");
  expect(password().getAttribute("autocomplete")).toBe("current-password");
  await user.click(dialog.getByRole("button", { name: "Hide password" }));
  expect(password().getAttribute("type")).toBe("password");
});
