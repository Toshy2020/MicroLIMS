import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../../contexts/AuthContext";
import { apiClient } from "../../../services/apiClient";
import { signInForTest } from "../../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import type { SampleRecord } from "../types/receivingTypes";
import { EditSampleDetailsDialog } from "./EditSampleDetailsDialog";

const sample: SampleRecord = {
  sampleId: 8, version: 47, referenceNumber: "W-8", displayName: "Water receipt",
  category: "Water", departmentId: null, machineId: null, waterDepartmentId: 11,
  productionStage: null, causeOfTesting: "Routine", causeOfTestingId: 14, batchNumber: null,
  controlNumber: "Old control", status: "Received", preparationStatus: "Pending",
  receivedAt: "2026-11-01T09:00:00Z", sampledBy: " Original sampler ",
  storageCondition: "Refrigerator", storageTimeHours: 2, canEditDetails: true, assignedTests: []
};
const originalAdapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  localStorage.clear();
  apiClient.defaults.adapter = originalAdapter;
});

it.each(["saved", "409", "409 without a server message"] as const)("pins the signed correction and handles %s", async outcome => {
  const requests: unknown[] = [];
  let respond!: (result: { status: number; data: object }) => void;
  const write = new Promise<{ status: number; data: object }>(resolve => { respond = resolve; });
  apiClient.defaults.adapter = async config => {
    const lookups: Record<string, object> = {
      "/masterdata/causes-of-testing": [{ id: 14, name: "Routine" }],
      "/masterdata/samplers": [{ id: 1, name: "Original sampler" }],
      "/masterdata/water-departments": [{ id: 11, name: "Water department" }],
      "/signature-meanings": { SampleCorrected: "I confirm these corrections to the sample record are accurate and justified." }
    };
    let status = 200;
    let data: object = { data: lookups[config.url ?? ""] };
    if (config.method !== "get") {
      requests.push({ method: config.method, url: config.url, headers: { ...config.headers.toJSON() }, body: JSON.parse(config.data) });
      ({ status, data } = await write);
    } else if (!lookups[config.url ?? ""]) {
      throw new Error(`Unexpected GET ${config.url}`);
    }
    const response: AxiosResponse = { config, status, data, statusText: String(status), headers: new AxiosHeaders() };
    if (status >= 400) throw new AxiosError("Request failed", undefined, config, undefined, response);
    return response;
  };

  const user = userEvent.setup();
  const onSuccess = vi.fn();
  const onClose = vi.fn();
  signInForTest(8);
  localStorage.setItem("microlims_username", "receiver");
  render(<PinnedLightTheme><MemoryRouter><AuthProvider>
    <EditSampleDetailsDialog open sample={sample} onSuccess={onSuccess} onClose={onClose} />
  </AuthProvider></MemoryRouter></PinnedLightTheme>);
  const edit = within(await screen.findByRole("dialog", { name: /Edit Sample Details/ }));
  const control = edit.getByRole("textbox", { name: "Control Number" });
  const hours = edit.getByRole("spinbutton", { name: "Storage Time (hours)" });
  const reason = edit.getByRole("textbox", { name: "Reason for Correction" });
  const signAndSave = () => edit.getByRole("button", { name: "Sign & Save" });
  await user.clear(control);
  await user.type(control, " New control ");
  await user.clear(hours);
  await user.type(hours, "3.5");
  await user.type(edit.getByRole("textbox", { name: "Sample Quantity" }), "   ");
  await user.type(reason, "   ");
  expect(signAndSave()).toHaveProperty("disabled", true);
  await waitFor(() => expect(requests).toHaveLength(0));
  expect(requests).toStrictEqual([]);
  expect(screen.queryByRole("dialog", { name: /Electronic signature/ })).toBeNull();
  await user.type(reason, "x ");
  await user.click(signAndSave());
  const signature = () => within(screen.getByRole("dialog", { name: /Electronic signature/ }));
  expect(await signature().findByText("I confirm these corrections to the sample record are accurate and justified.")).toBeTruthy();
  expect(signature().getByText("W-8")).toBeTruthy();
  expect(signature().getByText("Water receipt")).toBeTruthy();
  expect(signature().getByText("Old control → New control")).toBeTruthy();
  expect(signature().getByText("2 → 3.5")).toBeTruthy();
  expect(signature().getByText("x")).toBeTruthy();
  await user.type(signature().getByLabelText(/^Password/), "cancelled-pass");
  await user.click(signature().getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: /Electronic signature/ })).toBeNull());
  await waitFor(() => expect(requests).toHaveLength(0));
  expect(requests).toStrictEqual([]);
  expect(control).toHaveProperty("value", " New control ");
  await user.click(await edit.findByRole("button", { name: "Sign & Save" }));
  const password = signature().getByLabelText(/^Password/);
  expect(password).toHaveProperty("value", "");
  await user.type(password, "actor-pass");
  await user.click(signature().getByRole("button", { name: "Sign and save" }));
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests).toStrictEqual([{
    method: "put", url: "/samples/8/correct",
    headers: { Accept: "application/json, text/plain, */*", "Content-Type": "application/json", Authorization: "Bearer h.e30=.s", "If-Match": '"47"' },
    body: {
      reason: "x", password: "actor-pass", controlNumber: "New control", sampledBy: "Original sampler",
      causeOfTestingId: 14, batchNumber: null, mfgDate: null, expDate: null, sampleQuantity: null,
      productionStage: null, previousProductName: null, previousProductBatchNumber: null,
      storageCondition: "Refrigerator", storageTimeHours: 3.5, itemId: null, waterDepartmentId: 11,
      departmentId: null, machineId: null, grade: null
    }
  }]);
  expect(signature().getByRole("button", { name: /Signing/ })).toHaveProperty("disabled", true);
  expect(onSuccess).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();

  if (outcome !== "saved") {
    const message = "This record was changed by someone else while you were working on it. Nothing was saved - reload it and make your change again.";
    const hasServerMessage = outcome === "409";
    respond({ status: 409, data: hasServerMessage ? { message } : {} });
    expect(await signature().findByText(hasServerMessage ? message : "Signature failed.")).toBeTruthy();
    expect(signature().getByLabelText(/^Password/)).toHaveProperty("value", "");
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await user.click(signature().getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Electronic signature/ })).toBeNull());
    expect({
      control: (edit.getByRole("textbox", { name: "Control Number" }) as HTMLInputElement).value,
      hours: (edit.getByRole("spinbutton", { name: "Storage Time (hours)" }) as HTMLInputElement).value,
      reason: (edit.getByRole("textbox", { name: "Reason for Correction" }) as HTMLInputElement).value
    }).toStrictEqual({ control: " New control ", hours: "3.5", reason: "   x " });
    expect(requests).toHaveLength(1);
  } else {
    respond({ status: 200, data: { data: sample } });
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Electronic signature/ })).toBeNull());
  }
});
