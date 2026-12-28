import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, isInaccessible, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { Toaster } from "sonner";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import type { RetentionRuleDto } from "../../services/retentionService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { RulesPage } from "./RulesPage";

const originalAdapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
  apiClient.defaults.adapter = originalAdapter;
  vi.useRealTimers();
});

const baseRule: RetentionRuleDto = {
  id: 5,
  sectionId: 2,
  category: "FinishedProduct",
  itemId: null,
  basis: "MonthsAfterReceipt",
  months: 24,
  isActive: true,
  version: 2
};

interface CapturedRequest {
  method: string;
  url: string;
  body: unknown;
  headers: Record<string, unknown>;
}

interface PendingWrite {
  resolve: (status: number, data: object | number) => void;
}

function installAdapter(initialRules: RetentionRuleDto[] = [baseRule]) {
  const requests: CapturedRequest[] = [];
  const pending: PendingWrite[] = [];
  let rules = initialRules;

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
      if (url === "/retention/rules") return Promise.resolve(reply(200, { data: rules }));
      if (url === "/org/my-sections") {
        return Promise.resolve(
          reply(200, {
            data: [{ sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical", departmentId: 1, departmentCode: "QC", departmentName: "QC" }]
          })
        );
      }
      if (url === "/items") return Promise.resolve(reply(200, { data: [] }));
      throw new Error(`Unexpected GET ${url}`);
    }
    const body = config.data ? JSON.parse(config.data) : undefined;
    requests.push({ method, url, body, headers: { ...config.headers.toJSON() } });
    return new Promise((resolve, reject) => {
      pending.push({
        resolve: (status, data) => {
          const response = reply(status, typeof data === "number" ? { data } : data);
          if (status < 400) resolve(response);
          else reject(new AxiosError("Request failed", undefined, config, undefined, response));
        }
      });
    });
  };
  return {
    requests,
    pending,
    setRules: (next: RetentionRuleDto[]) => {
      rules = next;
    }
  };
}

const stdHeaders = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

function renderPage() {
  signInForTest(7);
  localStorage.setItem("microlims_username", "sec");
  localStorage.setItem("microlims_full_name", "Sam Section");
  localStorage.setItem("microlims_permissions", JSON.stringify(["Retention.Manage"]));
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter>
          <Toaster />
          <RulesPage />
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

it("create rule validates 1..600 months boundary, sends exact POST without If-Match, keeps 60s refusal + inputs, and displays server values", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter([]);
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderPage();
  await user.click(await screen.findByRole("button", { name: "New rule" }));
  const dlg = within(await screen.findByRole("dialog", { name: "New retention rule" }));

  await user.clear(dlg.getByRole("spinbutton", { name: /Months/i }));
  await user.type(dlg.getByRole("spinbutton", { name: /Months/i }), "0");
  expect(dlg.getByRole("button", { name: "Create rule" })).toHaveProperty("disabled", true);
  await user.clear(dlg.getByRole("spinbutton", { name: /Months/i }));
  await user.type(dlg.getByRole("spinbutton", { name: /Months/i }), "601");
  expect(dlg.getByRole("button", { name: "Create rule" })).toHaveProperty("disabled", true);
  await user.clear(dlg.getByRole("spinbutton", { name: /Months/i }));
  await user.type(dlg.getByRole("spinbutton", { name: /Months/i }), "36");
  expect(dlg.getByRole("button", { name: "Create rule" })).toHaveProperty("disabled", false);

  await user.selectOptions(dlg.getByRole("combobox", { name: /Sample category/i }), "RawMaterial");
  await user.selectOptions(dlg.getByRole("combobox", { name: /Retention basis/i }), "MonthsAfterExpiry");
  await user.click(dlg.getByRole("button", { name: "Create rule" }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/retention/rules",
    body: {
      sectionId: 2,
      category: "RawMaterial",
      itemId: null,
      basis: "MonthsAfterExpiry",
      months: 36,
      isActive: true
    },
    headers: stdHeaders
  });
  expect(net.requests[0].headers["If-Match"]).toBeUndefined();
  expect(dlg.getByRole("button", { name: "Create rule" })).toHaveProperty("disabled", true);
  expect(dlg.getByRole("progressbar")).toBeTruthy();

  net.pending[0].resolve(400, { message: "Duplicate retention rule for category." });
  expect(await dlg.findByText("Duplicate retention rule for category.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dlg.getByText("Duplicate retention rule for category."))).toBe(false);
  expect(dlg.getByRole("spinbutton", { name: /Months/i })).toHaveProperty("value", "36");

  await user.click(dlg.getByRole("button", { name: "Create rule" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual(net.requests[0]);
  expect(dlg.getByRole("button", { name: "Create rule" })).toHaveProperty("disabled", true);
  // Non-derivable server response differs from client inputs (MonthsAfterReceipt / 99 / Inactive)
  const created: RetentionRuleDto = {
    ...baseRule,
    id: 19,
    category: "RawMaterial",
    basis: "MonthsAfterReceipt",
    months: 99,
    isActive: false
  };
  net.setRules([created]);
  net.pending[1].resolve(200, { data: created });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("Months after receipt")).toBeTruthy();
  expect(screen.getByText("99 months")).toBeTruthy();
  expect(screen.getByText("Inactive")).toBeTruthy();
});

it("update rule sends exact PUT with If-Match, enforces pending, keeps 60s refusal + inputs, and displays server values on 200", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter([baseRule]);
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderPage();
  await user.click(await screen.findByRole("button", { name: "Row actions for 5" }));
  await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
  const dlg = within(await screen.findByRole("dialog", { name: "Edit retention rule" }));
  await user.clear(dlg.getByRole("spinbutton", { name: /Months/i }));
  await user.type(dlg.getByRole("spinbutton", { name: /Months/i }), "48");
  await user.click(dlg.getByRole("button", { name: "Update rule" }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "put",
    url: "/retention/rules/5",
    body: { basis: "MonthsAfterReceipt", months: 48, isActive: true },
    headers: { ...stdHeaders, "If-Match": '"2"' }
  });
  expect(dlg.getByRole("button", { name: "Update rule" })).toHaveProperty("disabled", true);
  expect(dlg.getByRole("progressbar")).toBeTruthy();

  net.pending[0].resolve(409, { message: "Retention rule changed on server." });
  expect(await dlg.findByText("Retention rule changed on server.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dlg.getByText("Retention rule changed on server."))).toBe(false);
  expect(dlg.getByRole("spinbutton", { name: /Months/i })).toHaveProperty("value", "48");

  await user.click(dlg.getByRole("button", { name: "Update rule" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual(net.requests[0]);
  expect(dlg.getByRole("button", { name: "Update rule" })).toHaveProperty("disabled", true);
  const updated: RetentionRuleDto = {
    ...baseRule,
    basis: "MonthsAfterExpiry",
    months: 77,
    isActive: false,
    version: 3
  };
  net.setRules([updated]);
  net.pending[1].resolve(200, { data: updated });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("Months after expiry")).toBeTruthy();
  expect(screen.getByText("77 months")).toBeTruthy();
  expect(screen.getByText("Inactive")).toBeTruthy();
});

it("recalculate enforces 1000/1001 trimmed reason, sends POST with If-Match, keeps 60s refusal + inputs, and displays server count (Rule 3.1)", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const net = installAdapter([baseRule]);
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderPage();
  await user.click(await screen.findByRole("button", { name: "Row actions for 5" }));
  await user.click(await screen.findByRole("menuitem", { name: "Recalculate open samples" }));
  const dlg = within(await screen.findByRole("dialog", { name: "Recalculate retention end dates" }));
  expect(dlg.getByRole("button", { name: "Recalculate open samples" })).toHaveProperty("disabled", true);
  await user.type(dlg.getByLabelText(/^Reason/i), "   ");
  expect(dlg.getByRole("button", { name: "Recalculate open samples" })).toHaveProperty("disabled", true);
  const overReason = "R".repeat(1001);
  await user.clear(dlg.getByLabelText(/^Reason/i));
  await user.click(dlg.getByLabelText(/^Reason/i));
  await user.paste(overReason);
  expect(dlg.getByRole("button", { name: "Recalculate open samples" })).toHaveProperty("disabled", false);
  await user.click(dlg.getByRole("button", { name: "Recalculate open samples" }));

  await waitFor(() => expect(net.requests).toHaveLength(1));
  expect(net.requests[0]).toStrictEqual({
    method: "post",
    url: "/retention/rules/5/recalculate",
    body: { reason: overReason },
    headers: { ...stdHeaders, "If-Match": '"2"' }
  });
  expect(dlg.getByRole("button", { name: "Recalculate open samples" })).toHaveProperty("disabled", true);
  expect(dlg.getByRole("progressbar")).toBeTruthy();

  net.pending[0].resolve(400, { message: "Enter a reason of up to 1,000 characters." });
  expect(await dlg.findByText("Enter a reason of up to 1,000 characters.")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(isInaccessible(dlg.getByText("Enter a reason of up to 1,000 characters."))).toBe(false);
  expect(dlg.getByLabelText(/^Reason/i)).toHaveProperty("value", overReason);

  const exactReason = "R".repeat(1000);
  await user.clear(dlg.getByLabelText(/^Reason/i));
  await user.click(dlg.getByLabelText(/^Reason/i));
  await user.paste(`  ${exactReason}  `);
  await user.click(dlg.getByRole("button", { name: "Recalculate open samples" }));
  await waitFor(() => expect(net.requests).toHaveLength(2));
  expect(net.requests[1]).toStrictEqual({
    method: "post",
    url: "/retention/rules/5/recalculate",
    body: { reason: exactReason },
    headers: { ...stdHeaders, "If-Match": '"2"' }
  });
  expect(dlg.getByRole("button", { name: "Recalculate open samples" })).toHaveProperty("disabled", true);
  net.pending[1].resolve(200, 7);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await screen.findByText("Recalculated 7 open retained samples.")).toBeTruthy();
});
