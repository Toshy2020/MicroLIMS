import { useState } from "react";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { AxiosError } from "axios";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../contexts/AuthContext";
import { signInForTest } from "../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { SignatureDialog, type SignatureDetails } from "./SignatureDialog";

const SENTENCE = "I approve the disposal of the listed samples.";
const LONG_REASON = "Retention period ended and the stability study that held these samples has been closed.";

const details: SignatureDetails = {
  facts: [
    { label: "Request", value: "DR-2026-0001" },
    { label: "Samples", value: "2" }
  ],
  reason: { label: "Approval reason", value: LONG_REASON },
  warningTitle: "No retention end date",
  warning: "RS-2026-00011 has no retention end date.",
  note: "Assigned to another approver."
};

type Props = Partial<React.ComponentProps<typeof SignatureDialog>>;

function mount(props: Props = {}) {
  signInForTest(12);
  localStorage.setItem("microlims_username", "sam.section");
  localStorage.setItem("microlims_full_name", "Sam Section");
  localStorage.setItem("microlims_role", "SectionHead");
  const onConfirm = vi.fn(props.onConfirm ?? (async () => {}));
  const onCancel = vi.fn();

  function Host() {
    const [open, setOpen] = useState(true);
    return (
      <>
        <button type="button" onClick={() => setOpen((value) => !value)}>Toggle window</button>
        <SignatureDialog
          open={open}
          details={details}
          stepName="Approve disposal"
          confirmLabel="Sign and approve (2)"
          meaningStatement={SENTENCE}
          {...props}
          onCancel={onCancel}
          onConfirm={onConfirm}
        />
      </>
    );
  }

  render(<PinnedLightTheme><MemoryRouter><AuthProvider><Host /></AuthProvider></MemoryRouter></PinnedLightTheme>);
  return { user: userEvent.setup(), onConfirm, onCancel };
}

const password = () => screen.getByLabelText(/^Password/) as HTMLInputElement;
const sign = () => screen.getByRole("button", { name: "Sign and approve (2)" }) as HTMLButtonElement;

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

describe("SignatureDialog with record details", () => {
  it("names the step and shows the signer, the facts, the reason, the warning and the meaning", () => {
    mount();
    const dialog = screen.getByRole("dialog", { name: /^Electronic signature\s*Approve disposal$/ });
    const view = within(dialog);

    expect(view.getByText("Sam Section")).toBeTruthy();
    expect(view.getByText("sam.section")).toBeTruthy();
    expect(view.getByText("Section Head")).toBeTruthy();
    expect(view.getByText("SS").closest('[aria-hidden="true"]')).toBeTruthy();

    const cards = Array.from(dialog.querySelectorAll("dl > div"), (card) =>
      [card.querySelector("dt")?.textContent, card.querySelector("dd")?.textContent, card.getAttribute("data-wide")]);
    expect(cards).toEqual([
      ["Request", "DR-2026-0001", "false"],
      ["Samples", "2", "false"],
      ["Approval reason", LONG_REASON, "true"]
    ]);

    expect(view.getByRole("alert").textContent).toBe("No retention end dateRS-2026-00011 has no retention end date.");
    expect(view.getByRole("note").textContent).toBe("Assigned to another approver.");
    expect(view.getByText("Signature meaning").parentElement?.textContent).toBe(`Signature meaning${SENTENCE}`);

    const description = (dialog.getAttribute("aria-describedby") ?? "")
      .split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
    expect(description).toContain("DR-2026-0001");
    expect(description).toContain("RS-2026-00011 has no retention end date.");
    expect(description).toContain("Assigned to another approver.");
    expect(dialog.textContent).not.toContain("21 CFR");
  });

  it("shows and hides the password without signing, and hides it again when reopened", async () => {
    const { user, onConfirm } = mount();
    await user.type(password(), "Secret#1");
    expect(password().type).toBe("password");
    expect(password().getAttribute("autocomplete")).toBe("current-password");

    // Enter on the Show button shows the password; it does not sign.
    const show = screen.getByRole("button", { name: "Show password" });
    expect(show.getAttribute("type")).toBe("button");
    show.focus();
    await user.keyboard("{Enter}");
    expect(password().type).toBe("text");
    expect(onConfirm).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Hide password" }));
    expect(password().type).toBe("password");

    await user.click(screen.getByRole("button", { name: "Show password" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Toggle window", hidden: true }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("button", { name: "Toggle window" }));
    expect(password().type).toBe("password");
    expect(password().value).toBe("");
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("stays open after a refusal, with the message, and clears and hides the password", async () => {
    const { user, onCancel } = mount({
      onConfirm: async () => { throw { response: { data: { message: "Password verification failed." } } }; }
    });
    await user.type(password(), "wrong");
    await user.click(screen.getByRole("button", { name: "Show password" }));
    await user.click(sign());

    expect(await screen.findByText("Password verification failed.")).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(password().value).toBe("");
    expect(password().type).toBe("password");
    expect(sign().disabled).toBe(true);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("cannot sign without a meaning, and offers Retry", async () => {
    const onRetry = vi.fn();
    const { user, onConfirm } = mount({ meaningStatement: "", meaningStatus: { loading: false, onRetry } });
    await user.type(password(), "Secret#1{Enter}");
    expect(sign().disabled).toBe(true);
    expect(onConfirm).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("does not take blanks as a password", async () => {
    const { user } = mount();
    await user.type(password(), "   ");
    expect(sign().disabled).toBe(true);
  });

  it("submits once on a double click and a following Enter", async () => {
    let finish: () => void = () => {};
    const { user, onConfirm } = mount({ onConfirm: () => new Promise<void>((resolve) => { finish = resolve; }) });
    await user.type(password(), "Secret#1");
    await user.dblClick(sign());
    await user.type(password(), "{Enter}");
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith("Secret#1");
    expect(screen.getByRole("button", { name: "Signing..." })).toHaveProperty("disabled", true);
    finish();
    await waitFor(() => expect(password().value).toBe(""));
  });

  it("renders facts with equal labels without duplicate-key warnings", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mount({
        details: {
          facts: [
            { label: "Parameter", value: "First value" },
            { label: "Parameter", value: "Second value" }
          ]
        }
      });
      const cards = Array.from(screen.getByRole("dialog").querySelectorAll("dl > div"), (card) =>
        [card.querySelector("dt")?.textContent, card.querySelector("dd")?.textContent]);
      expect(cards).toEqual([
        ["Parameter", "First value"],
        ["Parameter", "Second value"]
      ]);
      expect(errorSpy.mock.calls.flat().join(" ")).not.toContain("same key");
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("offers Reload after a conflict, keeps what was typed and clears and hides the password", async () => {
    const onReload = vi.fn();
    const conflict = new AxiosError("conflict", undefined, undefined, undefined,
      { status: 409, data: { message: "The record changed." } } as never);
    const { user, onConfirm } = mount({
      onReload, showComment: true, comment: "Typed comment", onConfirm: async () => { throw conflict; }
    });
    await user.type(password(), "wrong-version");
    await user.click(screen.getByRole("button", { name: /^Show password/ }));
    await user.click(sign());

    expect(await screen.findByText("The record changed.")).toBeTruthy();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(password().value).toBe("");
    expect(password().type).toBe("password");
    await user.type(password(), "typed-again");
    await user.click(screen.getByRole("button", { name: /reload/i }));
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(password().value).toBe("");
    expect(screen.getByDisplayValue("Typed comment")).toBeTruthy();
  });

  it("cannot sign while blocked, and shows why together with the extra warning", async () => {
    const { user, onConfirm } = mount({ blockedReason: "You made this request.", warning: "A replacement is waiting." });
    await user.type(password(), "secret");
    expect(screen.getByText("You made this request.")).toBeTruthy();
    expect(screen.getByText("A replacement is waiting.")).toBeTruthy();
    expect(sign().disabled).toBe(true);
    await user.type(password(), "{Enter}");
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("asks before a typed comment is discarded", async () => {
    const { user, onCancel } = mount({ askBeforeDiscard: true, showComment: true, comment: "Typed comment" });
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).not.toHaveBeenCalled();
    const question = () => within(screen.getByRole("alertdialog"));
    await user.click(question().getByRole("button", { name: "Cancel" }));
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue("Typed comment")).toBeTruthy();

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(question().getByRole("button", { name: "Discard" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("has no axe violations", async () => {
    mount();
    const result = await axe.run(document.body, {
      // jsdom computes no colours or layout; "region" is about whole pages, not a dialog test.
      rules: { "color-contrast": { enabled: false }, region: { enabled: false } }
    });
    expect(result.violations.map((violation) => `${violation.id}: ${violation.nodes[0]?.html}`)).toEqual([]);
  });
});
