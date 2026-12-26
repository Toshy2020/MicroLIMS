import { AxiosError, AxiosHeaders } from "axios";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../contexts/AuthContext";
import { startNewLabsSession } from "../hooks/myLabsCache";
import { signInForTest } from "../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { pinCredentialField } from "./credentialField.testUtils";
import { SignatureDialog } from "./SignatureDialog";

// W5-1.4: what the browser is told about each credential input in SignatureDialog (CLAUDE.md section 3.3
// item 5: user ID plus password at signing; section 8 and WCAG 3.3.8; execution-plan G3).
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
});

function mount(element: ReactElement, directory: boolean) {
  signInForTest(73);
  localStorage.setItem("microlims_username", "actor");
  localStorage.setItem("microlims_full_name", "Acting Analyst");
  localStorage.setItem("microlims_role_name", "Configured Chemistry Reviewer");
  localStorage.setItem("microlims_sign_in_method", directory ? "Directory" : "Local");
  return render(element, {
    wrapper: ({ children }) => <PinnedLightTheme><MemoryRouter><AuthProvider>{children}</AuthProvider></MemoryRouter></PinnedLightTheme>,
  });
}

const fields = () => within(screen.getByRole("dialog", { name: "Electronic Signature" }));
const input = (label: string) => fields().getByLabelText(new RegExp(`^${label}`)) as HTMLInputElement;
const helpText = "This is your MicroLIMS signing password, not your company password.";

function refusal(message: string) {
  return new AxiosError("Request failed", undefined, undefined, undefined, {
    data: { message }, status: 422, statusText: "422", headers: new AxiosHeaders(), config: { headers: new AxiosHeaders() },
  });
}

it.each([
  { directory: false, label: "Password", help: false },
  { directory: true, label: "Signing password", help: true },
])("pins the ordinary signer password at current-password (directory=$directory) with paste and copy intact", async row => {
  const user = userEvent.setup();
  mount(<SignatureDialog open meaningStatement="I approve this result." onCancel={() => {}} onConfirm={vi.fn()} />, row.directory);
  expect(fields().getByText("Acting Analyst")).toBeInstanceOf(HTMLElement);
  await pinCredentialField(user, input(row.label), {
    type: "password", autocomplete: "current-password", label: row.label, name: null, id: null, ariaLabel: null, required: true,
  });
  expect(fields().queryByText(helpText) !== null).toBe(row.help);
  expect(fields().queryByLabelText(/^Second signer/)).toBeNull();
});

it.each([
  { directory: false, passwordLabel: "Password", name: "" },
  // The directory independent-signer password is labelled "Password" with no signing-password label or help,
  // although the server checks the MicroLIMS signing password. isDirectoryUser is the logged-in actor's flag.
  { directory: true, passwordLabel: "Password", name: "GMP QUESTION (pinned): " },
])("$name pins signerUsername: username off, password off, nothing prefilled from the signed-in actor (directory=$directory)", async row => {
  const user = userEvent.setup();
  function Host() {
    const [name, setName] = useState("");
    return <SignatureDialog open meaningStatement="I accept this replacement." onCancel={() => {}} onConfirm={vi.fn()}
      signerUsername={{ label: "Section Head username", value: name, onChange: setName }} />;
  }
  mount(<Host />, row.directory);
  const username = () => fields().getByRole("textbox", { name: "Section Head username" }) as HTMLInputElement;
  expect(username().value).toBe("");
  expect(username().value).not.toBe("actor");
  expect(fields().queryByText("Acting Analyst")).toBeNull();
  expect(fields().queryByText(helpText)).toBeNull();
  expect(fields().queryByLabelText(/^Signing password/)).toBeNull();
  await pinCredentialField(user, username(), {
    type: "text", autocomplete: "off", label: "Section Head username", name: null, id: null, ariaLabel: null, required: true,
  });
  await pinCredentialField(user, input(row.passwordLabel), {
    type: "password", autocomplete: "off", label: row.passwordLabel, name: null, id: null, ariaLabel: null, required: true,
  });
});

it.each([false, true])("pins own password field as current-password and never renders second-signer fields (directory=%s)", async directory => {
  const ordinary = directory ? "Signing password" : "Password";
  const user = userEvent.setup();
  mount(<SignatureDialog open meaningStatement="I close this deviation."
    onCancel={() => {}} onConfirm={vi.fn()} />, directory);
  expect(fields().queryByText(helpText) !== null).toBe(directory);
  expect(fields().getByText("Acting Analyst")).toBeInstanceOf(HTMLElement);
  expect(fields().queryByRole("textbox", { name: "Second signer username" })).toBeNull();
  expect(fields().queryByLabelText("Second signer password")).toBeNull();
  await pinCredentialField(user, input(ordinary), {
    type: "password", autocomplete: "current-password", label: ordinary, name: null, id: null, ariaLabel: null, required: true,
  });
});

it("clears the password after a refusal and on cancel", async () => {
  const user = userEvent.setup();
  const confirm = vi.fn()
    .mockRejectedValueOnce(refusal("The server refused this signature."))
    .mockResolvedValueOnce(undefined);
  const cancel = vi.fn();
  mount(<SignatureDialog open meaningStatement="I close this deviation." onCancel={cancel} onConfirm={confirm} />, false);
  await user.type(input("Password"), "own-secret");
  await user.click(fields().getByRole("button", { name: "Sign" }));
  await waitFor(() => expect(fields().getByText("The server refused this signature.")).toBeInstanceOf(HTMLElement));
  expect(confirm.mock.calls).toEqual([["own-secret"]]);
  expect(input("Password").value).toBe("");
  expect(screen.getByRole("dialog", { name: "Electronic Signature" })).toBeInstanceOf(HTMLElement);
  await user.type(input("Password"), "again");
  await user.click(fields().getByRole("button", { name: "Cancel" }));
  expect(cancel).toHaveBeenCalledOnce();
  expect(input("Password").value).toBe("");
});

it("clears the independent signer password after a refusal while the host keeps the entered username", async () => {
  const user = userEvent.setup();
  const confirm = vi.fn().mockRejectedValueOnce(refusal("The server refused this independent signer."));
  function Host() {
    const [name, setName] = useState("");
    return <SignatureDialog open meaningStatement="I accept this replacement." onCancel={() => {}} onConfirm={confirm}
      signerUsername={{ label: "Section Head username", value: name, onChange: setName }} />;
  }
  mount(<Host />, false);
  const username = () => fields().getByRole("textbox", { name: "Section Head username" }) as HTMLInputElement;
  await user.type(username(), "head");
  await user.type(input("Password"), "head-secret");
  await user.click(fields().getByRole("button", { name: "Sign" }));
  await waitFor(() => expect(screen.getByText("The server refused this independent signer.")).toBeInstanceOf(HTMLElement));
  expect(confirm.mock.calls).toEqual([["head-secret"]]);
  expect(input("Password").value).toBe("");
  expect(username().value).toBe("head");
});
