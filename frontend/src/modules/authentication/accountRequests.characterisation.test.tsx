import { AxiosHeaders, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { ChangePasswordPage } from "../../pages/ChangePassword";
import { SetSigningPasswordPage } from "../../pages/SetSigningPassword";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { ProfileSecuritySection } from "./components/ProfileSecuritySection";

// W5-3.2e: what each account action sends, pinned at the apiClient adapter against the unchanged screens.
const originalAdapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  apiClient.defaults.adapter = originalAdapter;
  localStorage.clear();
  sessionStorage.clear();
});

const status = (enrolled: boolean) => ({
  enrolled,
  type: enrolled ? "AuthenticatorApp" : null,
  confirmedAt: enrolled ? "2026-11-10T09:30:00Z" : null,
  recoveryCodesRemaining: enrolled ? 8 : 0,
  required: false,
  enrolmentDueAt: null,
  trustedDevices: enrolled
    ? [{ id: 41, createdAt: "2026-11-12T07:00:00Z", expiresAt: "2026-11-12T19:00:00Z", createdIp: "10.20.30.40", userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/130.0" }]
    : []
});

// Answers every request and keeps the writes (method, address, body) in order.
function serve(enrolled: boolean) {
  const writes: { request: string; body: unknown }[] = [];
  apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const method = (config.method ?? "get").toLowerCase();
    if (method !== "get") {
      writes.push({ request: `${method} ${config.url}`, body: typeof config.data === "string" ? JSON.parse(config.data) : null });
    }
    let data: unknown = {};
    if (config.url === "/auth/mfa/status") data = status(enrolled);
    if (config.url === "/auth/mfa/enrol/start") {
      data = { manualKey: "JBSWY3DPEHPK3PXP", otpAuthUri: "otpauth://totp/x", qrSvg: '<svg xmlns="http://www.w3.org/2000/svg"/>' };
    }
    if (config.url === "/auth/mfa/enrol/confirm" || config.url === "/auth/mfa/recovery-codes") data = { recoveryCodes: ["AAAA-1111"] };
    if (config.url === "/auth/me") {
      data = { userId: 7, username: "a.hassan", fullName: "Amina Hassan", role: "Analyst", lastLoginAt: null, passwordChangedAt: null, mustChangePassword: false, signInMethod: "Local", signingPasswordSet: false };
    }
    return { config, data: { success: true, data }, status: 200, statusText: "OK", headers: new AxiosHeaders() } as AxiosResponse;
  };
  return writes;
}

function mount(element: ReactElement) {
  return render(<PinnedLightTheme><MemoryRouter><AuthProvider>{element}</AuthProvider></MemoryRouter></PinnedLightTheme>);
}

it("sets up a second factor with the password and then the code", async () => {
  const user = userEvent.setup();
  const writes = serve(false);
  mount(<ProfileSecuritySection />);
  await user.click(await screen.findByRole("button", { name: "Set up" }));
  await user.type(screen.getByLabelText(/^Password/), "Pass#123");
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await user.type(await screen.findByLabelText("6-digit code"), "123456");
  await user.click(screen.getByRole("button", { name: "Confirm" }));
  await screen.findByText("AAAA-1111");
  // StrictMode is not used here, so each write is sent once.
  expect(writes).toEqual([
    { request: "post /auth/mfa/enrol/start", body: { password: "Pass#123" } },
    { request: "post /auth/mfa/enrol/confirm", body: { code: "123456" } }
  ]);
});

it("regenerates recovery codes with password and code", async () => {
  const user = userEvent.setup();
  const writes = serve(true);
  mount(<ProfileSecuritySection />);
  await user.click(await screen.findByRole("button", { name: "Regenerate recovery codes" }));
  await user.type(screen.getByLabelText(/^Password/), "Pass#123");
  await user.type(screen.getByLabelText("6-digit code"), "654321");
  await user.click(screen.getByRole("button", { name: "Regenerate" }));
  await screen.findByText("AAAA-1111");
  expect(writes).toEqual([{ request: "post /auth/mfa/recovery-codes", body: { password: "Pass#123", code: "654321" } }]);
});

it("removes the second factor with password and code", async () => {
  const user = userEvent.setup();
  const writes = serve(true);
  mount(<ProfileSecuritySection />);
  await user.click(await screen.findByRole("button", { name: "Remove" }));
  await user.type(screen.getByLabelText(/^Password/), "Pass#123");
  await user.type(screen.getByLabelText("6-digit code"), "654321");
  await user.click(screen.getByRole("button", { name: "Remove second factor" }));
  await waitFor(() => expect(writes).toEqual([{ request: "delete /auth/mfa", body: { password: "Pass#123", code: "654321" } }]));
});

it("forgets a trusted computer by its id", async () => {
  const user = userEvent.setup();
  const writes = serve(true);
  mount(<ProfileSecuritySection />);
  await user.click(await screen.findByRole("button", { name: /^Forget Chrome on Windows/ }));
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Forget" }));
  await waitFor(() => expect(writes).toEqual([{ request: "delete /auth/mfa/trusted-devices/41", body: null }]));
});

it("changes the password with the current and the new one only", async () => {
  const user = userEvent.setup();
  const writes = serve(false);
  mount(<ChangePasswordPage />);
  await user.type(screen.getByLabelText(/^Current Password/), "OldPass1!");
  await user.type(screen.getByLabelText(/^New Password/), "ValidPass1!");
  await user.type(screen.getByLabelText(/^Confirm New Password/), "ValidPass1!");
  await user.click(screen.getByRole("button", { name: "Change Password" }));
  await waitFor(() => expect(writes).toEqual([{ request: "post /auth/change-password", body: { currentPassword: "OldPass1!", newPassword: "ValidPass1!" } }]));
});

it("sets the signing password with the new one only", async () => {
  const user = userEvent.setup();
  const writes = serve(false);
  signInForTest(15);
  localStorage.setItem("microlims_sign_in_method", "Directory");
  localStorage.setItem("microlims_signing_password_required", "true");
  mount(<SetSigningPasswordPage />);
  await user.type(screen.getByLabelText(/^New Signing Password/), "ValidPass1!");
  await user.type(screen.getByLabelText(/^Confirm Signing Password/), "ValidPass1!");
  await user.click(screen.getByRole("button", { name: "Save Signing Password" }));
  await waitFor(() => expect(writes).toEqual([{ request: "post /auth/signing-password", body: { newPassword: "ValidPass1!" } }]));
});
