import { StrictMode, type ReactElement } from "react";
import { AxiosError, AxiosHeaders, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { AdminPasswordRecovery } from "../../pages/AdminPasswordRecovery";
import { LoginPage } from "../../pages/Login";
import { MfaEnrolmentPage } from "../../pages/MfaEnrolment";
import { SsoCompletePage } from "../../pages/SsoComplete";
import { apiClient } from "../../services/apiClient";
import { resetPageLeaveForTest } from "../../services/pageLeave";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import { monospaceFontFamily } from "../../theme/palette";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { ProfileSecuritySection } from "./components/ProfileSecuritySection";

// W5-3.2f: the choices for the sign-in pages. Real services; only the apiClient adapter is replaced.
const originalAdapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  apiClient.defaults.adapter = originalAdapter;
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  resetPageLeaveForTest();
});

const token = `h.${btoa(JSON.stringify({ "http://schemas.microsoft.com/ws/2008/06/identity/claims/role": "Analyst" }))}.s`;
const signedIn = { token, refreshToken: "ref-1", roleName: "Analyst", mustChangePassword: false };
const enrolStart = { manualKey: "JBSWY3DPEHPK3PXP", otpAuthUri: "otpauth://totp/x", qrSvg: '<svg xmlns="http://www.w3.org/2000/svg"/>' };

type Answer = { status?: number; data?: unknown; body?: object } | "network" | "never";

// A refusal shaped like the server's ApiResponse with a message code.
const refusal = (status: number, message: string, code?: string): Answer => ({
  status,
  body: { success: false, message, ...(code ? { errorDetails: [{ code, message }] } : {}) }
});

function serve(answers: Record<string, Answer | Answer[]>) {
  const requests: string[] = [];
  apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const url = config.url ?? "";
    requests.push(url);
    let answer = answers[url];
    if (Array.isArray(answer)) answer = answer.length > 1 ? answer.shift()! : answer[0];
    if (url === "/auth/me" && !answer) {
      answer = { data: { userId: 7, username: "a.hassan", fullName: "Amina Hassan", role: "Analyst", mustChangePassword: false } };
    }
    if (answer === "never") return new Promise<AxiosResponse>(() => {});
    if (answer === "network") throw new AxiosError("Network Error", "ERR_NETWORK", config);
    const status = answer?.status ?? 200;
    const response: AxiosResponse = {
      config,
      data: answer?.body ?? { success: true, data: answer?.data ?? {} },
      status,
      statusText: String(status),
      headers: new AxiosHeaders()
    };
    if (status >= 400) throw new AxiosError("Request failed", undefined, config, undefined, response);
    return response;
  };
  return requests;
}

function Back() {
  const navigate = useNavigate();
  return (
    <div>
      Sign-in page
      <button type="button" onClick={() => navigate(-1)}>Go back</button>
      <button type="button" onClick={() => navigate("/mfa-enrol")}>Open setup again</button>
    </div>
  );
}

function mount(element: ReactElement, path: string, state?: unknown, strict = false) {
  const tree = (
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={["/before", { pathname: path, state }]} initialIndex={1}>
          <Routes>
            <Route path={path} element={element} />
            <Route path="/before" element={<div>Before page</div>} />
            {path !== "/login" && <Route path="/login" element={<Back />} />}
            <Route path="*" element={<div>Elsewhere</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
}

const forced = (strict = false) => mount(<MfaEnrolmentPage />, "/mfa-enrol", { mfaToken: "enrol-1" }, strict);

function warnsOnLeave(): boolean {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

const link = () => screen.queryByRole("link", { name: "Back to sign in" });

function expectFrame() {
  expect(screen.getAllByRole("main")).toHaveLength(1);
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  const panel = screen.getByRole("region", { name: "About MicroLIMS" });
  expect(screen.getByRole("main").contains(panel)).toBe(true);
  expect(panel.className).toContain("no-print");
}

describe("one frame for all sign-in pages", () => {
  it("sign-in keeps the panel and the line about recorded attempts, which is not printed", () => {
    serve({});
    mount(<LoginPage />, "/login");
    expectFrame();
    expect(screen.getByText("Authorised users only. Every sign-in attempt is recorded.").className).toContain("no-print");
  });

  it.each([
    ["forced setup", () => forced()],
    ["company sign-in, waiting", () => {
      window.history.replaceState(null, "", "/sso-complete#code=c");
      mount(<SsoCompletePage />, "/sso-complete");
    }],
    ["company sign-in, failed", () => mount(<SsoCompletePage />, "/sso-complete")],
    ["administrator recovery", () => mount(<AdminPasswordRecovery />, "/admin-recovery")]
  ])("%s uses the frame, without the recorded-attempts line", (_name, open) => {
    serve({ "/auth/sso/exchange": "never", "/auth/mfa/enrol/token/start": "never" });
    open();
    expectFrame();
    expect(screen.queryByText(/Every sign-in attempt is recorded/)).toBeNull();
  });
});

describe("way back to sign in during forced setup", () => {
  it("is offered while preparing, on the code step and on a start error, but not with the codes", async () => {
    const user = userEvent.setup();
    serve({
      "/auth/mfa/enrol/token/start": [refusal(500, "Something failed."), { data: enrolStart }],
      "/auth/mfa/enrol/token/confirm": { data: { recoveryCodes: ["AAAA-1111"], login: signedIn } }
    });
    forced();
    expect(link()?.getAttribute("href")).toBe("/login");
    await screen.findByText("Something failed.");
    expect(getComputedStyle(link()!).minHeight).toBe("24px");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByLabelText("6-digit code");
    expect(link()).toBeTruthy();
    await user.type(screen.getByLabelText("6-digit code"), "123456");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await screen.findByText("AAAA-1111");
    expect(link()).toBeNull();
  });

  it("leaves for sign-in, replacing the setup page so Back does not return to it", async () => {
    const user = userEvent.setup();
    serve({ "/auth/mfa/enrol/token/start": { data: enrolStart } });
    forced();
    await screen.findByLabelText("6-digit code");
    await user.click(link()!);
    await user.click(screen.getByRole("button", { name: "Go back" }));
    expect(screen.getByText("Before page")).toBeTruthy();
    expect(localStorage.length).toBe(0);
  });

  it.each(["start", "confirm"])("offers only the way back when the setup session has expired at %s", async (step) => {
    const user = userEvent.setup();
    const expired = refusal(400, "Your setup session expired. Sign in again.", "Auth.MfaEnrolSessionExpired");
    serve({
      "/auth/mfa/enrol/token/start": step === "start" ? expired : { data: enrolStart },
      "/auth/mfa/enrol/token/confirm": expired
    });
    forced();
    if (step === "confirm") {
      await user.type(await screen.findByLabelText("6-digit code"), "123456");
      await user.click(screen.getByRole("button", { name: "Confirm" }));
    }
    await screen.findByRole("alert");
    await waitFor(() => expect(screen.queryByLabelText("6-digit code")).toBeNull());
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByLabelText("6-digit code")).toBeNull();
    expect(link()!.className).toContain("MuiButton-contained");
    expect(document.activeElement).toBe(link());
  });

  it("does not go by the wording: the same words without the code keep Try again", async () => {
    serve({ "/auth/mfa/enrol/token/start": refusal(400, "Your setup session expired. Sign in again.") });
    forced();
    expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("is not offered while the code is with the server, when leaving could lose the codes", async () => {
    const user = userEvent.setup();
    const requests = serve({ "/auth/mfa/enrol/token/start": { data: enrolStart }, "/auth/mfa/enrol/token/confirm": "never" });
    forced();
    await user.type(await screen.findByLabelText("6-digit code"), "123456");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(requests).toContain("/auth/mfa/enrol/token/confirm"));
    expect(link()).toBeNull();
  });

  it("is not offered to a signed-in user", async () => {
    signInForTest(7);
    serve({});
    mount(<MfaEnrolmentPage />, "/mfa-enrol");
    expect(screen.getByLabelText(/^Password/)).toBeTruthy();
    expect(link()).toBeNull();
  });

  it("stays on the setup page under StrictMode and forgets the token once left", async () => {
    const user = userEvent.setup();
    serve({ "/auth/mfa/enrol/token/start": { data: enrolStart } });
    forced(true);
    expect(await screen.findByLabelText("6-digit code")).toBeTruthy();
    expect(screen.queryByText("Sign-in page")).toBeNull();
    await user.click(link()!);
    await user.click(screen.getByRole("button", { name: "Open setup again" }));
    expect(screen.getByText("Sign-in page")).toBeTruthy();
  });
});

describe("help with signing in", () => {
  async function send() {
    const user = userEvent.setup();
    mount(<LoginPage />, "/login");
    await user.click(screen.getByRole("button", { name: "Need help signing in?" }));
    await user.type(screen.getByLabelText(/^Username/), "a.hassan");
    await user.click(screen.getByRole("button", { name: "Send Reset Link" }));
    return user;
  }
  const success = "If that account exists, a reset link has been generated.";

  it.each<[string, Answer, string]>([
    ["no answer", "network", "Unable to reach the laboratory server. Check network connection."],
    ["a server error", refusal(500, "a.hassan failed"), "Laboratory authentication service error. Please try again later."],
    ["too many requests", refusal(429, "a.hassan is blocked"), "Too many requests in a short time. Wait a moment and try again."],
    ["another refusal", refusal(400, "a.hassan has no e-mail"), "The request was not sent. Try again."]
  ])("says so after %s, keeps the name and sends again", async (_name, failure, shown) => {
    const requests = serve({ "/auth/password-reset/request": [failure, {}] });
    const user = await send();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(shown);
    expect(screen.queryByText(success)).toBeNull();
    expect(screen.queryByText(/a\.hassan/)).toBeNull();
    const name = screen.getByLabelText<HTMLInputElement>(/^Username/);
    expect(name.value).toBe("a.hassan");
    expect(document.activeElement).toBe(name);
    await user.click(screen.getByRole("button", { name: "Send Reset Link" }));
    expect(await screen.findByText(success)).toBeTruthy();
    expect(screen.queryByText(shown)).toBeNull();
    expect(requests.filter((url) => url === "/auth/password-reset/request")).toHaveLength(2);
  });

  it("drops the failure when going back to sign in", async () => {
    serve({ "/auth/password-reset/request": "network" });
    const user = await send();
    await screen.findByRole("alert");
    await user.click(screen.getByRole("button", { name: "Back to sign in" }));
    await user.click(screen.getByRole("button", { name: "Need help signing in?" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ignores an answer that arrives after leaving the help screen", async () => {
    let answer = () => {};
    apiClient.defaults.adapter = (config) =>
      new Promise<AxiosResponse>((resolve) => {
        if (config.url === "/auth/password-reset/request") {
          answer = () => resolve({ config, data: { success: true, data: {} }, status: 200, statusText: "OK", headers: new AxiosHeaders() });
        } else {
          resolve({ config, data: { success: true, data: {} }, status: 200, statusText: "OK", headers: new AxiosHeaders() });
        }
      });
    const user = await send();
    await user.click(screen.getByRole("button", { name: "Back to sign in" }));
    await act(async () => answer());
    await user.click(screen.getByRole("button", { name: "Need help signing in?" }));
    expect(screen.queryByText(success)).toBeNull();
  });

  it("gives its links a 24 px target", async () => {
    serve({});
    mount(<LoginPage />, "/login");
    const forgot = screen.getByRole("button", { name: "Need help signing in?" });
    expect(getComputedStyle(forgot).minHeight).toBe("24px");
    await userEvent.setup().click(forgot);
    for (const item of [
      screen.getByRole("button", { name: "Back to sign in" }),
      screen.getByRole("link", { name: "Have a recovery code from your administrator?" })
    ]) {
      expect(getComputedStyle(item).minHeight).toBe("24px");
    }
  });
});

describe("warning before unsaved recovery codes are lost", () => {
  async function toForcedCodes() {
    const user = userEvent.setup();
    serve({
      "/auth/mfa/enrol/token/start": { data: enrolStart },
      "/auth/mfa/enrol/token/confirm": { data: { recoveryCodes: ["AAAA-1111"], login: signedIn } }
    });
    const view = forced();
    await user.type(await screen.findByLabelText("6-digit code"), "123456");
    expect(warnsOnLeave()).toBe(false);
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await screen.findByText("AAAA-1111");
    return { user, view };
  }

  it("warns until the codes are ticked as saved, and again if unticked", async () => {
    const { user } = await toForcedCodes();
    expect(warnsOnLeave()).toBe(true);
    await user.click(screen.getByRole("checkbox", { name: "I have saved these codes" }));
    expect(warnsOnLeave()).toBe(false);
    await user.click(screen.getByRole("checkbox", { name: "I have saved these codes" }));
    expect(warnsOnLeave()).toBe(true);
  });

  it("stops when the codes leave the screen", async () => {
    const { view } = await toForcedCodes();
    view.unmount();
    expect(warnsOnLeave()).toBe(false);
  });

  it("warns for codes shown at sign-in", async () => {
    const user = userEvent.setup();
    serve({
      "/auth/login": { data: { mfaRequired: true, mfaToken: "chal" } },
      "/auth/mfa/options": { data: { trustedDeviceHours: 0 } },
      "/auth/mfa/verify": { data: { ...signedIn, recoveryCodes: ["AAAA-1111"] } }
    });
    mount(<LoginPage />, "/login");
    await user.type(screen.getByLabelText(/^Username/), "a.hassan");
    await user.type(screen.getByLabelText(/^Password/), "Secret#1");
    await user.click(screen.getByRole("button", { name: "Sign In" }));
    await user.type(await screen.findByLabelText("6-digit code"), "123456");
    await user.click(screen.getByRole("button", { name: "Verify" }));
    await screen.findByText("AAAA-1111");
    expect(warnsOnLeave()).toBe(true);
  });

  it("warns for regenerated codes in the profile, until the window is closed", async () => {
    const user = userEvent.setup();
    signInForTest(7);
    serve({
      "/auth/mfa/status": { data: { enrolled: true, type: "AuthenticatorApp", recoveryCodesRemaining: 3, required: false, trustedDevices: [] } },
      "/auth/mfa/recovery-codes": { data: { recoveryCodes: ["BBBB-2222"] } }
    });
    mount(<ProfileSecuritySection />, "/profile");
    await user.click(await screen.findByRole("button", { name: "Regenerate recovery codes" }));
    await user.type(screen.getByLabelText(/^Password/), "Pass#123");
    await user.type(screen.getByLabelText("6-digit code"), "123456");
    expect(warnsOnLeave()).toBe(false);
    await user.click(screen.getByRole("button", { name: "Regenerate" }));
    await screen.findByText("BBBB-2222");
    expect(warnsOnLeave()).toBe(true);
    await user.keyboard("{Escape}");
    await user.click(await screen.findByRole("button", { name: "Close anyway" }));
    await waitFor(() => expect(screen.queryByText("BBBB-2222")).toBeNull());
    expect(warnsOnLeave()).toBe(false);
  });

  it("does not warn when the app itself leaves for sign-in because the session ended", async () => {
    await toForcedCodes();
    expect(warnsOnLeave()).toBe(true);
    serve({ "/some-record": refusal(401, "Expired.") });
    await expect(apiClient.get("/some-record")).rejects.toBeTruthy();
    expect(warnsOnLeave()).toBe(false);
  });
});

describe("administrator password recovery", () => {
  const fields = () => ({
    name: screen.getByLabelText<HTMLInputElement>(/^Username/),
    code: screen.getByLabelText<HTMLInputElement>(/^One-Time Recovery Code/),
    next: screen.getByLabelText<HTMLInputElement>(/^New Password/),
    again: screen.getByLabelText<HTMLInputElement>(/^Confirm New Password/)
  });
  const described = (input: HTMLElement) => document.getElementById(input.getAttribute("aria-describedby") ?? "")?.textContent;
  async function fill(next: string, again: string) {
    const user = userEvent.setup();
    mount(<AdminPasswordRecovery />, "/admin-recovery");
    const f = fields();
    await user.type(f.name, "a.hassan");
    await user.type(f.code, "K7M9-2P4X-9R1T");
    await user.type(f.next, next);
    await user.type(f.again, again);
    await user.click(screen.getByRole("button", { name: "Reset password" }));
    return { user, ...f };
  }
  const policy = "New password does not meet the policy requirements below.";
  const hint = "Format: 12 alphanumeric characters provided by your admin";

  it("has the agreed wording, title and recovery code field", () => {
    serve({});
    mount(<AdminPasswordRecovery />, "/admin-recovery");
    expect(screen.getByRole("heading", { level: 1, name: "Reset password" })).toBeTruthy();
    expect(screen.getByText("Use the one-time recovery code from your administrator.")).toBeTruthy();
    expect(document.title).toBe("Reset password · MicroLIMS");
    expect(getComputedStyle(link()!).minHeight).toBe("24px");
    const { code } = fields();
    expect(code.getAttribute("autocomplete")).toBe("off");
    expect(getComputedStyle(code).fontFamily.replace(/"/g, "'")).toBe(monospaceFontFamily);
    expect(described(code)).toBe(hint);
    expect(screen.getByRole("button", { name: "Show New Password" })).toBeTruthy();
    expect(screen.getByRole("list", { name: "Password policy requirements" })).toBeTruthy();
  });

  it("puts one wrong field's error at the field and focuses it, sending nothing", async () => {
    const requests = serve({});
    const f = await fill("weak", "weak");
    await waitFor(() => expect(document.activeElement).toBe(f.next));
    expect(described(f.next)).toBe(policy);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(requests).toEqual([]);
  });

  it("focuses a summary linking to each of several wrong fields", async () => {
    serve({});
    const f = await fill("weak", "other");
    const summary = await screen.findByRole("alert");
    await waitFor(() => expect(document.activeElement).toBe(summary));
    await f.user.click(within(summary).getByRole("button", { name: "New password and confirm password do not match." }));
    expect(document.activeElement).toBe(f.again);
    await f.user.click(within(summary).getByRole("button", { name: policy }));
    expect(document.activeElement).toBe(f.next);
  });

  it("keeps a refusal that names no field above the form, with the input", async () => {
    serve({ "/auth/admin-password-recovery/confirm": refusal(400, "Invalid recovery code.", "Auth.RecoveryCodeInvalid") });
    const f = await fill("Str0ng!pass", "Str0ng!pass");
    expect((await screen.findByRole("alert")).textContent).toBe("Invalid recovery code.");
    expect(f.code.getAttribute("aria-invalid")).toBe("false");
    expect(f.name.value).toBe("a.hassan");
    expect(f.code.value).toBe("K7M9-2P4X-9R1T");
    expect(f.next.value).toBe("Str0ng!pass");
    expect(f.again.value).toBe("Str0ng!pass");
  });

  it("puts a refusal at the field the server names, keeping the hint", async () => {
    serve({
      "/auth/admin-password-recovery/confirm": {
        status: 400,
        body: { success: false, message: "Refused.", fieldErrors: [{ field: "recoveryCode", message: "That code has expired." }] }
      }
    });
    const f = await fill("Str0ng!pass", "Str0ng!pass");
    await waitFor(() => expect(document.activeElement).toBe(f.code));
    expect(described(f.code)).toBe(`That code has expired. ${hint}`);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("confirms success in plain words and leads to sign-in", async () => {
    serve({});
    const f = await fill("Str0ng!pass", "Str0ng!pass");
    expect(await screen.findByText("Your password was reset. Sign in with your new password.")).toBeTruthy();
    await f.user.click(screen.getByRole("link", { name: "Go to sign in" }));
    expect(screen.getByText("Sign-in page")).toBeTruthy();
  });
});
