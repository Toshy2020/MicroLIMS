import { AxiosHeaders, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import { pinCredentialField } from "../../components/credentialField.testUtils";
import { AuthProvider } from "../../contexts/AuthContext";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { ProfileSecuritySection } from "./components/ProfileSecuritySection";
import type { MfaStatus } from "./services/mfaService";

// W5-1.4: the MFA re-authentication password fields (the signed-in user's own password) and the
// one-time-code field that sits beside them. Data is served at the apiClient adapter.
const originalAdapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  apiClient.defaults.adapter = originalAdapter;
  localStorage.clear();
  sessionStorage.clear();
});

const notEnrolled: MfaStatus = {
  enrolled: false, type: null, confirmedAt: null, recoveryCodesRemaining: 0, required: false, enrolmentDueAt: null, trustedDevices: [],
};
const enrolled: MfaStatus = { ...notEnrolled, enrolled: true, type: "AuthenticatorApp", confirmedAt: "2026-11-10T10:00:00Z", recoveryCodesRemaining: 5 };

function mount(status: MfaStatus) {
  apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => (
    { config, data: { data: status }, status: 200, statusText: "200", headers: new AxiosHeaders() } as AxiosResponse
  );
  signInForTest(15);
  return render(<PinnedLightTheme><MemoryRouter><AuthProvider><ProfileSecuritySection /></AuthProvider></MemoryRouter></PinnedLightTheme>);
}

const password = { type: "password", autocomplete: "current-password", label: "Password", name: null, id: null, ariaLabel: null, required: true } as const;
const code = { type: "text", autocomplete: "one-time-code", label: "6-digit code", name: null, id: null, ariaLabel: null, required: true } as const;

it("pins authenticated second-factor enrolment re-authentication at current-password", async () => {
  const user = userEvent.setup();
  mount(notEnrolled);
  await user.click(await screen.findByRole("button", { name: "Set up" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Set up second factor" }));
  await pinCredentialField(user, dialog.getByLabelText(/^Password/) as HTMLInputElement, password);
});

it("pins recovery-code regeneration: password at current-password beside a one-time-code field", async () => {
  const user = userEvent.setup();
  mount(enrolled);
  await user.click(await screen.findByRole("button", { name: "Regenerate recovery codes" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Regenerate recovery codes" }));
  await pinCredentialField(user, dialog.getByLabelText(/^Password/) as HTMLInputElement, password);
  expect(dialog.getByLabelText(/^6-digit code/).getAttribute("autocomplete")).toBe(code.autocomplete);
  expect(dialog.getByLabelText(/^6-digit code/).getAttribute("type")).toBe("text");
});

it("pins second-factor removal: password at current-password beside a one-time-code field", async () => {
  const user = userEvent.setup();
  mount(enrolled);
  await user.click(await screen.findByRole("button", { name: "Remove" }));
  const dialog = within(await screen.findByRole("alertdialog", { name: "Remove second factor" }));
  await pinCredentialField(user, dialog.getByLabelText(/^Password/) as HTMLInputElement, password);
  expect(dialog.getByLabelText(/^6-digit code/).getAttribute("autocomplete")).toBe(code.autocomplete);
  expect(dialog.getByLabelText(/^6-digit code/).getAttribute("type")).toBe("text");
});
