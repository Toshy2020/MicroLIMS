import { AxiosHeaders, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { AdminPasswordRecovery } from "../../pages/AdminPasswordRecovery";
import { LoginPage } from "../../pages/Login";
import { MfaEnrolmentPage } from "../../pages/MfaEnrolment";
import { SsoCompletePage } from "../../pages/SsoComplete";
import { apiClient } from "../../services/apiClient";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";

// W5-3.2f: what each sign-in action sends, pinned at the apiClient adapter against the unchanged screens.
const originalAdapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  apiClient.defaults.adapter = originalAdapter;
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

const token = `h.${btoa(JSON.stringify({ "http://schemas.microsoft.com/ws/2008/06/identity/claims/role": "Analyst" }))}.s`;
const signedIn = { token, refreshToken: "ref-1", roleName: "Analyst", mustChangePassword: false };

// Answers every request and keeps the writes (method, address, body) in order.
function serve(answers: Record<string, unknown>) {
  const writes: { request: string; body: unknown }[] = [];
  apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const method = (config.method ?? "get").toLowerCase();
    if (method !== "get") {
      writes.push({ request: `${method} ${config.url}`, body: typeof config.data === "string" ? JSON.parse(config.data) : null });
    }
    let data: unknown = answers[config.url ?? ""] ?? {};
    if (config.url === "/auth/me") {
      data = { userId: 7, username: "a.hassan", fullName: "Amina Hassan", role: "Analyst", lastLoginAt: null, passwordChangedAt: null, mustChangePassword: false, signInMethod: "Local", signingPasswordSet: false };
    }
    return { config, data: { success: true, data }, status: 200, statusText: "OK", headers: new AxiosHeaders() } as AxiosResponse;
  };
  return writes;
}

function mount(element: ReactElement, path: string, state?: unknown) {
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={[{ pathname: path, state }]}>
          <Routes>
            <Route path={path} element={element} />
            <Route path="*" element={<div>Elsewhere</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

async function signIn(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/^Username/), "a.hassan");
  await user.type(screen.getByLabelText(/^Password/), "Secret#1");
  await user.click(screen.getByRole("button", { name: "Sign In" }));
}

it("signs in with user name and password, and adds the trusted-computer token when one is stored", async () => {
  const user = userEvent.setup();
  const writes = serve({ "/auth/login": signedIn });
  mount(<LoginPage />, "/login");
  await signIn(user);
  await screen.findByText("Elsewhere");
  expect(writes).toStrictEqual([{ request: "post /auth/login", body: { username: "a.hassan", password: "Secret#1" } }]);

  cleanup();
  writes.length = 0;
  localStorage.clear();
  localStorage.setItem("microlims_device_token", "dev-1");
  mount(<LoginPage />, "/login");
  await signIn(user);
  await screen.findByText("Elsewhere");
  expect(writes).toStrictEqual([
    { request: "post /auth/login", body: { username: "a.hassan", password: "Secret#1", deviceToken: "dev-1" } }
  ]);
});

it.each([false, true])("verifies with a 6-digit code (trust this computer: %s)", async (trust) => {
  const user = userEvent.setup();
  const writes = serve({
    "/auth/login": { mfaRequired: true, mfaToken: "chal-1" },
    "/auth/mfa/options": { trustedDeviceHours: 12 },
    "/auth/mfa/verify": { ...signedIn, deviceToken: trust ? "dev-new" : null }
  });
  mount(<LoginPage />, "/login");
  await signIn(user);
  await user.type(await screen.findByLabelText("6-digit code"), "654321");
  const box = await screen.findByRole("checkbox", { name: "Trust this computer for 12 hours" });
  if (trust) await user.click(box);
  await user.click(screen.getByRole("button", { name: "Verify" }));
  await screen.findByText("Elsewhere");
  expect(writes[1]).toStrictEqual({ request: "post /auth/mfa/verify", body: { mfaToken: "chal-1", code: "654321", trustDevice: trust } });
  expect(writes).toHaveLength(2);
  expect(localStorage.getItem("microlims_device_token")).toBe(trust ? "dev-new" : null);
});

it.each([false, true])("verifies with a recovery code (trust this computer: %s)", async (trust) => {
  const user = userEvent.setup();
  const writes = serve({
    "/auth/login": { mfaRequired: true, mfaToken: "chal-2" },
    "/auth/mfa/options": { trustedDeviceHours: 12 },
    "/auth/mfa/verify": signedIn
  });
  mount(<LoginPage />, "/login");
  await signIn(user);
  await user.click(await screen.findByRole("button", { name: "Use a recovery code instead" }));
  await user.type(screen.getByLabelText("Recovery code"), " ABCD-EFGH ");
  const box = await screen.findByRole("checkbox", { name: "Trust this computer for 12 hours" });
  if (trust) await user.click(box);
  await user.click(screen.getByRole("button", { name: "Verify" }));
  await screen.findByText("Elsewhere");
  expect(writes[1]).toStrictEqual({ request: "post /auth/mfa/verify", body: { mfaToken: "chal-2", recoveryCode: "ABCD-EFGH", trustDevice: trust } });
  expect(writes).toHaveLength(2);
});

it("asks for a password reset with the user name only", async () => {
  const user = userEvent.setup();
  const writes = serve({});
  mount(<LoginPage />, "/login");
  await user.click(screen.getByRole("button", { name: "Need help signing in?" }));
  await user.type(screen.getByLabelText(/^Username/), "a.hassan");
  await user.click(screen.getByRole("button", { name: "Send Reset Link" }));
  await screen.findByText("If that account exists, a reset link has been generated.");
  expect(writes).toStrictEqual([{ request: "post /auth/password-reset/request", body: { username: "a.hassan" } }]);
});

it("starts and confirms forced setup with the setup token", async () => {
  const user = userEvent.setup();
  const writes = serve({
    "/auth/mfa/enrol/token/start": { manualKey: "JBSWY3DPEHPK3PXP", otpAuthUri: "otpauth://totp/x", qrSvg: '<svg xmlns="http://www.w3.org/2000/svg"/>' },
    "/auth/mfa/enrol/token/confirm": { recoveryCodes: ["AAAA-1111"], login: signedIn }
  });
  mount(<MfaEnrolmentPage />, "/mfa-enrol", { mfaToken: "enrol-1" });
  await user.type(await screen.findByLabelText("6-digit code"), "123456");
  await user.click(screen.getByRole("button", { name: "Confirm" }));
  await screen.findByText("AAAA-1111");
  await user.click(screen.getByRole("checkbox", { name: "I have saved these codes" }));
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByText("Elsewhere");
  expect(writes).toStrictEqual([
    { request: "post /auth/mfa/enrol/token/start", body: { mfaToken: "enrol-1" } },
    { request: "post /auth/mfa/enrol/token/confirm", body: { mfaToken: "enrol-1", code: "123456" } }
  ]);
});

it("exchanges the company sign-in code once", async () => {
  window.history.replaceState(null, "", "/sso-complete#code=one-time");
  const writes = serve({ "/auth/sso/exchange": signedIn });
  mount(<SsoCompletePage />, "/sso-complete");
  await screen.findByText("Elsewhere");
  expect(writes).toStrictEqual([{ request: "post /auth/sso/exchange", body: { code: "one-time" } }]);
});

it("sends the administrator recovery code with the new password", async () => {
  const user = userEvent.setup();
  const writes = serve({});
  mount(<AdminPasswordRecovery />, "/admin-recovery");
  await user.type(screen.getByLabelText(/^Username/), "a.hassan");
  await user.type(screen.getByLabelText(/^One-Time Recovery Code/), "K7M9-2P4X-9R1T");
  await user.type(screen.getByLabelText(/^New Password/), "Str0ng!pass");
  await user.type(screen.getByLabelText(/^Confirm New Password/), "Str0ng!pass");
  // The submit button's wording is one of the W5-3.2f choices; the request is not.
  await user.click(screen.getByRole("button", { name: /^(Submit Password Recovery|Reset password)$/ }));
  await waitFor(() => expect(writes).toStrictEqual([
    { request: "post /auth/admin-password-recovery/confirm", body: { username: "a.hassan", recoveryCode: "K7M9-2P4X-9R1T", newPassword: "Str0ng!pass" } }
  ]));
});
