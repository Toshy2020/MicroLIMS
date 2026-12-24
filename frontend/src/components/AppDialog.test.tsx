import { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Button, TextField, Typography } from "@mui/material";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { renderInArabic, resetLanguage } from "../i18n/testUtils";
import { renderWithTheme } from "./bench/benchTestUtils";
import { AppDialog } from "./AppDialog";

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

afterEach(async () => {
  cleanup();
  localStorage.clear();
  await resetLanguage();
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: originalMatchMedia
  });
});

describe("AppDialog naming, heading and chrome", () => {
  it("names the dialog by its h2 title only, not the icon or close button", () => {
    renderLight(
      <AppDialog
        open
        title={<Typography component="span">Sample approval</Typography>}
        titleIcon={<InfoOutlinedIcon data-testid="title-icon" />}
        onClose={() => {}}
      >
        <p>Body content</p>
      </AppDialog>
    );

    const dialog = screen.getByRole("dialog", { name: "Sample approval" });
    const heading = within(dialog).getByRole("heading", { level: 2, name: "Sample approval" });
    expect(dialog.getAttribute("aria-labelledby")).toBe(heading.id);
    expect(document.querySelectorAll(`[id="${heading.id}"]`)).toHaveLength(1);
    expect(within(dialog).getAllByRole("heading")).toHaveLength(1);

    const closeButton = within(dialog).getByRole("button", { name: "Close dialog" });
    expect(heading.contains(closeButton)).toBe(false);
    expect(heading.contains(screen.getByTestId("title-icon"))).toBe(false);
  });

  it("shows a tooltip and at least a 24px target on the close button in office mode, and hides it when showClose is false", async () => {
    const user = userEvent.setup();
    const { rerender } = renderLight(
      <AppDialog open title="With close" onClose={() => {}}>
        <p>Content</p>
      </AppDialog>
    );

    const closeButton = screen.getByRole("button", { name: "Close dialog" });
    const style = getComputedStyle(closeButton);
    expect(Number.parseFloat(style.minWidth)).toBeGreaterThanOrEqual(24);
    expect(Number.parseFloat(style.minHeight)).toBeGreaterThanOrEqual(24);

    await user.hover(closeButton);
    expect(await screen.findByRole("tooltip", { name: "Close" })).toBeTruthy();

    rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <AppDialog open title="Without close" onClose={() => {}} showClose={false}>
            <p>Content</p>
          </AppDialog>
        </MemoryRouter>
      </PinnedLightTheme>
    );
    expect(screen.queryByRole("button", { name: "Close dialog" })).toBeNull();
  });

  it("inherits the title bar colour on the heading and close button", () => {
    renderLight(
      <AppDialog
        open
        title="Branded"
        onClose={() => {}}
        titleSx={{ bgcolor: "primary.main", color: "primary.contrastText" }}
      >
        <p>Content</p>
      </AppDialog>
    );

    const heading = screen.getByRole("heading", { level: 2, name: "Branded" });
    const titleBar = heading.parentElement as HTMLElement;
    const closeButton = screen.getByRole("button", { name: "Close dialog" });
    expect(getComputedStyle(heading).color).toBe(getComputedStyle(titleBar).color);
    expect(getComputedStyle(closeButton).color).toBe(getComputedStyle(titleBar).color);
  });

  it("keeps title actions out of the heading and the dialog name, before the close button", () => {
    renderLight(
      <AppDialog open title="Session" titleActions={<Button>Reset session</Button>} onClose={() => {}}>
        <p>Content</p>
      </AppDialog>
    );
    const dialog = screen.getByRole("dialog", { name: "Session" });
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Session");
    expect(within(dialog).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent))
      .toEqual(["Reset session", "Close dialog"]);
    expect(dialog.querySelector("span[aria-label]")).toBeNull();
  });

  it("supports alertdialog role with describedBy", () => {
    renderLight(
      <AppDialog open role="alertdialog" describedBy="delete-msg" title="Delete record" onClose={() => {}}>
        <p id="delete-msg">This action cannot be undone.</p>
      </AppDialog>
    );

    const dialog = screen.getByRole("alertdialog", { name: "Delete record" });
    expect(dialog.getAttribute("aria-describedby")).toBe("delete-msg");
  });
});

describe("AppDialog dismissal and busy state", () => {
  it("closes via the close button, Escape and backdrop click", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderLight(
      <AppDialog open title="Dismissable" onClose={onClose}>
        <p>Body</p>
      </AppDialog>
    );

    await user.click(screen.getByRole("button", { name: "Close dialog" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(2);

    const backdrop = document.querySelector(".MuiBackdrop-root") as HTMLElement;
    await user.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("closes only the inner dialog when Escape is pressed in a nested one", async () => {
    const user = userEvent.setup();
    const closeOuter = vi.fn();
    const closeInner = vi.fn();
    renderLight(
      <AppDialog open title="Outer" onClose={closeOuter}>
        <AppDialog open title="Inner" onClose={closeInner}>
          <TextField label="Reason" autoFocus />
        </AppDialog>
      </AppDialog>
    );
    await user.click(screen.getByLabelText("Reason"));
    await user.keyboard("{Escape}");
    expect(closeInner).toHaveBeenCalledTimes(1);
    expect(closeOuter).not.toHaveBeenCalled();
  });

  it("blocks backdrop click when closeOnBackdrop is false while Escape and button still close", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderLight(
      <AppDialog open title="No backdrop close" onClose={onClose} closeOnBackdrop={false}>
        <p>Body</p>
      </AppDialog>
    );

    const backdrop = document.querySelector(".MuiBackdrop-root") as HTMLElement;
    await user.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();

    // The click on the backdrop takes focus out; the focus trap puts it back a moment later.
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Close dialog" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("blocks all dismissal, disables close, keeps content visible and sets aria-busy while busy", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderLight(
      <AppDialog open busy title="Saving" onClose={onClose}>
        <p>Still visible while busy</p>
      </AppDialog>
    );

    const dialog = screen.getByRole("dialog", { name: "Saving" });
    expect(dialog.getAttribute("aria-busy")).toBeNull();
    expect(dialog.querySelector(".MuiDialogContent-root")?.getAttribute("aria-busy")).toBe("true");
    expect(within(dialog).getByText("Still visible while busy")).toBeTruthy();

    const closeButton = within(dialog).getByRole("button", { name: "Close dialog" }) as HTMLButtonElement;
    expect(closeButton.disabled).toBe(true);

    await user.keyboard("{Escape}");
    const backdrop = document.querySelector(".MuiBackdrop-root") as HTMLElement;
    await user.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("stops clicks inside and Escape/backdrop events from bubbling to parent handlers", async () => {
    const user = userEvent.setup();
    const parentClick = vi.fn();
    const parentKeyDown = vi.fn();
    const onClose = vi.fn();
    renderLight(
      <div onClick={parentClick} onKeyDown={parentKeyDown}>
        <AppDialog open title="Isolated" onClose={onClose}>
          <button type="button">Inside action</button>
        </AppDialog>
      </div>
    );

    await user.click(screen.getByRole("button", { name: "Inside action" }));
    expect(parentClick).not.toHaveBeenCalled();

    await user.keyboard("{Escape}");
    expect(parentKeyDown).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);

    const backdrop = document.querySelector(".MuiBackdrop-root") as HTMLElement;
    await user.click(backdrop);
    expect(parentClick).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe("AppDialog focus and lifecycle callbacks", () => {
  it("focuses initialFocusRef after opening finishes and calls onEntered/onExited", async () => {
    const user = userEvent.setup();
    const onEntered = vi.fn();
    const onExited = vi.fn();

    function Host() {
      const [open, setOpen] = useState(false);
      const cancelRef = useRef<HTMLButtonElement | null>(null);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open dialog
          </button>
          <AppDialog
            open={open}
            title="Confirm"
            onClose={() => setOpen(false)}
            initialFocusRef={cancelRef}
            onEntered={onEntered}
            onExited={onExited}
            actions={
              <>
                <Button ref={cancelRef} onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button variant="contained">Confirm</Button>
              </>
            }
          >
            <p>Proceed?</p>
          </AppDialog>
        </>
      );
    }

    renderLight(<Host />);
    const opener = screen.getByRole("button", { name: "Open dialog" });
    await user.click(opener);

    await waitFor(() => expect(onEntered).toHaveBeenCalledTimes(1));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(onExited).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it("does not steal focus when a control inside the body already has focus", async () => {
    const onEntered = vi.fn();

    function Host() {
      const cancelRef = useRef<HTMLButtonElement | null>(null);
      return (
        <AppDialog
          open
          title="Form"
          onClose={() => {}}
          initialFocusRef={cancelRef}
          onEntered={onEntered}
          actions={<Button ref={cancelRef}>Cancel</Button>}
        >
          <TextField label="Reason" autoFocus />
        </AppDialog>
      );
    }

    renderLight(<Host />);
    const reason = screen.getByLabelText("Reason");
    await waitFor(() => expect(onEntered).toHaveBeenCalledTimes(1));
    expect(document.activeElement).toBe(reason);
  });

  it("focuses initialFocusRef even when focus drifted to the dialog container before onEntered", async () => {
    const onEntered = vi.fn();

    function Host() {
      const cancelRef = useRef<HTMLButtonElement | null>(null);
      return (
        <AppDialog
          open
          title="Drifted"
          onClose={() => {}}
          initialFocusRef={cancelRef}
          onEntered={onEntered}
          actions={<Button ref={cancelRef}>Cancel</Button>}
        >
          <p>Static text</p>
        </AppDialog>
      );
    }

    renderLight(<Host />);
    const dialog = screen.getByRole("dialog", { name: "Drifted" });
    dialog.focus();
    expect(document.activeElement).toBe(dialog);

    await waitFor(() => expect(onEntered).toHaveBeenCalledTimes(1));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
  });
});

describe("AppDialog layout, phone, bench and RTL", () => {
  it("fills the whole phone screen even when the caller limits the card", () => {
    setPhoneViewport(true);
    renderLight(
      <AppDialog open title="Phone" onClose={() => {}} paperSx={{ borderRadius: 3, maxHeight: "92vh" }}>
        <p>Body</p>
      </AppDialog>
    );
    const style = getComputedStyle(screen.getByRole("dialog"));
    expect(style.maxHeight).toBe("none");
    // The margin comes from a theme media rule that jsdom does not apply; it is checked in a real browser.
    expect(style.borderRadius).toBe("0px");
  });

  it("renders full-screen on a phone width unless mobileFullScreen is false", () => {
    setPhoneViewport(true);
    const { rerender } = renderLight(
      <AppDialog open title="Phone" onClose={() => {}}>
        <p>Body</p>
      </AppDialog>
    );
    expect(screen.getByRole("dialog").className).toContain("MuiDialog-paperFullScreen");

    rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <AppDialog open title="Phone compact" onClose={() => {}} mobileFullScreen={false}>
            <p>Body</p>
          </AppDialog>
        </MemoryRouter>
      </PinnedLightTheme>
    );
    expect(screen.getByRole("dialog").className).not.toContain("MuiDialog-paperFullScreen");
  });

  it("renders full-screen in bench mode only when benchFullScreen is set, with a 48px close target", () => {
    setPhoneViewport(false);
    renderWithTheme(
      <AppDialog open title="Bench" onClose={() => {}} benchFullScreen>
        <p>Body</p>
      </AppDialog>,
      { bench: true }
    );
    expect(screen.getByRole("dialog").className).toContain("MuiDialog-paperFullScreen");
    const closeStyle = getComputedStyle(screen.getByRole("button", { name: "Close dialog" }));
    expect(Number.parseFloat(closeStyle.minWidth)).toBeGreaterThanOrEqual(48);
    expect(Number.parseFloat(closeStyle.minHeight)).toBeGreaterThanOrEqual(48);
    cleanup();

    renderWithTheme(
      <AppDialog open title="Bench normal" onClose={() => {}}>
        <p>Body</p>
      </AppDialog>,
      { bench: true }
    );
    expect(screen.getByRole("dialog").className).not.toContain("MuiDialog-paperFullScreen");
    cleanup();

    renderWithTheme(
      <AppDialog open title="Office" onClose={() => {}} benchFullScreen>
        <p>Body</p>
      </AppDialog>,
      { bench: false }
    );
    expect(screen.getByRole("dialog").className).not.toContain("MuiDialog-paperFullScreen");
  });

  it("places subHeader outside DialogContent by default and inside it when subHeaderScrolls is true", () => {
    const { rerender } = renderLight(
      <AppDialog open title="Steps" onClose={() => {}} subHeader={<div data-testid="steps">Step 1</div>}>
        <p data-testid="body">Body</p>
      </AppDialog>
    );
    const contentFixed = screen.getByTestId("body").closest(".MuiDialogContent-root") as HTMLElement;
    expect(contentFixed.contains(screen.getByTestId("steps"))).toBe(false);

    rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <AppDialog
            open
            title="Steps"
            onClose={() => {}}
            subHeader={<div data-testid="steps">Step 1</div>}
            subHeaderScrolls
          >
            <p data-testid="body">Body</p>
          </AppDialog>
        </MemoryRouter>
      </PinnedLightTheme>
    );
    const contentScrolling = screen.getByTestId("body").closest(".MuiDialogContent-root") as HTMLElement;
    expect(contentScrolling.contains(screen.getByTestId("steps"))).toBe(true);
  });

  it("renders translated close controls and logical inline margins in Arabic RTL", async () => {
    await renderInArabic(
      <AppDialog open title="اعتماد العينة" onClose={() => {}}>
        <p>المحتوى</p>
      </AppDialog>
    );

    expect(document.documentElement.dir).toBe("rtl");
    const dialog = screen.getByRole("dialog", { name: "اعتماد العينة" });
    const closeButton = within(dialog).getByRole("button", { name: "إغلاق النافذة" });
    expect(closeButton).toBeTruthy();

    const closeWrapper = closeButton.parentElement as HTMLElement;
    expect(getComputedStyle(closeWrapper).marginInlineStart).toBe("auto");
  });
});
