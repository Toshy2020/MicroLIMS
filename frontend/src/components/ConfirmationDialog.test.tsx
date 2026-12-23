import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { ConfirmationDialog } from "./ConfirmationDialog";

const originalMatchMedia = window.matchMedia;

function setPhoneViewport(isPhone: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string): MediaQueryList => ({
      matches: isPhone && query.includes("max-width"),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false
    })
  });
}

function renderLight(ui: React.ReactElement) {
  return render(
    <PinnedLightTheme>
      <MemoryRouter>{ui}</MemoryRouter>
    </PinnedLightTheme>
  );
}

afterEach(() => {
  cleanup();
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: originalMatchMedia
  });
});

describe("ConfirmationDialog on AppDialog", () => {
  it("stays a card on a phone width, has no close button, and uses alertdialog when destructive", async () => {
    setPhoneViewport(true);
    renderLight(
      <ConfirmationDialog
        open
        destructive
        title="Delete record"
        message="This cannot be undone."
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    const dialog = screen.getByRole("alertdialog", { name: "Delete record" });
    expect(dialog.className).not.toContain("MuiDialog-paperFullScreen");
    expect(within(dialog).queryByRole("button", { name: "Close dialog" })).toBeNull();
    expect(within(dialog).getByRole("heading", { level: 2, name: "Delete record" })).toBeTruthy();

    const describedBy = dialog.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)?.textContent).toBe("This cannot be undone.");

    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" })));
  });

  it("blocks dismissal and sets aria-busy while loading", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    renderLight(
      <ConfirmationDialog
        open
        loading
        title="Deleting"
        message="Please wait."
        onConfirm={vi.fn()}
        onCancel={onCancel}
      />
    );

    const dialog = screen.getByRole("dialog", { name: "Deleting" });
    expect(dialog.getAttribute("aria-busy")).toBeNull();
    expect(dialog.querySelector(".MuiDialogContent-root")?.getAttribute("aria-busy")).toBe("true");
    expect((within(dialog).getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);

    await user.keyboard("{Escape}");
    const backdrop = document.querySelector(".MuiBackdrop-root") as HTMLElement;
    await user.click(backdrop);
    expect(onCancel).not.toHaveBeenCalled();
  });
});
