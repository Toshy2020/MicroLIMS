import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from "axios";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../contexts/AuthContext";
import { authenticationService } from "../modules/authentication/services/authenticationService";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { ChangePasswordPage } from "./ChangePassword";
import { SetSigningPasswordPage } from "./SetSigningPassword";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("../modules/authentication/services/authenticationService", () => ({
  authenticationService: { changePassword: vi.fn(), setSigningPassword: vi.fn(), me: vi.fn() }
}));

beforeEach(() => {
  vi.mocked(authenticationService.changePassword).mockResolvedValue({});
  vi.mocked(authenticationService.setSigningPassword).mockResolvedValue({});
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.resetAllMocks();
});

const input = (name: RegExp) => screen.getByLabelText(name) as HTMLInputElement;

function describedText(field: HTMLInputElement) {
  return (field.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");
}

// A refusal in the shape the server's ValidationFilter sends.
function namedRefusal(field: string, message: string) {
  const config = { headers: new AxiosHeaders() } as InternalAxiosRequestConfig;
  return new AxiosError("Request failed", "ERR_BAD_REQUEST", config, undefined, {
    config,
    status: 400,
    statusText: "Bad Request",
    headers: new AxiosHeaders(),
    data: { success: false, message: "Validation failed.", errors: [message], fieldErrors: [{ field, message }] }
  });
}

const pages = [
  {
    page: "change password",
    Page: ChangePasswordPage,
    fields: [/^Current Password/, /^New Password/, /^Confirm New Password/],
    toggles: ["Show Current Password", "Show New Password", "Show Confirm New Password"],
    next: /^New Password/,
    confirm: /^Confirm New Password/,
    submit: "Change Password",
    policy: "New password does not meet the policy requirements below.",
    short: "Passwords do not match.",
    mismatch: "New password and confirmation do not match.",
    service: () => authenticationService.changePassword
  },
  {
    page: "signing password",
    Page: SetSigningPasswordPage,
    fields: [/^New Signing Password/, /^Confirm Signing Password/],
    toggles: ["Show New Signing Password", "Show Confirm Signing Password"],
    next: /^New Signing Password/,
    confirm: /^Confirm Signing Password/,
    submit: "Save Signing Password",
    policy: "Signing password does not meet the policy requirements below.",
    short: "Signing passwords do not match.",
    mismatch: "Signing password and confirmation do not match.",
    service: () => authenticationService.setSigningPassword
  }
];

describe.each(pages)("$page page", (p) => {
  function renderPage() {
    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter>
            <p.Page />
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );
  }

  async function fill(user: UserEvent, next: string, confirm: string) {
    if (p.fields.length === 3) await user.type(input(p.fields[0]), "OldPass1!");
    await user.type(input(p.next), next);
    await user.type(input(p.confirm), confirm);
    await user.click(screen.getByRole("button", { name: p.submit }));
  }

  it("shows and hides each password separately, keeping the text and cursor", async () => {
    const user = userEvent.setup();
    renderPage();
    for (const [index, name] of p.fields.entries()) {
      const field = input(name);
      const toggle = screen.getByRole("button", { name: p.toggles[index] });
      expect(field.type).toBe("password");
      expect(toggle.getAttribute("type")).toBe("button");
      expect(toggle.getAttribute("aria-pressed")).toBe("false");

      await user.type(field, "abcdef");
      field.setSelectionRange(2, 2);
      await user.click(toggle);

      expect(field.type).toBe("text");
      expect(toggle.getAttribute("aria-pressed")).toBe("true");
      expect(field.value).toBe("abcdef");
      expect(field.selectionStart).toBe(2);
      expect(document.activeElement).toBe(field);
      expect(field.getAttribute("spellcheck")).toBe("false");

      await user.click(toggle);
      expect(field.type).toBe("password");
    }
    expect(p.service()).not.toHaveBeenCalled();
  });

  it("puts a policy failure at the new password field and focuses it, with no summary", async () => {
    const user = userEvent.setup();
    renderPage();
    await fill(user, "abc", "abc");

    const field = input(p.next);
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(describedText(field)).toContain(p.policy);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(p.service()).not.toHaveBeenCalled();
  });

  it("puts a mismatch at the confirmation field and focuses it", async () => {
    const user = userEvent.setup();
    renderPage();
    await fill(user, "ValidPass1!", "ValidPass2!");

    const field = input(p.confirm);
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(describedText(field)).toContain(p.short);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(p.service()).not.toHaveBeenCalled();
  });

  it("summarises two wrong fields, links each, and keeps what was typed", async () => {
    const user = userEvent.setup();
    renderPage();
    await fill(user, "abc", "abd");

    const summary = await screen.findByRole("alert");
    await waitFor(() => expect(document.activeElement).toBe(summary));
    await user.click(within(summary).getByRole("button", { name: p.mismatch }));
    expect(document.activeElement).toBe(input(p.confirm));
    await user.click(within(summary).getByRole("button", { name: p.policy }));
    expect(document.activeElement).toBe(input(p.next));
    expect(input(p.next).value).toBe("abc");
    expect(input(p.confirm).value).toBe("abd");
    expect(p.service()).not.toHaveBeenCalled();
  });

  it("keeps a refusal that names no field visible above the form, sending one request", async () => {
    const user = userEvent.setup();
    vi.mocked(p.service()).mockRejectedValue({ response: { status: 400, data: { message: "Current password is incorrect." } } });
    renderPage();
    await fill(user, "ValidPass1!", "ValidPass1!");

    expect((await screen.findByRole("alert")).textContent).toContain("Current password is incorrect.");
    for (const name of p.fields) {
      expect(input(name).value).not.toBe("");
      expect(input(name).getAttribute("aria-invalid")).toBe("false");
    }
    expect(p.service()).toHaveBeenCalledTimes(1);
  });

  it("puts a refusal at the field the server names, until that field is edited", async () => {
    const user = userEvent.setup();
    const message = "The new password is too long.";
    vi.mocked(p.service()).mockRejectedValue(namedRefusal("newPassword", message));
    renderPage();
    await fill(user, "ValidPass1!", "ValidPass1!");

    const field = input(p.next);
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(describedText(field)).toContain(message);
    expect(field.value).toBe("ValidPass1!");

    await user.type(field, "x");
    expect(describedText(field)).not.toContain(message);
  });
});
