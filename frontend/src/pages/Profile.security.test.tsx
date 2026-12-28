import { StrictMode } from "react";
import { AxiosError } from "axios";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authenticationService } from "../modules/authentication/services/authenticationService";
import { mfaService, type MfaStatus } from "../modules/authentication/services/mfaService";
import type { CurrentUserInfo } from "../modules/authentication/types/authTypes";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { formatDateTimeWithTimeZone } from "../utils/formatDate";
import { ProfilePage } from "./Profile";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("../modules/authentication/services/authenticationService", () => ({
  authenticationService: { me: vi.fn() }
}));
vi.mock("../modules/authentication/services/mfaService", () => ({
  mfaService: {
    getStatus: vi.fn(),
    startEnrolment: vi.fn(),
    confirmEnrolment: vi.fn(),
    regenerateRecoveryCodes: vi.fn(),
    removeFactor: vi.fn(),
    forgetTrustedDevice: vi.fn()
  }
}));
vi.mock("../modules/notifications/services/notificationService", () => ({
  notificationService: {
    // Given to vi.fn itself, so resetAllMocks keeps these answers.
    getPreferences: vi.fn(() => Promise.resolve([])),
    putPreferences: vi.fn(),
    getMandatory: vi.fn(() => Promise.resolve([])),
    putMandatory: vi.fn()
  }
}));
vi.mock("../services/laboratorySectionService", () => ({
  laboratorySectionService: { getMySections: vi.fn(() => Promise.resolve([])) }
}));

const WARNING = "These codes will not be shown again. Close anyway?";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0";

const me: CurrentUserInfo = {
  userId: 7,
  username: "a.hassan",
  fullName: "Amina Hassan",
  role: "Analyst",
  roleName: "Senior Microbiologist",
  lastLoginAt: "2026-11-12T08:00:00Z",
  passwordChangedAt: "2026-11-01T08:00:00Z",
  mustChangePassword: false,
  signInMethod: "Local",
  signingPasswordSet: false
};

const notEnrolled: MfaStatus = {
  enrolled: false,
  type: null,
  confirmedAt: null,
  recoveryCodesRemaining: 0,
  required: false,
  enrolmentDueAt: null,
  trustedDevices: []
};

const enrolled: MfaStatus = {
  ...notEnrolled,
  enrolled: true,
  type: "AuthenticatorApp",
  confirmedAt: "2026-11-10T09:30:00Z",
  recoveryCodesRemaining: 8
};

beforeEach(() => {
  vi.mocked(authenticationService.me).mockResolvedValue(me);
  vi.mocked(mfaService.startEnrolment).mockResolvedValue({
    manualKey: "JBSWY3DPEHPK3PXP",
    otpAuthUri: "otpauth://totp/MicroLIMS:a?secret=JBSWY3DPEHPK3PXP",
    qrSvg: '<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>'
  });
  vi.mocked(mfaService.confirmEnrolment).mockResolvedValue({ recoveryCodes: ["SET-1111"] });
  vi.mocked(mfaService.regenerateRecoveryCodes).mockResolvedValue({ recoveryCodes: ["NEW-1111"] });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function renderPage(strict = false) {
  const page = (
    <PinnedLightTheme>
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>
    </PinnedLightTheme>
  );
  return render(strict ? <StrictMode>{page}</StrictMode> : page);
}

async function startSetup(user: UserEvent) {
  await user.click(await screen.findByRole("button", { name: "Set up" }));
  await user.type(screen.getByLabelText("Password"), "Pass#123");
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await user.type(await screen.findByLabelText("6-digit code"), "123456");
}

// Leaves the window open on the new codes.
async function reachSetupCodes(user: UserEvent) {
  vi.mocked(mfaService.getStatus).mockResolvedValueOnce(notEnrolled).mockResolvedValue(enrolled);
  renderPage();
  await startSetup(user);
  await user.click(screen.getByRole("button", { name: "Confirm" }));
  await screen.findByText("SET-1111");
}

async function reachRegeneratedCodes(user: UserEvent) {
  vi.mocked(mfaService.getStatus).mockResolvedValue(enrolled);
  renderPage();
  await user.click(await screen.findByRole("button", { name: "Regenerate recovery codes" }));
  await user.type(screen.getByLabelText("Password"), "Pass#123");
  await user.type(screen.getByLabelText("6-digit code"), "654321");
  await user.click(screen.getByRole("button", { name: "Regenerate" }));
  await screen.findByText("NEW-1111");
}

const windows = [
  { name: "after set-up", reach: reachSetupCodes, code: "SET-1111" },
  { name: "after regenerate", reach: reachRegeneratedCodes, code: "NEW-1111" }
];

describe.each(windows)("recovery codes window $name", ({ reach, code }) => {
  it("asks before Escape closes unsaved codes, with keep-open focused", async () => {
    const user = userEvent.setup();
    await reach(user);
    await user.keyboard("{Escape}");

    expect(await screen.findByText(WARNING)).toBeTruthy();
    const keep = screen.getByRole("button", { name: "Keep open" });
    expect(document.activeElement).toBe(keep);
    await user.click(keep);

    await waitFor(() => expect(screen.queryByText(WARNING)).toBeNull());
    expect(screen.getByText(code)).toBeTruthy();
    expect(mfaService.getStatus).toHaveBeenCalledTimes(1);
  });

  it("asks on the close button and on the backdrop, and Close anyway closes and reloads the status", async () => {
    const user = userEvent.setup();
    await reach(user);

    await user.click(document.querySelector(".MuiDialog-container") as HTMLElement);
    expect(await screen.findByText(WARNING)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Keep open" }));
    await waitFor(() => expect(screen.queryByText(WARNING)).toBeNull());

    await user.click(screen.getByRole("button", { name: "Close dialog" }));
    await user.click(await screen.findByRole("button", { name: "Close anyway" }));

    await waitFor(() => expect(screen.queryByText(code)).toBeNull());
    await waitFor(() => expect(mfaService.getStatus).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Authenticator app")).toBeTruthy();
  });

  it("closes without asking once saved is ticked, and still reloads the status", async () => {
    const user = userEvent.setup();
    await reach(user);
    await user.click(screen.getByRole("checkbox", { name: "I have saved these codes" }));
    await user.click(screen.getByRole("button", { name: "Close dialog" }));

    await waitFor(() => expect(mfaService.getStatus).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(WARNING)).toBeNull();
    await waitFor(() => expect(screen.queryByText(code)).toBeNull());
  });

  it("asks again when the tick is removed", async () => {
    const user = userEvent.setup();
    await reach(user);
    const tick = screen.getByRole("checkbox", { name: "I have saved these codes" });
    await user.click(tick);
    await user.click(tick);
    await user.keyboard("{Escape}");

    expect(await screen.findByText(WARNING)).toBeTruthy();
  });
});

describe("closing before there are codes", () => {
  it("closes the set-up window at once and does not reload", async () => {
    const user = userEvent.setup();
    vi.mocked(mfaService.getStatus).mockResolvedValue(notEnrolled);
    renderPage();
    await startSetup(user);
    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByLabelText("6-digit code")).toBeNull());
    expect(screen.queryByText(WARNING)).toBeNull();
    expect(mfaService.getStatus).toHaveBeenCalledTimes(1);
  });

  // Every way of closing the window that is on screen.
  async function tryToClose(user: UserEvent) {
    await user.keyboard("{Escape}");
    await user.click(document.querySelector(".MuiDialog-container") as HTMLElement);
  }
  const closeButton = () => screen.getByRole("button", { name: "Close dialog" }) as HTMLButtonElement;

  it("cannot be closed while the server is confirming, and then shows the codes", async () => {
    const user = userEvent.setup();
    let answer: (value: { recoveryCodes: string[] }) => void = () => undefined;
    vi.mocked(mfaService.confirmEnrolment).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    vi.mocked(mfaService.getStatus).mockResolvedValue(notEnrolled);
    renderPage();
    await startSetup(user);
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    expect(closeButton().disabled).toBe(true);
    await tryToClose(user);
    expect(screen.getByRole("button", { name: "Confirming\u2026" })).toBeTruthy();

    answer({ recoveryCodes: ["SET-1111"] });

    expect(await screen.findByText("SET-1111")).toBeTruthy();
    expect(closeButton().disabled).toBe(false);
  });

  it.each([
    { failure: "a refused code", reason: { response: { status: 400, data: { message: "The code is not correct." } } } },
    { failure: "a lost connection", reason: new AxiosError("Network Error", "ERR_NETWORK") }
  ])("can be closed again after $failure", async ({ reason }) => {
    const user = userEvent.setup();
    let fail: (reason: unknown) => void = () => undefined;
    vi.mocked(mfaService.confirmEnrolment).mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    vi.mocked(mfaService.getStatus).mockResolvedValue(notEnrolled);
    renderPage();
    await startSetup(user);
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(closeButton().disabled).toBe(true);

    fail(reason);
    await waitFor(() => expect(closeButton().disabled).toBe(false));
    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText(WARNING)).toBeNull();
  });

  it("keeps the regenerate window open while new codes are being made", async () => {
    const user = userEvent.setup();
    vi.mocked(mfaService.regenerateRecoveryCodes).mockReturnValue(new Promise(() => undefined));
    vi.mocked(mfaService.getStatus).mockResolvedValue(enrolled);
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Regenerate recovery codes" }));
    await user.type(screen.getByLabelText("Password"), "Pass#123");
    await user.type(screen.getByLabelText("6-digit code"), "654321");
    await user.click(screen.getByRole("button", { name: "Regenerate" }));

    expect(closeButton().disabled).toBe(true);
    await tryToClose(user);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("warns in StrictMode too", async () => {
    const user = userEvent.setup();
    vi.mocked(mfaService.getStatus).mockResolvedValue(notEnrolled);
    renderPage(true);
    await startSetup(user);
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await screen.findByText("SET-1111");
    await user.keyboard("{Escape}");

    expect(await screen.findByText(WARNING)).toBeTruthy();
  });
});

describe("account and second factor", () => {
  it("has one page heading and reads account, security, notifications in that order", async () => {
    vi.mocked(mfaService.getStatus).mockResolvedValue(enrolled);
    renderPage();
    await screen.findByText("Amina Hassan");
    await screen.findByRole("heading", { name: "Notifications" });

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Account", "Security", "Notifications"]);
  });

  it.each([
    { signInMethod: "Local" as const, label: "Change Password" },
    { signInMethod: "Directory" as const, label: "Change Signing Password" }
  ])("links to the change page as $label", async ({ signInMethod, label }) => {
    vi.mocked(authenticationService.me).mockResolvedValue({ ...me, signInMethod });
    vi.mocked(mfaService.getStatus).mockResolvedValue(enrolled);
    renderPage();

    expect((await screen.findByRole("link", { name: label })).getAttribute("href")).toBe("/change-password");
  });

  it("shows the enrolled badge with its type", async () => {
    vi.mocked(mfaService.getStatus).mockResolvedValue(enrolled);
    renderPage();

    const badge = await screen.findByText("Enrolled");
    expect(badge.closest("[data-status-tone]")?.getAttribute("data-status-tone")).toBe("notDetected");
    expect(badge.closest("[data-status-tone]")?.querySelector("svg")).toBeTruthy();
    expect(screen.getByText("Authenticator app")).toBeTruthy();
  });

  it("shows when a required factor must be set up, with the time zone", async () => {
    vi.mocked(mfaService.getStatus).mockResolvedValue({ ...notEnrolled, required: true, enrolmentDueAt: "2026-12-31T09:00:00Z" });
    renderPage();

    const badge = await screen.findByText("Not enrolled");
    expect(badge.closest("[data-status-tone]")?.getAttribute("data-status-tone")).toBe("inconclusive");
    expect(screen.getByText(/Set it up by/).textContent).toBe(
      `Your role requires a second factor. Set it up by ${formatDateTimeWithTimeZone("2026-12-31T09:00:00Z")}.`
    );
  });

  it("shows no due date when the factor is not required", async () => {
    vi.mocked(mfaService.getStatus).mockResolvedValue(notEnrolled);
    renderPage();
    await screen.findByText("Not enrolled");

    expect(screen.queryByText(/Set it up by/)).toBeNull();
  });

  it.each([
    { remaining: 3, note: null },
    { remaining: 2, note: "Few recovery codes are left. Regenerate recovery codes to get a new set." },
    { remaining: 0, note: "No recovery codes are left. Regenerate recovery codes to get a new set." }
  ])("notes $remaining recovery codes", async ({ remaining, note }) => {
    vi.mocked(mfaService.getStatus).mockResolvedValue({ ...enrolled, recoveryCodesRemaining: remaining });
    renderPage();
    await screen.findByText(`${remaining} remaining`);

    if (note) expect(screen.getByText(note)).toBeTruthy();
    else expect(screen.queryByText(/recovery codes are left/i)).toBeNull();
  });

  it("shows the full browser name as text, without hover", async () => {
    vi.mocked(mfaService.getStatus).mockResolvedValue({
      ...enrolled,
      trustedDevices: [{ id: 41, createdAt: "2026-11-12T07:00:00Z", expiresAt: "2026-11-12T19:00:00Z", createdIp: "10.20.30.40", userAgent: UA }]
    });
    renderPage();

    expect(await screen.findByText(UA)).toBeTruthy();
    expect(screen.getByText("Chrome on Windows")).toBeTruthy();
  });
});

describe("account load failure", () => {
  it("keeps the title and other sections, and Retry loads the account", async () => {
    const user = userEvent.setup();
    vi.mocked(authenticationService.me).mockRejectedValueOnce(new Error("boom")).mockResolvedValue(me);
    vi.mocked(mfaService.getStatus).mockResolvedValue(enrolled);
    renderPage();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Could not load profile.");
    expect(screen.getByRole("heading", { level: 1, name: "My Profile" })).toBeTruthy();
    expect(await screen.findByText("Authenticator app")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Notifications" })).toBeTruthy();

    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("Amina Hassan")).toBeTruthy();
    expect(screen.queryByText("Could not load profile.")).toBeNull();
  });

  it("drops a late failure from the request StrictMode discarded", async () => {
    let failFirst: (reason: Error) => void = () => undefined;
    vi.mocked(authenticationService.me)
      .mockReturnValueOnce(new Promise((_, reject) => { failFirst = reject; }))
      .mockResolvedValue(me);
    vi.mocked(mfaService.getStatus).mockResolvedValue(enrolled);
    renderPage(true);
    await screen.findByText("Amina Hassan");

    failFirst(new Error("late"));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(authenticationService.me).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Could not load profile.")).toBeNull();
    expect(screen.getByText("Amina Hassan")).toBeTruthy();
  });
});

describe("keyboard position when the button that was used goes away", () => {
  it("after set-up, focus moves to the second factor card", async () => {
    const user = userEvent.setup();
    await reachSetupCodes(user);
    await user.click(screen.getByRole("checkbox", { name: "I have saved these codes" }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("Authenticator app");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("group", { name: "Second factor" })));
  });

  it("after removal, focus moves to the second factor card, and opening the page takes no focus", async () => {
    const user = userEvent.setup();
    vi.mocked(mfaService.getStatus).mockResolvedValueOnce(enrolled).mockResolvedValue(notEnrolled);
    vi.mocked(mfaService.removeFactor).mockResolvedValue(undefined);
    renderPage();
    const remove = await screen.findByRole("button", { name: "Remove" });
    expect(document.activeElement).toBe(document.body);
    await user.click(remove);
    await user.type(screen.getByLabelText("Password"), "Pass#123");
    await user.type(screen.getByLabelText("6-digit code"), "123456");
    await user.click(screen.getByRole("button", { name: "Remove second factor" }));
    await screen.findByText("Not enrolled");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("group", { name: "Second factor" })));
  });
});
