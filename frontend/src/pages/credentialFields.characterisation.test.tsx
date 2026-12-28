import { AxiosHeaders, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import { pinCredentialField } from "../components/credentialField.testUtils";
import { AuthProvider } from "../contexts/AuthContext";
import { apiClient } from "../services/apiClient";
import { signInForTest } from "../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { AdminPasswordRecovery } from "./AdminPasswordRecovery";
import { ChangePasswordPage } from "./ChangePassword";
import { LoginPage } from "./Login";
import { SetSigningPasswordPage } from "./SetSigningPassword";

// W5-1.4: sign-in, change, set and recovery password fields (CLAUDE.md section 8, WCAG 3.3.8).
const originalAdapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  apiClient.defaults.adapter = originalAdapter;
  localStorage.clear();
  sessionStorage.clear();
});

function answerWith(data: object) {
  const requests: string[] = [];
  apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    requests.push(`${(config.method ?? "get").toLowerCase()} ${config.url}`);
    return { config, data, status: 200, statusText: "200", headers: new AxiosHeaders() } as AxiosResponse;
  };
  return requests;
}

function mount(element: ReactElement) {
  return render(<PinnedLightTheme><MemoryRouter><AuthProvider>{element}</AuthProvider></MemoryRouter></PinnedLightTheme>);
}

const base = { name: null, id: null, ariaLabel: null, required: true } as const;

it.each([
  { mode: "Off", username: "Username" },
  { mode: "ActiveDirectory", username: "Company username" },
])("pins local and Active Directory sign-in at username/current-password with a reveal toggle (mode=$mode)", async row => {
  const user = userEvent.setup();
  const requests = answerWith({ data: { mode: row.mode } });
  mount(<LoginPage />);
  await waitFor(() => expect(requests).toContain("get /auth/sso/mode"));
  if (row.mode === "ActiveDirectory") await screen.findByLabelText(/^Company username/);
  await pinCredentialField(user, screen.getByLabelText(new RegExp(`^${row.username}`)) as HTMLInputElement, {
    ...base, type: "text", autocomplete: "username", label: row.username,
  });
  const password = () => screen.getByLabelText(/^Password/) as HTMLInputElement;
  await pinCredentialField(user, password(), { ...base, type: "password", autocomplete: "current-password", label: "Password" });
  await user.click(screen.getByRole("button", { name: "Show password" }));
  expect(password().getAttribute("type")).toBe("text");
  expect(password().getAttribute("autocomplete")).toBe("current-password");
  await user.click(screen.getByRole("button", { name: "Hide password" }));
  expect(password().getAttribute("type")).toBe("password");
});

it("pins the OpenID Connect emergency sign-in password at current-password once the emergency form is opened", async () => {
  const user = userEvent.setup();
  const requests = answerWith({ data: { mode: "OpenIdConnect" } });
  mount(<LoginPage />);
  await waitFor(() => expect(requests).toContain("get /auth/sso/mode"));
  expect(screen.queryByLabelText(/^Password/)).toBeNull();
  await user.click(await screen.findByRole("button", { name: "Emergency administrator sign-in" }));
  await pinCredentialField(user, screen.getByLabelText(/^Password/) as HTMLInputElement, {
    ...base, type: "password", autocomplete: "current-password", label: "Password",
  });
});

it.each([
  { signIn: "Local", current: "Current Password", next: "New Password", confirm: "Confirm New Password" },
  { signIn: "Directory", current: "Current Signing Password", next: "New Signing Password", confirm: "Confirm New Signing Password" },
])("pins change password: old field current-password, new and confirm new-password ($signIn)", async row => {
  const user = userEvent.setup();
  answerWith({ data: {} });
  localStorage.setItem("microlims_sign_in_method", row.signIn);
  mount(<ChangePasswordPage />);
  await pinCredentialField(user, screen.getByLabelText(new RegExp(`^${row.current}`)) as HTMLInputElement, {
    ...base, type: "password", autocomplete: "current-password", label: row.current,
  });
  await pinCredentialField(user, screen.getByLabelText(new RegExp(`^${row.next}`)) as HTMLInputElement, {
    ...base, type: "password", autocomplete: "new-password", label: row.next,
  });
  await pinCredentialField(user, screen.getByLabelText(new RegExp(`^${row.confirm}`)) as HTMLInputElement, {
    ...base, type: "password", autocomplete: "new-password", label: row.confirm,
  });
});

it("pins initial signing-password setup: both fields new-password", async () => {
  const user = userEvent.setup();
  answerWith({ data: {} });
  signInForTest(15);
  localStorage.setItem("microlims_sign_in_method", "Directory");
  localStorage.setItem("microlims_signing_password_required", "true");
  mount(<SetSigningPasswordPage />);
  await pinCredentialField(user, screen.getByLabelText(/^New Signing Password/) as HTMLInputElement, {
    ...base, type: "password", autocomplete: "new-password", label: "New Signing Password",
  });
  await pinCredentialField(user, screen.getByLabelText(/^Confirm Signing Password/) as HTMLInputElement, {
    ...base, type: "password", autocomplete: "new-password", label: "Confirm Signing Password",
  });
});

it("pins administrator password recovery: new and confirm new-password with reveal toggles", async () => {
  const user = userEvent.setup();
  answerWith({ data: {} });
  mount(<AdminPasswordRecovery />);
  const next = () => screen.getByLabelText(/^New Password/) as HTMLInputElement;
  await pinCredentialField(user, next(), { ...base, type: "password", autocomplete: "new-password", label: "New Password" });
  await pinCredentialField(user, screen.getByLabelText(/^Confirm New Password/) as HTMLInputElement, {
    ...base, type: "password", autocomplete: "new-password", label: "Confirm New Password",
  });
  const confirm = () => screen.getByLabelText(/^Confirm New Password/) as HTMLInputElement;
  await user.click(screen.getByRole("button", { name: "Show New Password" }));
  expect(next().getAttribute("type")).toBe("text");
  expect(next().getAttribute("autocomplete")).toBe("new-password");
  await user.click(screen.getByRole("button", { name: "Show New Password" }));
  expect(next().getAttribute("type")).toBe("password");
  expect(next().getAttribute("autocomplete")).toBe("new-password");
  // The confirm field has its own toggle.
  await user.click(screen.getByRole("button", { name: "Show Confirm New Password" }));
  expect(confirm().getAttribute("type")).toBe("text");
  expect(confirm().getAttribute("autocomplete")).toBe("new-password");
  expect(next().getAttribute("type")).toBe("password");
  await user.click(screen.getByRole("button", { name: "Show Confirm New Password" }));
  expect(confirm().getAttribute("type")).toBe("password");
  expect(confirm().getAttribute("autocomplete")).toBe("new-password");
});
