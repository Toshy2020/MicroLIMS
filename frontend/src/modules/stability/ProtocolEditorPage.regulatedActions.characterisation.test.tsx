import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, isInaccessible, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { ProtocolEditorPage } from "./ProtocolEditorPage";
import { detail, storage } from "./testFixtures";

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

function installAdapter(overrideDetail = detail) {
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
    if (method === "get") {
      if (url === "/items") {
        return Promise.resolve(
          reply(200, {
            data: [{ id: 3, name: "Paracetamol Tablets", code: "FP-01", category: "FinishedProduct", sopNumber: "SOP-1", isActive: true, assignedTests: [], specifications: [] }]
          })
        );
      }
      if (url === "/org/my-sections") {
        return Promise.resolve(
          reply(200, {
            data: [{ sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical", departmentId: 1, departmentCode: "QC", departmentName: "QC" }]
          })
        );
      }
      if (url === "/stability/protocols/42") return Promise.resolve(reply(200, { data: overrideDetail }));
      if (url === "/stability/protocols/88") {
        return Promise.resolve(
          reply(200, {
            data: {
              ...overrideDetail,
              protocol: { ...overrideDetail.protocol, id: 88, number: "STB-2031-0088" }
            }
          })
        );
      }
      if (url === "/stability/storage-conditions") return Promise.resolve(reply(200, { data: [storage] }));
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
  return { requests, pending };
}

const stdHeaders = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

function renderEditor(path: string) {
  signInForTest(12);
  localStorage.setItem("microlims_username", "sec");
  localStorage.setItem("microlims_full_name", "Sam Section");
  localStorage.setItem("microlims_permissions", JSON.stringify(["Stability.Manage", "Stability.View"]));
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/stability/studies/new" element={<ProtocolEditorPage />} />
            <Route path="/stability/studies/:id/edit" element={<ProtocolEditorPage />} />
            <Route path="/stability/studies/:id" element={<div>Protocol landing</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

it("GMP RISK (pinned): create protocol sends untrimmed title/reason without If-Match, keeps 60s 400 refusal, and navigates on 200", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter();
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderEditor("/stability/studies/new");

  expect(await screen.findByRole("button", { name: "Create draft" })).toHaveProperty("disabled", true);
  await user.type(screen.getByLabelText(/^Title/i), "  Long-term study  ");
  await user.selectOptions(screen.getByRole("combobox", { name: /^Item/i }), "3");
  await user.selectOptions(screen.getByRole("combobox", { name: /^Laboratory section/i }), "2");
  await user.type(screen.getByLabelText(/^Reason/i), "  Annual programme  ");
  expect(screen.getByRole("button", { name: "Create draft" })).toHaveProperty("disabled", false);
  await user.click(screen.getByRole("button", { name: "Create draft" }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  // GMP RISK (pinned): Production code sends raw title and reason untrimmed
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/stability/protocols",
    body: {
      title: "  Long-term study  ",
      itemId: 3,
      sectionId: 2,
      studyType: "LongTerm",
      reason: "  Annual programme  "
    },
    headers: stdHeaders
  });
  expect(net.requests[0].headers["If-Match"]).toBeUndefined();
  expect(screen.getByRole("button", { name: "Create draft" })).toHaveProperty("disabled", true);

  net.pending[0].resolve(400, { message: "Choose an active finished product." });
  expect(await screen.findByText("Choose an active finished product.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(screen.getByText("Choose an active finished product."))).toBe(false);
  expect(screen.getByLabelText(/^Title/i)).toHaveProperty("value", "  Long-term study  ");
  expect(screen.getByLabelText(/^Reason/i)).toHaveProperty("value", "  Annual programme  ");

  await user.click(screen.getByRole("button", { name: "Create draft" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual(net.requests[0]);
  expect(screen.getByRole("button", { name: "Create draft" })).toHaveProperty("disabled", true);
  net.pending[1].resolve(200, { data: { ...detail.protocol, id: 88, number: "STB-2031-0088" } });
  expect(await screen.findByRole("heading", { name: /STB-2031-0088/i })).toBeTruthy();
});

it("save draft blocks non-Draft protocols with visible gate; Draft enables save, sends PUT with If-Match, keeps 60s refusal, and navigates on 200", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const lockedNet = installAdapter({ ...detail, protocol: { ...detail.protocol, status: "Authored" } });
  const { unmount } = renderEditor("/stability/studies/42/edit");
  expect(await screen.findByText("Only a draft protocol can be edited.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
  expect(lockedNet.requests).toEqual([]);
  unmount();

  const net = installAdapter(detail);
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderEditor("/stability/studies/42/edit");
  await user.click(await screen.findByRole("button", { name: "Add batch" }));
  await user.type(screen.getByLabelText("Batch number", { exact: false }), "LOT-01");
  await user.click(screen.getByRole("button", { name: "Add condition" }));
  await user.selectOptions(screen.getByRole("combobox", { name: "Storage condition, Condition 1" }), "8");
  await user.type(screen.getByRole("textbox", { name: "Pack, Condition 1" }), "Blister");
  await user.click(screen.getByRole("button", { name: "Add time point" }));
  await user.clear(screen.getByRole("spinbutton", { name: "Months, Condition 1, time point 1" }));
  await user.type(screen.getByRole("spinbutton", { name: "Months, Condition 1, time point 1" }), "6");
  await user.clear(screen.getByRole("spinbutton", { name: "Units required, Condition 1, time point 1" }));
  await user.type(screen.getByRole("spinbutton", { name: "Units required, Condition 1, time point 1" }), "3");
  await user.click(screen.getByRole("combobox", { name: /^Tests, Condition 1, time point 1/ }));
  await user.click(screen.getByRole("option", { name: "ASSAY" }));
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Save draft" }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "put",
    url: "/stability/protocols/42/draft",
    body: {
      batches: [{ batchNumber: "LOT-01", mfgDate: null, expDate: null, batchSize: null, packagingDescription: null }],
      conditions: [
        {
          storageConditionId: 8,
          pack: "Blister",
          orientation: null,
          unitsPerPullSpare: 0,
          timePoints: [{ months: 6, windowDaysBefore: 0, windowDaysAfter: 0, unitsRequired: 3, testCodes: ["ASSAY"] }]
        }
      ]
    },
    headers: { ...stdHeaders, "If-Match": '"19"' }
  });
  expect(screen.getByRole("button", { name: "Save draft" })).toHaveProperty("disabled", true);
  expect(screen.queryByText("Protocol landing")).toBeNull();

  net.pending[0].resolve(409, { message: "Draft changed by another user." });
  expect(await screen.findByText("Draft changed by another user.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(screen.getByText("Draft changed by another user."))).toBe(false);
  expect(screen.getByLabelText("Batch number", { exact: false })).toHaveProperty("value", "LOT-01");

  await user.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual(net.requests[0]);
  expect(screen.getByRole("button", { name: "Save draft" })).toHaveProperty("disabled", true);
  expect(screen.queryByText("Protocol landing")).toBeNull();
  net.pending[1].resolve(200, { data: { ...detail.protocol, version: 20 } });
  expect(await screen.findByText("Protocol landing")).toBeTruthy();
});
