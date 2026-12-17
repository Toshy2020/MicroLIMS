import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, isInaccessible, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import type { RetainedSampleSummaryDto } from "../../services/retentionService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { WithdrawDialog } from "./WithdrawDialog";

const originalAdapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
  apiClient.defaults.adapter = originalAdapter;
  vi.useRealTimers();
});

const sample: RetainedSampleSummaryDto = {
  id: 10,
  number: "RS-2026-00010",
  sampleId: 100,
  sampleReferenceNumber: "FP-2026-0100",
  sampleCategory: "FinishedProduct",
  itemName: "Paracetamol 500 mg",
  batchNumber: "B-42",
  controlNumber: "CTRL-10",
  initialQuantity: 50,
  remainingQuantity: 40,
  unit: "g",
  locationId: 2,
  locationCode: "BX-01",
  locationName: "Box A",
  position: "A1",
  status: "InStorage",
  retentionEndDate: "2027-06-30",
  lastCheckedOutAtUtc: null,
  lastCheckedOutByUserId: null,
  lastCheckedOutByName: null,
  createdAtUtc: "2026-06-30T10:00:00Z",
  version: 4,
  sectionId: 2
};

interface CapturedRequest {
  method: string;
  url: string;
  body: unknown;
  headers: Record<string, unknown>;
}

interface PendingWrite {
  resolve: (status: number, data: object) => void;
}

function installAdapter() {
  const requests: CapturedRequest[] = [];
  const pending: PendingWrite[] = [];
  const gets: string[] = [];
  apiClient.defaults.adapter = (config) => {
    const reply = (status: number, data: object): AxiosResponse => ({
      config,
      data,
      status,
      statusText: String(status),
      headers: new AxiosHeaders()
    });
    const url = config.url ?? "";
    const method = (config.method ?? "get").toLowerCase();
    if (method === "get") {
      gets.push(url);
      if (url === "/oos-investigations/for-sample/100") {
        return Promise.resolve(reply(200, { data: [{ id: 55, kind: "Oos", number: "OOS-2026-0001", status: "Open" }] }));
      }
      throw new Error(`Unexpected GET ${url}`);
    }
    const body = config.data ? JSON.parse(config.data) : undefined;
    requests.push({ method, url, body, headers: { ...config.headers.toJSON() } });
    return new Promise((resolve, reject) => {
      pending.push({
        resolve: (status, data) => {
          const response = reply(status, data);
          if (status < 400) resolve(response);
          else reject(new AxiosError("Request failed", undefined, config, undefined, response));
        }
      });
    });
  };
  return { requests, pending, gets };
}

const authHeaders = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

function renderDialog(overrideSample: RetainedSampleSummaryDto = sample) {
  signInForTest(7);
  localStorage.setItem("microlims_username", "receiver");
  localStorage.setItem("microlims_full_name", "Sam Section");
  localStorage.setItem("microlims_permissions", JSON.stringify(["Retention.Move", "Oos.View"]));
  const onClose = vi.fn();
  const onSuccess = vi.fn();
  const rendered = render(
    <PinnedLightTheme>
      <AuthProvider>
        <WithdrawDialog open sample={overrideSample} onClose={onClose} onSuccess={onSuccess} />
      </AuthProvider>
    </PinnedLightTheme>
  );
  return { onClose, onSuccess, ...rendered };
}

it("blocks withdraw with visible gate reason when disposal-locked and enforces whitespace/zero boundaries; negative control enables submit", async () => {
  const lockedNet = installAdapter();
  const user = userEvent.setup();
  const { unmount } = renderDialog({ ...sample, status: "DisposalRequested" });
  const lockedDialog = within(await screen.findByRole("dialog"));
  await waitFor(() => expect(lockedNet.gets).toContain("/oos-investigations/for-sample/100"));
  await waitFor(() =>
    expect((lockedDialog.getByLabelText(/OOS investigation/i) as HTMLSelectElement).options.length).toBeGreaterThan(1)
  );
  expect(await lockedDialog.findByText(/Disposal has been requested or completed/i)).toBeTruthy();
  await user.type(lockedDialog.getByLabelText(/Quantity/i), "2.5");
  await user.type(lockedDialog.getByLabelText(/Purpose \/ reason/i), "retest");
  expect(lockedDialog.getByRole("button", { name: "Record withdrawal" })).toHaveProperty("disabled", true);
  expect(lockedNet.requests).toEqual([]);
  unmount();

  const net = installAdapter();
  renderDialog(sample);
  const dialog = within(await screen.findByRole("dialog"));
  await waitFor(() => expect(net.gets).toContain("/oos-investigations/for-sample/100"));
  await waitFor(() =>
    expect((dialog.getByLabelText(/OOS investigation/i) as HTMLSelectElement).options.length).toBeGreaterThan(1)
  );
  await user.type(dialog.getByLabelText(/Quantity/i), "0");
  await user.type(dialog.getByLabelText(/Purpose \/ reason/i), "   ");
  expect(dialog.getByRole("button", { name: "Record withdrawal" })).toHaveProperty("disabled", true);
  await user.clear(dialog.getByLabelText(/Quantity/i));
  await user.type(dialog.getByLabelText(/Quantity/i), "2.5");
  expect(dialog.getByRole("button", { name: "Record withdrawal" })).toHaveProperty("disabled", true);
  await user.type(dialog.getByLabelText(/Purpose \/ reason/i), "retest");
  expect(dialog.getByRole("button", { name: "Record withdrawal" })).toHaveProperty("disabled", false);
  expect(net.requests).toEqual([]);
});

it("withdraw sends exact POST with If-Match, enforces 1000/1001 trimmed reason, optional OOS id; stays pending and keeps 60s refusal + inputs", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter();
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const { onSuccess } = renderDialog();
  const dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByLabelText(/Quantity/i), "2.5");
  const overReason = "W".repeat(1001);
  await user.click(dialog.getByLabelText(/Purpose \/ reason/i));
  await user.paste(overReason);
  await waitFor(() =>
    expect((dialog.getByLabelText(/OOS investigation/i) as HTMLSelectElement).options.length).toBeGreaterThan(1)
  );
  await user.selectOptions(dialog.getByLabelText(/OOS investigation/i), "55");
  await user.click(dialog.getByRole("button", { name: "Record withdrawal" }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/retention/samples/10/withdraw",
    body: { quantity: 2.5, reason: overReason, oosInvestigationId: 55 },
    headers: { ...authHeaders, "If-Match": '"4"' }
  });
  expect(onSuccess).not.toHaveBeenCalled();
  expect(dialog.getByRole("button", { name: "Record withdrawal" })).toHaveProperty("disabled", true);
  expect(dialog.getByRole("progressbar")).toBeTruthy();

  net.pending[0].resolve(400, { message: "Enter a reason of up to 1,000 characters." });
  expect(await dialog.findByText("Enter a reason of up to 1,000 characters.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dialog.getByText("Enter a reason of up to 1,000 characters."))).toBe(false);
  expect(dialog.getByLabelText(/Quantity/i)).toHaveProperty("value", "2.5");
  expect(dialog.getByLabelText(/Purpose \/ reason/i)).toHaveProperty("value", overReason);
  expect(onSuccess).not.toHaveBeenCalled();

  const exactReason = "W".repeat(1000);
  await user.clear(dialog.getByLabelText(/Purpose \/ reason/i));
  await user.click(dialog.getByLabelText(/Purpose \/ reason/i));
  await user.paste(`  ${exactReason}  `);
  await user.click(dialog.getByRole("button", { name: "Record withdrawal" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual({
    method: "post",
    url: "/retention/samples/10/withdraw",
    body: { quantity: 2.5, reason: exactReason, oosInvestigationId: 55 },
    headers: { ...authHeaders, "If-Match": '"4"' }
  });
  expect(dialog.getByRole("button", { name: "Record withdrawal" })).toHaveProperty("disabled", true);
  net.pending[1].resolve(200, { data: { summary: { ...sample, remainingQuantity: 37.5, version: 5 }, events: [] } });
  await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
});
