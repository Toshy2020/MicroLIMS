import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider, type SignInMethod } from "../contexts/AuthContext";
import { ChangePasswordPage } from "./ChangePassword";

vi.mock("../modules/authentication/services/authenticationService", () => ({
  authenticationService: { changePassword: vi.fn(), me: vi.fn() }
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function renderPage(signInMethod: SignInMethod = "Local") {
  localStorage.setItem("microlims_sign_in_method", signInMethod);
  render(
    <PinnedLightTheme><AuthProvider>
      <MemoryRouter>
        <ChangePasswordPage />
      </MemoryRouter>
    </AuthProvider></PinnedLightTheme>
  );
  return signInMethod === "Directory"
    ? screen.getByLabelText(/^New Signing Password/)
    : screen.getByLabelText(/^New Password/);
}

describe("ChangePasswordPage policy checklist", () => {
  it("starts neutral rather than showing unchecked radio-like circles", () => {
    renderPage();
    expect(screen.getAllByTitle("Not met yet")).toHaveLength(5);
    expect(screen.queryByTitle("Not met")).toBeNull();
  });

  it("ticks rules as they are met while typing, without flagging the rest", async () => {
    const user = userEvent.setup();
    const input = renderPage();
    await user.type(input, "abcdefgh");
    expect(screen.getAllByTitle("Met")).toHaveLength(2);
    expect(screen.getAllByTitle("Not met yet")).toHaveLength(3);
  });

  it("marks unmet rules as failed once the field is left", async () => {
    const user = userEvent.setup();
    const input = renderPage();
    await user.type(input, "abcdefgh");
    await user.tab();
    expect(screen.getAllByTitle("Not met")).toHaveLength(3);
  });

  it("uses signing password wording for a directory user", () => {
    renderPage("Directory");
    expect(screen.getByRole("heading", { name: "Change Signing Password" })).toBeTruthy();
    expect(screen.getByLabelText(/^Current Signing Password/).getAttribute("autocomplete")).toBe("current-password");
    expect(screen.getByLabelText(/^New Signing Password/).getAttribute("autocomplete")).toBe("new-password");
    expect(screen.getByLabelText(/^Confirm New Signing Password/).getAttribute("autocomplete")).toBe("new-password");
    expect(screen.getByRole("button", { name: "Change Signing Password" })).toBeTruthy();
  });
});
