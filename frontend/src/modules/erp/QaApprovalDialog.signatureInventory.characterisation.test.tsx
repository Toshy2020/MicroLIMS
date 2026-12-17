import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { QaApprovalDialog } from "./QaApprovalDialog";

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
});

it("GMP DEFECT (pinned): ERP QA uses new-password for the independent signer and clears it before the callback settles", async () => {
  const user = userEvent.setup();
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const confirm = vi.fn(() => pending);
  const cancel = vi.fn();
  const view = (meaning: string) => (
    <PinnedLightTheme><MemoryRouter>
      <QaApprovalDialog title="QA correction approval" meaning={meaning} context="Separate ERP context"
        onConfirm={confirm} onCancel={cancel} />
    </MemoryRouter></PinnedLightTheme>
  );
  const { rerender } = render(view(" "));
  const fields = () => within(screen.getByRole("dialog", { name: "QA correction approval" }));
  const username = () => fields().getByRole("textbox", { name: "QA username" });
  const password = () => fields().getByLabelText(/^QA password/);
  const reason = () => fields().getByRole("textbox", { name: "Reason" });
  const sign = () => fields().getByRole("button", { name: "Sign" });
  expect(username().getAttribute("autocomplete")).toBe("off");
  expect(password().getAttribute("autocomplete")).toBe("new-password");
  expect(reason()).toHaveProperty("required", true);
  expect(reason()).toHaveProperty("maxLength", 1000);
  await user.type(username(), " qa-reviewer ");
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
  rerender(view("I authorize this ERP correction."));
  expect(fields().getByRole("alert").textContent).toBe("I authorize this ERP correction.");
  await user.clear(reason());
  await user.type(reason(), " ");
  expect(sign()).toHaveProperty("disabled", true);
  await user.type(reason(), "r ");
  await user.click(sign());
  expect(confirm.mock.calls).toEqual([[{ qaUsername: "qa-reviewer", qaPassword: " candidate ", reason: "r" }]]);
  expect(password()).toHaveProperty("value", "");
  expect(sign()).toHaveProperty("disabled", true);
  expect(cancel).not.toHaveBeenCalled();
  await act(() => finish());
});
