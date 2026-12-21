import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { pinCredentialField } from "../../../components/credentialField.testUtils";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import type { UserRecord } from "../services/UserService";
import { AssignHardwareTokenDialog } from "./AssignHardwareTokenDialog";

// The seed is a masked secret, not a password: type password, autocomplete off, a reveal toggle.

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const target: UserRecord = {
  id: 2, fullName: "Jane Analyst", username: "janalyst", email: "jane@example.com", roleId: 4,
  role: { id: 4, name: "Analyst", type: "Analyst" }, isActive: true, isLocked: false, lockedUntil: null,
  mustChangePassword: false, createdAt: "2026-01-01T00:00:00Z", lastLoginAt: null, passwordChangedAt: null, mfaState: "DueByDate",
};

it("pins the hardware token seed as a masked off field with a reveal toggle that keeps autocomplete off", async () => {
  const user = userEvent.setup();
  render(<PinnedLightTheme><AssignHardwareTokenDialog open user={target} onClose={vi.fn()} onAssigned={vi.fn()} /></PinnedLightTheme>);
  const seed = () => screen.getByLabelText(/^Seed/) as HTMLInputElement;
  await pinCredentialField(user, seed(), {
    type: "password", autocomplete: "off", label: "Seed", name: null, id: null, ariaLabel: null, required: true,
  });
  expect(screen.getByText("Cleared automatically once submitted.")).toBeInstanceOf(HTMLElement);
  await user.click(screen.getByRole("button", { name: "Show seed" }));
  expect(seed().getAttribute("type")).toBe("text");
  expect(seed().getAttribute("autocomplete")).toBe("off");
  await user.click(screen.getByRole("button", { name: "Hide seed" }));
  expect(seed().getAttribute("type")).toBe("password");
});
