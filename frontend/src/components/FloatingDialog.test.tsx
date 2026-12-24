import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { FloatingDialog } from "./FloatingDialog";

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

describe("FloatingDialog sizing and heading", () => {
  it("renders full-screen on a phone width and as a card on desktop", () => {
    setPhoneViewport(true);
    const { rerender } = renderLight(
      <FloatingDialog open title="Sample details" onClose={() => {}}>
        <p>Body</p>
      </FloatingDialog>
    );
    expect(screen.getByRole("dialog", { name: "Sample details" }).className).toContain("MuiDialog-paperFullScreen");

    setPhoneViewport(false);
    rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <FloatingDialog open title="Sample details desktop" onClose={() => {}}>
            <p>Body</p>
          </FloatingDialog>
        </MemoryRouter>
      </PinnedLightTheme>
    );
    expect(screen.getByRole("dialog", { name: "Sample details desktop" }).className).not.toContain(
      "MuiDialog-paperFullScreen"
    );
  });

  it("names the dialog with a single h2 heading without including the close button", () => {
    renderLight(
      <FloatingDialog open title="Register item" onClose={() => {}}>
        <p>Body</p>
      </FloatingDialog>
    );
    const dialog = screen.getByRole("dialog", { name: "Register item" });
    const heading = within(dialog).getByRole("heading", { level: 2, name: "Register item" });
    expect(dialog.getAttribute("aria-labelledby")).toBe(heading.id);
    expect(within(dialog).getAllByRole("heading")).toHaveLength(1);
    expect(heading.querySelector("h1, h2, h3, h4, h5, h6")).toBeNull();
    expect(heading.contains(within(dialog).getByRole("button", { name: "Close dialog" }))).toBe(false);
  });
});
