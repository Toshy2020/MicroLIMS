// Behaviour added when the public API pages moved to the shared parts (W5-3.1c).
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, type InternalAxiosRequestConfig } from "axios";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../services/apiClient";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { AccessLogPage } from "./AccessLogPage";
import { ServiceAccountsPage } from "./ServiceAccountsPage";
import { WebhooksPage } from "./WebhooksPage";

const originalAdapter = apiClient.defaults.adapter;
let responses: Record<string, unknown> = {};
let failing: Record<string, string> = {};

const key = {
  id: 22, keyPrefix: "lims_test_fake", createdAtUtc: "2026-01-01T00:00:00Z", createdByUserId: 1,
  expiresAtUtc: "2030-03-04T05:06:00Z", supersededAtUtc: null, validUntilUtc: "not-a-time", revokedAtUtc: null,
  lastSeenAtUtc: null, revokedByUserId: null, revokeReason: null,
};
const account = {
  id: 7, code: "REPORTS", name: "Reporting", version: 4, accountType: "Internal", owner: "Team", purpose: "Reports",
  contact: "team@example.invalid", customerId: null, requestsPerMinute: null, isActive: true,
  createdAtUtc: "2026-01-01T00:00:00Z", createdByUserId: 1, revokedAtUtc: null, revokedByUserId: null, revokeReason: null,
  scopes: [], keys: [key],
};
const subscription = {
  id: 3, accountId: 7, url: "https://receiver.example.invalid", events: ["sample.approved"], isActive: true,
  pausedAtUtc: "2026-01-02T08:09:00Z", consecutiveFailuresSinceUtc: "2026-01-01T07:00:00Z",
};
const delivery = {
  id: 9, deliveryId: "00000000-0000-0000-0000-000000000009", event: "sample.approved", status: "Delivered",
  attempts: 1, createdAtUtc: "2026-01-01T00:00:00Z", deliveredAtUtc: "2026-01-01T00:01:00Z", lastError: null,
};
const entry = {
  id: 100, clientId: 7, keyId: 22, keyPrefix: "lims_test_fake", method: "GET", path: "/api/public/samples",
  queryParamsJson: null, statusCode: 200, resultCount: 3, durationMs: 12, occurredAtUtc: "2026-01-01T10:11:12Z",
  clientIp: "192.0.2.1", correlationId: "c-1",
};

beforeEach(() => {
  failing = {};
  responses = {
    "get /public-api/accounts": [account],
    "get /org/sections": [],
    "get /public-api/webhooks/accounts/7": [subscription],
    "get /public-api/webhooks/deliveries": [delivery],
    "get /public-api/access-log": [entry],
    "post /public-api/accounts/7/keys": { account, keyId: 23, plainKey: "fake-plain-key" },
  };
  apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const at = `${config.method} ${config.url}`;
    if (at in failing) {
      throw new AxiosError("failed", "ERR_BAD_RESPONSE", config, undefined,
        { data: { message: failing[at] }, status: 500, statusText: "Error", headers: {}, config });
    }
    return { data: { data: at in responses ? responses[at] : {} }, status: 200, statusText: "OK", headers: {}, config };
  };
});

afterEach(() => {
  cleanup();
  apiClient.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
});

const mount = (node: ReactElement) => render(<MemoryRouter><PinnedLightTheme>{node}</PinnedLightTheme></MemoryRouter>);
const dialogNamed = (name: string) => screen.findByRole("dialog", { name });
const gone = (name: string) => waitFor(() => expect(screen.queryByRole("dialog", { name })).toBeNull());
const asking = () => screen.queryByRole("alertdialog");
type User = ReturnType<typeof userEvent.setup>;
// A destructive dialog moves focus to Cancel again when its opening transition ends.
const opened = () => new Promise(resolve => setTimeout(resolve, 600));

async function selectAccount(user: User) {
  await user.click(await screen.findByRole("combobox", { name: "Service account" }));
  await user.click(await screen.findByRole("option", { name: /Reporting/ }));
}

async function openKeys(user: User) {
  await user.click(await screen.findByRole("button", { name: /^Keys/ }));
  return dialogNamed("Keys: REPORTS");
}

describe("typed entries are asked about before closing", () => {
  // Untouched closes silently; a typed one asks, keeps the entry on refusal and closes on confirmation.
  async function expectGuard(user: User, opener: () => Promise<void>, title: string, type: (dialog: HTMLElement) => Promise<void>,
    value: (dialog: HTMLElement) => string) {
    await opener();
    let dialog = await dialogNamed(title);
    await opened();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await gone(title);
    expect(asking()).toBeNull();

    await opener();
    dialog = await dialogNamed(title);
    await opened();
    await type(dialog);
    const typed = value(dialog);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    const question = await screen.findByRole("alertdialog", { name: "Discard entries?" });
    await user.click(within(question).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(asking()).toBeNull());
    expect(value(dialog)).toBe(typed);

    await user.click(within(dialog).getByRole("button", { name: "Close dialog" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard" }));
    await gone(title);
  }

  const text = (name: RegExp) => (dialog: HTMLElement) => within(dialog).getByRole<HTMLInputElement>("textbox", { name }).value;

  it("account dialog", async () => {
    const user = userEvent.setup();
    mount(<ServiceAccountsPage />);
    await expectGuard(user, async () => user.click(await screen.findByRole("button", { name: /^Edit/ })), "Edit service account: REPORTS",
      dialog => user.type(within(dialog).getByRole("textbox", { name: /^Owner/ }), "x"), text(/^Owner/));
  });

  it("webhook dialog", async () => {
    const user = userEvent.setup();
    mount(<WebhooksPage />);
    await selectAccount(user);
    await expectGuard(user, () => user.click(screen.getByRole("button", { name: "Create subscription" })), "Create subscription",
      dialog => user.type(within(dialog).getByRole("textbox", { name: /Endpoint URL/ }), "x"), text(/Endpoint URL/));
  });

  it("key dialog", async () => {
    const user = userEvent.setup();
    mount(<ServiceAccountsPage />);
    const keys = await openKeys(user);
    const value = (dialog: HTMLElement) => within(dialog).getByLabelText<HTMLInputElement>(/^Expiry/).value;
    await expectGuard(user,
      async () => user.click(within(screen.queryByRole("dialog", { name: "Keys: REPORTS" }) ?? keys).getByRole("button", { name: "Issue key" })),
      "Issue key: REPORTS", dialog => user.type(within(dialog).getByLabelText(/^Expiry/), "2027-01-02T03:04"), value);
  });

  it("reason dialog", async () => {
    const user = userEvent.setup();
    mount(<ServiceAccountsPage />);
    await expectGuard(user, async () => user.click(await screen.findByRole("button", { name: /^Revoke/ })), "Revoke service account: REPORTS",
      dialog => user.type(within(dialog).getByRole("textbox", { name: /^Reason/ }), "x"), text(/^Reason/));
  });

  it("a failed save keeps the entry and shows the error", async () => {
    const user = userEvent.setup();
    failing["post /public-api/accounts/7/revoke"] = "Refused by the server.";
    mount(<ServiceAccountsPage />);
    await user.click(await screen.findByRole("button", { name: /^Revoke/ }));
    const dialog = await dialogNamed("Revoke service account: REPORTS");
    await opened();
    await user.type(within(dialog).getByRole("textbox", { name: /^Reason/ }), "leaked");
    await user.click(within(dialog).getByRole("button", { name: "Revoke" }));
    expect(await within(dialog).findByText("Refused by the server.")).toBeTruthy();
    expect(within(dialog).getByRole<HTMLTextAreaElement>("textbox", { name: /^Reason/ }).value).toBe("leaked");
  });
});

describe("times are shown in UTC with the zone", () => {
  it("access log keeps seconds", async () => {
    mount(<AccessLogPage />);
    expect(await screen.findByText("01 Jan 2026, 10:11:12 UTC")).toBeTruthy();
    expect(screen.queryByText(entry.occurredAtUtc)).toBeNull();
  });

  it("deliveries, pause and failure times", async () => {
    const user = userEvent.setup();
    mount(<WebhooksPage />);
    await selectAccount(user);
    expect(await screen.findByText("01 Jan 2026, 00:00 UTC")).toBeTruthy();
    expect(screen.getByText("01 Jan 2026, 00:01 UTC")).toBeTruthy();
    expect(await screen.findByText(/Paused at 02 Jan 2026, 08:09 UTC after 24 hours/)).toBeTruthy();
    expect(screen.getByText(/Failures since 01 Jan 2026, 07:00 UTC/)).toBeTruthy();
  });

  it("key expiry is formatted and an unparseable validity is shown as received", async () => {
    const user = userEvent.setup();
    mount(<ServiceAccountsPage />);
    const keys = within(await openKeys(user));
    expect(keys.getByText("Expires 04 Mar 2030, 05:06 UTC")).toBeTruthy();
    expect(keys.getByText("Valid until not-a-time")).toBeTruthy();
  });

  it("the typed expiry says which time zone applies", async () => {
    const user = userEvent.setup();
    mount(<ServiceAccountsPage />);
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    await user.click(within(await openKeys(user)).getByRole("button", { name: "Issue key" }));
    const issue = await dialogNamed("Issue key: REPORTS");
    expect(within(issue).getByText(`Entered in your local time zone (${zone}) and saved as UTC.`)).toBeTruthy();
    await user.click(within(issue).getByRole("button", { name: "Cancel" }));
    await gone("Issue key: REPORTS");
    await user.click(within(await dialogNamed("Keys: REPORTS")).getByRole("button", { name: "Done" }));
    await gone("Keys: REPORTS");
    await user.click(screen.getByRole("button", { name: "Create service account" }));
    expect(within(await dialogNamed("Create service account"))
      .getByText(`Entered in your local time zone (${zone}) and saved as UTC.`)).toBeTruthy();
  });
});

describe("webhooks report a failed part once", () => {
  it("does not look empty and is not repeated", async () => {
    const user = userEvent.setup();
    const toasts = vi.spyOn(toast, "error");
    failing["get /public-api/webhooks/deliveries"] = "Delivery store is offline.";
    mount(<WebhooksPage />);
    expect(await screen.findByText(/Some data could not be loaded/)).toBeTruthy();
    expect(screen.getAllByText(/Delivery store is offline\./)).toHaveLength(1);
    expect(screen.getAllByRole("alert").filter(alert => /offline|could not be loaded/.test(alert.textContent ?? ""))).toHaveLength(1);
    expect(screen.getByText("Not loaded.")).toBeTruthy();
    expect(screen.queryByText("No records found")).toBeNull();
    expect(toasts).not.toHaveBeenCalled();
    delete failing["get /public-api/webhooks/deliveries"];
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("table", { name: "Deliveries" })).toBeTruthy();
  });

  it("a failed account list says not loaded on the picker", async () => {
    const toasts = vi.spyOn(toast, "error");
    failing["get /public-api/accounts"] = "Accounts are offline.";
    mount(<WebhooksPage />);
    expect(await screen.findByText(/Some data could not be loaded/)).toBeTruthy();
    expect(screen.getAllByText(/Accounts are offline\./)).toHaveLength(1);
    expect(screen.getByText("Not loaded.")).toBeTruthy();
    expect(toasts).not.toHaveBeenCalled();
  });
});

describe("one-time secret", () => {
  async function issue(user: User) {
    mount(<ServiceAccountsPage />);
    await user.click(within(await openKeys(user)).getByRole("button", { name: "Issue key" }));
    await user.click(within(await dialogNamed("Issue key: REPORTS")).getByRole("button", { name: "Save" }));
    return dialogNamed("API key");
  }
  const secret = (dialog: HTMLElement) => within(dialog).getByRole<HTMLInputElement>("textbox", { name: "API key" }).value;

  it.each(["Escape", "backdrop", "close button"])("closing by %s asks while unmasked", async how => {
    const user = userEvent.setup();
    const dialog = await issue(user);
    if (how === "Escape") await user.type(within(dialog).getByRole("textbox", { name: "API key" }), "{Escape}");
    else if (how === "backdrop") await user.click(dialog.parentElement as HTMLElement);
    else await user.click(within(dialog).getByRole("button", { name: "Close dialog" }));
    const question = await screen.findByRole("alertdialog", { name: "Close without masking?" });
    await user.click(within(question).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(asking()).toBeNull());
    expect(secret(dialog)).toBe("fake-plain-key");
    await user.click(within(dialog).getByRole("button", { name: "Close dialog" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Close anyway" }));
    await gone("API key");
    expect(screen.queryByDisplayValue("fake-plain-key")).toBeNull();
  });

  it("closes directly once masked", async () => {
    const user = userEvent.setup();
    const dialog = await issue(user);
    await user.click(within(dialog).getByRole("button", { name: "Mask" }));
    await user.click(within(dialog).getByRole("button", { name: "Close dialog" }));
    await gone("API key");
    expect(asking()).toBeNull();
  });

  it("Done closes directly while unmasked", async () => {
    const user = userEvent.setup();
    await user.click(within(await issue(user)).getByRole("button", { name: "Done" }));
    await gone("API key");
    expect(asking()).toBeNull();
  });
});

describe("tables and row actions", () => {
  it("names each table and each row action", async () => {
    const user = userEvent.setup();
    mount(<WebhooksPage />);
    await selectAccount(user);
    expect(await screen.findByRole("table", { name: "Subscriptions" })).toBeTruthy();
    expect(screen.getByRole("table", { name: "Deliveries" })).toBeTruthy();
    expect(screen.getByRole("button", { name: `Edit: ${subscription.url}` })).toBeTruthy();
    expect(screen.getByRole("button", { name: `Resume: ${subscription.url}` })).toBeTruthy();
    expect(screen.getByRole("button", { name: `Resend: ${delivery.deliveryId}` })).toBeTruthy();
  });

  it("names the accounts and access log tables, their actions and one h1", async () => {
    mount(<ServiceAccountsPage />);
    expect(await screen.findByRole("table", { name: "Service Accounts" })).toBeTruthy();
    for (const action of ["Keys", "Edit", "Revoke"]) {
      expect(screen.getByRole("button", { name: `${action}: REPORTS` })).toBeTruthy();
    }
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    cleanup();
    mount(<AccessLogPage />);
    const table = await screen.findByRole("table", { name: "API Access Log" });
    // Null queryParamsJson renders em dash and correlation ID stays readable without ellipsis clipping.
    expect(within(table).getByText("—")).toBeTruthy();
    const corr = within(table).getByText("c-1");
    expect(corr.style.textOverflow).not.toBe("ellipsis");
    expect(corr.style.maxWidth).toBe("");
  });
});
