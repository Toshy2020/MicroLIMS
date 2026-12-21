import { AxiosError, AxiosHeaders } from "axios";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import { pinCredentialField } from "../../components/credentialField.testUtils";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { QaApprovalDialog } from "./QaApprovalDialog";

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
});

// The signed-in actor is "actor", distinct from the independent QA signer.
function mount(onConfirm: (approval: unknown) => Promise<void>) {
  signInForTest(73);
  localStorage.setItem("microlims_username", "actor");
  localStorage.setItem("microlims_full_name", "Acting Analyst");
  return render(<PinnedLightTheme><MemoryRouter><AuthProvider>
    <QaApprovalDialog title="QA correction approval" meaning="I authorize this ERP correction." onConfirm={onConfirm} onCancel={vi.fn()} />
  </AuthProvider></MemoryRouter></PinnedLightTheme>);
}

const fields = () => within(screen.getByRole("dialog", { name: "QA correction approval" }));

// GMP DEFECT (pinned): the independent QA credential pair is username autocomplete="off" but the password
// is "new-password" (execution-plan G29). G3 and CLAUDE.md section 8 expect the independent signer password
// to be "off" (as in SignatureDialog), so a password manager is offered to save a new password here.
it("GMP DEFECT (pinned): ERP QA username is off and password is new-password; both start empty and allow paste and copy", async () => {
  const user = userEvent.setup();
  mount(vi.fn());
  expect((fields().getByRole("textbox", { name: "QA username" }) as HTMLInputElement).value).not.toBe("actor");
  await pinCredentialField(user, fields().getByRole("textbox", { name: "QA username" }) as HTMLInputElement, {
    type: "text", autocomplete: "off", label: "QA username", name: null, id: null, ariaLabel: null, required: true,
  });
  await pinCredentialField(user, fields().getByLabelText(/^QA password/) as HTMLInputElement, {
    type: "password", autocomplete: "new-password", label: "QA password", name: null, id: null, ariaLabel: null, required: true,
  });
});

it("ERP QA clears the password before the callback settles, then shows the refusal and keeps the username, reason and open dialog", async () => {
  const user = userEvent.setup();
  let reject: (reason: unknown) => void = () => {};
  const pending = new Promise<void>((_, fail) => { reject = fail; });
  const confirm = vi.fn().mockReturnValueOnce(pending);
  mount(confirm);
  const username = () => fields().getByRole("textbox", { name: "QA username" }) as HTMLInputElement;
  const password = () => fields().getByLabelText(/^QA password/) as HTMLInputElement;
  expect(username().value).toBe("");
  await user.type(username(), "qa-reviewer");
  await user.type(password(), "qa-secret");
  await user.type(fields().getByRole("textbox", { name: "Reason" }), "Count corrected");
  await user.click(fields().getByRole("button", { name: "Sign" }));
  await waitFor(() => expect(confirm.mock.calls).toEqual([[{ qaUsername: "qa-reviewer", qaPassword: "qa-secret", reason: "Count corrected" }]]));
  // Callback still pending: the password is already gone.
  expect(password().value).toBe("");
  reject(new AxiosError("Request failed", undefined, undefined, undefined, {
    data: { message: "The server refused this QA approval." }, status: 422, statusText: "422", headers: new AxiosHeaders(), config: { headers: new AxiosHeaders() },
  }));
  expect((await fields().findByText("The server refused this QA approval.")).closest(".MuiAlert-root")?.getAttribute("role")).toBe("alert");
  expect(screen.getByRole("dialog", { name: "QA correction approval" })).toBeInstanceOf(HTMLElement);
  expect(password().value).toBe("");
  expect(username().value).toBe("qa-reviewer");
  expect((fields().getByRole("textbox", { name: "Reason" }) as HTMLInputElement).value).toBe("Count corrected");
});
