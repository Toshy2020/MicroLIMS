// Characterisation of every write the public API pages send, plus cursor paging and the access log
// filter and export, captured at the apiClient adapter. The pages and services are real.
// The last block pins that dialogs shared with receiving and customers close without asking.
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { InternalAxiosRequestConfig } from "axios";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../services/apiClient";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { CustomersPage } from "../customers/CustomersPage";
import { ChangeCustomerDialog } from "../receiving/dialogs/ChangeCustomerDialog";
import type { SampleRecord } from "../receiving/types/receivingTypes";
import { AccessLogPage } from "./AccessLogPage";
import { ServiceAccountsPage } from "./ServiceAccountsPage";
import { WebhooksPage } from "./WebhooksPage";

interface Sent {
  method: string;
  url: string;
  params?: unknown;
  body?: unknown;
  ifMatch?: string;
}

const originalAdapter = apiClient.defaults.adapter;
const log: Sent[] = [];
let responses: Record<string, unknown> = {};

const key = {
  id: 22, keyPrefix: "lims_test_fake", createdAtUtc: "2026-01-01T00:00:00Z", createdByUserId: 1, expiresAtUtc: null,
  supersededAtUtc: null, validUntilUtc: null, revokedAtUtc: null, lastSeenAtUtc: null, revokedByUserId: null, revokeReason: null,
};
const account = {
  id: 7, code: "REPORTS", name: "Reporting", version: 4, accountType: "Internal", owner: "Team", purpose: "Reports",
  contact: "team@example.invalid", customerId: null, requestsPerMinute: null, isActive: true,
  createdAtUtc: "2026-01-01T00:00:00Z", createdByUserId: 1, revokedAtUtc: null, revokedByUserId: null, revokeReason: null,
  scopes: [], keys: [key],
};
const subscription = {
  id: 3, accountId: 7, url: "https://receiver.example.invalid", events: ["sample.approved"], isActive: true,
  pausedAtUtc: "2026-01-02T00:00:00Z", consecutiveFailuresSinceUtc: "2026-01-01T00:00:00Z",
};
const delivery = {
  id: 9, deliveryId: "00000000-0000-0000-0000-000000000009", event: "sample.approved", status: "Failed",
  attempts: 5, createdAtUtc: "2026-01-01T00:00:00Z", deliveredAtUtc: null, lastError: "HTTP 503",
};
const entry = {
  id: 100, clientId: 7, keyId: 22, keyPrefix: "lims_test_fake", method: "GET", path: "/api/public/samples",
  queryParamsJson: null, statusCode: 200, resultCount: 3, durationMs: 12, occurredAtUtc: "2026-01-01T10:11:12Z",
  clientIp: "192.0.2.1", correlationId: "c-1",
};

beforeEach(() => {
  log.length = 0;
  responses = {
    "get /public-api/accounts": [account],
    "get /org/sections": [],
    "get /public-api/webhooks/accounts/7": [subscription],
    "get /public-api/webhooks/deliveries": [delivery],
    "get /public-api/access-log": [entry],
    "post /public-api/accounts": { account, keyId: 23, plainKey: "fake-plain-key" },
    "post /public-api/accounts/7/keys": { account, keyId: 23, plainKey: "fake-plain-key" },
    "post /public-api/accounts/7/keys/22/rotate": { account, keyId: 24, plainKey: "fake-plain-key" },
    "post /public-api/webhooks/accounts/7": { subscription, secret: "fake-signing-secret" },
  };
  apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const method = String(config.method);
    const url = String(config.url);
    const sent: Sent = { method, url };
    if (config.params !== undefined) sent.params = config.params;
    if (config.data !== undefined) sent.body = JSON.parse(String(config.data));
    const ifMatch = config.headers["If-Match"];
    if (ifMatch) sent.ifMatch = String(ifMatch);
    log.push(sent);
    const at = `${method} ${url}`;
    const data = config.responseType === "blob" ? new Blob(["a,b"]) : { data: at in responses ? responses[at] : {} };
    return { data, status: 200, statusText: "OK", headers: {}, config };
  };
});

afterEach(() => {
  cleanup();
  apiClient.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
});

const mount = (node: ReactElement) => render(<MemoryRouter><PinnedLightTheme>{node}</PinnedLightTheme></MemoryRouter>);
const writes = () => log.filter(sent => sent.method !== "get");
const sentTo = (url: string) => log.filter(sent => sent.url === url);
const dialogNamed = (name: string) => screen.findByRole("dialog", { name });
type User = ReturnType<typeof userEvent.setup>;

// A destructive dialog moves focus to Cancel again when its opening transition ends; type only after that.
const opened = () => new Promise(resolve => setTimeout(resolve, 600));

async function fill(user: User, dialog: HTMLElement, name: RegExp, value: string) {
  const field = within(dialog).getByRole("textbox", { name });
  await user.clear(field);
  await user.type(field, value);
}

async function selectAccount(user: User) {
  await user.click(await screen.findByRole("combobox", { name: "Service account" }));
  await user.click(await screen.findByRole("option", { name: /Reporting/ }));
}

describe("service account writes", () => {
  it("creates an account with a typed local expiry", async () => {
    const user = userEvent.setup();
    mount(<ServiceAccountsPage />);
    await user.click(screen.getByRole("button", { name: "Create service account" }));
    const dialog = await dialogNamed("Create service account");
    await fill(user, dialog, /^Code/, "erp");
    await fill(user, dialog, /^Name/, " ERP ");
    await fill(user, dialog, /^Owner/, "Team");
    await fill(user, dialog, /^Purpose/, "Sync");
    await fill(user, dialog, /^Contact/, "a@example.invalid");
    await user.type(within(dialog).getByLabelText(/^Expiry/), "2027-01-02T03:04");
    const save = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Save" });
    await waitFor(() => expect(save.disabled).toBe(false));
    await user.click(save);
    await waitFor(() => expect(writes()).toEqual([{
      method: "post", url: "/public-api/accounts", body: {
        code: "ERP",
        settings: {
          name: " ERP ", owner: "Team", purpose: "Sync", contact: "a@example.invalid", accountType: "Internal",
          customerId: null, requestsPerMinute: null, scopes: [],
        },
        expiresAtUtc: new Date("2027-01-02T03:04").toISOString(),
      },
    }]));
  });

  it("edits an account with its version", async () => {
    const user = userEvent.setup();
    mount(<ServiceAccountsPage />);
    await user.click(await screen.findByRole("button", { name: /^Edit/ }));
    const dialog = await dialogNamed("Edit service account");
    await fill(user, dialog, /^Owner/, "New team");
    const save = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Save" });
    await waitFor(() => expect(save.disabled).toBe(false));
    await user.click(save);
    await waitFor(() => expect(writes()).toEqual([{
      method: "put", url: "/public-api/accounts/7", ifMatch: '"4"', body: {
        name: "Reporting", owner: "New team", purpose: "Reports", contact: "team@example.invalid", accountType: "Internal",
        customerId: null, requestsPerMinute: null, scopes: [],
      },
    }]));
  });

  it("revokes an account with a trimmed reason", async () => {
    const user = userEvent.setup();
    mount(<ServiceAccountsPage />);
    await user.click(await screen.findByRole("button", { name: /^Revoke/ }));
    const dialog = await dialogNamed("Revoke service account");
    await opened();
    await fill(user, dialog, /^Reason/, " no longer used ");
    await user.click(within(dialog).getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(writes()).toEqual([{
      method: "post", url: "/public-api/accounts/7/revoke", body: { reason: "no longer used" },
    }]));
  });

  it("issues, rotates and revokes a key", async () => {
    const user = userEvent.setup();
    mount(<ServiceAccountsPage />);
    await user.click(await screen.findByRole("button", { name: /^Keys/ }));

    await user.click(within(await dialogNamed("Keys")).getByRole("button", { name: "Issue key" }));
    await user.click(within(await dialogNamed("Issue key")).getByRole("button", { name: "Save" }));
    await user.click(within(await dialogNamed("API key")).getByRole("button", { name: "Done" }));

    await user.click(within(await dialogNamed("Keys")).getByRole("button", { name: /^Rotate key/ }));
    let dialog = await dialogNamed("Rotate key");
    await user.type(within(dialog).getByLabelText(/^Expiry/), "2027-01-02T03:04");
    const overlap = within(dialog).getByRole("spinbutton", { name: /Overlap/ });
    await user.clear(overlap);
    await user.type(overlap, "2");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await user.click(within(await dialogNamed("API key")).getByRole("button", { name: "Done" }));

    await user.click(within(await dialogNamed("Keys")).getByRole("button", { name: /^Revoke key/ }));
    dialog = await dialogNamed("Revoke key");
    await opened();
    await fill(user, dialog, /^Reason/, "leaked");
    await user.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await waitFor(() => expect(writes()).toEqual([
      { method: "post", url: "/public-api/accounts/7/keys", body: { expiresAtUtc: null } },
      {
        method: "post", url: "/public-api/accounts/7/keys/22/rotate",
        body: { overlapDays: 2, expiresAtUtc: new Date("2027-01-02T03:04").toISOString() },
      },
      { method: "post", url: "/public-api/accounts/7/keys/22/revoke", body: { reason: "leaked" } },
    ]));
  });
});

describe("webhook writes", () => {
  it("creates and edits a subscription", async () => {
    const user = userEvent.setup();
    mount(<WebhooksPage />);
    await selectAccount(user);
    await user.click(screen.getByRole("button", { name: "Create subscription" }));
    let dialog = await dialogNamed("Create subscription");
    await fill(user, dialog, /Endpoint URL/, "https://new.example.invalid/hook");
    await user.click(within(dialog).getByRole("checkbox", { name: "Sample rejected" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await user.click(within(await dialogNamed("Webhook signing secret")).getByRole("button", { name: "Done" }));

    await user.click(await screen.findByRole("button", { name: /^Edit/ }));
    dialog = await dialogNamed("Edit subscription");
    await user.click(within(dialog).getByRole("checkbox", { name: "Active" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(writes()).toEqual([
      {
        method: "post", url: "/public-api/webhooks/accounts/7",
        body: { url: "https://new.example.invalid/hook", events: ["sample.rejected"], isActive: true },
      },
      {
        method: "put", url: "/public-api/webhooks/3",
        body: { url: "https://receiver.example.invalid", events: ["sample.approved"], isActive: false },
      },
    ]));
  });

  it("resumes and resends", async () => {
    const user = userEvent.setup();
    mount(<WebhooksPage />);
    await selectAccount(user);
    await user.click(await screen.findByRole("button", { name: /^Resume/ }));
    await user.click(within(await dialogNamed("Resume subscription")).getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(await screen.findByRole("button", { name: /^Resend/ }));
    await user.click(within(await dialogNamed("Resend delivery")).getByRole("button", { name: "Resend" }));
    await waitFor(() => expect(writes()).toEqual([
      { method: "post", url: "/public-api/webhooks/3/resume" },
      { method: "post", url: "/public-api/webhooks/deliveries/9/resend" },
    ]));
  });
});

const page = <T extends { id: number }>(row: T, from: number) => Array.from({ length: 25 }, (_, i) => ({ ...row, id: from - i }));

describe("cursor paging, filter and export", () => {
  it("pages accounts forwards and backwards", async () => {
    const user = userEvent.setup();
    responses["get /public-api/accounts"] = page(account, 90);
    mount(<ServiceAccountsPage />);
    await user.click(await screen.findByRole("button", { name: "Next page" }));
    await waitFor(() => expect(sentTo("/public-api/accounts")).toHaveLength(2));
    const previous = await screen.findByRole<HTMLButtonElement>("button", { name: "Previous page" });
    await waitFor(() => expect(previous.disabled).toBe(false));
    await user.click(previous);
    await waitFor(() => expect(sentTo("/public-api/accounts").map(sent => sent.params)).toEqual([
      { afterId: 0, pageSize: 25 }, { afterId: 66, pageSize: 25 }, { afterId: 0, pageSize: 25 },
    ]));
  });

  it("pages webhook accounts, subscriptions and deliveries", async () => {
    const user = userEvent.setup();
    responses["get /public-api/webhooks/deliveries"] = page(delivery, 80);
    responses["get /public-api/webhooks/accounts/7"] = page(subscription, 60);
    mount(<WebhooksPage />);
    await selectAccount(user);
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Next page" })).toHaveLength(2));
    const next = () => screen.getAllByRole<HTMLButtonElement>("button", { name: "Next page" });
    await waitFor(() => expect(next().every(button => !button.disabled)).toBe(true));
    await user.click(next()[0]);
    await waitFor(() => expect(sentTo("/public-api/webhooks/accounts/7")).toHaveLength(2));
    await waitFor(() => expect(next()[1].disabled).toBe(false));
    await user.click(next()[1]);
    await waitFor(() => expect(sentTo("/public-api/webhooks/deliveries")).toHaveLength(2));
    expect(sentTo("/public-api/webhooks/accounts/7").map(sent => sent.params))
      .toEqual([{ afterId: 0, pageSize: 25 }, { afterId: 36, pageSize: 25 }]);
    expect(sentTo("/public-api/webhooks/deliveries").map(sent => sent.params))
      .toEqual([{ beforeId: 0, pageSize: 25 }, { beforeId: 56, pageSize: 25 }]);
  });

  it("pages, filters and exports the access log", async () => {
    const user = userEvent.setup();
    URL.createObjectURL = vi.fn(() => "blob:test");
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    responses["get /public-api/access-log"] = page(entry, 100);
    mount(<AccessLogPage />);
    await user.click(await screen.findByRole("button", { name: "Next page" }));
    await waitFor(() => expect(sentTo("/public-api/access-log")).toHaveLength(2));
    await user.type(screen.getByRole("spinbutton", { name: "Account ID" }), "7");
    await user.click(screen.getByRole("button", { name: "Apply filters" }));
    const exportButton = screen.getByRole<HTMLButtonElement>("button", { name: "Export CSV" });
    await waitFor(() => expect(sentTo("/public-api/access-log")).toHaveLength(3));
    await waitFor(() => expect(exportButton.disabled).toBe(false));
    // Typed but not applied: the export keeps the applied account.
    await user.type(screen.getByRole("spinbutton", { name: "Account ID" }), "9");
    await user.click(exportButton);
    await waitFor(() => expect(sentTo("/public-api/access-log/export")).toHaveLength(1));
    const params = (sent: Sent) => JSON.parse(JSON.stringify(sent.params));
    expect(sentTo("/public-api/access-log").map(params)).toEqual([
      { pageSize: 25 }, { beforeId: 76, pageSize: 25 }, { clientId: 7, pageSize: 25 },
    ]);
    expect(params(sentTo("/public-api/access-log/export")[0])).toEqual({ clientId: 7 });
  });
});

describe("receiving and customers dialogs still close without asking", () => {
  const sample = { sampleId: 5, version: 2, customerId: null } as SampleRecord;

  it("change customer closes on Cancel and on Escape with a typed reason", async () => {
    const user = userEvent.setup();
    responses["get /customers/active"] = [];
    const onClose = vi.fn();
    mount(<ChangeCustomerDialog sample={sample} onClose={onClose} onSaved={vi.fn()} />);
    await user.type(screen.getByRole("textbox", { name: /^Reason/ }), "typed");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    await user.type(screen.getByRole("textbox", { name: /^Reason/ }), "{Escape}");
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("the customer form closes on Cancel with a typed code", async () => {
    const user = userEvent.setup();
    responses["get /customers"] = [];
    mount(<CustomersPage />);
    await user.click(screen.getByRole("button", { name: "Create customer" }));
    const dialog = await dialogNamed("Create customer");
    await fill(user, dialog, /^Code/, "acme");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
