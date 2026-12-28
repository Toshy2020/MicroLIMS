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

// Own-signature dialog (releasing a held ERP message): the signed-in user signs for themselves.
function mount(onConfirm: (approval: unknown) => Promise<void>) {
  signInForTest(73);
  localStorage.setItem("microlims_username", "actor");
  localStorage.setItem("microlims_full_name", "Acting QA");
  return render(<PinnedLightTheme><MemoryRouter><AuthProvider>
    <QaApprovalDialog title="Release held message" meaning="I release this ERP message." ownSignature onConfirm={onConfirm} onCancel={vi.fn()} />
  </AuthProvider></MemoryRouter></PinnedLightTheme>);
}

const fields = () => within(screen.getByRole("dialog", { name: /^Electronic signature\s*Release held message$/ }));

it("uses own signing password with current-password autocomplete and never renders another signer's username", async () => {
  const user = userEvent.setup();
  mount(vi.fn());
  expect(fields().queryByRole("textbox", { name: "QA username" })).toBeNull();
  expect(fields().getByText("Acting QA")).toBeInstanceOf(HTMLElement);
  await pinCredentialField(user, fields().getByLabelText(/^Password/) as HTMLInputElement, {
    type: "password", autocomplete: "current-password", label: "Password", name: null, id: null, ariaLabel: null, required: true,
  });
});

it.each(["password", "reason"] as const)("asks before dropping a typed %s", async (typed) => {
  const user = userEvent.setup();
  mount(vi.fn());
  await user.type(typed === "password" ? fields().getByLabelText(/^Password/) : fields().getByRole("textbox", { name: "Reason" }), "typed");
  await user.click(fields().getByRole("button", { name: "Cancel" }));
  expect(await screen.findByRole("alertdialog", { name: "Discard entries?" })).toBeInstanceOf(HTMLElement);
});

it("clears the password before the callback settles, then shows the refusal and keeps the reason and open dialog", async () => {
  const user = userEvent.setup();
  let reject: (reason: unknown) => void = () => {};
  const pending = new Promise<void>((_, fail) => { reject = fail; });
  const confirm = vi.fn().mockReturnValueOnce(pending);
  mount(confirm);
  const password = () => fields().getByLabelText(/^Password/) as HTMLInputElement;
  await user.type(password(), "qa-secret");
  await user.type(fields().getByRole("textbox", { name: "Reason" }), "Verified message");
  await user.click(fields().getByRole("button", { name: "Sign and release" }));
  await waitFor(() => expect(confirm.mock.calls).toEqual([[{ qaUsername: "actor", qaPassword: "qa-secret", reason: "Verified message" }]]));
  expect(password().value).toBe("");
  reject(new AxiosError("Request failed", undefined, undefined, undefined, {
    data: { message: "The server refused this release." }, status: 422, statusText: "422", headers: new AxiosHeaders(), config: { headers: new AxiosHeaders() },
  }));
  expect((await fields().findByText("The server refused this release.")).closest(".MuiAlert-root")?.getAttribute("role")).toBe("alert");
  expect(screen.getByRole("dialog", { name: /^Electronic signature\s*Release held message$/ })).toBeInstanceOf(HTMLElement);
  expect(password().value).toBe("");
  expect((fields().getByRole("textbox", { name: "Reason" }) as HTMLInputElement).value).toBe("Verified message");
});
