import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { Toaster } from "sonner";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../../contexts/AuthContext";
import { startNewLabsSession } from "../../../hooks/myLabsCache";
import { apiClient } from "../../../services/apiClient";
import { signInForTest } from "../../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import type { SampleRecord } from "../types/receivingTypes";
import { AddLaboratoryDialog } from "./AddLaboratoryDialog";
import { ChangeCustomerDialog } from "./ChangeCustomerDialog";
import { VoidSampleConfirmationDialog } from "./VoidSampleConfirmationDialog";

const sample: SampleRecord = {
  sampleId: 7, version: 31, itemId: 18, customerId: 12, referenceNumber: "RM-7",
  displayName: "Receipt", category: "RawMaterial", batchNumber: "B1",
  departmentId: null, machineId: null, waterDepartmentId: null, productionStage: null,
  causeOfTesting: "Routine", controlNumber: "C1", status: "Received",
  preparationStatus: "Pending", receivedAt: "2026-11-01T09:00:00Z", sampledBy: "Sampler",
  assignedTests: []
};
const originalAdapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  localStorage.clear();
  startNewLabsSession();
  apiClient.defaults.adapter = originalAdapter;
});

const signatureMeanings = {
  LaboratoryAdded: "Catalogue statement for adding a laboratory.",
  ErpCorrectionApproved: "Catalogue statement for the independent QA signer."
};
const unavailableMeaning = "The recorded signature statement is unavailable. Close and reload before signing.";

function arrange(meanings: Partial<typeof signatureMeanings>) {
  const requests: unknown[] = [];
  const pending: ((status: number, body: object) => void)[] = [];
  apiClient.defaults.adapter = config => {
    const reply = (status: number, data: object): AxiosResponse => ({
      config, data, status, statusText: String(status), headers: new AxiosHeaders()
    });
    if (config.method === "get") {
      const reads: Record<string, object> = {
        "/samples/receipt-labs": [{ sectionId: 23, sectionName: "Chemistry", testCount: 2 }],
        "/customers/active": [{ id: 12, code: "OLD", name: "Original Customer" }, { id: 29, code: "NEW", name: "New Customer" }],
        "/signature-meanings": meanings
      };
      const data = reads[config.url ?? ""];
      if (!data) throw new Error(`Unexpected GET ${config.url}`);
      return Promise.resolve(reply(200, { data }));
    }
    requests.push({
      method: config.method, url: config.url, body: JSON.parse(config.data),
      headers: { ...config.headers.toJSON() }
    });
    return new Promise((resolve, reject) => {
      pending.push((status, body) => {
        const response = reply(status, body);
        if (status < 400) resolve(response);
        else reject(new AxiosError("Request failed", undefined, config, undefined, response));
      });
    });
  };
  return { requests, pending };
}

const standardHeaders = {
  Accept: "application/json, text/plain, */*", "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};
const qaApproval = { qaUsername: "quality", qaPassword: "qa-pass", reason: "Independent check" };
const erpMeaning = "I approve this change to the ERP-linked sample after its final decision.";
const cases = [
  {
    action: "void", title: /Void Sample Confirmation/, reason: /Reason for Voiding/, button: "Sign & Void",
    meaning: "I void this sample record; it is struck from the register.", qaMeaning: erpMeaning,
    select: undefined,
    request: { method: "post", url: "/samples/7/void", headers: standardHeaders, body: { reason: "x", password: "actor-pass" } },
    render: (saved: () => void, close: () => void) => <VoidSampleConfirmationDialog open sample={sample} onSuccess={saved} onClose={close} />
  },
  {
    action: "add laboratory", title: /Add Laboratory/, reason: /^Reason/, button: "Sign & Add",
    meaning: "Catalogue statement for adding a laboratory.", qaMeaning: "Catalogue statement for the independent QA signer.",
    signatureContext: "I add this laboratory to the sample; it creates that lab's test orders.",
    qaContext: erpMeaning,
    select: { name: "Laboratory", option: "Chemistry (2 tests)" },
    request: { method: "post", url: "/samples/7/laboratories", headers: standardHeaders, body: { sectionId: 23, reason: "x", password: "actor-pass" } },
    render: (saved: () => void, close: () => void) => <AddLaboratoryDialog open sample={sample} onSuccess={saved} onClose={close} />
  },
  {
    action: "change customer", title: /Change customer/i, reason: /^Reason/, button: "Save",
    meaning: undefined, qaMeaning: erpMeaning,
    select: { name: "Customer", option: /New Customer/ },
    request: { method: "put", url: "/samples/7/customer", headers: { ...standardHeaders, "If-Match": '"31"' }, body: { customerId: 29, reason: "x" } },
    render: (saved: () => void, close: () => void) => <ChangeCustomerDialog sample={sample} onSaved={saved} onClose={close} />
  }
];

async function openReceivingForm(action: (typeof cases)[number], meanings: Partial<typeof signatureMeanings> = signatureMeanings) {
  const network = arrange(meanings);
  const saved = vi.fn();
  const close = vi.fn();
  const user = userEvent.setup();
  function Host(): ReactElement {
    const [status, setStatus] = useState("Original sample");
    return <>
      <div role="status">{status}</div>
      {status === "Original sample" && action.render(() => { saved(); setStatus("Saved sample"); }, close)}
      <Toaster />
    </>;
  }
  signInForTest(7);
  localStorage.setItem("microlims_username", "receiver");
  render(<PinnedLightTheme><MemoryRouter><AuthProvider><Host /></AuthProvider></MemoryRouter></PinnedLightTheme>);
  const dialog = within(await screen.findByRole("dialog", { name: action.title }));
  const reason = dialog.getByRole("textbox", { name: action.reason });
  const submit = () => dialog.getByRole("button", { name: action.button });
  await user.type(reason, " x ");
  if (action.select) {
    expect(submit()).toHaveProperty("disabled", true);
    const picker = await dialog.findByRole("combobox", { name: action.select.name });
    await waitFor(() => expect(picker.getAttribute("aria-disabled")).not.toBe("true"));
    await user.click(picker);
    await user.click(await screen.findByRole("option", { name: action.select.option }));
  }
  await user.clear(reason);
  await user.type(reason, "   ");
  expect(submit()).toHaveProperty("disabled", true);
  expect(network.requests).toEqual([]);
  expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull();
  await user.type(reason, "x ");
  await user.click(submit());
  return { ...network, user, saved, close, dialog };
}

async function start(action: (typeof cases)[number], meanings?: Partial<typeof signatureMeanings>) {
  const { user, saved, close, dialog, ...network } = await openReceivingForm(action, meanings);
  let activeDialog = dialog;
  if (action.meaning) {
    activeDialog = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
    await waitFor(() => expect(activeDialog.getByRole("alert").textContent).toBe(action.meaning));
    if (action.signatureContext) expect(activeDialog.getByText(action.signatureContext).closest('[role="alert"]')).toBeNull();
    expect(activeDialog.getByText("receiver")).toBeTruthy();
    await user.type(activeDialog.getByLabelText(/^Password/), "actor-pass");
    await user.click(activeDialog.getByRole("button", { name: "Sign" }));
  } else {
    expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull();
  }
  await waitFor(() => expect(network.requests).toHaveLength(1));
  expect(network.requests).toStrictEqual([action.request]);
  function expectPending() {
    expect(screen.getByText("Original sample")).toBeTruthy();
    expect(screen.queryByText("Saved sample")).toBeNull();
    expect(saved).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  }
  expectPending();
  expect(activeDialog.getByRole("button", { name: action.meaning ? /Signing/ : "Save" })).toHaveProperty("disabled", true);
  return { ...network, user, saved, expectPending, activeDialog };
}

async function expectPreservedForm(action: (typeof cases)[number]) {
  const dialog = within(await screen.findByRole("dialog", { name: action.title }));
  expect(dialog.getByRole("textbox", { name: action.reason })).toHaveProperty("value", "   x ");
  const { select } = action;
  if (select) {
    await waitFor(() => expect(dialog.getByRole("combobox", { name: select.name }).textContent).toMatch(select.option));
  }
}

it.each(cases)("$action waits for the first write before reporting success", async action => {
  const { pending, saved } = await start(action);
  pending[0](200, { data: { status: "Saved sample" } });
  expect(await screen.findByText("Saved sample", { selector: '[role="status"]' })).toBeTruthy();
  expect(saved).toHaveBeenCalledTimes(1);
});

const refusalStatus = 403;
const qaRequired = { errorDetails: [{ code: "Sample.UnrelatedRefusal" }, { code: "Erp.CorrectionApprovalRequired" }] };

it.each(cases.flatMap(action => (["success", "refusal", "cancel"] as const).map(outcome => ({ ...action, outcome }))))(
  "$action hands off the coded refusal to QA ($outcome)",
  async action => {
    const { pending, requests, user, saved, expectPending } = await start(action);
    pending[0](refusalStatus, qaRequired);
    const qaDialog = await screen.findByRole("dialog", { name: "QA correction approval" });
    const qa = within(qaDialog);
    await waitFor(() => expect(qa.getByRole("alert").textContent).toBe(action.qaMeaning));
    if (action.qaContext) expect(qa.getByText(action.qaContext).closest('[role="alert"]')).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull();
    const username = qa.getByLabelText(/QA username/);
    const password = qa.getByLabelText(/QA password/);
    const reason = qa.getByRole("textbox", { name: /Reason/ });
    const submit = () => qa.getByRole("button", { name: "Sign" });
    expect(submit()).toHaveProperty("disabled", true);
    await user.type(username, " quality ");
    expect(submit()).toHaveProperty("disabled", true);
    await user.type(password, "qa-pass");
    expect(submit()).toHaveProperty("disabled", true);
    await user.type(reason, " Independent check ");
    expect(submit()).toHaveProperty("disabled", false);
    if (action.outcome === "cancel") {
      await user.click(qa.getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(qaDialog.isConnected).toBe(false));
      await expectPreservedForm(action);
      await waitFor(() => expect(requests).toHaveLength(1));
      expect(requests).toStrictEqual([action.request]);
      expectPending();
      return;
    }
    await user.click(submit());
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests).toStrictEqual([action.request, {
      ...action.request, body: { ...action.request.body, qaApproval }
    }]);
    expectPending();
    expect(qaDialog.isConnected).toBe(true);
    expect(submit()).toHaveProperty("disabled", true);
    if (action.outcome === "refusal") {
      pending[1](403, { message: "QA credentials were refused by the server." });
      expect(await qa.findByText("QA credentials were refused by the server.")).toBeTruthy();
      expect(password).toHaveProperty("value", "");
      expect(username).toHaveProperty("value", " quality ");
      expect(reason).toHaveProperty("value", " Independent check ");
      expect(screen.getByRole("dialog", { name: "QA correction approval" })).toBe(qaDialog);
      expectPending();
      return;
    }
    pending[1](200, { data: { status: "Saved sample" } });
    expect(await screen.findByText("Saved sample", { selector: '[role="status"]' })).toBeTruthy();
    expect(saved).toHaveBeenCalledTimes(1);
  }
);

it.each(cases)("$action shows an unrelated refusal without opening QA", async action => {
  const { pending, requests, user, expectPending, activeDialog } = await start(action);
  pending[0](refusalStatus, {
    code: "Erp.CorrectionApprovalRequired",
    errorDetails: [{ code: "Sample.UnrelatedRefusal" }],
    message: "The server refused this sample change."
  });
  expect(await activeDialog.findByText("The server refused this sample change.")).toBeTruthy();
  expect(screen.queryByRole("dialog", { name: "QA correction approval" })).toBeNull();
  if (action.meaning) {
    expect(activeDialog.getByLabelText(/^Password/)).toHaveProperty("value", "");
    await user.click(activeDialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Electronic Signature" })).toBeNull());
  }
  await expectPreservedForm(action);
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests).toStrictEqual([action.request]);
  expectPending();
});

const addLaboratory = cases[1];

it("blocks add-lab signing when LaboratoryAdded is blank", async () => {
  const { user, requests } = await openReceivingForm(addLaboratory, { ...signatureMeanings, LaboratoryAdded: "  " });
  const signature = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
  await user.type(signature.getByLabelText(/^Password/), "actor-pass{Enter}");
  expect(signature.getByRole("alert").textContent).toBe(unavailableMeaning);
  expect(signature.getByRole("button", { name: "Sign" })).toHaveProperty("disabled", true);
  await waitFor(() => expect(requests).toStrictEqual([]));
});

it("blocks the add-lab QA retry when ErpCorrectionApproved is missing", async () => {
  const { user, pending, requests, expectPending } = await start(addLaboratory, {
    LaboratoryAdded: signatureMeanings.LaboratoryAdded
  });
  pending[0](refusalStatus, qaRequired);
  const qa = within(await screen.findByRole("dialog", { name: "QA correction approval" }));
  await user.type(qa.getByLabelText(/QA username/), "quality");
  await user.type(qa.getByLabelText(/QA password/), "qa-pass");
  await user.type(qa.getByRole("textbox", { name: /Reason/ }), "Independent check");
  await user.click(qa.getByLabelText(/QA password/));
  await user.keyboard("{Enter}");
  expect(qa.getByRole("alert").textContent).toBe(unavailableMeaning);
  expect(qa.getByRole("button", { name: "Sign" })).toHaveProperty("disabled", true);
  await waitFor(() => expect(requests).toStrictEqual([addLaboratory.request]));
  expectPending();
});
