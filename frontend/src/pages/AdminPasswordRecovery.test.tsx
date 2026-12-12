import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { AdminPasswordRecovery } from "./AdminPasswordRecovery";

afterEach(() => cleanup());

describe("AdminPasswordRecovery", () => {
  // CLAUDE.md section 8 (WCAG 3.3.8): fields that set a password tell password
  // managers to offer a new one rather than fill a saved one.
  it("marks the new and confirmation password fields as new passwords", () => {
    render(
      <PinnedLightTheme><MemoryRouter>
        <AdminPasswordRecovery />
      </MemoryRouter></PinnedLightTheme>
    );
    expect(screen.getByLabelText(/^New Password/).getAttribute("autocomplete")).toBe("new-password");
    expect(screen.getByLabelText(/^Confirm New Password/).getAttribute("autocomplete")).toBe("new-password");
  });
});
