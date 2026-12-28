// Characterisation of every request the error monitoring page sends, captured at the apiClient
// adapter. The page and its service are real. Written against the page before W5-3.1e.
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import type { InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changeDateField } from "../../components/DateField.testUtils";
import { apiClient } from "../../services/apiClient";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { MemoryRouter } from "react-router-dom";
import { ErrorMonitoringPage } from "./ErrorMonitoringPage";

interface Sent {
  method: string;
  url: string;
  params?: unknown;
  body?: unknown;
}

const originalAdapter = apiClient.defaults.adapter;
const log: Sent[] = [];
let status: "Open" | "Resolved" = "Open";
let override: string | null = null;

const incident = () => ({
  id: "inc-1", correlationId: "corr-1", severity: "Error", status, summary: "Saving a sample failed",
  firstSeenUtc: "2026-01-01T08:00:00Z", lastSeenUtc: "2026-01-01T09:00:00Z", occurrenceCount: 3,
  sources: ["Backend"], resolvedAtUtc: null, resolvedByUserName: null, resolutionNotes: null,
});
const detail = () => ({
  ...incident(),
  errorLogs: [{
    id: "log-1", source: "Backend", severity: "Error", severityOverride: override, effectiveSeverity: override ?? "Error",
    exceptionType: "InvalidOperationException", message: "Boom", stackTrace: "at Sample.Save()", requestPath: "/api/samples",
    httpMethod: "POST", statusCode: 500, userId: 1, userName: "Analyst", occurredAtUtc: "2026-01-01T08:00:00Z", rawContext: null,
  }],
});

beforeEach(() => {
  log.length = 0;
  status = "Open";
  override = null;
  window.URL.createObjectURL = vi.fn(() => "blob:test");
  window.URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const method = String(config.method);
    const url = String(config.url);
    const sent: Sent = { method, url };
    if (config.params !== undefined) sent.params = config.params;
    if (config.data !== undefined) sent.body = JSON.parse(String(config.data));
    log.push(sent);
    let data: unknown = { data: null };
    if (config.responseType === "blob") data = new Blob(["a,b"]);
    else if (url === "/error-monitoring/incidents") data = { data: { items: [incident()], totalCount: 130, page: 1, pageSize: 25 } };
    else if (url === "/error-monitoring/incidents/inc-1") data = { data: detail() };
    return { data, status: 200, statusText: "OK", headers: {}, config };
  };
});

afterEach(() => {
  cleanup();
  apiClient.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const LIST = "/error-monitoring/incidents";
const lists = () => log.filter(sent => sent.url === LIST);
const lastList = () => lists()[lists().length - 1];
const writes = () => log.filter(sent => sent.method !== "get");
const expectList = (params: object) => waitFor(() => expect(lastList()).toEqual({ method: "get", url: LIST, params }));
const first = { page: 1, pageSize: 25 };

async function mount() {
  const user = userEvent.setup();
  render(<MemoryRouter><PinnedLightTheme><ErrorMonitoringPage /></PinnedLightTheme></MemoryRouter>);
  await screen.findByText("Saving a sample failed");
  return user;
}
async function choose(user: UserEvent, field: string, option: string) {
  await user.click(screen.getByRole("combobox", { name: field }));
  await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: option }));
}
async function open(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: /^Expand/ }));
  await screen.findByText("InvalidOperationException");
}

describe("error monitoring requests", () => {
  it("loads page 1 of 25 with no filters", async () => {
    await mount();
    expect(lists()).toEqual([{ method: "get", url: LIST, params: first }]);
  });

  it.each([
    ["Severity", "Critical", { severity: "Critical" }],
    ["Source", "Database", { source: "Database" }],
    ["Status", "Resolved", { status: "Resolved" }],
  ])("sends the %s filter", async (field, option, params) => {
    const user = await mount();
    await choose(user, field, option);
    await expectList({ ...params, ...first });
  });

  it("sends the full 25-hour fall-back day in Africa/Cairo (2026-10-29)", async () => {
    vi.stubEnv("TZ", "Africa/Cairo");
    await mount();
    changeDateField("Active from", "2026-10-29");
    await expectList({ fromUtc: "2026-10-28T21:00:00.000Z", ...first });
    changeDateField("Active to", "2026-10-29");
    await expectList({
      fromUtc: "2026-10-28T21:00:00.000Z",
      toUtc: "2026-10-29T21:59:59.999Z",
      ...first,
    });
  });

  it("sends the dates as the start and end of the chosen day in America/New_York", async () => {
    vi.stubEnv("TZ", "America/New_York");
    await mount();
    changeDateField("Active from", "2026-01-05");
    await expectList({ fromUtc: "2026-01-05T05:00:00.000Z", ...first });
    changeDateField("Active to", "2026-01-09");
    await expectList({
      fromUtc: "2026-01-05T05:00:00.000Z",
      toUtc: "2026-01-10T04:59:59.999Z",
      ...first,
    });
  });

  it("sends the trimmed search text", async () => {
    const user = await mount();
    await user.type(screen.getByRole("textbox", { name: "Search summary or correlation id" }), " ab ");
    await expectList({ search: "ab", ...first });
  });

  it("pages from 1, changes the page size and returns to page 1 on a filter or reset", async () => {
    const user = await mount();
    await user.click(screen.getByRole("button", { name: /next page/i }));
    await expectList({ page: 2, pageSize: 25 });
    await waitFor(() => expect(screen.getByRole("button", { name: "Reset" })).toHaveProperty("disabled", false));
    await choose(user, "Status", "Open");
    await expectList({ status: "Open", ...first });
    await user.click(screen.getByRole("combobox", { name: /rows per page/i }));
    expect(within(screen.getByRole("listbox")).getAllByRole("option").map(o => o.textContent)).toEqual(["25", "50", "100"]);
    await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: "50" }));
    await expectList({ status: "Open", page: 1, pageSize: 50 });
    await waitFor(() => expect(screen.getByRole("button", { name: "Reset" })).toHaveProperty("disabled", false));
    await user.click(screen.getByRole("button", { name: "Reset" }));
    await expectList({ page: 1, pageSize: 50 });
  });

  it("exports with the current filters and no paging", async () => {
    const user = await mount();
    await choose(user, "Severity", "Error");
    await expectList({ severity: "Error", ...first });
    await waitFor(() => expect(screen.getByRole("button", { name: "Export CSV" })).toHaveProperty("disabled", false));
    await user.click(screen.getByRole("button", { name: "Export CSV" }));
    await waitFor(() => expect(log.filter(s => s.url === `${LIST}/export`)).toEqual(
      [{ method: "get", url: `${LIST}/export`, params: { severity: "Error" } }]));
  });

  it("reads the incident when a row is opened", async () => {
    const user = await mount();
    await open(user);
    expect(log.filter(s => s.url === `${LIST}/inc-1`)).toEqual([{ method: "get", url: `${LIST}/inc-1` }]);
  });

  it.each([["  Fixed it  ", "Fixed it"], ["", null]])("resolves with notes %j, then reloads detail and list", async (typed, sent) => {
    const user = await mount();
    await open(user);
    if (typed) await user.type(screen.getByRole("textbox", { name: "Resolution notes" }), typed);
    const before = log.length;
    await user.click(screen.getByRole("button", { name: "Mark resolved" }));
    await waitFor(() => expect(log.slice(before).map(s => s.url)).toEqual([`${LIST}/inc-1/resolve`, `${LIST}/inc-1`, LIST]));
    expect(writes()).toEqual([{ method: "post", url: `${LIST}/inc-1/resolve`, body: { resolutionNotes: sent } }]);
  });

  it("reopens a resolved incident without a body", async () => {
    status = "Resolved";
    const user = await mount();
    await open(user);
    await user.click(screen.getByRole("button", { name: "Reopen" }));
    await waitFor(() => expect(writes()).toEqual([{ method: "post", url: `${LIST}/inc-1/reopen` }]));
  });

  it.each([[null, "Critical", "Critical"], ["Critical", "Auto (Error)", null]])(
    "overrides severity from %s by choosing %s", async (current, option, sent) => {
      override = current;
      const user = await mount();
      await open(user);
      await choose(user, "Override", option);
      await waitFor(() => expect(writes()).toEqual(
        [{ method: "post", url: "/error-monitoring/error-logs/log-1/severity-override", body: { severity: sent } }]));
    });
});
