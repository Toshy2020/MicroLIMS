import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../contexts/AuthContext";
import { startNewLabsSession } from "../hooks/myLabsCache";
import { useSignatureMeaning } from "../hooks/useSignatureMeaning";
import { AddLaboratoryDialog } from "../modules/receiving/dialogs/AddLaboratoryDialog";
import type { SampleRecord } from "../modules/receiving/types/receivingTypes";
import { apiClient } from "../services/apiClient";
import { signInForTest } from "../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { SignatureDialog } from "./SignatureDialog";
import { SignedTimeline } from "./SignedTimeline";

const originalAdapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  apiClient.defaults.adapter = originalAdapter;
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
});

function mount(element: ReactElement, directory = false) {
  signInForTest(73);
  localStorage.setItem("microlims_username", "actor");
  localStorage.setItem("microlims_role_name", "Configured Chemistry Reviewer");
  localStorage.setItem("microlims_sign_in_method", directory ? "Directory" : "Local");
  return render(element, {
    wrapper: ({ children }) => <PinnedLightTheme><MemoryRouter><AuthProvider>{children}</AuthProvider></MemoryRouter></PinnedLightTheme>,
  });
}

const modal = () => screen.getByRole("dialog", { name: "Electronic Signature" });
const fields = () => within(modal());
const sign = () => fields().getByRole("button", { name: "Sign" });
const unavailable = "The recorded signature statement is unavailable. Close and reload before signing.";

it.each([
  { label: "Password", directory: false, independent: false, autocomplete: "current-password" },
  { label: "Signing password", directory: true, independent: false, autocomplete: "current-password" },
  { label: "Password", directory: true, independent: true, autocomplete: "off" },
])("keeps paste and $autocomplete with directory=$directory and independent=$independent", async row => {
  const user = userEvent.setup();
  const confirm = vi.fn().mockResolvedValue(undefined);
  function Host() {
    const [name, setName] = useState(" ");
    return <SignatureDialog open meaningStatement="I accept this replacement." onCancel={() => {}} onConfirm={confirm}
      signerUsername={row.independent ? { label: "Section Head username", value: name, onChange: setName } : undefined} />;
  }
  mount(<Host />, row.directory);
  const password = () => fields().getByLabelText(new RegExp(`^${row.label}`));
  expect(password()).toHaveProperty("required", true);
  expect(password().getAttribute("autocomplete")).toBe(row.autocomplete);
  await waitFor(() => expect(document.activeElement).toBe(password()));
  await user.paste("  ");
  if (row.independent) {
    const username = () => fields().getByRole("textbox", { name: "Section Head username" });
    expect(username()).toHaveProperty("required", true);
    expect(username().getAttribute("autocomplete")).toBe("off");
    expect(fields().queryByText("actor")).toBeNull();
    expect(fields().queryByText(/MicroLIMS signing password/)).toBeNull();
    expect(sign()).toHaveProperty("disabled", true);
    await user.type(username(), "head");
    expect(username()).toHaveProperty("value", " head");
  } else {
    expect(fields().getByText("actor")).toBeInstanceOf(HTMLElement);
    expect(fields().getByText("Configured Chemistry Reviewer")).toBeInstanceOf(HTMLElement);
  }
  await user.click(sign());
  expect(confirm.mock.calls).toEqual([["  ", undefined]]);
});

it("gates on trimmed controlled text, keeps it on refusal, and clears only local state on retry and cancel", async () => {
  const user = userEvent.setup();
  const refusal = "The server refused this deviation signature.";
  const confirm = vi.fn()
    .mockRejectedValueOnce(new AxiosError("Request failed", undefined, undefined, undefined, {
      data: { message: refusal }, status: 422, statusText: "422", headers: new AxiosHeaders(),
      config: { headers: new AxiosHeaders() },
    }))
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new AxiosError("Unspecified refusal"));
  const cancel = vi.fn();
  function Host() {
    const [comment, setComment] = useState(" ");
    const [reason, setReason] = useState(" ");
    const [open, setOpen] = useState(false);
    return <>
      <button onClick={() => setOpen(true)}>Open signing</button>
      <SignatureDialog open={open} focusCancel meaningStatement="I close this deviation." showComment commentRequired
        commentLabel="Decision comment" comment={comment} onCommentChange={setComment}
        requireSecondSigner secondSignerHint="Independent QA required"
        secondSignerReason={{ label: "QA reason", value: reason, onChange: setReason }}
        onCancel={() => { cancel(); setOpen(false); }} onConfirm={confirm} />
    </>;
  }
  mount(<Host />);
  await user.click(screen.getByRole("button", { name: "Open signing" }));
  await waitFor(() => expect(document.activeElement).toBe(fields().getByRole("button", { name: "Cancel" })));
  const comment = () => fields().getByRole("textbox", { name: "Decision comment" });
  const reason = () => fields().getByRole("textbox", { name: "QA reason" });
  const username = () => fields().getByRole("textbox", { name: "Second signer username" });
  const password = () => fields().getByLabelText(/^Password/);
  const secondPassword = () => fields().getByLabelText(/^Second signer password/);
  expect(fields().getByText("Independent QA required")).toBeInstanceOf(HTMLElement);
  expect(comment()).toHaveProperty("required", false);
  expect(reason()).toHaveProperty("required", true);
  expect(username()).toHaveProperty("required", true);
  expect(secondPassword()).toHaveProperty("required", true);
  expect(username().getAttribute("autocomplete")).toBe("off");
  expect(secondPassword().getAttribute("autocomplete")).toBe("off");
  await user.type(username(), " actor ");
  await user.type(password(), " first ");
  await user.click(secondPassword());
  await user.paste(" second ");
  await user.type(comment(), "c");
  await user.type(reason(), "r");
  expect(sign()).toHaveProperty("disabled", false);
  // Passwords are checked for presence. Whitespace alone is passed through.
  for (const [label, field, invalid, valid] of [
    ["Second username", username, " ", "a"], ["Second password", secondPassword, "", " "],
    ["Comment", comment, " ", "c"], ["QA reason", reason, " ", "r"],
  ] as const) {
    await user.clear(field());
    if (invalid) await user.type(field(), invalid);
    expect(sign(), label).toHaveProperty("disabled", true);
    await user.type(secondPassword(), "{Enter}");
    expect(confirm, label).not.toHaveBeenCalled();
    await user.type(field(), valid);
    expect(sign(), label).toHaveProperty("disabled", false);
  }
  await user.clear(username());
  await user.type(username(), " actor ");
  for (const field of [comment, reason]) {
    await user.click(field());
    await user.paste("x".repeat(1001));
    expect(field()).toHaveProperty("value", ` ${field === comment ? "c" : "r"}${"x".repeat(1001)}`);
  }
  await user.type(secondPassword(), "{Enter}");
  const failure = "Signature failed.";
  expect((await fields().findByText(refusal)).closest("[role=alert]")?.getAttribute("role")).toBe("alert");
  expect(username()).toHaveProperty("value", " actor ");
  expect(comment()).toHaveProperty("value", ` c${"x".repeat(1001)}`);
  expect(reason()).toHaveProperty("value", ` r${"x".repeat(1001)}`);
  expect(password()).toHaveProperty("value", "");
  expect(secondPassword()).toHaveProperty("value", "");
  await user.type(password(), "retry");
  await user.type(secondPassword(), "new");
  await user.click(sign());
  expect(confirm.mock.calls).toEqual([
    [" first ", { username: "actor", password: " " }],
    ["retry", { username: "actor", password: "new" }],
  ]);
  await waitFor(() => expect(secondPassword()).toHaveProperty("value", ""));
  expect(password()).toHaveProperty("value", "");
  expect(cancel).not.toHaveBeenCalled();
  await user.type(password(), "third");
  await user.type(secondPassword(), "third");
  await user.click(sign());
  expect(await fields().findByText(failure)).toBeInstanceOf(HTMLElement);
  await user.type(password(), "unsubmitted");
  await user.type(secondPassword(), "unsubmitted");
  await user.click(fields().getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open signing" })));
  expect(cancel).toHaveBeenCalledOnce();
  await user.click(screen.getByRole("button", { name: "Open signing" }));
  expect(username()).toHaveProperty("value", "");
  expect(password()).toHaveProperty("value", "");
  expect(secondPassword()).toHaveProperty("value", "");
  expect(fields().queryByText(failure)).toBeNull();
});

it("blocks all four dismissals and disables Cancel and Close while a shared signature is pending (G62)", async () => {
  const user = userEvent.setup();
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const confirm = vi.fn(() => pending);
  const cancel = vi.fn();
  mount(<SignatureDialog open meaningStatement="I certify this record." onConfirm={confirm} onCancel={cancel} />);
  await user.type(fields().getByLabelText(/^Password/), "candidate");
  await user.dblClick(sign());
  const busy = () => fields().getByRole("button", { name: "Signing..." });
  expect(busy()).toHaveProperty("disabled", true);
  await user.type(fields().getByLabelText(/^Password/), "{Enter}");
  expect(confirm).toHaveBeenCalledOnce();
  expect(fields().getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", true);
  expect(fields().getByRole("button", { name: "Close dialog" })).toHaveProperty("disabled", true);
  await user.keyboard("{Escape}");
  expect(cancel).not.toHaveBeenCalled();
  await user.click(modal().parentElement!);
  expect(cancel).not.toHaveBeenCalled();
  await act(() => finish());
  expect(sign()).toHaveProperty("disabled", true);
  expect(fields().getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", false);
  expect(fields().getByRole("button", { name: "Close dialog" })).toHaveProperty("disabled", false);
});

it.each([
  { id: 801, outcome: "loaded", status: 200, data: { LaboratoryAdded: "Catalogue: I add Chemistry to this specific record." } },
  { id: 802, outcome: "missing", status: 200, data: { ErpCorrectionApproved: "Separate QA statement." } },
  { id: 803, outcome: "whitespace", status: 200, data: { LaboratoryAdded: "  " } },
  { id: 804, outcome: "failed", status: 503, data: { message: "Catalogue unavailable." } },
])("blocks the real add-laboratory signer during the catalogue read and handles $outcome", async row => {
  startNewLabsSession();
  let finishRead!: () => void;
  const catalogue = new Promise<void>(resolve => { finishRead = resolve; });
  const reads: string[] = [];
  const writes: unknown[] = [];
  apiClient.defaults.adapter = async config => {
    const reply = (status: number, data: object): AxiosResponse => ({
      config, status, data, statusText: String(status), headers: new AxiosHeaders(),
    });
    if (config.method === "get" && config.url === "/samples/receipt-labs") {
      return reply(200, { data: [{ sectionId: 23, sectionName: "Chemistry", testCount: 2 }] });
    }
    if (config.method === "get" && config.url === "/signature-meanings") {
      reads.push(config.url);
      await catalogue;
      const response = row.status === 200 ? reply(200, { data: row.data }) : reply(row.status, row.data);
      if (row.status !== 200) throw new AxiosError("Catalogue request failed", undefined, config, undefined, response);
      return response;
    }
    writes.push({ method: config.method, url: config.url });
    throw new Error("Unexpected request");
  };
  const sample: SampleRecord = {
    sampleId: row.id, version: 15, itemId: 28, customerId: 18, referenceNumber: "RM-INV",
    displayName: "Receipt", category: "RawMaterial", batchNumber: "BX", departmentId: null,
    machineId: null, waterDepartmentId: null, productionStage: null, causeOfTesting: "Routine",
    controlNumber: "CX", status: "Received", preparationStatus: "Pending",
    receivedAt: "2026-11-01T09:00:00Z", sampledBy: "Sampler", assignedTests: [],
  };
  const user = userEvent.setup();
  // The caller deliberately renders the same alert while pending and after failure.
  // Subscribe to the real hook after the caller starts the read to observe settlement.
  function CatalogueObserver() {
    const { loading } = useSignatureMeaning("LaboratoryAdded");
    return <output>{loading ? "Catalogue read pending" : "Catalogue read settled"}</output>;
  }
  const renderCaller = (observe: boolean) => <>
    <AddLaboratoryDialog open sample={sample} onSuccess={vi.fn()} onClose={vi.fn()} />
    {observe && <CatalogueObserver />}
  </>;
  const view = mount(renderCaller(false));
  const caller = () => within(screen.getByRole("dialog", { name: /Add Laboratory/ }));
  await user.click(await caller().findByRole("combobox", { name: "Laboratory" }));
  await user.click(await screen.findByRole("option", { name: "Chemistry (2 tests)" }));
  await user.type(caller().getByRole("textbox", { name: /^Reason/ }), "Additional scope");
  expect(reads).toEqual([]);
  await user.click(caller().getByRole("button", { name: "Sign & Add" }));
  await waitFor(() => expect(reads).toEqual(["/signature-meanings"]));
  await user.type(fields().getByLabelText(/^Password/), "submitted only if enabled");
  expect(fields().getByText("I add this laboratory to the sample; it creates that lab's test orders.")).toBeInstanceOf(HTMLElement);
  expect(fields().getByRole("alert").textContent).toBe(unavailable);
  expect(sign()).toHaveProperty("disabled", true);
  await user.keyboard("{Enter}");
  expect(writes).toEqual([]);
  view.rerender(renderCaller(true));
  expect(screen.getByText("Catalogue read pending")).toBeInstanceOf(HTMLOutputElement);
  finishRead();
  await screen.findByText("Catalogue read settled");
  if (row.outcome === "loaded") {
    expect(fields().getByRole("alert").textContent).toBe("Catalogue: I add Chemistry to this specific record.");
    expect(sign()).toHaveProperty("disabled", false);
  } else {
    expect(fields().getByRole("alert").textContent).toBe(unavailable);
    expect(sign()).toHaveProperty("disabled", true);
    await user.keyboard("{Enter}");
  }
  expect(writes).toEqual([]);
});

it("renders the stored timeline role alongside the display timestamp and meaning", () => {
  mount(<SignedTimeline entries={[{
    signerFullName: "Stored Signer", role: "Stored role", signedAtUtc: "2026-11-20T14:30:00Z",
    signedAtUtcText: "20 Nov 2026 14:30 UTC", meaning: "Reviewed", meaningText: "Stored review statement.",
    comment: null,
  }]} />);
  const row = within(screen.getByRole("listitem"));
  expect(screen.getByRole("listitem").textContent).toMatch(/Stored Signer.*Stored role.*20 Nov 2026 14:30 UTC/);
  expect(row.getByText("Stored review statement.")).toBeInstanceOf(HTMLElement);
});
