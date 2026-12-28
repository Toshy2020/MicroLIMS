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

function arrange(meanings: Partial<typeof signatureMeanings>) {
  const requests: unknown[] = [];
  const pending: ((status: number, body: object) => void)[] = [];
  apiClient.defaults.adapter = config => {
    const reply = (status: number, data: object): AxiosResponse => ({
      config, data, status, statusText: String(status), headers: new AxiosHeaders()
    });
    if (config.method === "get") {
      if (config.url === "/samples/7/change-approval") {
        const kind = (config.params as { kind?: string } | undefined)?.kind;
        const preview = kind === "Void"
          ? { qaRequired: false, meaning: "SampleVoided", meaningText: "I void this sample record; it is struck from the register." }
          : kind === "Reopen"
            ? { qaRequired: false, meaning: "LaboratoryAdded", meaningText: meanings.LaboratoryAdded ?? "" }
            : { qaRequired: false, meaning: null, meaningText: null };
        return Promise.resolve(reply(200, { data: preview }));
      }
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
const cases = [
  {
    action: "void", title: /Void Sample Confirmation/, reason: /Reason for Voiding/, button: "Sign & Void",
    meaning: "I void this sample record; it is struck from the register.", qaMeaning: signatureMeanings.ErpCorrectionApproved,
    select: undefined,
    stepName: "Void Sample Confirmation", signLabel: "Sign and void sample",
    request: { method: "post", url: "/samples/7/void", headers: { ...standardHeaders, "If-Match": '"31"' }, body: { reason: "x", password: "actor-pass", expectedMeaning: "SampleVoided" } },
    render: (saved: () => void, close: () => void) => <VoidSampleConfirmationDialog open sample={sample} onSuccess={saved} onClose={close} onWaiting={vi.fn()} />
  },
  {
    action: "add laboratory", title: /Add Laboratory/, reason: /^Reason/, button: "Sign & Add",
    meaning: "Catalogue statement for adding a laboratory.", qaMeaning: "Catalogue statement for the independent QA signer.",
    select: { name: "Laboratory", option: "Chemistry (2 tests)" },
    stepName: "Add Laboratory", signLabel: "Sign and add laboratory",
    request: { method: "post", url: "/samples/7/laboratories", headers: { ...standardHeaders, "If-Match": '"31"' }, body: { sectionId: 23, reason: "x", password: "actor-pass", expectedMeaning: "LaboratoryAdded" } },
    render: (saved: () => void, close: () => void) => <AddLaboratoryDialog open sample={sample} onSuccess={saved} onClose={close} onWaiting={vi.fn()} />
  },
  {
    action: "change customer", title: /Change customer/i, reason: /^Reason/, button: "Save",
    meaning: undefined, qaMeaning: signatureMeanings.ErpCorrectionApproved,
    select: { name: "Customer", option: /New Customer/ },
    stepName: "", signLabel: "",
    request: { method: "put", url: "/samples/7/customer", headers: { ...standardHeaders, "If-Match": '"31"' }, body: { customerId: 29, reason: "x", expectedQaRequired: false } },
    render: (saved: () => void, close: () => void) => <ChangeCustomerDialog sample={sample} onSaved={saved} onClose={close} onWaiting={vi.fn()} />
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
  expect(screen.queryByRole("dialog", { name: /^Electronic signature/ })).toBeNull();
  await user.type(reason, "x ");
  const meaningText = action.action === "add laboratory" ? meanings.LaboratoryAdded : action.meaning;
  if (action.meaning && meaningText?.trim()) {
    await waitFor(() => expect(submit()).toHaveProperty("disabled", false));
    await user.click(submit());
  } else if (!action.meaning) {
    await waitFor(() => expect(submit()).toHaveProperty("disabled", false));
    await user.click(submit());
  }
  return { ...network, user, saved, close, dialog };
}

async function start(action: (typeof cases)[number], meanings?: Partial<typeof signatureMeanings>) {
  const { user, saved, close, dialog, ...network } = await openReceivingForm(action, meanings);
  let activeDialog = dialog;
  if (action.meaning) {
    activeDialog = within(await screen.findByRole("dialog", { name: new RegExp(`^Electronic signature\\s*${action.stepName}$`) }));
    await waitFor(() => expect(activeDialog.getByText("Signature meaning").nextElementSibling?.textContent).toBe(action.meaning));
    // The sentence the screen wrote itself is gone; the record and the reason that is sent are named.
    expect(activeDialog.queryByText(/creates that lab's test orders\./)).toBeNull();
    expect(activeDialog.getByText("Sample ID").nextElementSibling?.textContent).toBe("#7");
    expect(activeDialog.getByText(action.action === "void" ? "Reason for voiding" : "Reason").nextElementSibling?.textContent).toBe("x");
    // The signer card shows the printed name (none here, so the user name) and the user name.
    expect(activeDialog.getAllByText("receiver")).toHaveLength(2);
    await user.type(activeDialog.getByLabelText(/^Password/), "actor-pass");
    await user.click(activeDialog.getByRole("button", { name: action.signLabel }));
  } else {
    expect(screen.queryByRole("dialog", { name: /^Electronic signature/ })).toBeNull();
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

it.each(cases)("$action shows Sent for signature without reporting success on 202 Waiting", async action => {
  const { pending, saved, expectPending } = await start(action);
  pending[0](202, {
    data: {
      status: "Waiting",
      requestId: 77,
      deliveryWarning: null,
      request: { id: 77, version: 1, kind: "SampleVoid", status: "Waiting", requiredSigner: "Qa" }
    }
  });
  expect(await screen.findByText(/Sent for signature\. Nothing has changed yet\./)).toBeTruthy();
  expect(screen.queryByRole("dialog", { name: "QA correction approval" })).toBeNull();
  expect(saved).not.toHaveBeenCalled();
  expectPending();
});

it.each(cases)("$action shows a server refusal without opening QA", async action => {
  const { pending, requests, user, expectPending, activeDialog } = await start(action);
  pending[0](403, {
    errorDetails: [{ code: "Sample.UnrelatedRefusal" }],
    message: "The server refused this sample change."
  });
  expect(await activeDialog.findByText("The server refused this sample change.")).toBeTruthy();
  expect(screen.queryByRole("dialog", { name: "QA correction approval" })).toBeNull();
  if (action.meaning) {
    expect(activeDialog.getByLabelText(/^Password/)).toHaveProperty("value", "");
    await user.click(activeDialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Electronic signature/ })).toBeNull());
  }
  await expectPreservedForm(action);
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests).toStrictEqual([action.request]);
  expectPending();
});

const addLaboratory = cases[1];

it("blocks add-lab signing when LaboratoryAdded is blank", async () => {
  const { requests } = await openReceivingForm(addLaboratory, { ...signatureMeanings, LaboratoryAdded: "  " });
  expect(screen.queryByRole("dialog", { name: /^Electronic signature/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Sign & Add" })).toHaveProperty("disabled", true);
  await waitFor(() => expect(requests).toStrictEqual([]));
});
