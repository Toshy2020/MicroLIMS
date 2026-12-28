import { Toaster } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { getSignatureMeanings, type SignatureMeaningCatalogue } from "../../services/signatureMeaningService";
import { UsersPage } from "./UsersPage";
import { UserService, UserRecord } from "./services/UserService";
import { RoleService } from "../roles/services/RoleService";

vi.mock("../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn()
}));
vi.mock("./services/UserService", () => ({
  UserService: {
    getAll: vi.fn(), create: vi.fn(), updateProfile: vi.fn(), changeRole: vi.fn(), setStatus: vi.fn(),
    unlock: vi.fn(), initiatePasswordReset: vi.fn(), adminPasswordRecovery: vi.fn(),
    forcePasswordChange: vi.fn(), resetMfa: vi.fn(), assignHardwareToken: vi.fn(),
    getSessions: vi.fn(), revokeSessions: vi.fn(), getTrustedDevices: vi.fn(), revokeTrustedDevice: vi.fn(),
    relinkDirectory: vi.fn()
  }
}));
vi.mock("../roles/services/RoleService", () => ({ RoleService: { getAll: vi.fn() } }));
const target: UserRecord = {
  id: 2, fullName: "Jane Analyst", username: "janalyst", email: "jane@example.com", roleId: 4,
  role: { id: 4, name: "Analyst", type: "Analyst" }, isActive: true, isLocked: true, lockedUntil: null,
  mustChangePassword: false, createdAt: "2026-01-01T00:00:00Z", lastLoginAt: null, passwordChangedAt: null
};

beforeEach(() => {
  startNewLabsSession();
  vi.mocked(getSignatureMeanings).mockResolvedValue({
    UserRoleChanged: "User role changed"
  } as SignatureMeaningCatalogue);
  vi.mocked(UserService.getAll).mockResolvedValue([target]);
  vi.mocked(RoleService.getAll).mockResolvedValue([
    { id: 3, name: "Reviewer", description: null, type: "Reviewer", isSystemRole: true, isActive: true },
    { id: 4, name: "Analyst", description: null, type: "Analyst", isSystemRole: true, isActive: true },
    { id: 1, name: "System Administrator", description: null, type: "SystemAdministrator", isSystemRole: true, isActive: true }
  ]);
  vi.mocked(UserService.changeRole).mockResolvedValue({});
  vi.mocked(UserService.unlock).mockResolvedValue({});
  vi.mocked(UserService.setStatus).mockResolvedValue({});
  vi.mocked(UserService.forcePasswordChange).mockResolvedValue({});
  vi.mocked(UserService.updateProfile).mockResolvedValue({});
  vi.mocked(UserService.resetMfa).mockResolvedValue();
  vi.mocked(UserService.assignHardwareToken).mockResolvedValue();
});
afterEach(() => { cleanup(); localStorage.clear(); vi.clearAllMocks(); vi.unstubAllEnvs(); });

function renderPage() {
  localStorage.setItem("microlims_user_id", "1");
  localStorage.setItem("microlims_username", "admin");
  localStorage.setItem("microlims_full_name", "Admin One");
  localStorage.setItem("microlims_role", "SystemAdministrator");
  return render(<PinnedLightTheme><MemoryRouter><AuthProvider><UsersPage /><Toaster /></AuthProvider></MemoryRouter></PinnedLightTheme>);
}

// The signature dialog is the topmost one; the create form also has a Password field behind it.
async function sign(password: string) {
  const user = userEvent.setup();
  const dialogs = screen.getAllByRole("dialog");
  const top = dialogs[dialogs.length - 1];
  await within(top).findByText("User role changed");
  await user.type(within(top).getByLabelText(/^Password/), password);
  await user.click(within(top).getByRole("button", { name: "Sign and change role" }));
}

async function openAction(label: string) {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: label }));
  return await screen.findByRole("dialog");
}

describe("UsersPage reasons and signatures", () => {
  it("will not create a user without a reason", { timeout: 20000 }, async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Jane Analyst");
    await user.type(screen.getByLabelText(/^Full Name/), "New Person");
    await user.type(screen.getByLabelText(/^Username/), "newperson");
    expect(screen.getByLabelText(/^Password/).getAttribute("autocomplete")).toBe("new-password");
    await user.type(screen.getByLabelText(/^Password/), "Passw0rd!");
    await user.click(screen.getAllByRole("combobox")[0]);
    await user.click(await screen.findByRole("option", { name: "Reviewer" }));

    await user.type(screen.getByLabelText(/^Reason/), "   ");
    await user.click(screen.getByRole("button", { name: "Create User" }));

    expect(UserService.create).not.toHaveBeenCalled();
    expect(await screen.findByText("Full Name, Username, Password, Role, and a Reason are required.")).toBeTruthy();
  });

  it("requires the reason to unlock", async () => {
    const user = userEvent.setup();
    renderPage();
    const dialog = await openAction("Unlock Account: janalyst");
    const unlock = within(dialog).getByRole("button", { name: "Unlock Account" }) as HTMLButtonElement;
    expect(unlock.disabled).toBe(true);

    await user.type(within(dialog).getByLabelText(/Reason for Unlock/), "Identity verified");
    await user.click(unlock);

    await waitFor(() => expect(UserService.unlock).toHaveBeenCalledWith(2, "Identity verified"));
  });

  it("requires the reason for a profile edit and sends it", async () => {
    const user = userEvent.setup();
    renderPage();
    const dialog = await openAction("Edit Profile: janalyst");
    const save = within(dialog).getByRole("button", { name: "Save Profile" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    await user.type(within(dialog).getByLabelText(/Reason for Change/), "Name corrected");
    await user.click(save);

    await waitFor(() => expect(UserService.updateProfile).toHaveBeenCalledWith(
      2, "Jane Analyst", "janalyst", "jane@example.com", null, "Name corrected", undefined));
  });

  it("requires the reason to force a password change", async () => {
    const user = userEvent.setup();
    renderPage();
    const dialog = await openAction("Force Password Change at Next Login: janalyst");
    const force = within(dialog).getByRole("button", { name: "Force Password Change" }) as HTMLButtonElement;
    expect(force.disabled).toBe(true);

    await user.type(within(dialog).getByLabelText(/^Reason/), "Policy");
    await user.click(force);

    await waitFor(() => expect(UserService.forcePasswordChange).toHaveBeenCalledWith(2, "Policy"));
  });

  it("changes a role only after the reason and the signature password", async () => {
    const user = userEvent.setup();
    renderPage();
    const dialog = await openAction("Change Role: janalyst");
    const change = within(dialog).getByRole("button", { name: "Change Role" }) as HTMLButtonElement;
    expect(change.disabled).toBe(true);

    await user.type(within(dialog).getByLabelText(/Reason for Change/), "Promotion");
    await user.click(change);

    // Nothing is sent until the administrator signs.
    expect(UserService.changeRole).not.toHaveBeenCalled();
    const sigDialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Change role$/ });
    expect(await within(sigDialog).findByText("User role changed")).toBeTruthy();
    expect(within(sigDialog).getByText("Signature meaning").parentElement?.textContent).toBe("Signature meaningUser role changed");
    expect(within(sigDialog).getByText("Jane Analyst (@janalyst)")).toBeTruthy();
    expect(within(sigDialog).getByText("Analyst → Analyst")).toBeTruthy();
    expect(within(sigDialog).getByText("Promotion")).toBeTruthy();
    expect(within(sigDialog).queryByText(/I am changing the role of/)).toBeNull();
    await sign("my-password");

    await waitFor(() => expect(UserService.changeRole).toHaveBeenCalledWith(2, 4, "Promotion", "my-password"));
  });

  it("keeps the signature dialog open with the server's message when the password is refused", async () => {
    const user = userEvent.setup();
    vi.mocked(UserService.changeRole).mockRejectedValue({ response: { data: { message: "Password verification failed. The signature was not applied." } } });
    renderPage();
    const dialog = await openAction("Change Role: janalyst");
    await user.type(within(dialog).getByLabelText(/Reason for Change/), "Promotion");
    await user.click(within(dialog).getByRole("button", { name: "Change Role" }));
    await screen.findByRole("dialog", { name: /^Electronic signature\s*Change role$/ });
    await sign("wrong");

    expect(await screen.findByText("Password verification failed. The signature was not applied.")).toBeTruthy();
    expect(screen.getByRole("dialog", { name: /^Electronic signature\s*Change role$/ })).toBeTruthy();
  });

  it("loads the active list by default and has no delete action", async () => {
    renderPage();
    await screen.findByText("Jane Analyst");
    expect(UserService.getAll).toHaveBeenCalledWith("active");
    expect(screen.queryByRole("button", { name: /Permanently Delete/ })).toBeNull();
  });

  it("shows inactive users only on the Inactive tab, with reactivation as the sole action", async () => {
    const user = userEvent.setup();
    const inactive: UserRecord = { ...target, id: 3, fullName: "Old Timer", username: "oldtimer", isActive: false, isLocked: false };
    vi.mocked(UserService.getAll).mockImplementation(async (status) => (status === "inactive" ? [inactive] : [target]));
    renderPage();
    await screen.findByText("Jane Analyst");
    expect(screen.queryByText("Old Timer")).toBeNull();

    await user.click(screen.getByRole("tab", { name: "Inactive" }));
    await screen.findByText("Old Timer");
    expect(screen.queryByText("Jane Analyst")).toBeNull();
    expect(UserService.getAll).toHaveBeenCalledWith("inactive");
    expect(screen.queryByRole("button", { name: /^Change Role/ })).toBeNull();

    const dialog = await openAction("Reactivate Account: oldtimer");
    await user.type(within(dialog).getByLabelText(/Reason for Enabling/), "Returned from leave");
    await user.click(within(dialog).getByRole("button", { name: "Reactivate Account" }));
    await waitFor(() => expect(UserService.setStatus).toHaveBeenCalledWith(3, true, "Returned from leave"));
  });

  it("Users table shows the second-factor state as text for each state", async () => {
    vi.mocked(UserService.getAll).mockResolvedValue([
      { ...target, id: 10, username: "u_notreq", fullName: "User NotReq", mfaState: "NotRequired" },
      { ...target, id: 11, username: "u_enrolled", fullName: "User Enrolled", mfaState: "Enrolled" },
      { ...target, id: 12, username: "u_due", fullName: "User Due", mfaState: "DueByDate" },
      { ...target, id: 13, username: "u_overdue", fullName: "User Overdue", mfaState: "Overdue" },
      { ...target, id: 14, username: "u_pending", fullName: "User Pending", mfaState: "TokenPendingConfirmation" },
      { ...target, id: 15, username: "u_unknown", fullName: "User Unknown" }
    ]);

    renderPage();

    expect(await screen.findByText("Security / 2FA")).toBeTruthy();
    expect(screen.getByText("Not required")).toBeTruthy();
    expect(screen.getByText("Set up")).toBeTruthy();
    expect(screen.getByText("Due — not set up yet")).toBeTruthy();
    expect(screen.getByText("Overdue")).toBeTruthy();
    expect(screen.getByText("Token awaiting first use")).toBeTruthy();
    const unknownRow = screen.getByText("User Unknown").closest("tr")!;
    expect(within(unknownRow).getByText("—")).toBeTruthy();
  });

  it("Reset is not offered on the signed-in administrator's own row", async () => {
    const user = userEvent.setup();
    vi.mocked(UserService.getAll).mockResolvedValue([
      { ...target, id: 1, username: "admin", fullName: "Admin One", mfaState: "Enrolled" },
      { ...target, id: 2, username: "janalyst", fullName: "Jane Analyst", mfaState: "Enrolled" }
    ]);
    vi.mocked(UserService.resetMfa).mockResolvedValue();

    renderPage();
    await screen.findByText("Jane Analyst");

    expect(screen.queryByRole("button", { name: /Reset second factor for admin/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Assign hardware token for admin/i })).toBeNull();

    const otherReset = screen.getByRole("button", { name: "Reset second factor for janalyst" });
    expect(screen.getByRole("button", { name: "Assign hardware token for janalyst" })).toBeTruthy();

    await user.click(otherReset);
    const dialog = await screen.findByRole("alertdialog");
    await user.type(within(dialog).getByLabelText(/Reason/), "Replaced phone");
    await user.click(within(dialog).getByRole("button", { name: "Reset second factor" }));
    await waitFor(() => expect(UserService.resetMfa).toHaveBeenCalledWith(2, "Replaced phone"));
  });

  it("user form: choosing \"Company login\" requires a company username; \"Emergency account\" is disabled with its reason for non-administrators", async () => {
    const user = userEvent.setup();
    vi.mocked(UserService.create).mockResolvedValue({});
    renderPage();
    await screen.findByText("Jane Analyst");

    await user.type(screen.getByLabelText(/^Full Name/), "New Person");
    await user.type(screen.getByLabelText(/^Username/), "newperson");
    await user.type(screen.getByLabelText(/^Reason/), "New starter");
    await user.click(screen.getAllByRole("combobox")[0]);
    await user.click(await screen.findByRole("option", { name: "Analyst" }));

    // Non-administrator: the checkbox is disabled and says why.
    const emergency = screen.getByRole("checkbox", { name: "Emergency account" }) as HTMLInputElement;
    expect(emergency.disabled).toBe(true);
    expect(screen.getByText("Only available when the role is System Administrator.")).toBeTruthy();

    // Company login needs no password but needs a company username.
    await user.click(screen.getByRole("combobox", { name: /Sign-in method/ }));
    await user.click(await screen.findByRole("option", { name: "Company login" }));
    expect(screen.queryByLabelText(/^Password/)).toBeNull();
    expect((screen.getByLabelText(/^Company username/) as HTMLInputElement).required).toBe(true);
    await user.click(screen.getByRole("button", { name: "Create User" }));
    expect(UserService.create).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/^Company username/), "new.person");
    await user.click(screen.getByRole("button", { name: "Create User" }));
    await waitFor(() => expect(UserService.create).toHaveBeenCalledWith(
      "New Person", "newperson", "", 4, "New starter", "", "",
      { signInMethod: "Directory", directoryUsername: "new.person", isEmergencyAccount: false }));
  });

  it("user form: Emergency account is enabled when the selected role is System Administrator", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Jane Analyst");
    await user.click(screen.getAllByRole("combobox")[0]);
    await user.click(await screen.findByRole("option", { name: "System Administrator" }));
    const emergency = screen.getByRole("checkbox", { name: "Emergency account" }) as HTMLInputElement;
    expect(emergency.disabled).toBe(false);
    await user.click(emergency);
    expect(emergency.checked).toBe(true);
  });

  it("Users table shows the sign-in method and link state as text", async () => {
    vi.mocked(UserService.getAll).mockResolvedValue([
      { ...target, id: 20, username: "u_local", fullName: "User Local", signInMethod: "Local" },
      { ...target, id: 21, username: "u_nl", fullName: "User NotLinked", signInMethod: "Directory", linkState: "NotLinked" },
      { ...target, id: 22, username: "u_ns", fullName: "User NeverSigned", signInMethod: "Directory", linkState: "LinkedNeverSignedIn" },
      { ...target, id: 23, username: "u_l", fullName: "User Linked", signInMethod: "Directory", linkState: "Linked", isEmergencyAccount: true },
      { ...target, id: 24, username: "u_ref", fullName: "User Refused", signInMethod: "Directory", linkState: "SignInRefused" }
    ]);
    renderPage();
    await screen.findByText("User Linked");
    const row = (name: string) => screen.getByText(name).closest("tr")!;
    expect(within(row("User Local")).getByText("Laboratory login")).toBeTruthy();
    expect(within(row("User NotLinked")).getByText("Not linked")).toBeTruthy();
    expect(within(row("User NeverSigned")).getByText("Linked, never signed in")).toBeTruthy();
    expect(within(row("User Linked")).getByText("Linked")).toBeTruthy();
    expect(within(row("User Linked")).getByText("Emergency account")).toBeTruthy();
    expect(within(row("User Refused")).getByText("Sign-in refused")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Re-link company account for u_local" })).toBeNull();
  });

  it("Re-link requires a reason", async () => {
    const user = userEvent.setup();
    vi.mocked(UserService.relinkDirectory).mockResolvedValue();
    vi.mocked(UserService.getAll).mockResolvedValue([
      { ...target, id: 21, username: "u_nl", fullName: "User Linked", signInMethod: "Directory", linkState: "Linked" }
    ]);
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Re-link company account for u_nl" }));
    const dialog = await screen.findByRole("dialog");

    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" }));
    const relink = within(dialog).getByRole("button", { name: "Re-link" }) as HTMLButtonElement;
    expect(relink.disabled).toBe(true);
    expect(UserService.relinkDirectory).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText(/^Reason/), "Company username changed");
    await user.click(relink);
    await waitFor(() => expect(UserService.relinkDirectory).toHaveBeenCalledWith(21, "Company username changed"));
  });

  it("shows lastLoginAt in UTC", async () => {
    vi.stubEnv("TZ", "America/New_York");
    vi.mocked(UserService.getAll).mockResolvedValue([
      { ...target, lastLoginAt: "2026-11-12T08:30:00Z" }
    ]);
    renderPage();
    expect(await screen.findByText("12 Nov 2026, 08:30 UTC")).toBeTruthy();
  });

  it.each([
    { action: "Edit Profile: janalyst", field: /Reason for Change/, title: "Edit Profile: janalyst" },
    { action: "Change Role: janalyst", field: /Reason for Change/, title: "Change Role: janalyst" },
    { action: "Disable Account: janalyst", field: /Reason for Disabling/, title: "Disable account: janalyst" },
    { action: "Unlock Account: janalyst", field: /Reason for Unlock/, title: "Unlock account: janalyst" },
    { action: "Reset Password via Email: janalyst", field: /Reason for Reset/, title: "Initiate email password reset: janalyst" },
    { action: "Admin-Assisted Password Recovery: janalyst", field: /Reason for Recovery/, title: "Administrator-assisted password recovery: janalyst" },
    { action: "Force Password Change at Next Login: janalyst", field: /^Reason/, title: "Force password change: janalyst" }
  ])("asks before discarding typed text in $title", async ({ action, field, title }) => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Jane Analyst");

    // Untouched closes at once.
    let dialog = await openAction(action);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: title })).toBeNull());
    expect(screen.queryByRole("alertdialog", { name: "Discard entries?" })).toBeNull();

    // Typed reason asks, Cancel keeps text, Discard closes.
    dialog = await openAction(action);
    await user.type(within(dialog).getByLabelText(field), "Draft reason");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    const ask = await screen.findByRole("alertdialog", { name: "Discard entries?" });
    await user.click(within(ask).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: "Discard entries?" })).toBeNull());
    expect((within(dialog).getByLabelText(field) as HTMLInputElement).value).toBe("Draft reason");

    await user.keyboard("{Escape}");
    const again = await screen.findByRole("alertdialog", { name: "Discard entries?" });
    await user.click(within(again).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: title })).toBeNull());
  });

  it("admin recovery one-time code asks on Escape/close while visible, and closes directly on Close & Done", async () => {
    const user = userEvent.setup();
    vi.mocked(UserService.adminPasswordRecovery).mockResolvedValue({
      recoveryCode: "REC-1234-ABCD",
      expiresAt: "2026-12-25T21:15:00Z"
    });
    renderPage();
    const dialog = await openAction("Admin-Assisted Password Recovery: janalyst");
    await user.type(within(dialog).getByLabelText(/Reason for Recovery/), "Lost phone");
    await user.click(within(dialog).getByRole("button", { name: "Generate Recovery Code" }));
    await within(dialog).findByText("REC-1234-ABCD");

    await user.keyboard("{Escape}");
    const ask = await screen.findByRole("alertdialog", { name: "Close this window?" });
    await user.click(within(ask).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(within(dialog).getByText("REC-1234-ABCD")).toBeTruthy();

    await user.click(within(dialog).getByRole("button", { name: "Close & Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("closes without asking after a successful save in Edit Profile", async () => {
    const user = userEvent.setup();
    renderPage();
    const dialog = await openAction("Edit Profile: janalyst");
    await user.type(within(dialog).getByLabelText(/Reason for Change/), "Updated info");
    await user.click(within(dialog).getByRole("button", { name: "Save Profile" }));

    await waitFor(() => expect(UserService.updateProfile).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit Profile: janalyst" })).toBeNull());
    expect(screen.queryByRole("alertdialog", { name: "Discard entries?" })).toBeNull();
  });

  it("renders inactive users with shared Inactive StatusBadge and You/Emergency as MetaBadge", async () => {
    const user = userEvent.setup();
    vi.mocked(UserService.getAll).mockImplementation(async (status) =>
      status === "inactive"
        ? [{ ...target, id: 3, fullName: "Old Timer", username: "oldtimer", isActive: false, isLocked: false }]
        : [{ ...target, id: 1, username: "admin", fullName: "Admin One", isEmergencyAccount: true }]
    );
    renderPage();
    await screen.findByText("Admin One");
    const table = screen.getByRole("table", { name: "System Users" });
    const youPill = within(table).getByText("You").closest("[data-status-tone]") as HTMLElement;
    expect(youPill.getAttribute("data-status-tone")).toBe("neutral-outline");
    const emergencyPill = within(table).getByText("Emergency account").closest("[data-status-tone]") as HTMLElement;
    expect(emergencyPill.getAttribute("data-status-tone")).toBe("neutral-outline");

    await user.click(screen.getByRole("tab", { name: "Inactive" }));
    const inactiveRow = (await screen.findByText("Old Timer")).closest("tr") as HTMLElement;
    const statusPill = within(inactiveRow).getByText("Inactive").closest("[data-status-tone]") as HTMLElement;
    expect(statusPill.getAttribute("data-status-tone")).toBe("pending");
    expect(statusPill.querySelector("svg")?.getAttribute("data-status-shape")).toBe("ended");
  });
});
