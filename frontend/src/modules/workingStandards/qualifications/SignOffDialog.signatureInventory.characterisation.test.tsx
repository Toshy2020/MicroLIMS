import { AxiosError, AxiosHeaders, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../../contexts/AuthContext";
import { startNewLabsSession } from "../../../hooks/myLabsCache";
import { apiClient } from "../../../services/apiClient";
import { signInForTest } from "../../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { SignOffDialog } from "./SignOffDialog";

const originalAdapter = apiClient.defaults.adapter;
vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn(async () => ({
    Reviewed: "I have reviewed the test data and confirm it is complete and accurate.",
    "Approved:WorkingStandardQualification": "I approve this working standard qualification and release the standard for analytical testing.",
    "Rejected:WorkingStandardQualification": "I reject this working standard qualification.",
    "Approved:DocumentRevision": "I approve this document revision."
  }))
}));

const named = (title: string) => new RegExp(`^(Electronic signature\\s*)?${title}$`);

afterEach(() => {
  cleanup();
  apiClient.defaults.adapter = originalAdapter;
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
});

function mount(element: ReactElement) {
  signInForTest(74);
  localStorage.setItem("microlims_username", "qualification-reviewer");
  return render(element, {
    wrapper: ({ children }) => <PinnedLightTheme><MemoryRouter><AuthProvider>{children}</AuthProvider></MemoryRouter></PinnedLightTheme>,
  });
}

function deferSignOffRequests() {
  const requests: unknown[] = [];
  const refusals: ((data: object) => void)[] = [];
  apiClient.defaults.adapter = config => {
    requests.push({
      method: config.method, url: config.url, headers: { ...config.headers.toJSON() }, body: JSON.parse(config.data),
    });
    return new Promise((_, reject) => refusals.push(data => reject(new AxiosError(
      "Request failed", undefined, config, undefined,
      { config, status: 422, data, statusText: "422", headers: new AxiosHeaders() },
    ))));
  };
  return { requests, refusals };
}

const signedRequestHeaders = {
  Accept: "application/json, text/plain, */*", "Content-Type": "application/json", Authorization: "Bearer h.e30=.s",
};

it.each([
  { action: "review", id: 821, title: "Review Qualification WS-INV", focus: "Password" },
  { action: "approve", id: 822, title: "Approve Qualification WS-INV", focus: "Password" },
  { action: "return", id: 823, title: "Return Qualification WS-INV", focus: "Reason / Justification" },
  { action: "rejectReview", id: 824, title: "Reject Qualification WS-INV", focus: null },
  { action: "rejectApproval", id: 825, title: "Reject Qualification WS-INV", focus: null },
] as const)("uses the $action focus target and resets fields on reopening", async row => {
  const user = userEvent.setup();
  function Host() {
    const [open, setOpen] = useState(false);
    return <>
      <button onClick={() => setOpen(true)}>Open qualification sign-off</button>
      <SignOffDialog open={open} actionType={row.action} qualificationId={row.id} qualificationCode="WS-INV"
        onClose={() => setOpen(false)} onSuccess={vi.fn()} />
    </>;
  }
  mount(<Host />);
  const opener = () => screen.getByRole("button", { name: "Open qualification sign-off" });
  const modal = () => screen.getByRole("dialog", { name: named(row.title) });
  const fields = () => within(modal());
  await user.click(opener());
  if (row.focus) {
    const label = row.focus;
    await waitFor(() => expect(document.activeElement).toBe(fields().getByLabelText(new RegExp("^" + label))));
  } else {
    await waitFor(() => expect(modal().contains(document.activeElement)).toBe(true));
    expect(document.activeElement).not.toBe(fields().getByLabelText(/^Password/));
    expect(document.activeElement).not.toBe(fields().getByLabelText(/^Reason \/ Justification/));
  }
  expect(fields().getAllByText("qualification-reviewer").length).toBeGreaterThan(0);
  const textField = () => fields().getByRole("textbox");
  expect(textField()).toHaveProperty("required", row.action !== "review" && row.action !== "approve");
  await user.click(textField());
  await user.paste("x".repeat(1001));
  expect(textField()).toHaveProperty("value", "x".repeat(1001));
  if (row.action !== "return") {
    const password = () => fields().getByLabelText(/^Password/);
    expect(password()).toHaveProperty("required", true);
    expect(password().getAttribute("autocomplete")).toBe("current-password");
    await user.click(password());
    await user.paste("unsubmitted");
    expect(password()).toHaveProperty("value", "unsubmitted");
  }
  await user.click(fields().getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(document.activeElement).toBe(opener()));
  await user.click(opener());
  expect(textField()).toHaveProperty("value", "");
  if (row.action !== "return") expect(fields().getByLabelText(/^Password/)).toHaveProperty("value", "");
});

it.each([
  { action: "return", id: 827, label: "Return to Draft", url: "/working-standards/qualifications/827/return" },
  { action: "rejectReview", id: 828, label: "Sign & Reject", url: "/working-standards/qualifications/828/reject-review" },
  { action: "rejectApproval", id: 829, label: "Sign & Reject", url: "/working-standards/qualifications/829/reject-approval" },
] as const)("GMP RISK (pinned): $action allows 501 trimmed characters and shows the server limit refusal", async row => {
  const user = userEvent.setup();
  const { requests, refusals } = deferSignOffRequests();
  const close = vi.fn();
  const success = vi.fn();
  const dialog = (open: boolean) => <SignOffDialog open={open} actionType={row.action} qualificationId={row.id}
    qualificationCode="WS-INV" onClose={close} onSuccess={success} />;
  const view = mount(dialog(true));
  const fields = () => within(screen.getByRole("dialog"));
  const reason = () => fields().getByRole("textbox", { name: /^Reason \/ Justification/ });
  const sign = () => fields().getByRole("button", { name: row.label });
  const password = () => fields().getByLabelText(/^Password/);
  if (row.action !== "return") await user.type(password(), " signed ");
  await user.type(reason(), "   ");
  expect(sign()).toHaveProperty("disabled", true);
  if (row.action !== "return") await user.type(password(), "{Enter}");
  expect(requests).toEqual([]);
  for (const length of [1, 500, 501]) {
    await user.clear(reason());
    await user.click(reason());
    await user.paste(` ${"r".repeat(length)} `);
    expect(sign(), `Reason with ${length} trimmed characters`).toHaveProperty("disabled", false);
  }
  await user.click(sign());
  await waitFor(() => expect(requests).toEqual([{
    method: "post", url: row.url, headers: signedRequestHeaders,
    body: row.action === "return" ? { reason: "r".repeat(501) } : { reason: "r".repeat(501), password: " signed " },
  }]));
  expect(fields().getByRole("button", { name: row.action === "return" ? "Processing..." : "Signing..." })).toHaveProperty("disabled", true);
  expect(success).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  const refusal = "The reason must be 500 characters or fewer.";
  await act(() => refusals[0]({ message: refusal }));
  expect((await fields().findByText(refusal)).closest("[role=alert]")?.textContent).toBe(refusal);
  expect(reason()).toHaveProperty("value", ` ${"r".repeat(501)} `);
  if (row.action !== "return") expect(password()).toHaveProperty("value", "");
  await user.click(fields().getByRole("button", { name: "Cancel" }));
  expect(close).toHaveBeenCalledOnce();
  view.rerender(dialog(false));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  view.rerender(dialog(true));
  expect(fields().queryByText(refusal)).toBeNull();
  expect(reason()).toHaveProperty("value", "");
});

it.each([
  { action: "review", id: 830, url: "/working-standards/qualifications/830/review" },
  { action: "approve", id: 831, url: "/working-standards/qualifications/831/approve" },
] as const)("GMP RISK (pinned): $action signs on Enter with a blank comment and falls back for an unmessaged refusal", async row => {
  const user = userEvent.setup();
  const { requests, refusals } = deferSignOffRequests();
  const close = vi.fn();
  const success = vi.fn();
  mount(<SignOffDialog open actionType={row.action} qualificationId={row.id} qualificationCode="WS-INV"
    onClose={close} onSuccess={success} />);
  const fields = () => within(screen.getByRole("dialog"));
  await user.type(fields().getByRole("textbox", { name: "Comment (optional)" }), "   ");
  await user.type(fields().getByLabelText(/^Password/), " raw {Enter}");
  await waitFor(() => expect(requests).toEqual([{
    method: "post", url: row.url, headers: signedRequestHeaders, body: { password: " raw " },
  }]));
  expect(fields().getByRole("button", { name: "Signing..." })).toHaveProperty("disabled", true);
  expect(close).not.toHaveBeenCalled();
  expect(success).not.toHaveBeenCalled();
  await act(() => refusals[0]({}));
  const fallback = "Action failed. Please check your credentials and try again.";
  expect((await fields().findByText(fallback)).closest("[role=alert]")?.textContent).toBe(fallback);
});

it("clears credentials, reason and refusal when the open qualification changes action", async () => {
  const user = userEvent.setup();
  const { requests, refusals } = deferSignOffRequests();
  const dialog = (actionType: "rejectReview" | "rejectApproval") => <SignOffDialog open actionType={actionType}
    qualificationId={832} qualificationCode="WS-INV" onClose={vi.fn()} onSuccess={vi.fn()} />;
  const view = mount(dialog("rejectReview"));
  const fields = () => within(screen.getByRole("dialog", { name: named("Reject Qualification WS-INV") }));
  const reason = () => fields().getByRole("textbox", { name: /^Reason \/ Justification/ });
  const password = () => fields().getByLabelText(/^Password/);
  await user.type(reason(), "Wrong qualification selected");
  await user.type(password(), "initial");
  await user.click(fields().getByRole("button", { name: "Sign & Reject" }));
  await waitFor(() => expect(requests).toEqual([{
    method: "post", url: "/working-standards/qualifications/832/reject-review", headers: signedRequestHeaders,
    body: { reason: "Wrong qualification selected", password: "initial" },
  }]));
  const refusal = "Review rejection was refused.";
  await act(() => refusals[0]({ message: refusal }));
  await fields().findByText(refusal);
  await user.type(password(), "unfinished retry");
  view.rerender(dialog("rejectApproval"));
  expect(fields().queryByText(refusal)).toBeNull();
  expect(reason()).toHaveProperty("value", "");
  expect(password()).toHaveProperty("value", "");
});

it("blocks pending dismissals and Cancel, and delivers the server DTO before close (G62)", async () => {
  const user = userEvent.setup();
  const requests: unknown[] = [];
  const responses: ((status: number, data: object) => void)[] = [];
  const callbacks: unknown[] = [];
  const close = vi.fn(() => callbacks.push("close"));
  const success = vi.fn((dto: unknown) => callbacks.push(dto));
  apiClient.defaults.adapter = (config: InternalAxiosRequestConfig) => {
    requests.push({ method: config.method, url: config.url, headers: { ...config.headers.toJSON() }, body: JSON.parse(config.data) });
    return new Promise((resolve, reject) => responses.push((status, data) => {
      const response: AxiosResponse = { config, status, data, statusText: String(status), headers: new AxiosHeaders() };
      if (status >= 400) reject(new AxiosError("Review refused", undefined, config, undefined, response));
      else resolve(response);
    }));
  };
  mount(<SignOffDialog open actionType="review" qualificationId={826} qualificationCode="WS-INV"
    onClose={close} onSuccess={success} />);
  const modal = () => screen.getByRole("dialog", { name: named("Review Qualification WS-INV") });
  const fields = () => within(modal());
  const password = () => fields().getByLabelText(/^Password/);
  const sign = () => fields().getByRole("button", { name: "Sign & Review" });
  const cancel = () => fields().getByRole("button", { name: "Cancel" });

  await user.type(password(), "   ");
  expect(sign()).toHaveProperty("disabled", true);
  await user.keyboard("{Enter}");
  expect(requests).toEqual([]);
  await user.type(password(), "first ");
  await user.type(fields().getByRole("textbox", { name: "Comment (optional)" }), " c ");
  await user.dblClick(sign());
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(fields().getByRole("button", { name: "Signing..." })).toHaveProperty("disabled", true);
  expect(cancel()).toHaveProperty("disabled", true);
  expect(fields().getByRole("button", { name: "Close dialog" })).toHaveProperty("disabled", true);
  expect(callbacks).toEqual([]);
  await user.type(password(), "{Enter}");
  expect(requests).toHaveLength(1);
  await user.tab();
  expect(document.activeElement).not.toBe(cancel());
  expect(callbacks).toEqual([]);
  await user.keyboard("{Escape}");
  expect(close).not.toHaveBeenCalled();
  await user.click(modal().parentElement!);
  expect(close).not.toHaveBeenCalled();
  expect(success).not.toHaveBeenCalled();
  await act(() => responses[0](422, { message: "The reviewing signature was refused." }));
  expect(fields().getByText("The reviewing signature was refused.").closest("[role=alert]")?.getAttribute("role")).toBe("alert");
  expect(password()).toHaveProperty("value", "");
  expect(fields().getByRole("textbox", { name: "Comment (optional)" })).toHaveProperty("value", " c ");
  await user.type(password(), " retry ");
  await user.click(sign());
  await waitFor(() => expect(requests).toHaveLength(2));
  expect(success).not.toHaveBeenCalled();
  const dto = { id: 826, qualificationCode: "WS-SERVER", status: "Reviewed", reviewedByUserName: "Server reviewer" };
  await act(() => responses[1](200, { data: dto }));
  expect(callbacks).toEqual([dto, "close"]);
  expect(requests).toEqual([
    {
      method: "post", url: "/working-standards/qualifications/826/review",
      headers: { Accept: "application/json, text/plain, */*", "Content-Type": "application/json", Authorization: "Bearer h.e30=.s" },
      body: { password: "   first ", comment: "c" },
    },
    {
      method: "post", url: "/working-standards/qualifications/826/review",
      headers: { Accept: "application/json, text/plain, */*", "Content-Type": "application/json", Authorization: "Bearer h.e30=.s" },
      body: { password: " retry ", comment: "c" },
    },
  ]);
});
