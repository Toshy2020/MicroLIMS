import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { pinCredentialField } from "../../../components/credentialField.testUtils";
import { AuthProvider } from "../../../contexts/AuthContext";
import { startNewLabsSession } from "../../../hooks/myLabsCache";
import { signInForTest } from "../../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { SignOffDialog } from "./SignOffDialog";

vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn(async () => ({
    Reviewed: "I have reviewed the test data and confirm it is complete and accurate.",
    "Approved:WorkingStandardQualification": "I approve this working standard qualification and release the standard for analytical testing.",
    "Rejected:WorkingStandardQualification": "I reject this working standard qualification.",
    "Approved:DocumentRevision": "I approve this document revision."
  }))
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
});

it.each([
  { action: "review", id: 931, title: "Review Qualification WS-CRED" },
  { action: "approve", id: 932, title: "Approve Qualification WS-CRED" },
] as const)("pins the working-standard $action password at current-password with paste and copy intact", async row => {
  const user = userEvent.setup();
  signInForTest(74);
  localStorage.setItem("microlims_username", "qualification-reviewer");
  render(<PinnedLightTheme><MemoryRouter><AuthProvider>
    <SignOffDialog open actionType={row.action} qualificationId={row.id} qualificationCode="WS-CRED" onClose={vi.fn()} onSuccess={vi.fn()} />
  </AuthProvider></MemoryRouter></PinnedLightTheme>);
  const dialog = within(screen.getByRole("dialog", { name: new RegExp(`^Electronic signature\\s*${row.title}$`) }));
  await pinCredentialField(user, dialog.getByLabelText(/^Password/) as HTMLInputElement, {
    type: "password", autocomplete: "current-password", label: "Password", name: null, id: null, ariaLabel: null, required: true,
  });
});

it("shows no password field for a return to draft", () => {
  signInForTest(74);
  localStorage.setItem("microlims_username", "qualification-reviewer");
  render(<PinnedLightTheme><MemoryRouter><AuthProvider>
    <SignOffDialog open actionType="return" qualificationId={933} qualificationCode="WS-CRED" onClose={vi.fn()} onSuccess={vi.fn()} />
  </AuthProvider></MemoryRouter></PinnedLightTheme>);
  expect(within(screen.getByRole("dialog", { name: "Return Qualification WS-CRED" })).queryByLabelText(/^Password/)).toBeNull();
});
