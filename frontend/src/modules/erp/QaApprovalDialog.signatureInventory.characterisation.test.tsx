import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { QaApprovalDialog } from "./QaApprovalDialog";
import { renderInArabic, resetLanguage } from "../../i18n/testUtils";

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
});

it("ERP release signs for the logged-in user and clears password before callback settles", async () => {
  const user = userEvent.setup();
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const confirm = vi.fn(() => pending);
  const cancel = vi.fn();
  signInForTest(73);
  localStorage.setItem("microlims_username", "qa-reviewer");
  localStorage.setItem("microlims_full_name", "QA Reviewer");
  const view = (meaning: string) => (
    <PinnedLightTheme><MemoryRouter><AuthProvider>
      <QaApprovalDialog title="Release held message" meaning={meaning} ownSignature
        onConfirm={confirm} onCancel={cancel} />
    </AuthProvider></MemoryRouter></PinnedLightTheme>
  );
  const { rerender } = render(view(" "));
  const fields = () => within(screen.getByRole("dialog", { name: /^Electronic signature\s*Release held message$/ }));
  const password = () => fields().getByLabelText(/^Password/);
  const reason = () => fields().getByRole("textbox", { name: "Reason" });
  const sign = () => fields().getByRole("button", { name: "Sign and release" });
  expect(fields().queryByRole("textbox", { name: "QA username" })).toBeNull();
  expect(password().getAttribute("autocomplete")).toBe("current-password");
  expect(reason()).toHaveProperty("required", true);
  expect(reason()).toHaveProperty("maxLength", 1000);
  await user.click(password());
  await user.paste(" candidate ");
  await user.type(reason(), " ");
  expect(sign()).toHaveProperty("disabled", true);
  await user.paste("r".repeat(998));
  expect(reason()).toHaveProperty("value", ` ${"r".repeat(998)}`);
  await user.paste("xy");
  expect(reason()).toHaveProperty("value", ` ${"r".repeat(998)}x`);
  expect(fields().getByRole("alert").textContent).toBe("The recorded signature statement is unavailable. Close and reload before signing.");
  expect(sign()).toHaveProperty("disabled", true);
  await user.keyboard("{Enter}");
  expect(confirm).not.toHaveBeenCalled();
  rerender(view("I release this ERP message."));
  expect(fields().getByText("Signature meaning").nextElementSibling?.textContent).toBe("I release this ERP message.");
  await user.clear(reason());
  await user.type(reason(), " ");
  expect(sign()).toHaveProperty("disabled", true);
  await user.type(reason(), "r ");
  await user.click(sign());
  expect(confirm.mock.calls).toEqual([[{ qaUsername: "qa-reviewer", qaPassword: " candidate ", reason: "r" }]]);
  expect(password()).toHaveProperty("value", "");
  expect(fields().getByRole("button", { name: "Signing..." })).toHaveProperty("disabled", true);
  expect(cancel).not.toHaveBeenCalled();
  await act(() => finish());
});

it("always signs for the logged-in user and never shows the other-signer notice", () => {
  signInForTest(73);
  localStorage.setItem("microlims_username", "qa-reviewer");
  render(<PinnedLightTheme><MemoryRouter><AuthProvider>
    <QaApprovalDialog title="Release held message" meaning="Recorded" ownSignature onConfirm={vi.fn()} onCancel={vi.fn()} />
  </AuthProvider></MemoryRouter></PinnedLightTheme>);
  expect(within(screen.getByRole("dialog")).queryByText(/A different, authorised QA person must sign here personally/)).toBeNull();
});

it("keeps the recorded statement English and left-to-right in Arabic and says which text is recorded", async () => {
  try {
    await renderInArabic(<MemoryRouter><AuthProvider>
      <QaApprovalDialog title="QA" meaning="I release this ERP message." ownSignature onConfirm={vi.fn()} onCancel={vi.fn()} />
    </AuthProvider></MemoryRouter>, ["common", "admin"]);
    const statement = await screen.findByText("I release this ERP message.");
    expect(statement.getAttribute("lang")).toBe("en");
    expect(statement.getAttribute("dir")).toBe("ltr");
    expect(screen.getByText("الإقرار المسجَّل هو النص الإنجليزي.")).toBeTruthy();
  } finally {
    await resetLanguage();
  }
});
