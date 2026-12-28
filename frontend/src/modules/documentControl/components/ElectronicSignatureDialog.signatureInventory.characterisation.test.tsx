import { AxiosError, AxiosHeaders } from "axios";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../../contexts/AuthContext";
import { startNewLabsSession } from "../../../hooks/myLabsCache";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { ElectronicSignatureDialog } from "./ElectronicSignatureDialog";

vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn(async () => ({
    Reviewed: "I have reviewed the test data and confirm it is complete and accurate.",
    "Approved:WorkingStandardQualification": "I approve this working standard qualification and release the standard for analytical testing.",
    "Rejected:WorkingStandardQualification": "I reject this working standard qualification.",
    "Approved:DocumentRevision": "I approve this document revision."
  }))
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
});

const modal = () => screen.getByRole("dialog");
const fields = () => within(modal());
const password = () => fields().getByLabelText(/^Password/);
const sign = () => fields().getByRole("button", { name: "Sign & Approve" });
const cancel = () => fields().getByRole("button", { name: "Cancel" });
const opener = () => screen.getByRole("button", { name: "Open document signature" });

function mount(confirm: (value: string) => Promise<void>, close: () => void) {
  function Host() {
    const [open, setOpen] = useState(false);
    return <>
      <button onClick={() => setOpen(true)}>Open document signature</button>
      <ElectronicSignatureDialog open={open} onClose={() => { close(); setOpen(false); }} onConfirm={confirm}
        documentCode="SOP-INV" documentTitle="Controlled revision" revisionNumber="07" />
    </>;
  }
  render(<PinnedLightTheme><MemoryRouter><AuthProvider><Host /></AuthProvider></MemoryRouter></PinnedLightTheme>);
}

const sentence = () => fields().findByText("I approve this document revision.");

it("shows the legal notice, the revision and the server sentence, and signs with the password as typed", async () => {
  const user = userEvent.setup();
  const close = vi.fn();
  const confirm = vi.fn().mockResolvedValue(undefined);
  mount(confirm, close);
  await user.click(opener());
  expect(screen.getByRole("dialog", { name: /^Electronic signature\s*Approve document revision$/ })).toBe(modal());
  expect(await sentence()).toBeInstanceOf(HTMLElement);
  expect(fields().getByText("SOP-INV")).toBeInstanceOf(HTMLElement);
  expect(fields().getByText("Controlled revision")).toBeInstanceOf(HTMLElement);
  expect(fields().getByText("Rev 07")).toBeInstanceOf(HTMLElement);
  const notice = () => within(fields().getByText("21 CFR Part 11 Statutory Notice:").closest("[role=alert]") as HTMLElement);
  expect(notice().getByText("By executing this digital signature ceremony with your authenticated credentials, you certify under 21 CFR Part 11 that you have reviewed and approve this controlled document revision. This electronic signature carries the full legal weight and binding effect of a handwritten signature.")).toBeInstanceOf(HTMLElement);
  expect(fields().queryByRole("textbox")).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(password()));
  expect(password()).toHaveProperty("required", true);
  await user.paste("   ");
  expect(sign()).toHaveProperty("disabled", true);
  await user.paste("candidate");
  expect(sign()).toHaveProperty("disabled", false);
  await user.click(fields().getByRole("button", { name: "Show password" }));
  await user.click(cancel());
  await waitFor(() => expect(document.activeElement).toBe(opener()));
  expect(close).toHaveBeenCalledOnce();
  await user.click(opener());
  expect(password()).toHaveProperty("value", "");
  expect(password().getAttribute("type")).toBe("password");
  await sentence();
  await user.type(password(), " raw approval ");
  await user.click(sign());
  expect(confirm.mock.calls).toEqual([[" raw approval "]]);
});

it("dismisses on idle Escape and clears a refused signature on Cancel", async () => {
  const user = userEvent.setup();
  const close = vi.fn();
  const refusal = "The server refused this document signature.";
  const confirm = vi.fn().mockRejectedValue(new AxiosError("Request failed", undefined, undefined, undefined, {
    data: { message: refusal }, status: 422, statusText: "422", headers: new AxiosHeaders(),
    config: { headers: new AxiosHeaders() },
  }));
  mount(confirm, close);
  await user.click(opener());
  await waitFor(() => expect(document.activeElement).toBe(password()));
  await user.keyboard("{Escape}");
  expect(close).toHaveBeenCalledOnce();
  await waitFor(() => expect(document.activeElement).toBe(opener()));

  await user.click(opener());
  await sentence();
  await user.type(password(), "refused");
  await user.click(sign());
  expect((await fields().findByText(refusal)).closest("[role=alert]")?.textContent).toBe(refusal);
  await user.click(cancel());
  await waitFor(() => expect(document.activeElement).toBe(opener()));
  await user.click(opener());
  expect(fields().queryByText(refusal)).toBeNull();
  expect(password()).toHaveProperty("value", "");
});

it("guards pending dismissal, clears the password on refusal, and signs on retry", async () => {
  const user = userEvent.setup();
  let refuse!: (failure: unknown) => void;
  let succeed!: () => void;
  const first = new Promise<void>((_, reject) => { refuse = reject; });
  const second = new Promise<void>(resolve => { succeed = resolve; });
  const confirm = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
  const close = vi.fn();
  mount(confirm, close);
  await user.click(opener());
  await sentence();
  await user.type(password(), " raw ");
  await user.dblClick(sign());
  expect(fields().getByRole("button", { name: "Signing..." })).toHaveProperty("disabled", true);
  expect(cancel()).toHaveProperty("disabled", true);
  await user.keyboard("{Enter}");
  await user.tab();
  expect(document.activeElement).not.toBe(cancel());
  await user.keyboard("{Escape}");
  await user.click(modal().parentElement!);
  expect(close).not.toHaveBeenCalled();
  expect(confirm.mock.calls).toEqual([[" raw "]]);
  const message = "Reauthentication was refused for this revision.";
  await act(() => refuse(new AxiosError("Request failed", undefined, undefined, undefined, {
    data: { message }, status: 422, statusText: "422", headers: new AxiosHeaders(), config: { headers: new AxiosHeaders() },
  })));
  expect(fields().getByText(message).closest("[role=alert]")?.getAttribute("role")).toBe("alert");
  expect(password()).toHaveProperty("value", "");
  expect(close).not.toHaveBeenCalled();
  await user.type(password(), " raw ");
  await user.click(sign());
  expect(confirm.mock.calls).toEqual([[" raw "], [" raw "]]);
  expect(fields().queryByText(message)).toBeNull();
  expect(close).not.toHaveBeenCalled();
  await act(() => succeed());
  await waitFor(() => expect(document.activeElement).toBe(opener()));
  expect(close).toHaveBeenCalledOnce();
  await user.click(opener());
  expect(password()).toHaveProperty("value", "");
});
