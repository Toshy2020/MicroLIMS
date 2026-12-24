import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, isInaccessible, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import type { ProtocolDetail } from "../../services/stabilityService";
import { AmendmentDialog } from "./AmendmentDialog";
import { detail, renderStability } from "./testFixtures";

const originalAdapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
  apiClient.defaults.adapter = originalAdapter;
  vi.useRealTimers();
});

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
    if (method === "get") throw new Error(`Unexpected GET ${url}`);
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
  return { requests, pending };
}

const authHeaders = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

const protocolDetail: ProtocolDetail = {
  ...detail,
  conditions: [{ id: 31, storageConditionId: 8, conditionLabel: "25 C / 60% RH", pack: "Blister", orientation: "Upright", unitsPerPullSpare: 1 }]
};

it("GMP RISK (pinned): create amendment sends untrimmed reason without If-Match, keeps 60s refusal; save sends PUT with If-Match, checks pending, 60s refusal, and 200 changed", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter();
  const changed = vi.fn();
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  signInForTest(12);
  renderStability(<AmendmentDialog detail={protocolDetail} close={vi.fn()} changed={changed} />, ["Stability.Manage"]);

  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByRole("button", { name: "Save amendment" })).toHaveProperty("disabled", true);
  await user.type(dialog.getByLabelText("Reason", { exact: false }), "   ");
  expect(dialog.getByRole("button", { name: "Save amendment" })).toHaveProperty("disabled", true);
  await user.type(dialog.getByLabelText("Reason", { exact: false }), "Add condition change");
  expect(dialog.getByRole("button", { name: "Save amendment" })).toHaveProperty("disabled", false);

  await user.selectOptions(dialog.getByRole("combobox", { name: "Change" }), "discontinueConditions");
  await user.selectOptions(dialog.getByRole("combobox", { name: "Storage condition" }), "31");
  await user.click(dialog.getByRole("button", { name: "Add change to amendment" }));
  await user.click(dialog.getByRole("button", { name: "Save amendment" }));

  // 1) createAmendment POST -> 400 refusal kept 60s with reason kept
  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/stability/protocols/42/amendments",
    body: { reason: "   Add condition change" },
    headers: authHeaders
  });
  expect(net.requests[0].headers["If-Match"]).toBeUndefined();
  expect(dialog.getByRole("button", { name: "Save amendment" })).toHaveProperty("disabled", true);
  expect(dialog.getByRole("progressbar")).toBeTruthy();
  expect(changed).not.toHaveBeenCalled();

  net.pending[0].resolve(400, { message: "Another draft amendment is already open." });
  expect(await dialog.findByText("Another draft amendment is already open.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dialog.getByText("Another draft amendment is already open."))).toBe(false);
  expect(dialog.getByLabelText("Reason", { exact: false })).toHaveProperty("value", "   Add condition change");

  // Retry create -> full request check -> 200 -> triggers saveAmendment PUT
  await user.click(dialog.getByRole("button", { name: "Save amendment" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual(net.requests[0]);
  expect(dialog.getByRole("button", { name: "Save amendment" })).toHaveProperty("disabled", true);

  net.pending[1].resolve(200, {
    data: {
      id: 9,
      protocolId: 42,
      number: 1,
      reason: "   Add condition change",
      change: {},
      status: "Draft",
      authoredByUserId: null,
      authoredAtUtc: null,
      authorSignatureId: null,
      approvedByUserId: null,
      approvedAtUtc: null,
      approvalSignatureId: null,
      version: 7
    }
  });

  await waitFor(() => expect(net.requests).toHaveLength(3));
  expect(net.requests[2]).toStrictEqual({
    method: "put",
    url: "/stability/protocols/amendments/9/draft",
    body: { discontinueConditions: [31] },
    headers: { ...authHeaders, "If-Match": '"7"' }
  });
  expect(dialog.getByRole("button", { name: "Save amendment" })).toHaveProperty("disabled", true);
  expect(dialog.getByRole("progressbar")).toBeTruthy();
  expect(changed).not.toHaveBeenCalled();

  // Reachable 400 validation refusal on saveAmendment (StabilityAmendmentService.cs:155) -> retry on version 7 succeeds
  net.pending[2].resolve(400, { message: "Choose distinct, active conditions and time points of this protocol." });
  expect(await dialog.findByText("Choose distinct, active conditions and time points of this protocol.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dialog.getByText("Choose distinct, active conditions and time points of this protocol."))).toBe(false);
  expect(changed).not.toHaveBeenCalled();

  // Retry saveAmendment PUT (already created=9) -> full request check -> 200 -> changed()
  await user.click(dialog.getByRole("button", { name: "Save amendment" }));
  await waitFor(() => expect(net.requests).toHaveLength(4));
  expect(net.requests[3]).toStrictEqual({
    method: "put",
    url: "/stability/protocols/amendments/9/draft",
    body: { discontinueConditions: [31] },
    headers: { ...authHeaders, "If-Match": '"7"' }
  });
  expect(dialog.getByRole("button", { name: "Save amendment" })).toHaveProperty("disabled", true);
  net.pending[3].resolve(200, {
    data: {
      id: 9,
      protocolId: 42,
      number: 1,
      reason: "   Add condition change",
      change: { discontinueConditions: [31] },
      status: "Draft",
      authoredByUserId: null,
      authoredAtUtc: null,
      authorSignatureId: null,
      approvedByUserId: null,
      approvedAtUtc: null,
      approvalSignatureId: null,
      version: 8
    }
  });
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
});

it("separates real 409 stale-version refusal from reloaded retry with fresh If-Match version", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter();
  const changed = vi.fn();
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const staleAmendment = {
    id: 9,
    protocolId: 42,
    number: 1,
    reason: "Update conditions",
    change: {},
    status: "Draft" as const,
    authoredByUserId: null,
    authoredAtUtc: null,
    authorSignatureId: null,
    approvedByUserId: null,
    approvedAtUtc: null,
    approvalSignatureId: null,
    version: 7
  };

  signInForTest(12);
  const { unmount } = renderStability(
    <AmendmentDialog detail={protocolDetail} amendment={staleAmendment} close={vi.fn()} changed={changed} />,
    ["Stability.Manage"]
  );
  const dlg1 = within(await screen.findByRole("dialog"));
  await user.selectOptions(dlg1.getByRole("combobox", { name: "Change" }), "discontinueConditions");
  await user.selectOptions(dlg1.getByRole("combobox", { name: "Storage condition" }), "31");
  await user.click(dlg1.getByRole("button", { name: "Save amendment" }));
  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "put",
    url: "/stability/protocols/amendments/9/draft",
    body: { discontinueConditions: [31] },
    headers: { ...authHeaders, "If-Match": '"7"' }
  });
  net.pending[0].resolve(409, { message: "The stability record changed. Reload before submitting again." });
  expect(await dlg1.findByText("The stability record changed. Reload before submitting again.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dlg1.getByText("The stability record changed. Reload before submitting again."))).toBe(false);
  expect(changed).not.toHaveBeenCalled();
  unmount();

  // Reloaded amendment carries fresh version 8 -> PUT sends If-Match: "8" -> 200
  signInForTest(12);
  renderStability(
    <AmendmentDialog detail={protocolDetail} amendment={{ ...staleAmendment, version: 8 }} close={vi.fn()} changed={changed} />,
    ["Stability.Manage"]
  );
  const dlg2 = within(await screen.findByRole("dialog"));
  await user.selectOptions(dlg2.getByRole("combobox", { name: "Change" }), "discontinueConditions");
  await user.selectOptions(dlg2.getByRole("combobox", { name: "Storage condition" }), "31");
  await user.click(dlg2.getByRole("button", { name: "Save amendment" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual({
    method: "put",
    url: "/stability/protocols/amendments/9/draft",
    body: { discontinueConditions: [31] },
    headers: { ...authHeaders, "If-Match": '"8"' }
  });
  net.pending[1].resolve(200, { data: { ...staleAmendment, change: { discontinueConditions: [31] }, version: 9 } });
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
});
