import { AxiosError, AxiosHeaders } from "axios";
import { act, cleanup, isInaccessible, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../../contexts/AuthContext";
import { apiClient } from "../../../services/apiClient";
import { signInForTest } from "../../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { TestMasterPage } from "./TestMasterPage";
const section = { sectionId: 1, sectionCode: "FP", sectionName: "Finished Product", departmentId: 1,
  departmentCode: "QC", departmentName: "Quality Control" };
const definition = {
  id: 51, version: 19, code: "PH", displayName: "pH test", isActive: true, workflowType: "Measurement", sectionId: 1
};
const adapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  apiClient.defaults.adapter = adapter;
});

const request = {
  method: "put", url: "/masterdata/test-definitions/51/freeze", body: undefined,
  headers: { Accept: "application/json, text/plain, */*", Authorization: "Bearer h.e30=.s",
    "Content-Type": "application/x-www-form-urlencoded", "If-Match": '"19"', "X-Change-Reason": "Method%20replaced%20%26%20verified" }
};
const approvedRequest = { ...request, headers: { ...request.headers, "X-Change-Control": "CC-2026-17" } };
const firstServerMessage = "Select an approved change control for this laboratory.";
const retryServerMessage = "CC-2026-17 does not cover this record.";
const firstRefusal = "This laboratory requires an approved change control for this change.";
const retryRefusal = "Change control CC-2026-17 does not list this record.";
const unrelated = "The record is still referenced by open work.";

function mount(required: boolean) {
  const writes: unknown[] = [];
  const replies: ((status: number, data: object) => void)[] = [];
  let saved = false;
  apiClient.defaults.adapter = async config => {
    let status = 200;
    let data: object;
    if (config.method === "get") {
      const lookups: Record<string, object> = {
        "/org/sections": [section], "/org/my-sections": [section],
        "/masterdata/test-definitions": [{ ...definition, isActive: !saved, version: saved ? 20 : 19 }],
        "/quality/section-settings/1": { sectionId: 1, changeControlRequired: required, version: 1 },
        "/quality/records": { items: [] },

      };
      data = { data: lookups[config.url ?? ""] ?? (config.url?.includes("usage") ? { openWorkCount: 0, historicalCount: 0, lines: [] } : []) };
    } else {
      writes.push({ method: config.method, url: config.url, body: config.data, headers: { ...config.headers.toJSON() } });
      [status, data] = await new Promise<[number, object]>(resolve => {
        replies.push((code, payload) => resolve([code, payload]));
      });
      saved = status < 400;
    }
    const response = { config, status, data, statusText: String(status), headers: new AxiosHeaders() };
    if (status >= 400) throw new AxiosError("Request failed", undefined, config, undefined, response);
    return response;
  };
  signInForTest(19);
  localStorage.setItem("microlims_username", "section-head");
  localStorage.setItem("microlims_permissions", JSON.stringify(["MasterData.Manage", "Sections.ViewAll"]));
  render(<PinnedLightTheme><MemoryRouter><AuthProvider>
    <TestMasterPage lab="fp" area="fp" />
  </AuthProvider></MemoryRouter></PinnedLightTheme>);
  return { writes, replies, user: userEvent.setup({ advanceTimers: vi.advanceTimersByTime }) };
}

it.each(["up-front", "retry succeeds", "retry refused", "cancel", "unrelated refusal"] as const)(
  "test freeze pins the %s gate flow", async outcome => {
    vi.useFakeTimers();
    // Testing Library detects fake timers through Jest's timer API.
    vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
    const { writes, replies, user } = mount(outcome === "up-front");
    await user.click(await screen.findByRole("button", { name: /Row actions/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Freeze" }));
    const reasonLabel = /Reason for change/i;
    const initialAction = "Freeze";
    const reason = await screen.findByRole("textbox", { name: reasonLabel });
    await user.type(reason, " Method replaced & verified ");
    await user.click(screen.getByRole("button", { name: initialAction }));
    const gateName = "Change control needed";
    const prompt = () => within(screen.getByRole("dialog", { name: gateName }));
    const waitForActionToSettle = () => waitFor(() =>
      expect(screen.getByRole("button", { name: initialAction })).toHaveProperty("disabled", false)
    );
    const expectGateRefusalToPersist = async (message: string) => {
      expect(isInaccessible(await prompt().findByText(message))).toBe(false);
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(isInaccessible(prompt().getByText(message))).toBe(false);
    };
    const pending = () => {
      expect(within(screen.getByRole("table", { hidden: true })).getByText("Active").textContent).toBe("Active");
      expect(screen.queryByText('Test "PH" frozen.')).toBeNull();
      expect(screen.getByRole("textbox", { name: reasonLabel })).toHaveProperty("value", " Method replaced & verified ");
      expect(screen.getByRole("button", { name: initialAction })).toHaveProperty("disabled", true);
      expect(screen.queryByRole("dialog", { name: gateName })).toBeNull();
    };

    if (outcome !== "up-front") {
      await waitFor(() => expect(writes).toHaveLength(1));
      expect(writes).toStrictEqual([request]);
      pending();
      if (outcome === "unrelated refusal") {
        replies[0](400, { message: unrelated, errorDetails: [{ code: "MasterData.InUse", message: unrelated }] });
        expect(isInaccessible(await screen.findByText(unrelated))).toBe(false);
        await act(() => vi.advanceTimersByTimeAsync(10_000));
        expect(isInaccessible(screen.getByText(unrelated))).toBe(false);
        await waitForActionToSettle();
        expect(screen.queryByRole("dialog", { name: gateName })).toBeNull();
        expect(screen.getByRole("textbox", { name: reasonLabel })).toHaveProperty("value", " Method replaced & verified ");
        expect(writes).toHaveLength(1);
        return;
      }
      replies[0](400, { message: firstServerMessage, errorDetails: [
        { code: "ChangeControl.GateRequired", message: firstServerMessage }
      ] });
    }
    await screen.findByRole("dialog", { name: gateName });
    const beforeSelection = outcome === "up-front" ? [] : [request];
    expect(writes).toStrictEqual(beforeSelection);
    if (outcome !== "up-front") await expectGateRefusalToPersist(firstRefusal);
    if (outcome === "cancel") {
      await user.click(prompt().getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: gateName })).toBeNull());
      await waitForActionToSettle();
      expect(screen.getByRole("textbox", { name: reasonLabel })).toHaveProperty("value", " Method replaced & verified ");
      expect(writes).toStrictEqual(beforeSelection);
      return;
    }
    await user.type(prompt().getByRole("combobox", { name: "Approved change control" }), "cc-2026-17");
    await user.click(prompt().getByRole("button", { name: outcome === "up-front" ? "Save with this change control" : "Retry with this change control" }));
    await waitFor(() => expect(writes).toHaveLength(beforeSelection.length + 1));
    expect(writes).toStrictEqual([...beforeSelection, approvedRequest]);
    await waitFor(pending);
    if (outcome === "retry refused") {
      replies[1](400, { message: retryServerMessage, errorDetails: [
        { code: "ChangeControl.GateRecordNotListed", message: retryServerMessage, params: { number: "CC-2026-17" } }
      ] });
      await screen.findByRole("dialog", { name: gateName });
      await expectGateRefusalToPersist(retryRefusal);
      expect(prompt().getByRole("combobox", { name: "Approved change control" })).toHaveProperty("value", "CC-2026-17");
      await user.click(prompt().getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: gateName })).toBeNull());
      await waitForActionToSettle();
      expect(screen.getByRole("textbox", { name: reasonLabel })).toHaveProperty("value", " Method replaced & verified ");
    } else {
      replies[beforeSelection.length](200, { data: { ...definition, isActive: false, version: 20 } });
      await waitFor(() => expect(screen.queryByRole("textbox", { name: reasonLabel })).toBeNull());
      await user.click(await screen.findByRole("button", { name: /Row actions/ }));
      expect(isInaccessible(await screen.findByRole("menuitem", { name: "Unfreeze" }))).toBe(false);
    }
    expect(writes).toStrictEqual([...beforeSelection, approvedRequest]);
  }
);
