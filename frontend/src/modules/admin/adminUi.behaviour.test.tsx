// Behaviour of the administration pages: regulated times in UTC (G37), a failed history
// load (G75), dialogs that write (G62, G64) and valid heading/table markup (G65).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { InternalAxiosRequestConfig } from "axios";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../contexts/AuthContext";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { apiClient } from "../../services/apiClient";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { PERMISSIONS } from "../../routes/routes";
import { AccessReviewPage } from "./AccessReviewPage";
import { IntegrationsPage } from "./IntegrationsPage";
import { JobsPage } from "./JobsPage";
import { OrganizationPage } from "./OrganizationPage";
import { SettingsPage } from "./SettingsPage";

const originalAdapter = apiClient.defaults.adapter;
const writes: string[] = [];
let responses: Record<string, unknown> = {};
// A request listed here is not answered until release() is called; one in `failing` is refused once.
let holding = new Set<string>();
let release = () => {};
let failing = new Set<string>();

beforeEach(() => {
  startNewLabsSession();
  writes.length = 0;
  responses = {};
  holding = new Set();
  release = () => {};
  failing = new Set();
  apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const key = `${config.method} ${config.url}`;
    if (config.method !== "get") writes.push(key);
    if (holding.has(key)) await new Promise<void>((resolve) => { release = resolve; });
    if (failing.delete(key)) throw new Error("refused");
    return { data: { data: key in responses ? responses[key] : {} }, status: 200, statusText: "OK", headers: {}, config };
  };
});

afterEach(() => {
  cleanup();
  apiClient.defaults.adapter = originalAdapter;
  localStorage.clear();
  vi.unstubAllEnvs();
});

function renderPage(page: ReactElement, permissions: string[] = []) {
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
  return render(<MemoryRouter><AuthProvider><PinnedLightTheme>{page}</PinnedLightTheme></AuthProvider></MemoryRouter>);
}

const summary = { totalUsers: 1, activeUsers: 1, inactiveUsers: 0, dormantUsers: 0, neverLoggedInUsers: 0, sodConflictUsers: 0 };
const signed = {
  id: 7, generatedAt: "2026-11-17T20:00:00Z", generatedByUserId: 1, generatedByName: "Ada", periodLabel: "2026 Q4", status: "Signed",
  reviewerUserId: 2, reviewerName: "Quinn", signedAt: "2026-11-17T20:30:00Z", findingCount: 0, summary, canDecide: false
};

function reviewResponses() {
  responses["get /admin/access-reviews"] = [signed];
  responses["get /admin/access-reviews/7"] = {
    ...signed, electronicSignatureId: 1, conclusion: "Fine", snapshotSha256: "a".repeat(64), snapshotIntact: true, findings: [],
    snapshot: { reportVersion: 1, generatedAt: signed.generatedAt, periodLabel: "2026 Q4", dormantDays: 90, statusHistoryMonths: 12, summary, users: [] }
  };
}

describe("Access review times (G37)", () => {
  it("shows the signature time in UTC with the zone, whatever the browser zone", async () => {
    vi.stubEnv("TZ", "Asia/Tokyo");
    const user = userEvent.setup();
    reviewResponses();
    renderPage(<AccessReviewPage />);
    expect(await screen.findByText("Quinn, 17 Nov 2026, 20:30 UTC")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Open 2026 Q4" }));
    expect(await screen.findByText("Signed by Quinn on 17 Nov 2026, 20:30 UTC. Conclusion: Fine")).toBeTruthy();
  });
});

const signatureSetting = {
  key: "security.lockout.max", category: "Security", description: "d", valueType: "Integer", value: "5", defaultValue: "5",
  source: "Default", unit: null, min: null, max: null, allowedValues: null, isGxpRelevant: true, requiresSignature: true,
  version: 1, lastChangedAt: null, lastChangedByUserId: null, lastChangedByName: null
};

describe("Setting history (G75)", () => {
  it("says the history could not be loaded, not that there is none, and can retry", async () => {
    const user = userEvent.setup();
    responses["get /admin/settings"] = { settings: [signatureSetting], fixedItems: [] };
    responses["get /admin/settings/security.lockout.max/history"] = [
      { version: 1, value: "6", previousValue: "5", changedByUserId: 1, changedByName: "Ada", changedAt: "2026-10-27T10:00:00Z", reason: "Tighten", electronicSignatureId: null }
    ];
    failing.add("get /admin/settings/security.lockout.max/history");
    renderPage(<SettingsPage />);
    await user.click(await screen.findByRole("button", { name: "History of security.lockout.max" }));
    expect(await screen.findByText("Could not load the change history.")).toBeTruthy();
    expect(screen.queryByText(/No changes recorded/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Reason: Tighten")).toBeTruthy();
    expect(screen.queryByText("Could not load the change history.")).toBeNull();
  });
});

describe("Setting history of another setting", () => {
  const url = "get /admin/settings/security.lockout.max/history";
  const other = { ...signatureSetting, key: "security.session.minutes" };
  const version = (reason: string) => [{
    version: 1, value: "6", previousValue: "5", changedByUserId: 1, changedByName: "Ada", changedAt: "2026-10-27T10:00:00Z", reason, electronicSignatureId: null
  }];

  it.each([["answer", false], ["failure", true]])("ignores a late %s for the setting opened before", async (_, fails) => {
    const user = userEvent.setup();
    responses["get /admin/settings"] = { settings: [signatureSetting, other], fixedItems: [] };
    responses[url] = version("First setting");
    responses["get /admin/settings/security.session.minutes/history"] = version("Second setting");
    holding.add(url);
    if (fails) failing.add(url);
    renderPage(<SettingsPage />);
    await user.click(await screen.findByRole("button", { name: "History of security.lockout.max" }));
    await user.keyboard("{Escape}");
    await user.click(await screen.findByRole("button", { name: "History of security.session.minutes" }));
    expect(await screen.findByText("Reason: Second setting")).toBeTruthy();
    await act(async () => { release(); await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(screen.getByText("Reason: Second setting")).toBeTruthy();
    expect(screen.queryByText("Reason: First setting")).toBeNull();
    expect(screen.queryByText("Could not load the change history.")).toBeNull();
  });
});

describe("Organization memberships", () => {
  it("says the users could not be loaded, not that there are none, and can retry", async () => {
    const user = userEvent.setup();
    pageResponses();
    responses["get /users"] = [{ id: 5, username: "ada", fullName: "Ada Admin", isActive: true, role: { id: 1, name: "Analyst" } }];
    failing.add("get /users");
    renderPage(<OrganizationPage />, [PERMISSIONS.USERS_MANAGE]);
    expect(await screen.findByText("Could not load the users.")).toBeTruthy();
    expect(screen.queryByText(/No users/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("@ada")).toBeTruthy();
    expect(screen.queryByText("Could not load the users.")).toBeNull();
  });
});

const job = {
  name: "CleanupWorker", description: "d", classification: "Housekeeping", canRunManually: true, classificationReason: "why",
  schedule: "Daily", lastRun: null, lastSuccessAt: null, lastFailureAt: null, lastPassFinishedAt: null, runningNow: false
};
const departments = [{
  id: 1, version: 7, code: "QC", name: "Quality Control", isActive: true,
  sections: [{ id: 11, version: 3, departmentId: 1, departmentName: "Quality Control", name: "Micro", isActive: true }]
}];

function pageResponses() {
  responses["get /admin/jobs"] = [job];
  responses["get /admin/integrations/instrument-agents"] = [{
    id: 1, code: "AGT-1", name: "PC", equipmentId: 4, equipmentCode: "E1", keyPrefix: "abc", status: "Online", lastSeenAt: null,
    createdAt: "2026-10-01T08:00:00Z", revokedAt: null, revokeReason: null
  }];
  responses["get /admin/integrations/smtp"] = {
    isConfigured: true, host: "h", port: 25, fromAddress: "f@example.test", enableSsl: true, authenticationConfigured: false,
    password: "", lastSendAtUtc: null, lastSendOutcome: null, lastSendError: null
  };
  responses["get /admin/integrations/storage"] = { provider: "Local", location: "/d", freeBytes: null, totalBytes: null };
  responses["get /document-control/config/departments"] = departments;
  responses["get /document-control/config/departments/1/impact"] = { activeDocuments: 0, activeMemberships: 0, openWork: 0, hasReferences: false };
}

// The dialogs that write, how each is opened, its write and its confirm button.
const writingDialogs = [
  { label: "revoke agent", page: <IntegrationsPage />, open: "Revoke AGT-1", title: "Revoke AGT-1", confirm: "Revoke",
    write: "post /instrument-agents/1/revoke", destructive: true },
  { label: "run job", page: <JobsPage />, open: "Run now", title: "Run CleanupWorker now", confirm: "Run now",
    write: "post /admin/jobs/CleanupWorker/run", destructive: false },
  { label: "organization change", page: <OrganizationPage />, open: "Rename department QC", title: "Rename department QC", confirm: "Save",
    write: "put /document-control/config/departments/1", destructive: false },
  { label: "organization deactivation", page: <OrganizationPage />, open: "Deactivate department QC", title: "Deactivate department QC", confirm: "Deactivate",
    write: "put /document-control/config/departments/1", destructive: true }
];

describe.each(writingDialogs)("$label dialog", ({ page, open, title, confirm, write, destructive }) => {
  async function openDialog() {
    const user = userEvent.setup();
    pageResponses();
    renderPage(page, [PERMISSIONS.MASTER_DATA_MANAGE]);
    await user.click(await screen.findByRole("button", { name: open }));
    const dialog = await screen.findByRole("dialog", { name: title });
    return { user, dialog };
  }
  const reasonBox = (dialog: HTMLElement) => within(dialog).getByRole("textbox", { name: /Reason/ }) as HTMLTextAreaElement;
  const gone = () => waitFor(() => expect(screen.queryByRole("dialog", { name: title })).toBeNull());

  if (destructive) {
    it("opens with focus on Cancel", async () => {
      const { dialog } = await openDialog();
      await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" })));
    });
  }

  it("closes without asking when nothing was typed", async () => {
    const { user, dialog } = await openDialog();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await gone();
    expect(screen.queryByText("Discard entries?")).toBeNull();
  });

  it("asks before discarding typed entries, keeps them on Cancel and discards on Discard", async () => {
    const { user, dialog } = await openDialog();
    await user.type(reasonBox(dialog), "Because");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    const ask = await screen.findByRole("alertdialog", { name: "Discard entries?" });
    await user.click(within(ask).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(reasonBox(dialog).value).toBe("Because");

    await user.keyboard("{Escape}");
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard" }));
    await gone();
    expect(writes).toEqual([]);
  });

  it("cannot be dismissed or submitted twice while the write is in flight", async () => {
    const { user, dialog } = await openDialog();
    await user.type(reasonBox(dialog), "Because");
    holding.add(write);
    await user.click(within(dialog).getByRole("button", { name: confirm }));
    await waitFor(() => expect(writes).toEqual([write]));
    expect((within(dialog).getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(dialog).getByRole("button", { name: "Close dialog" }) as HTMLButtonElement).disabled).toBe(true);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: title })).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    release();
    await gone();
    expect(writes).toEqual([write]);
  });
});

describe("Markup (G65)", () => {
  const cases: [string, ReactElement, string | null][] = [
    ["access review", <AccessReviewPage />, "Open 2026 Q4"],
    ["jobs", <JobsPage />, null]
  ];
  it.each(cases)("%s puts no block element inside a heading, paragraph or span", async (_, page, openButton) => {
    const user = userEvent.setup();
    pageResponses();
    reviewResponses();
    const { container } = renderPage(page);
    await screen.findByRole("table");
    if (openButton) {
      await user.click(screen.getByRole("button", { name: openButton }));
      await screen.findByRole("table", { name: "Accounts in the report" });
    }
    expect(container.querySelectorAll("h1 div, h2 div, h3 div, h6 div, p div, span div")).toHaveLength(0);
  });
});
