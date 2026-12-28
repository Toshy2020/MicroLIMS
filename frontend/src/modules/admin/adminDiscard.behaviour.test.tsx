// Administration dialogs ask before discarding typed entries (G91) and the long lists page (G90).
import type { InternalAxiosRequestConfig } from "axios";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ReactElement } from "react";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { apiClient } from "../../services/apiClient";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { PERMISSIONS } from "../../routes/routes";
import { AccessReviewPage } from "./AccessReviewPage";
import { CompanySignInPage } from "./CompanySignInPage";
import { IntegrationsPage } from "./IntegrationsPage";
import { OrganizationPage } from "./OrganizationPage";
import { SettingsPage } from "./SettingsPage";

const originalAdapter = apiClient.defaults.adapter;
let responses: Record<string, unknown> = {};

beforeEach(() => {
  startNewLabsSession();
  responses = {};
  apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const key = `${config.method} ${config.url}`;
    return { data: { data: key in responses ? responses[key] : {} }, status: 200, statusText: "OK", headers: {}, config };
  };
});

afterEach(() => {
  cleanup();
  apiClient.defaults.adapter = originalAdapter;
  localStorage.clear();
});

function renderPage(page: ReactElement, permissions: string[] = []) {
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
  return render(<MemoryRouter><AuthProvider><PinnedLightTheme>{page}</PinnedLightTheme></AuthProvider></MemoryRouter>);
}

const setting = (key: string, category: string, value: string, over: Record<string, unknown> = {}) => ({
  key, category, description: "d", valueType: "Integer", value, defaultValue: value, source: "Default", unit: null, min: null, max: null,
  allowedValues: null, isGxpRelevant: false, requiresSignature: false, version: 0, lastChangedAt: null, lastChangedByUserId: null,
  lastChangedByName: null, ...over
});

const summary = { totalUsers: 1, activeUsers: 1, inactiveUsers: 0, dormantUsers: 0, neverLoggedInUsers: 0, sodConflictUsers: 0, enforcedPermissionCount: 1 };
const account = (i: number) => ({
  userId: i, username: `user${i}`, fullName: `User ${i}`, isActive: true, deactivatedAt: null, roleName: "Analyst", roleType: "Analyst",
  permissions: [], sections: [], lastSuccessfulLogin: null, statusHistory: [], sodConflicts: [], dormant: false, neverLoggedIn: false,
  signInMethod: "Local", isEmergencyAccount: false, mfaState: "Enrolled"
});

function reviews(users: ReturnType<typeof account>[]) {
  const detail = {
    id: 7, generatedAt: "2026-10-28T09:00:00Z", generatedByUserId: 1, generatedByName: "Ada", periodLabel: "2026 Q4", status: "Draft",
    reviewerUserId: null, reviewerName: null, signedAt: null, findingCount: 0, summary, canDecide: true, findings: [],
    snapshotSha256: "a".repeat(64), snapshotIntact: true,
    snapshot: { reportVersion: 1, generatedAt: "2026-10-28T09:00:00Z", periodLabel: "2026 Q4", dormantDays: 90, statusHistoryMonths: 12, summary, users }
  };
  responses["get /admin/access-reviews"] = [detail];
  responses["get /admin/access-reviews/7"] = detail;
}

const ask = () => screen.queryByRole("alertdialog", { name: "Discard entries?" });

// Opens the dialog, checks an untouched close is silent, then that a typed one asks and keeps the entry.
async function expectGuard(opener: () => Promise<void>, title: string, field: RegExp | string, close: string) {
  const user = userEvent.setup();
  await opener();
  let dialog = await screen.findByRole("dialog", { name: title });
  await user.click(within(dialog).getByRole("button", { name: close }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: title })).toBeNull());
  expect(ask()).toBeNull();

  await opener();
  dialog = await screen.findByRole("dialog", { name: title });
  await user.type(within(dialog).getByRole("textbox", { name: field }), "typed");
  await user.click(within(dialog).getByRole("button", { name: close }));
  const confirm = await screen.findByRole("alertdialog", { name: "Discard entries?" });
  await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(ask()).toBeNull());
  expect((within(dialog).getByRole("textbox", { name: field }) as HTMLInputElement).value).toBe("typed");

  await user.keyboard("{Escape}");
  const again = await screen.findByRole("alertdialog", { name: "Discard entries?" });
  await user.click(within(again).getByRole("button", { name: "Discard" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: title })).toBeNull());

  await opener();
  dialog = await screen.findByRole("dialog", { name: title });
  expect((within(dialog).getByRole("textbox", { name: field }) as HTMLInputElement).value).toBe("");
}

const press = (name: string) => async () => {
  await userEvent.setup().click(await screen.findByRole("button", { name }));
};

describe("administration dialogs ask before discarding typed entries", () => {
  beforeEach(() => {
    responses["get /admin/settings"] = {
      settings: [
        setting("retention.days", "Retention", "30"),
        setting("System.MaintenanceMode", "System", "false", { valueType: "Boolean", requiresSignature: true })
      ],
      fixedItems: []
    };
  });

  it("setting change", async () => {
    renderPage(<SettingsPage />);
    await expectGuard(press("Edit retention.days"), "Change retention.days", /Reason for change/, "Cancel");
  });

  it("setting change asks when only the value changed", async () => {
    const user = userEvent.setup();
    renderPage(<SettingsPage />);
    await press("Edit retention.days")();
    const dialog = await screen.findByRole("dialog", { name: "Change retention.days" });
    await user.type(within(dialog).getByLabelText(/^Value/), "1");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("alertdialog", { name: "Discard entries?" })).toBeTruthy();
  });

  it("maintenance mode", async () => {
    renderPage(<SettingsPage />);
    await expectGuard(press("Turn maintenance mode on"), "Turn maintenance mode on", /Reason for change/, "Cancel");
  });

  it("sign-in mode", async () => {
    responses["get /admin/settings"] = { settings: [setting("security.sso.mode", "Security", "Off", { valueType: "String", allowedValues: ["Off", "OpenIdConnect"] })], fixedItems: [] };
    responses["get /admin/sso"] = { mode: "Off", lastTestPassedAt: null, blockers: [], configuration: {}, unlinkedUsers: [] };
    renderPage(<CompanySignInPage />);
    await expectGuard(press("Switch on company sign-in"), "Switch on company sign-in", /Reason for change/, "Cancel");
  });

  it("access review generation", async () => {
    responses["get /admin/access-reviews"] = [];
    renderPage(<AccessReviewPage />);
    await expectGuard(press("Generate review"), "Generate access review", /^Reason/, "Cancel");
  });

  it("access review finding", async () => {
    reviews([account(2)]);
    renderPage(<AccessReviewPage />);
    await press("Open 2026 Q4")();
    await expectGuard(press("Add finding for user2"), "Finding for user2", /^Detail/, "Cancel");
  });

  it("test action, and closes silently once the entry has been sent", async () => {
    const user = userEvent.setup();
    responses["get /admin/integrations/instrument-agents"] = [];
    responses["get /admin/integrations/smtp"] = { isConfigured: true, host: "h", port: 25, fromAddress: "f@x.test", enableSsl: true, authenticationConfigured: false, password: "", lastSendAtUtc: null, lastSendOutcome: null, lastSendError: null };
    responses["get /admin/integrations/storage"] = { provider: "Local", location: "/d", freeBytes: null, totalBytes: null };
    responses["post /admin/integrations/storage/probe"] = { succeeded: true, warning: null, steps: [] };
    renderPage(<IntegrationsPage />, [PERMISSIONS.MASTER_DATA_MANAGE]);
    await expectGuard(press("Run storage probe"), "Run storage probe", /Reason/, "Close");

    const dialog = await screen.findByRole("dialog", { name: "Run storage probe" });
    await user.type(within(dialog).getByRole("textbox", { name: /Reason/ }), "Check");
    await user.click(within(dialog).getByRole("button", { name: "Run probe" }));
    await within(dialog).findByText("Storage write, read and delete succeeded.", { exact: false }).catch(() => undefined);
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Close" })).toHaveProperty("disabled", false));
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Run storage probe" })).toBeNull());
    expect(ask()).toBeNull();
  });
});

describe("long administration lists page", () => {
  const many = Array.from({ length: 30 }, (_, i) => account(i + 100));

  it("access review accounts keep their name and show 25 at a time", async () => {
    reviews(many);
    renderPage(<AccessReviewPage />);
    await press("Open 2026 Q4")();
    const table = await screen.findByRole("table", { name: "Accounts in the report" });
    expect(within(table).getAllByRole("row")).toHaveLength(26);
  });

  it("organization memberships keep their name and show 25 at a time", async () => {
    responses["get /document-control/config/departments"] = [];
    responses["get /users"] = many.map((u) => ({ ...u, id: u.userId, role: { id: 1, name: "Analyst", type: "Analyst" } }));
    renderPage(<OrganizationPage />, [PERMISSIONS.USERS_MANAGE]);
    const table = await screen.findByRole("table", { name: "User memberships" });
    await waitFor(() => expect(within(table).getAllByRole("row")).toHaveLength(26));
  });
});
