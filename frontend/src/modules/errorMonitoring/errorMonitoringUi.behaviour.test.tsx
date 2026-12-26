// How the error monitoring page behaves (W5-3.1e): names, failures, superseded responses, the
// detail during an action, typed resolution notes and phone width. The page and service are real.
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import type { InternalAxiosRequestConfig } from "axios";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changeDateField, dateFieldValue, getDateField } from "../../components/DateField.testUtils";
import { apiClient } from "../../services/apiClient";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { ErrorMonitoringPage } from "./ErrorMonitoringPage";

const originalAdapter = apiClient.defaults.adapter;
const LIST = "/error-monitoring/incidents";
const LONG = "Saving a sample failed because the database connection was closed while writing the audit trail row";
const log: { method: string; url: string; params?: Record<string, unknown> }[] = [];
let status: "Open" | "Resolved";
let failing: Set<string>;
// A request whose "method url" is here waits until the test releases it.
let held: Set<string>;
let release: (() => void)[];
let listItems: (params: Record<string, unknown>) => object[];

const incident = (id: string, severity: string, summary: string) => ({
  id, correlationId: `corr-${id}`, severity, status, summary,
  firstSeenUtc: "2026-01-01T08:00:00Z", lastSeenUtc: "2026-01-01T09:00:00Z", occurrenceCount: 3,
  sources: ["Backend"], resolvedAtUtc: null, resolvedByUserName: null, resolutionNotes: null,
});
const both = () => [incident("inc-1", "Critical", LONG), incident("inc-2", "Error", "Report export timed out")];
const detail = (id: string) => ({
  ...incident(id, "Error", id === "inc-1" ? LONG : "Report export timed out"),
  errorLogs: [{
    id: `log-${id}`, source: "Backend", severity: "Error", severityOverride: null, effectiveSeverity: "Error",
    exceptionType: `Exception_${id}`, message: "Boom", stackTrace: "at Sample.Save()", requestPath: "/api/samples",
    httpMethod: "POST", statusCode: 500, userId: 1, userName: "Analyst", occurredAtUtc: "2026-01-01T08:00:00Z",
    rawContext: "{\"a\":1}",
  }],
});

beforeEach(() => {
  log.length = 0;
  status = "Open";
  failing = new Set();
  held = new Set();
  release = [];
  listItems = both;
  window.URL.createObjectURL = vi.fn(() => "blob:test");
  window.URL.revokeObjectURL = vi.fn();
  apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const method = String(config.method);
    const url = String(config.url);
    const params = config.params as Record<string, unknown> | undefined;
    log.push({ method, url, params });
    const at = `${method} ${url}`;
    const fails = failing.has(at);
    let data: unknown = { data: null };
    if (config.responseType === "blob") data = new Blob(["a,b"]);
    else if (url === LIST) {
      const items = listItems(params ?? {});
      data = { data: { items, totalCount: items.length, page: 1, pageSize: 25 } };
    } else if (method === "get") data = { data: detail(url.slice(LIST.length + 1)) };
    if (held.has(at)) await new Promise<void>(resolve => release.push(resolve));
    if (fails) throw Object.assign(new Error("boom"), { response: { data: { message: `Server refused ${url}` } } });
    return { data, status: 200, statusText: "OK", headers: {}, config };
  };
});

afterEach(() => {
  cleanup();
  apiClient.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mount() {
  const user = userEvent.setup();
  render(<MemoryRouter><PinnedLightTheme><ErrorMonitoringPage /></PinnedLightTheme></MemoryRouter>);
  await screen.findByText(LONG);
  return user;
}
async function choose(user: UserEvent, field: string, option: string) {
  await user.click(screen.getByRole("combobox", { name: field }));
  await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: option }));
}
const toggle = (summary: string) => screen.getByRole("button", { name: new RegExp(`(Expand|Collapse).*${summary}`) });
const notesField = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Resolution notes" });
async function openWithNotes(user: UserEvent) {
  await user.click(toggle(LONG));
  await screen.findByText("Exception_inc-1");
  await user.type(notesField(), "Fixed it");
}
const discardDialog = () => screen.queryByRole("alertdialog", { name: /discard/i });
const keepEditing = async (user: UserEvent) => {
  await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(discardDialog()).toBeNull());
};
const discard = async (user: UserEvent) => {
  await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Discard" }));
  await waitFor(() => expect(discardDialog()).toBeNull());
};
const lists = () => log.filter(s => s.url === LIST);

describe("error monitoring page", () => {
  it("has one h1, a search landmark and a named table", async () => {
    await mount();
    expect(screen.getAllByRole("heading", { level: 1 }).map(h => h.textContent)).toEqual(["Error Monitoring"]);
    expect(screen.getByRole("search", { name: "Incident filters" })).toBeTruthy();
    expect(screen.getByRole("table", { name: "Incidents" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Incidents" })).toHaveProperty("tabIndex", 0);
  });

  it("names each row toggle by the summary and says whether it is open", async () => {
    const user = await mount();
    const button = toggle(LONG);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByText(LONG).getAttribute("title")).toBeNull();
    expect(screen.getByText(LONG).className).not.toContain("noWrap");
    await user.click(button);
    expect(toggle(LONG).getAttribute("aria-expanded")).toBe("true");
    expect(toggle("Report export timed out").getAttribute("aria-expanded")).toBe("false");
  });

  it("opens a row on a click anywhere in it", async () => {
    const user = await mount();
    await user.click(screen.getByText(LONG));
    expect(await screen.findByText("Exception_inc-1")).toBeTruthy();
  });

  it("shows severity and status as text badges, Critical unlike Error", async () => {
    await mount();
    const table = screen.getByRole("table", { name: "Incidents" });
    const critical = within(table).getByText("Critical").closest("[data-status-tone]");
    const error = within(table).getByText("Error").closest("[data-status-tone]");
    expect(critical?.querySelector("svg")).toBeTruthy();
    expect(critical?.getAttribute("data-status-tone")).not.toBe(error?.getAttribute("data-status-tone"));
    expect(critical?.querySelector("svg")?.innerHTML).not.toBe(error?.querySelector("svg")?.innerHTML);
    expect(within(table).getAllByText("Open")[0].closest("[data-status-tone]")?.getAttribute("data-status-tone")).toBe("action");
  });

  it("shows a failed load as an error with Retry, never as an empty list", async () => {
    const user = userEvent.setup();
    failing.add(`get ${LIST}`);
    render(<MemoryRouter><PinnedLightTheme><ErrorMonitoringPage /></PinnedLightTheme></MemoryRouter>);
    expect(await screen.findByText(`Server refused ${LIST}`)).toBeTruthy();
    expect(screen.queryByText("No incidents match these filters.")).toBeNull();
    failing.clear();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText(LONG)).toBeTruthy();
    expect(screen.queryByText(`Server refused ${LIST}`)).toBeNull();
  });

  it("does not show the rows of the old filter when the new one fails to load", async () => {
    const user = await mount();
    failing.add(`get ${LIST}`);
    await choose(user, "Severity", "Info");
    expect(await screen.findByText(`Server refused ${LIST}`)).toBeTruthy();
    expect(screen.queryByText(LONG)).toBeNull();
    expect(screen.queryByText("No incidents match these filters.")).toBeNull();
  });

  it("keeps an export error through a filter change until the export works", async () => {
    const user = await mount();
    failing.add(`get ${LIST}/export`);
    await user.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(await screen.findByText(`Server refused ${LIST}/export`)).toBeTruthy();
    await choose(user, "Severity", "Info");
    await waitFor(() => expect(lists()).toHaveLength(2));
    expect(screen.getByText(`Server refused ${LIST}/export`)).toBeTruthy();
    failing.clear();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    await user.click(screen.getByRole("button", { name: "Export CSV" }));
    await waitFor(() => expect(screen.queryByText(`Server refused ${LIST}/export`)).toBeNull());
  });

  it("ignores a list response that a newer request has replaced", async () => {
    const user = await mount();
    listItems = params => [incident("x", "Info", params.severity === "Info" ? "older answer" : "newer answer")];
    held.add(`get ${LIST}`);
    await choose(user, "Severity", "Info");
    await waitFor(() => expect(release).toHaveLength(1));
    held.clear();
    await choose(user, "Severity", "Warning");
    expect(await screen.findByText("newer answer")).toBeTruthy();
    release[0]();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(screen.queryByText("older answer")).toBeNull();
    expect(screen.getByText("newer answer")).toBeTruthy();
  });

  it("shows a failed detail with Retry", async () => {
    const user = await mount();
    failing.add(`get ${LIST}/inc-1`);
    await user.click(toggle(LONG));
    expect(await screen.findByText(`Server refused ${LIST}/inc-1`)).toBeTruthy();
    failing.clear();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Exception_inc-1")).toBeTruthy();
  });

  it("keeps the detail on screen and focus inside it while it reloads after an action", async () => {
    const user = await mount();
    await user.click(toggle(LONG));
    await screen.findByText("Exception_inc-1");
    held.add(`get ${LIST}/inc-1`);
    status = "Resolved";
    await user.click(screen.getByRole("button", { name: "Mark resolved" }));
    await waitFor(() => expect(release).toHaveLength(1));
    // A browser drops focus from a button that becomes disabled; jsdom does not, so do it here.
    document.body.tabIndex = -1;
    document.body.focus();
    expect(screen.getByText("Exception_inc-1")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mark resolved" })).toHaveProperty("disabled", true);
    held.clear();
    release[0]();
    await screen.findByRole("button", { name: "Reopen" });
    const panel = screen.getByRole("group", { name: "Incident detail" });
    await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true));
    document.body.removeAttribute("tabindex");
  });

  it("keeps the notes and the error when resolving fails", async () => {
    const user = await mount();
    await openWithNotes(user);
    failing.add(`post ${LIST}/inc-1/resolve`);
    await user.click(screen.getByRole("button", { name: "Mark resolved" }));
    expect(await screen.findByText(`Server refused ${LIST}/inc-1/resolve`)).toBeTruthy();
    expect(notesField().value).toBe("Fixed it");
  });

  it("still reports an action that fails after its row was closed", async () => {
    const user = await mount();
    await openWithNotes(user);
    failing.add(`post ${LIST}/inc-1/resolve`);
    held.add(`post ${LIST}/inc-1/resolve`);
    await user.click(screen.getByRole("button", { name: "Mark resolved" }));
    await user.click(toggle(LONG));
    await discard(user);
    release[0]();
    expect(await screen.findByText(`Server refused ${LIST}/inc-1/resolve`)).toBeTruthy();
  });

  it("asks before collapsing a row with typed notes", async () => {
    const user = await mount();
    await openWithNotes(user);
    await user.click(toggle(LONG));
    await keepEditing(user);
    expect(notesField().value).toBe("Fixed it");
    await user.click(toggle(LONG));
    await discard(user);
    await waitFor(() => expect(screen.queryByText("Exception_inc-1")).toBeNull());
    await user.click(toggle(LONG));
    await screen.findByText("Exception_inc-1");
    expect(notesField().value).toBe("");
  });

  it("asks before opening another row", async () => {
    const user = await mount();
    await openWithNotes(user);
    await user.click(toggle("Report export timed out"));
    expect(screen.queryByText("Exception_inc-2")).toBeNull();
    await discard(user);
    expect(await screen.findByText("Exception_inc-2")).toBeTruthy();
    expect(notesField().value).toBe("");
  });

  it("asks before a filter, date or reset change, and keeps the old value when refused", async () => {
    const user = await mount();
    await openWithNotes(user);
    const sent = lists().length;
    await choose(user, "Severity", "Info");
    await keepEditing(user);
    changeDateField("Active from", "2026-01-05");
    await keepEditing(user);
    expect(dateFieldValue("Active from")).toBe("");
    await user.click(screen.getByRole("button", { name: "Reset" }));
    await keepEditing(user);
    expect(lists()).toHaveLength(sent);
    expect(screen.getByRole("combobox", { name: "Severity" }).textContent).not.toContain("Info");
    expect(notesField().value).toBe("Fixed it");
  });

  it("does not leave a typed date in the field when the change is refused", async () => {
    const user = await mount();
    await openWithNotes(user);
    await user.click(within(getDateField("Active from")).getByRole("spinbutton", { name: /day/i }));
    await user.keyboard("05012026");
    await keepEditing(user);
    const sections = within(getDateField("Active from")).getAllByRole("spinbutton");
    expect(sections.map(section => section.getAttribute("aria-valuenow"))).toEqual([null, null, null]);
  });

  it("asks before the page changes", async () => {
    listItems = () => [incident("inc-1", "Critical", LONG)];
    const respond = apiClient.defaults.adapter as (c: InternalAxiosRequestConfig) => Promise<{ data: unknown }>;
    apiClient.defaults.adapter = async config => {
      const response = await respond(config);
      if (config.url === LIST) (response.data as { data: { totalCount: number } }).data.totalCount = 80;
      return response as never;
    };
    const user = await mount();
    await openWithNotes(user);
    await user.click(screen.getByRole("button", { name: /next page/i }));
    await keepEditing(user);
    expect(lists()).toHaveLength(1);
  });

  it("does not ask when nothing was typed", async () => {
    const user = await mount();
    await user.click(toggle(LONG));
    await screen.findByText("Exception_inc-1");
    await user.click(toggle(LONG));
    expect(discardDialog()).toBeNull();
    await waitFor(() => expect(screen.queryByText("Exception_inc-1")).toBeNull());
  });

  it("keeps the open row when an override takes it out of the filtered list and notes are typed", async () => {
    const user = await mount();
    await openWithNotes(user);
    listItems = () => [incident("inc-2", "Error", "Report export timed out")];
    await choose(user, "Override", "Info");
    await waitFor(() => expect(lists()).toHaveLength(2));
    await waitFor(() => expect(screen.getByRole("button", { name: "Reset" })).toHaveProperty("disabled", false));
    expect(notesField().value).toBe("Fixed it");
  });

  it("lets the keyboard reach the stack trace and the context, each with a name", async () => {
    const user = await mount();
    await user.click(toggle(LONG));
    await screen.findByText("Exception_inc-1");
    for (const name of [/^Stack trace of Exception_inc-1/, /^Context of Exception_inc-1/]) {
      expect(screen.getByRole("region", { name })).toHaveProperty("tabIndex", 0);
    }
  });

  it("opens and closes an incident on a phone, keeping the typed notes", async () => {
    vi.stubGlobal("matchMedia", vi.fn().mockImplementation((query: string) => ({
      matches: true, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(),
      addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    })));
    const user = await mount();
    expect(screen.queryByRole("table")).toBeNull();
    expect(toggle(LONG).getAttribute("aria-expanded")).toBe("false");
    await openWithNotes(user);
    await user.click(screen.getByText("Boom"));
    expect(toggle(LONG).getAttribute("aria-expanded")).toBe("true");
    await user.click(toggle(LONG));
    await keepEditing(user);
    expect(notesField().value).toBe("Fixed it");
  });
});
