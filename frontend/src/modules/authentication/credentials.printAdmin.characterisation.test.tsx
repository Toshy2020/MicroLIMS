import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "../../contexts/AuthContext";
import { MfaEnrolmentPage } from "../../pages/MfaEnrolment";
import { SetSigningPasswordPage } from "../../pages/SetSigningPassword";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { ProfileSecuritySection } from "./components/ProfileSecuritySection";
import type { MfaStatus } from "./services/mfaService";

const originalAdapter = apiClient.defaults.adapter;

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  apiClient.defaults.adapter = originalAdapter;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const JSON_BEARER_HEADERS = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

const JSON_ANON_HEADERS = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json"
};

function useRefusalClock() {
  vi.useFakeTimers();
  vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
}

async function advancePastDismissal() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
}

function AuthAndLocationProbe() {
  const loc = useLocation();
  const { signingPasswordRequired, token } = useAuth();
  return (
    <output data-testid="cred-probe">
      {`${loc.pathname}|req=${String(signingPasswordRequired)}|auth=${String(Boolean(token))}`}
    </output>
  );
}

interface CapturedRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

describe("Row 58 — SetSigningPasswordPage", () => {
  it("enforces autoComplete=new-password, allows paste, blocks policy/mismatch client-side, keeps flag and persistent 429 inline alert on refusal, and clears flag + navigates on 200", async () => {
    useRefusalClock();
    const requests: CapturedRequest[] = [];
    const pending: Array<(status: number, data: object) => void> = [];
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    apiClient.defaults.adapter = async (config) => {
      requests.push({
        method: (config.method ?? "get").toLowerCase(),
        url: config.url ?? "",
        headers: { ...config.headers.toJSON() } as Record<string, string>,
        body: config.data ? JSON.parse(config.data as string) : undefined
      });
      return await new Promise<AxiosResponse>((resolve, reject) => {
        pending.push((status, data) => {
          const response: AxiosResponse = {
            config,
            data,
            status,
            statusText: String(status),
            headers: new AxiosHeaders()
          };
          if (status < 400) resolve(response);
          else reject(new AxiosError("Request failed", undefined, config, undefined, response));
        });
      });
    };

    signInForTest(15);
    localStorage.setItem("microlims_signing_password_required", "true");
    localStorage.setItem("microlims_sign_in_method", "Directory");

    render(
      <PinnedLightTheme>
        <MemoryRouter initialEntries={["/set-signing-password"]}>
          <AuthProvider>
            <Routes>
              <Route path="/set-signing-password" element={<SetSigningPasswordPage />} />
              <Route path="/" element={<AuthAndLocationProbe />} />
            </Routes>
            <AuthAndLocationProbe />
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    const newPwd = screen.getByLabelText(/^New Signing Password/) as HTMLInputElement;
    const confirmPwd = screen.getByLabelText(/^Confirm Signing Password/) as HTMLInputElement;
    expect(newPwd.getAttribute("autocomplete")).toBe("new-password");
    expect(confirmPwd.getAttribute("autocomplete")).toBe("new-password");

    // Policy failure blocks request client-side
    await user.type(newPwd, "weak");
    await user.type(confirmPwd, "weak");
    await user.click(screen.getByRole("button", { name: "Save Signing Password" }));
    // W5-3.2e: one wrong field is reported at that field, which takes the focus, with no banner above the form.
    const fieldError = (input: HTMLInputElement) =>
      document.getElementById(input.getAttribute("aria-describedby") ?? "")?.textContent;
    await waitFor(() => expect(document.activeElement).toBe(newPwd));
    expect(fieldError(newPwd)).toBe("Signing password does not meet the policy requirements below.");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(requests).toStrictEqual([]);

    // Paste works on both fields; mismatch blocks request client-side
    await user.clear(newPwd);
    await user.click(newPwd);
    await user.paste("StrongSign1!");
    expect(newPwd.value).toBe("StrongSign1!");

    await user.clear(confirmPwd);
    await user.click(confirmPwd);
    await user.paste("StrongSign2!");
    expect(confirmPwd.value).toBe("StrongSign2!");
    expect(screen.getByText("Signing passwords do not match.")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Save Signing Password" }));
    await waitFor(() => expect(document.activeElement).toBe(confirmPwd));
    expect(fieldError(confirmPwd)).toBe("Signing passwords do not match.");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(requests).toStrictEqual([]);

    // Match via paste and submit -> deferred POST /auth/signing-password with {newPassword} only
    await user.clear(confirmPwd);
    await user.click(confirmPwd);
    await user.paste("StrongSign1!");
    await user.click(screen.getByRole("button", { name: "Save Signing Password" }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/auth/signing-password",
      headers: JSON_BEARER_HEADERS,
      body: { newPassword: "StrongSign1!" }
    });
    expect(screen.getByRole("button", { name: "Saving..." })).toHaveProperty("disabled", true);
    expect(localStorage.getItem("microlims_signing_password_required")).toBe("true");
    expect(screen.getByTestId("cred-probe").textContent).toBe("/set-signing-password|req=true|auth=true");

    // 429 rate-limit refusal stays visible past dismissal and preserves signingPasswordRequired=true
    pending[0](429, { message: "Too many attempts. Wait 15 minutes before trying again." });
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "Too many attempts. Wait 15 minutes before trying again."
    );
    await advancePastDismissal();
    expect(screen.getByRole("alert").textContent).toBe("Too many attempts. Wait 15 minutes before trying again.");
    expect(localStorage.getItem("microlims_signing_password_required")).toBe("true");
    expect((screen.getByLabelText(/^New Signing Password/) as HTMLInputElement).value).toBe("StrongSign1!");

    // Retry -> exact POST /auth/signing-password + bearer, pending disabled, then 200 clears flag and navigates to "/"
    await user.click(screen.getByRole("button", { name: "Save Signing Password" }));
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]).toStrictEqual({
      method: "post",
      url: "/auth/signing-password",
      headers: JSON_BEARER_HEADERS,
      body: { newPassword: "StrongSign1!" }
    });
    expect(screen.getByRole("button", { name: "Saving..." })).toHaveProperty("disabled", true);
    expect(localStorage.getItem("microlims_signing_password_required")).toBe("true");

    pending[1](200, { data: {} });
    await waitFor(() => expect(screen.getAllByTestId("cred-probe")[0].textContent).toBe("/|req=false|auth=true"));
    expect(localStorage.getItem("microlims_signing_password_required")).toBe("false");
  });
});

describe("Row 59 — MFA pre-login enrolment, authenticated enrolment, regenerate recovery codes, and removal", () => {
  it("completes pre-login forced enrolment via /enrol/token/start & /confirm with mfaToken and NO bearer, keeps invalid-code refusal past timer advance, shows recovery codes once, then completes sign-in", async () => {
    useRefusalClock();
    const requests: CapturedRequest[] = [];
    const pending: Array<(status: number, data: object) => void> = [];
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, "");
    const issuedJwt = `${b64({ alg: "none" })}.${b64({
      "http://schemas.microsoft.com/ws/2008/06/identity/claims/role": "Analyst",
      permission: ["Samples.Read"]
    })}.sig`;

    apiClient.defaults.adapter = async (config) => {
      requests.push({
        method: (config.method ?? "get").toLowerCase(),
        url: config.url ?? "",
        headers: { ...config.headers.toJSON() } as Record<string, string>,
        body: config.data ? JSON.parse(config.data as string) : undefined
      });
      return await new Promise<AxiosResponse>((resolve, reject) => {
        pending.push((status, data) => {
          const response: AxiosResponse = {
            config,
            data,
            status,
            statusText: String(status),
            headers: new AxiosHeaders()
          };
          if (status < 400) resolve(response);
          else reject(new AxiosError("Request failed", undefined, config, undefined, response));
        });
      });
    };

    render(
      <PinnedLightTheme>
        <MemoryRouter initialEntries={[{ pathname: "/mfa-enrol", state: { mfaToken: "challenge-tok-59" } }]}>
          <AuthProvider>
            <Routes>
              <Route path="/mfa-enrol" element={<MfaEnrolmentPage />} />
              <Route path="/my-work" element={<AuthAndLocationProbe />} />
            </Routes>
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    expect(screen.getByText("Preparing authenticator setup…")).toBeTruthy();
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toStrictEqual({
      method: "post",
      url: "/auth/mfa/enrol/token/start",
      headers: JSON_ANON_HEADERS,
      body: { mfaToken: "challenge-tok-59" }
    });
    expect(requests[0].headers.Authorization).toBeUndefined();

    pending[0](200, {
      data: {
        manualKey: "JBSWY3DPEHPK3PXP",
        otpAuthUri: "otpauth://totp/MicroLIMS:test?secret=JBSWY3DPEHPK3PXP",
        qrSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'
      }
    });

    expect(await screen.findByText("JBSW Y3DP EHPK 3PXP")).toBeTruthy();
    const qrImg = screen.getByRole("img", { name: "QR code to add MicroLIMS to your authenticator app" }) as HTMLImageElement;
    expect(qrImg.src).toContain("data:image/svg+xml");

    expect((screen.getByLabelText("6-digit code") as HTMLInputElement).getAttribute("autocomplete")).toBe("one-time-code");

    // Invalid code attempt -> pending Confirming… disabled -> 400 refusal kept past timer advance
    await user.type(screen.getByLabelText("6-digit code"), "000000");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]).toStrictEqual({
      method: "post",
      url: "/auth/mfa/enrol/token/confirm",
      headers: JSON_ANON_HEADERS,
      body: { mfaToken: "challenge-tok-59", code: "000000" }
    });
    expect(requests[1].headers.Authorization).toBeUndefined();
    expect(screen.getByRole("button", { name: "Confirming…" })).toHaveProperty("disabled", true);
    expect(screen.getByLabelText("6-digit code")).toHaveProperty("disabled", true);
    expect(screen.queryByText("Save your recovery codes")).toBeNull();

    pending[1](400, { message: "Invalid verification code." });
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Invalid verification code.");
    await advancePastDismissal();
    expect(screen.getByRole("alert").textContent).toBe("Invalid verification code.");

    // Retry with valid code -> exact /confirm request without bearer -> pending Confirming… -> recovery codes
    await user.clear(screen.getByLabelText("6-digit code"));
    await user.type(screen.getByLabelText("6-digit code"), "123456");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(requests).toHaveLength(3));
    expect(requests[2]).toStrictEqual({
      method: "post",
      url: "/auth/mfa/enrol/token/confirm",
      headers: JSON_ANON_HEADERS,
      body: { mfaToken: "challenge-tok-59", code: "123456" }
    });
    expect(requests[2].headers.Authorization).toBeUndefined();
    expect(screen.getByRole("button", { name: "Confirming…" })).toHaveProperty("disabled", true);
    expect(screen.queryByText("Save your recovery codes")).toBeNull();

    pending[2](200, {
      data: {
        recoveryCodes: ["REC-1111", "REC-2222"],
        login: {
          token: issuedJwt,
          refreshToken: "ref-tok-59",
          mustChangePassword: false,
          signingPasswordRequired: false
        }
      }
    });

    expect(await screen.findByText("Save your recovery codes")).toBeTruthy();
    expect(screen.getByText("REC-1111")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Continue" })).toHaveProperty("disabled", true);

    await user.click(screen.getByRole("checkbox", { name: "I have saved these codes" }));
    await user.click(screen.getByRole("button", { name: "Continue" }));

    // completeSignInSession fetches /auth/me with issuedJwt, then navigates to /my-work
    await waitFor(() => expect(requests).toHaveLength(4));
    expect(requests[3]).toStrictEqual({
      method: "get",
      url: "/auth/me",
      headers: {
        Accept: "application/json, text/plain, */*",
        Authorization: `Bearer ${issuedJwt}`
      },
      body: undefined
    });
    expect(screen.queryByTestId("cred-probe")).toBeNull();
    pending[3](200, {
      data: {
        userId: 59,
        username: "mfa.user",
        fullName: "MFA User",
        role: "Analyst",
        roleName: "Analyst",
        jobTitle: "QC",
        lastLoginAt: null,
        passwordChangedAt: null,
        mustChangePassword: false,
        signInMethod: "Local",
        signingPasswordSet: true
      }
    });

    await waitFor(() => expect(screen.getByTestId("cred-probe").textContent).toBe("/my-work|req=false|auth=true"));
    expect(screen.queryByText("REC-1111")).toBeNull();
  });

  it("handles authenticated MFA setup, recovery-code regeneration, required-MFA removal blocking, and removal with exact requests, pending states, autoComplete, refusals, and one-time codes", async () => {
    useRefusalClock();
    const requests: CapturedRequest[] = [];
    const pending: Array<(status: number, data: object) => void> = [];
    let currentStatus: MfaStatus = {
      enrolled: false,
      type: null,
      confirmedAt: null,
      recoveryCodesRemaining: 0,
      required: false,
      enrolmentDueAt: null,
      trustedDevices: []
    };
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    apiClient.defaults.adapter = async (config) => {
      const url = config.url ?? "";
      const method = (config.method ?? "get").toLowerCase();
      requests.push({
        method,
        url,
        headers: { ...config.headers.toJSON() } as Record<string, string>,
        body: config.data ? JSON.parse(config.data as string) : undefined
      });
      if (method === "get" && url === "/auth/mfa/status") {
        return {
          config,
          data: { data: currentStatus },
          status: 200,
          statusText: "200",
          headers: new AxiosHeaders()
        } as AxiosResponse;
      }
      return await new Promise<AxiosResponse>((resolve, reject) => {
        pending.push((status, data) => {
          const response: AxiosResponse = {
            config,
            data,
            status,
            statusText: String(status),
            headers: new AxiosHeaders()
          };
          if (status < 400) resolve(response);
          else reject(new AxiosError("Request failed", undefined, config, undefined, response));
        });
      });
    };

    signInForTest(15);
    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <AuthProvider>
            <ProfileSecuritySection />
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    // 1. Authenticated enrolment: POST /auth/mfa/enrol/start {password} -> /enrol/confirm {code}
    await user.click(await screen.findByRole("button", { name: "Set up" }));
    await screen.findByRole("dialog", { name: "Set up second factor" });
    expect(
      (within(screen.getByRole("dialog", { name: "Set up second factor" })).getByLabelText("Password") as HTMLInputElement).getAttribute(
        "autocomplete"
      )
    ).toBe("current-password");
    expect(
      within(screen.getByRole("dialog", { name: "Set up second factor" })).getByRole("button", { name: "Continue" })
    ).toHaveProperty("disabled", true);

    await user.type(within(screen.getByRole("dialog", { name: "Set up second factor" })).getByLabelText("Password"), "curr-pass");
    await user.click(within(screen.getByRole("dialog", { name: "Set up second factor" })).getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(requests.some((r) => r.url === "/auth/mfa/enrol/start")).toBe(true));
    expect(requests[requests.length - 1]).toStrictEqual({
      method: "post",
      url: "/auth/mfa/enrol/start",
      headers: JSON_BEARER_HEADERS,
      body: { password: "curr-pass" }
    });
    expect(within(screen.getByRole("dialog", { name: "Set up second factor" })).getByText("Preparing authenticator setup…")).toBeTruthy();

    pending[0](200, {
      data: {
        manualKey: "MFRGGZDFMZTWQ2LK",
        otpAuthUri: "otpauth://totp/MicroLIMS:test?secret=MFRGGZDFMZTWQ2LK",
        qrSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'
      }
    });

    await within(screen.getByRole("dialog", { name: "Set up second factor" })).findByText("MFRG GZDF MZTW Q2LK");
    expect(
      (within(screen.getByRole("dialog", { name: "Set up second factor" })).getByLabelText("6-digit code") as HTMLInputElement).getAttribute(
        "autocomplete"
      )
    ).toBe("one-time-code");

    // Invalid code attempt on authenticated /enrol/confirm -> pending Confirming… -> 400 kept past timer advance
    await user.type(within(screen.getByRole("dialog", { name: "Set up second factor" })).getByLabelText("6-digit code"), "000000");
    await user.click(within(screen.getByRole("dialog", { name: "Set up second factor" })).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(requests.some((r) => r.url === "/auth/mfa/enrol/confirm")).toBe(true));
    expect(requests[requests.length - 1]).toStrictEqual({
      method: "post",
      url: "/auth/mfa/enrol/confirm",
      headers: JSON_BEARER_HEADERS,
      body: { code: "000000" }
    });
    expect(
      within(screen.getByRole("dialog", { name: "Set up second factor" })).getByRole("button", { name: "Confirming…" })
    ).toHaveProperty("disabled", true);
    expect(
      within(screen.getByRole("dialog", { name: "Set up second factor" })).getByLabelText("6-digit code")
    ).toHaveProperty("disabled", true);

    pending[1](400, { message: "Invalid verification code." });
    expect(
      await within(screen.getByRole("dialog", { name: "Set up second factor" })).findByRole("alert")
    ).toHaveProperty("textContent", "Invalid verification code.");
    await advancePastDismissal();
    expect(
      within(screen.getByRole("dialog", { name: "Set up second factor" })).getByRole("alert").textContent
    ).toBe("Invalid verification code.");

    // Retry /enrol/confirm -> exact request + bearer -> pending Confirming… -> recovery codes
    await user.clear(within(screen.getByRole("dialog", { name: "Set up second factor" })).getByLabelText("6-digit code"));
    await user.type(within(screen.getByRole("dialog", { name: "Set up second factor" })).getByLabelText("6-digit code"), "654321");
    await user.click(within(screen.getByRole("dialog", { name: "Set up second factor" })).getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(requests.filter((r) => r.url === "/auth/mfa/enrol/confirm")).toHaveLength(2));
    expect(requests[requests.length - 1]).toStrictEqual({
      method: "post",
      url: "/auth/mfa/enrol/confirm",
      headers: JSON_BEARER_HEADERS,
      body: { code: "654321" }
    });
    expect(
      within(screen.getByRole("dialog", { name: "Set up second factor" })).getByRole("button", { name: "Confirming…" })
    ).toHaveProperty("disabled", true);

    currentStatus = { ...currentStatus, enrolled: true, type: "AuthenticatorApp", confirmedAt: "2026-11-10T10:00:00Z", recoveryCodesRemaining: 2 };
    pending[2](200, { data: { recoveryCodes: ["SETUP-CODE-1", "SETUP-CODE-2"] } });

    await within(screen.getByRole("dialog", { name: "Set up second factor" })).findByText("SETUP-CODE-1");
    await user.click(
      within(screen.getByRole("dialog", { name: "Set up second factor" })).getByRole("checkbox", { name: "I have saved these codes" })
    );
    await user.click(within(screen.getByRole("dialog", { name: "Set up second factor" })).getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText("SETUP-CODE-1")).toBeNull();
    expect(await screen.findByText("Authenticator app")).toBeTruthy();

    // 2. Regenerate recovery codes: POST /auth/mfa/recovery-codes {password, code}, pending disabled, refusal kept, exact retry, codes shown once
    await user.click(screen.getByRole("button", { name: "Regenerate recovery codes" }));
    await screen.findByRole("dialog", { name: "Regenerate recovery codes" });
    expect(
      (within(screen.getByRole("dialog", { name: "Regenerate recovery codes" })).getByLabelText("Password") as HTMLInputElement).getAttribute(
        "autocomplete"
      )
    ).toBe("current-password");
    expect(
      (within(screen.getByRole("dialog", { name: "Regenerate recovery codes" })).getByLabelText("6-digit code") as HTMLInputElement).getAttribute(
        "autocomplete"
      )
    ).toBe("one-time-code");
    expect(
      within(screen.getByRole("dialog", { name: "Regenerate recovery codes" })).getByRole("button", { name: "Regenerate" })
    ).toHaveProperty("disabled", true);

    await user.type(within(screen.getByRole("dialog", { name: "Regenerate recovery codes" })).getByLabelText("Password"), "curr-pass");
    await user.type(within(screen.getByRole("dialog", { name: "Regenerate recovery codes" })).getByLabelText("6-digit code"), "111222");
    await user.click(within(screen.getByRole("dialog", { name: "Regenerate recovery codes" })).getByRole("button", { name: "Regenerate" }));
    await waitFor(() => expect(requests.some((r) => r.url === "/auth/mfa/recovery-codes")).toBe(true));
    const expectedRegenReq = {
      method: "post",
      url: "/auth/mfa/recovery-codes",
      headers: JSON_BEARER_HEADERS,
      body: { password: "curr-pass", code: "111222" }
    };
    expect(requests[requests.length - 1]).toStrictEqual(expectedRegenReq);
    expect(
      within(screen.getByRole("dialog", { name: "Regenerate recovery codes" })).getByRole("button", { name: "Regenerate" })
    ).toHaveProperty("disabled", true);
    expect(
      within(screen.getByRole("dialog", { name: "Regenerate recovery codes" })).getByLabelText("Password")
    ).toHaveProperty("disabled", true);
    expect(
      within(screen.getByRole("dialog", { name: "Regenerate recovery codes" })).getByLabelText("6-digit code")
    ).toHaveProperty("disabled", true);

    // Refusal keeps dialog open and alert visible past dismissal
    pending[3](400, { message: "Incorrect verification code." });
    expect(
      await within(screen.getByRole("dialog", { name: "Regenerate recovery codes" })).findByRole("alert")
    ).toHaveProperty("textContent", "Incorrect verification code.");
    await advancePastDismissal();
    expect(
      within(screen.getByRole("dialog", { name: "Regenerate recovery codes" })).getByRole("alert").textContent
    ).toBe("Incorrect verification code.");

    await user.click(within(screen.getByRole("dialog", { name: "Regenerate recovery codes" })).getByRole("button", { name: "Regenerate" }));
    await waitFor(() => expect(pending).toHaveLength(5));
    expect(requests[requests.length - 1]).toStrictEqual(expectedRegenReq);
    expect(
      within(screen.getByRole("dialog", { name: "Regenerate recovery codes" })).getByRole("button", { name: "Regenerate" })
    ).toHaveProperty("disabled", true);

    pending[4](200, { data: { recoveryCodes: ["REGEN-CODE-A", "REGEN-CODE-B"] } });
    expect(await screen.findByText("REGEN-CODE-A")).toBeTruthy();
    await user.click(
      within(screen.getByRole("dialog", { name: "Regenerate recovery codes" })).getByRole("checkbox", { name: "I have saved these codes" })
    );
    await user.click(
      within(screen.getByRole("dialog", { name: "Regenerate recovery codes" })).getByRole("button", { name: "Continue" })
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText("REGEN-CODE-A")).toBeNull();

    // 3. Remove factor: DELETE /auth/mfa {password, code}, pending disabled, refusal kept, exact retry, success reloads Not enrolled
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await screen.findByRole("alertdialog", { name: "Remove second factor" });
    expect(
      (within(screen.getByRole("alertdialog", { name: "Remove second factor" })).getByLabelText("Password") as HTMLInputElement).getAttribute(
        "autocomplete"
      )
    ).toBe("current-password");
    expect(
      (within(screen.getByRole("alertdialog", { name: "Remove second factor" })).getByLabelText("6-digit code") as HTMLInputElement).getAttribute(
        "autocomplete"
      )
    ).toBe("one-time-code");
    expect(
      within(screen.getByRole("alertdialog", { name: "Remove second factor" })).getByRole("button", { name: "Remove second factor" })
    ).toHaveProperty("disabled", true);

    await user.type(within(screen.getByRole("alertdialog", { name: "Remove second factor" })).getByLabelText("Password"), "curr-pass");
    await user.type(within(screen.getByRole("alertdialog", { name: "Remove second factor" })).getByLabelText("6-digit code"), "999888");
    await user.click(within(screen.getByRole("alertdialog", { name: "Remove second factor" })).getByRole("button", { name: "Remove second factor" }));
    await waitFor(() => expect(requests.some((r) => r.method === "delete" && r.url === "/auth/mfa")).toBe(true));
    const expectedDeleteReq = {
      method: "delete",
      url: "/auth/mfa",
      headers: JSON_BEARER_HEADERS,
      body: { password: "curr-pass", code: "999888" }
    };
    expect(requests[requests.length - 1]).toStrictEqual(expectedDeleteReq);
    expect(
      within(screen.getByRole("alertdialog", { name: "Remove second factor" })).getByRole("button", { name: "Remove second factor" })
    ).toHaveProperty("disabled", true);
    expect(
      within(screen.getByRole("alertdialog", { name: "Remove second factor" })).getByRole("button", { name: "Cancel" })
    ).toHaveProperty("disabled", true);
    expect(
      within(screen.getByRole("alertdialog", { name: "Remove second factor" })).getByLabelText("Password")
    ).toHaveProperty("disabled", true);
    expect(
      within(screen.getByRole("alertdialog", { name: "Remove second factor" })).getByLabelText("6-digit code")
    ).toHaveProperty("disabled", true);

    pending[5](403, { message: "Your role requires a second factor." });
    expect(
      await within(screen.getByRole("alertdialog", { name: "Remove second factor" })).findByRole("alert")
    ).toHaveProperty("textContent", "Your role requires a second factor.");
    await advancePastDismissal();
    expect(
      within(screen.getByRole("alertdialog", { name: "Remove second factor" })).getByRole("alert").textContent
    ).toBe("Your role requires a second factor.");

    await user.click(within(screen.getByRole("alertdialog", { name: "Remove second factor" })).getByRole("button", { name: "Remove second factor" }));
    await waitFor(() => expect(pending).toHaveLength(7));
    expect(requests[requests.length - 1]).toStrictEqual(expectedDeleteReq);
    expect(
      within(screen.getByRole("alertdialog", { name: "Remove second factor" })).getByRole("button", { name: "Remove second factor" })
    ).toHaveProperty("disabled", true);

    currentStatus = { ...currentStatus, enrolled: false, type: null, confirmedAt: null, recoveryCodesRemaining: 0 };
    pending[6](200, { data: {} });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(await screen.findByText("Not enrolled")).toBeTruthy();

    // 4. Required-MFA removal blocking in UI
    cleanup();
    currentStatus = { ...currentStatus, enrolled: true, type: "AuthenticatorApp", required: true, recoveryCodesRemaining: 5 };
    signInForTest(15);
    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <AuthProvider>
            <ProfileSecuritySection />
          </AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );
    expect(await screen.findByText("Your role requires a second factor")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove" })).toHaveProperty("disabled", true);
  });
});
