// Characterisation of every write the administration pages send, captured at the
// apiClient adapter (method, URL, params, body, If-Match / change headers and order).
// The pages and services are real; only the network is replaced.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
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
import { CompanySignInPage } from "./CompanySignInPage";
import { IntegrationsPage } from "./IntegrationsPage";
import { JobsPage } from "./JobsPage";
import { OrganizationPage } from "./OrganizationPage";
import { SettingsPage } from "./SettingsPage";

interface Sent {
  method: string;
  url: string;
  params?: unknown;
  body?: unknown;
  ifMatch?: string;
  changeReason?: string;
  changeControl?: string;
}

const originalAdapter = apiClient.defaults.adapter;
const log: Sent[] = [];
let responses: Record<string, unknown> = {};

beforeEach(() => {
  startNewLabsSession();
  log.length = 0;
  responses = {
    "get /signature-meanings": { SystemSettingChanged: "System setting changed", AccessReviewSigned: "Access review signed" }
  };
  apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const method = String(config.method);
    const url = String(config.url);
    const sent: Sent = { method, url };
    if (config.params !== undefined) sent.params = config.params;
    if (config.data !== undefined) sent.body = JSON.parse(String(config.data));
    const ifMatch = config.headers["If-Match"];
    const changeReason = config.headers["X-Change-Reason"];
    const changeControl = config.headers["X-Change-Control"];
    if (ifMatch) sent.ifMatch = String(ifMatch);
    if (changeReason) sent.changeReason = String(changeReason);
    if (changeControl) sent.changeControl = String(changeControl);
    log.push(sent);
    const key = `${method} ${url}`;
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
  localStorage.setItem("microlims_username", "admin");
  localStorage.setItem("microlims_full_name", "Ada Admin");
  return render(<MemoryRouter><AuthProvider><PinnedLightTheme>{page}</PinnedLightTheme></AuthProvider></MemoryRouter>);
}

async function expectSent(expected: Sent[]) {
  await waitFor(() => expect(log.length).toBeGreaterThanOrEqual(expected.length));
  expect(log).toEqual(expected);
}

const get = (url: string): Sent => ({ method: "get", url });
const dialogNamed = (name: string | RegExp) => screen.findByRole("dialog", { name });

const setting = (key: string, category: string, value: string, over: Record<string, unknown> = {}) => ({
  key, category, description: "d", valueType: "Integer", value, defaultValue: value, source: "Default", unit: null, min: null, max: null,
  allowedValues: null, isGxpRelevant: false, requiresSignature: false, version: 0, lastChangedAt: null, lastChangedByUserId: null,
  lastChangedByName: null, ...over
});

describe("Settings page writes", () => {
  beforeEach(() => {
    responses["get /admin/settings"] = {
      settings: [
        setting("security.lockout.max", "Security", "5", { requiresSignature: true }),
        setting("retention.days", "Retention", "30"),
        setting("Alerts.CriticalRecipients", "Alerts", "a@example.test", { valueType: "EmailList" }),
        setting("System.MaintenanceMode", "System", "false", { valueType: "Boolean", requiresSignature: true }),
        setting("System.MaintenanceMessage", "System", "Back soon", { valueType: "String" }),
        setting("System.AnnouncementBanner", "System", "", { valueType: "String" }),
        setting("System.AnnouncementSeverity", "System", "info", { valueType: "String" })
      ],
      fixedItems: []
    };
  });

  it("changes a setting without a signature", async () => {
    const user = userEvent.setup();
    renderPage(<SettingsPage />);
    await user.click(await screen.findByLabelText("Edit retention.days"));
    const value = screen.getByLabelText(/^Value/);
    await user.clear(value);
    await user.type(value, "60");
    const dialog = await dialogNamed("Change retention.days");
    await user.type(within(dialog).getByRole("textbox", { name: /Reason for change/ }), "  Align  ");
    log.length = 0;
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await expectSent([
      { method: "put", url: "/admin/settings/retention.days", body: { value: "60", reason: "Align" } },
      get("/admin/settings")
    ]);
  });

  it("changes a setting with a signature and sends the password", async () => {
    const user = userEvent.setup();
    renderPage(<SettingsPage />);
    await user.click(await screen.findByLabelText("Edit security.lockout.max"));
    const dialog = await dialogNamed("Change security.lockout.max");
    const value = within(dialog).getByLabelText(/^Value/);
    await user.clear(value);
    await user.type(value, "6");
    await user.type(within(dialog).getByRole("textbox", { name: /Reason for change/ }), "Tighten");
    await user.click(within(dialog).getByRole("button", { name: "Continue to sign" }));
    const sigDialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Change security\.lockout\.max$/ });
    await within(sigDialog).findByText("System setting changed");
    await user.type(within(sigDialog).getByLabelText(/^Password/), "Secret#1");
    log.length = 0;
    await user.click(within(sigDialog).getByRole("button", { name: "Sign and save setting" }));
    await expectSent([
      { method: "put", url: "/admin/settings/security.lockout.max", body: { value: "6", reason: "Tighten", password: "Secret#1" } },
      get("/admin/settings")
    ]);
  });

  it("sends a test alert with a reason", async () => {
    const user = userEvent.setup();
    responses["post /admin/alerts/test"] = { recipientCount: 0, sent: 0, outcomes: [] };
    renderPage(<SettingsPage />);
    await user.click(await screen.findByRole("button", { name: "Send test alert" }));
    const dialog = await dialogNamed("Send test alert");
    await user.type(within(dialog).getByRole("textbox", { name: /Reason/ }), "Drill");
    log.length = 0;
    await user.click(within(dialog).getByRole("button", { name: "Send test alert" }));
    await expectSent([{ method: "post", url: "/admin/alerts/test", body: { reason: "Drill" } }]);
  });

  it("turns maintenance mode on with reason and signature", async () => {
    const user = userEvent.setup();
    renderPage(<SettingsPage />);
    await user.click(await screen.findByRole("button", { name: "Turn maintenance mode on" }));
    const dialog = await dialogNamed("Turn maintenance mode on");
    await user.type(within(dialog).getByRole("textbox", { name: /Reason for change/ }), "Upgrade");
    await user.click(within(dialog).getByRole("button", { name: "Continue to sign" }));
    const sigDialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Turn maintenance mode on$/ });
    await within(sigDialog).findByText("System setting changed");
    await user.type(within(sigDialog).getByLabelText(/^Password/), "Secret#1");
    log.length = 0;
    await user.click(within(sigDialog).getByRole("button", { name: "Sign and turn maintenance mode on" }));
    await expectSent([
      { method: "put", url: "/admin/settings/System.MaintenanceMode", body: { value: "true", reason: "Upgrade", password: "Secret#1" } },
      get("/admin/settings")
    ]);
  });

  it("saves maintenance message, banner and severity in that order", async () => {
    const user = userEvent.setup();
    renderPage(<SettingsPage />);
    const section = await screen.findByRole("region", { name: "Maintenance and announcements" });
    const message = within(section).getByRole("textbox", { name: "Maintenance message" });
    await user.clear(message);
    await user.type(message, "Soon");
    await user.type(within(section).getByRole("textbox", { name: "Announcement banner" }), "Friday");
    await user.click(within(section).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "warning" }));
    await user.type(within(section).getByRole("textbox", { name: /Reason for change/ }), "Window");
    log.length = 0;
    await user.click(within(section).getByRole("button", { name: "Save message and banner" }));
    await expectSent([
      { method: "put", url: "/admin/settings/System.MaintenanceMessage", body: { value: "Soon", reason: "Window" } },
      { method: "put", url: "/admin/settings/System.AnnouncementBanner", body: { value: "Friday", reason: "Window" } },
      { method: "put", url: "/admin/settings/System.AnnouncementSeverity", body: { value: "warning", reason: "Window" } },
      get("/admin/settings")
    ]);
  });
});

const summary = { totalUsers: 1, activeUsers: 1, inactiveUsers: 0, dormantUsers: 1, neverLoggedInUsers: 0, sodConflictUsers: 0 };
const reviewUser = {
  userId: 2, username: "dormant", fullName: "Dora", isActive: true, deactivatedAt: null, roleId: 1, roleName: "Analyst", roleType: "Analyst",
  permissions: [], sections: [], lastSuccessfulLogin: null, neverLoggedIn: false, dormant: true, daysSinceLastActivity: 200,
  statusHistory: [], sodConflicts: []
};
const reviewDetail = {
  id: 7, generatedAt: "2026-10-28T09:00:00Z", generatedByUserId: 1, generatedByName: "Ada", periodLabel: "2026 Q4", status: "Draft",
  reviewerUserId: null, reviewerName: null, signedAt: null, electronicSignatureId: null, conclusion: null,
  snapshotSha256: "a".repeat(64), snapshotIntact: true,
  snapshot: { reportVersion: 1, generatedAt: "2026-10-28T09:00:00Z", periodLabel: "2026 Q4", dormantDays: 90, statusHistoryMonths: 12, summary, users: [reviewUser] },
  findings: [], canDecide: true
};
const reviewListItem = {
  id: 7, generatedAt: "2026-10-28T09:00:00Z", generatedByUserId: 1, generatedByName: "Ada", periodLabel: "2026 Q4", status: "Draft",
  reviewerUserId: null, reviewerName: null, signedAt: null, findingCount: 0, summary, canDecide: true
};

describe("Access review page writes", () => {
  beforeEach(() => {
    responses["get /admin/access-reviews"] = [reviewListItem];
    responses["get /admin/access-reviews/7"] = reviewDetail;
    responses["post /admin/access-reviews"] = reviewDetail;
    responses["post /admin/access-reviews/7/sign"] = { ...reviewDetail, status: "Signed" };
  });

  async function openReview(user: ReturnType<typeof userEvent.setup>) {
    renderPage(<AccessReviewPage />);
    await user.click(await screen.findByRole("button", { name: "Open 2026 Q4" }));
    await screen.findByRole("table", { name: "Accounts in the report" });
  }

  it("generates a review", async () => {
    const user = userEvent.setup();
    renderPage(<AccessReviewPage />);
    await user.click(await screen.findByRole("button", { name: "Generate review" }));
    const dialog = await dialogNamed("Generate access review");
    await user.type(within(dialog).getByRole("textbox", { name: "Period label" }), " 2026 Q4 ");
    await user.type(within(dialog).getByRole("textbox", { name: /^Reason/ }), " Quarterly ");
    log.length = 0;
    await user.click(within(dialog).getByRole("button", { name: "Generate" }));
    await expectSent([
      { method: "post", url: "/admin/access-reviews", body: { periodLabel: "2026 Q4", reason: "Quarterly" } },
      get("/admin/access-reviews")
    ]);
  });

  it("records a finding", async () => {
    const user = userEvent.setup();
    await openReview(user);
    await user.click(screen.getByRole("button", { name: "Add finding for dormant" }));
    const dialog = await dialogNamed("Finding for dormant");
    await user.type(within(dialog).getByRole("textbox", { name: /^Detail/ }), "Not used");
    log.length = 0;
    await user.click(within(dialog).getByRole("button", { name: "Record finding" }));
    await expectSent([
      { method: "post", url: "/admin/access-reviews/7/findings", body: { userId: 2, kind: "Dormant", detail: "Not used", action: "NoChange" } },
      get("/admin/access-reviews/7"),
      get("/admin/access-reviews")
    ]);
  });

  it("signs a review with password and conclusion", async () => {
    const user = userEvent.setup();
    await openReview(user);
    await user.click(screen.getByRole("button", { name: "Sign review" }));
    const sigDialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Sign review$/ });
    await within(sigDialog).findByText("Access review signed");
    await user.type(within(sigDialog).getByLabelText("Conclusion"), "Appropriate");
    await user.type(within(sigDialog).getByLabelText(/Password/), "Secret#1");
    log.length = 0;
    await user.click(within(sigDialog).getByRole("button", { name: "Sign review" }));
    await expectSent([
      { method: "post", url: "/admin/access-reviews/7/sign", body: { password: "Secret#1", conclusion: "Appropriate" } },
      get("/admin/access-reviews")
    ]);
  });

  it("exports the review", async () => {
    const user = userEvent.setup();
    const { createObjectURL, revokeObjectURL } = window.URL;
    window.URL.createObjectURL = () => "blob:x";
    window.URL.revokeObjectURL = () => {};
    try {
      await openReview(user);
      log.length = 0;
      await user.click(screen.getByRole("button", { name: "Export CSV" }));
      await expectSent([get("/admin/access-reviews/7/export")]);
    } finally {
      window.URL.createObjectURL = createObjectURL;
      window.URL.revokeObjectURL = revokeObjectURL;
    }
  });
});

describe("Company sign-in page writes", () => {
  const sso = (requiresSignature: boolean) => {
    responses["get /admin/sso"] = { mode: "Off", configuration: {}, lastTestPassedAt: null, blockers: [], unlinkedUsers: [] };
    responses["get /admin/settings"] = {
      settings: [setting("security.sso.mode", "Security", "Off", { valueType: "String", allowedValues: ["Off", "OpenIdConnect"], requiresSignature })],
      fixedItems: []
    };
  };

  it("tests the connection", async () => {
    const user = userEvent.setup();
    sso(false);
    responses["post /admin/sso/test"] = { passed: true, testedAt: "2026-11-12T08:30:00Z" };
    renderPage(<CompanySignInPage />);
    const test = await screen.findByRole("button", { name: "Test connection" });
    log.length = 0;
    await user.click(test);
    await expectSent([{ method: "post", url: "/admin/sso/test" }]);
  });

  it("switches the sign-in mode on with a reason", async () => {
    const user = userEvent.setup();
    sso(false);
    renderPage(<CompanySignInPage />);
    await user.click(await screen.findByRole("button", { name: "Switch on company sign-in" }));
    const dialog = await dialogNamed("Switch on company sign-in");
    await user.type(within(dialog).getByRole("textbox", { name: /Reason for change/ }), "Go live");
    log.length = 0;
    await user.click(within(dialog).getByRole("button", { name: "Switch on" }));
    await expectSent([
      { method: "put", url: "/admin/settings/security.sso.mode", body: { value: "OpenIdConnect", reason: "Go live" } },
      get("/admin/settings"),
      get("/admin/sso")
    ]);
  });

  it("switches the sign-in mode on with a signature", async () => {
    const user = userEvent.setup();
    sso(true);
    renderPage(<CompanySignInPage />);
    await user.click(await screen.findByRole("button", { name: "Switch on company sign-in" }));
    const dialog = await dialogNamed("Switch on company sign-in");
    await user.type(within(dialog).getByRole("textbox", { name: /Reason for change/ }), "Go live");
    await user.click(within(dialog).getByRole("button", { name: "Continue to sign" }));
    const sigDialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Switch on company sign-in$/ });
    await within(sigDialog).findByText("System setting changed");
    await user.type(within(sigDialog).getByLabelText(/^Password/), "Secret#1");
    log.length = 0;
    await user.click(within(sigDialog).getByRole("button", { name: "Sign and switch on" }));
    await expectSent([
      { method: "put", url: "/admin/settings/security.sso.mode", body: { value: "OpenIdConnect", reason: "Go live", password: "Secret#1" } },
      get("/admin/settings"),
      get("/admin/sso")
    ]);
  });

  it("previews and imports directory links", async () => {
    const user = userEvent.setup();
    sso(false);
    const preview = { rows: [{ row: 1, username: "jdoe", status: "Ok", message: "m" }] };
    responses["post /admin/sso/links/preview"] = preview;
    responses["post /admin/sso/links/import"] = { ...preview, applied: 1 };
    renderPage(<CompanySignInPage />);
    await user.click(await screen.findByRole("button", { name: "Import links from CSV" }));
    const dialog = await dialogNamed("Import directory links");
    await user.type(within(dialog).getByRole("textbox", { name: "CSV rows" }), "jdoe,john.doe");
    log.length = 0;
    await user.click(within(dialog).getByRole("button", { name: "Preview" }));
    await screen.findByRole("table", { name: "Directory link preview" });
    await user.type(within(dialog).getByRole("textbox", { name: /Reason for change/ }), "Sync");
    await user.click(within(dialog).getByRole("button", { name: "Import" }));
    const rows = [{ username: "jdoe", companyUsername: "john.doe" }];
    await expectSent([
      { method: "post", url: "/admin/sso/links/preview", body: { rows } },
      { method: "post", url: "/admin/sso/links/import", body: { rows, reason: "Sync" } },
      get("/admin/settings"),
      get("/admin/sso")
    ]);
  });
});

const job = {
  name: "CleanupWorker", description: "d", classification: "Housekeeping", canRunManually: true, classificationReason: "why",
  schedule: "Daily", lastRun: null, lastSuccessAt: null, lastFailureAt: null, lastPassFinishedAt: null, runningNow: false
};

describe("Jobs page writes", () => {
  it("runs a job with a trimmed reason", async () => {
    const user = userEvent.setup();
    responses["get /admin/jobs"] = [job];
    responses["post /admin/jobs/CleanupWorker/run"] = { outcome: "Succeeded" };
    renderPage(<JobsPage />);
    await user.click(await screen.findByRole("button", { name: "Run now" }));
    const dialog = await dialogNamed("Run CleanupWorker now");
    await user.type(within(dialog).getByRole("textbox", { name: /Reason/ }), " Audit ");
    log.length = 0;
    await user.click(within(dialog).getByRole("button", { name: "Run now" }));
    await expectSent([
      { method: "post", url: "/admin/jobs/CleanupWorker/run", body: { reason: "Audit" } },
      get("/admin/jobs")
    ]);
  });
});

describe("Integrations page writes", () => {
  const reload = [
    get("/admin/integrations/instrument-agents"),
    get("/admin/integrations/smtp"),
    get("/admin/integrations/storage")
  ];

  beforeEach(() => {
    responses["get /admin/integrations/instrument-agents"] = [{
      id: 1, code: "AGT-1", name: "PC", equipmentId: 4, equipmentCode: "E1", keyPrefix: "abc", status: "Online", lastSeenAt: null,
      createdAt: "2026-10-01T08:00:00Z", revokedAt: null, revokeReason: null
    }];
    responses["get /admin/integrations/smtp"] = {
      isConfigured: true, host: "h", port: 25, fromAddress: "f@example.test", enableSsl: true, authenticationConfigured: false,
      password: "", lastSendAtUtc: null, lastSendOutcome: null, lastSendError: null
    };
    responses["get /admin/integrations/storage"] = { provider: "Local", location: "/d", freeBytes: null, totalBytes: null };
    responses["post /admin/integrations/smtp/test"] = { recipientCount: 0, sent: 0, outcomes: [] };
    responses["post /admin/integrations/storage/probe"] = { succeeded: true, warning: null, steps: [] };
    responses["post /instrument-agents/1/rotate-key"] = { agent: {}, plainKey: "PLAIN" };
  });

  const render1 = () => renderPage(<IntegrationsPage />, [PERMISSIONS.MASTER_DATA_MANAGE]);

  it("sends a test email", async () => {
    const user = userEvent.setup();
    render1();
    await user.click(await screen.findByRole("button", { name: "Send test email" }));
    const dialog = await dialogNamed("Send test email");
    await user.type(within(dialog).getByRole("textbox", { name: "Send to" }), "ops@example.test");
    await user.type(within(dialog).getByRole("textbox", { name: /Reason/ }), "Relay");
    log.length = 0;
    await user.click(within(dialog).getByRole("button", { name: "Send test email" }));
    await expectSent([{ method: "post", url: "/admin/integrations/smtp/test", body: { to: "ops@example.test", reason: "Relay" } }]);
  });

  it("probes storage", async () => {
    const user = userEvent.setup();
    render1();
    await user.click(await screen.findByRole("button", { name: "Run storage probe" }));
    const dialog = await dialogNamed("Run storage probe");
    await user.type(within(dialog).getByRole("textbox", { name: /Reason/ }), "Check");
    log.length = 0;
    await user.click(within(dialog).getByRole("button", { name: "Run probe" }));
    await expectSent([{ method: "post", url: "/admin/integrations/storage/probe", body: { reason: "Check" } }]);
  });

  it("rotates an agent key and shows it once", async () => {
    const user = userEvent.setup();
    render1();
    const rotate = await screen.findByRole("button", { name: "Rotate key of AGT-1" });
    log.length = 0;
    await user.click(rotate);
    await expectSent([{ method: "post", url: "/instrument-agents/1/rotate-key" }, ...reload]);
    const dialog = await dialogNamed("New key for AGT-1");
    expect((within(dialog).getByRole("textbox", { name: "New agent key" }) as HTMLInputElement).value).toBe("PLAIN");
  });

  it("revokes an agent with a trimmed reason", async () => {
    const user = userEvent.setup();
    render1();
    await user.click(await screen.findByRole("button", { name: "Revoke AGT-1" }));
    const dialog = await dialogNamed("Revoke AGT-1");
    await user.type(within(dialog).getByRole("textbox", { name: /Reason/ }), " Lost ");
    log.length = 0;
    await user.click(within(dialog).getByRole("button", { name: "Revoke" }));
    await expectSent([{ method: "post", url: "/instrument-agents/1/revoke", body: { reason: "Lost" } }, ...reload]);
  });
});

describe("Organization page writes", () => {
  const departmentsUrl = "/document-control/config/departments";
  const list: Sent = { method: "get", url: departmentsUrl, params: { includeInactive: true } };

  beforeEach(() => {
    responses[`get ${departmentsUrl}`] = [{
      id: 1, version: 7, code: "QC", name: "Quality Control", isActive: true,
      sections: [
        { id: 11, version: 3, departmentId: 1, departmentName: "Quality Control", name: "Micro", isActive: true },
        { id: 12, version: 4, departmentId: 1, departmentName: "Quality Control", name: "Old", isActive: false }
      ]
    }];
    responses[`get ${departmentsUrl}/1/impact`] = { activeDocuments: 1, activeMemberships: 0, openWork: 0, hasReferences: true };
    responses["get /document-control/config/sections/11/impact"] = { activeDocuments: 0, activeMemberships: 0, openWork: 0, hasReferences: false };
  });

  async function start(button: string, title: string) {
    const user = userEvent.setup();
    renderPage(<OrganizationPage />);
    await screen.findByText("QC: Quality Control");
    log.length = 0;
    await user.click(screen.getAllByRole("button", { name: button })[0]);
    return { user, dialog: await dialogNamed(title) };
  }
  const reason = (dialog: HTMLElement) => within(dialog).getByRole("textbox", { name: /Reason for change/ });

  it("creates a department", async () => {
    const { user, dialog } = await start("Add department", "Add department");
    await user.type(within(dialog).getByRole("textbox", { name: /^Code/ }), " MB ");
    await user.type(within(dialog).getByRole("textbox", { name: /^Name/ }), " Micro dept ");
    await user.type(reason(dialog), " New ");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await expectSent([{ method: "post", url: departmentsUrl, body: { code: "MB", name: "Micro dept", reason: "New" } }, list]);
  });

  it("renames a department with If-Match", async () => {
    const { user, dialog } = await start("Rename department QC", "Rename department QC");
    const name = within(dialog).getByRole("textbox", { name: /^Name/ });
    await user.clear(name);
    await user.type(name, "QC lab");
    await user.type(reason(dialog), "Naming");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await expectSent([
      { method: "put", url: `${departmentsUrl}/1`, body: { name: "QC lab", isActive: true, reason: "Naming" }, ifMatch: '"7"' },
      list
    ]);
  });

  it("deactivates a department that is in use", async () => {
    const { user, dialog } = await start("Deactivate department QC", "Deactivate department QC");
    await within(dialog).findByText(/still in use/);
    await user.type(reason(dialog), "Merged");
    await user.click(within(dialog).getByRole("button", { name: "Deactivate anyway" }));
    await expectSent([
      get(`${departmentsUrl}/1/impact`),
      { method: "put", url: `${departmentsUrl}/1`, body: { name: "Quality Control", isActive: false, reason: "Merged", confirmDeactivation: true }, ifMatch: '"7"' },
      list
    ]);
  });

  it("adds a section", async () => {
    const { user, dialog } = await start("Add section", "Add section to Quality Control");
    await user.type(within(dialog).getByRole("textbox", { name: /^Name/ }), "Chem");
    await user.type(reason(dialog), "New");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await expectSent([{ method: "post", url: "/document-control/config/sections", body: { departmentId: 1, name: "Chem", reason: "New" } }, list]);
  });

  it("renames a section with If-Match", async () => {
    const { user, dialog } = await start("Rename section Micro", "Rename section Micro");
    await user.type(within(dialog).getByRole("textbox", { name: /^Name/ }), " lab");
    await user.type(reason(dialog), "Naming");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await expectSent([
      { method: "put", url: "/document-control/config/sections/11", body: { name: "Micro lab", isActive: true, reason: "Naming" }, ifMatch: '"3"' },
      list
    ]);
  });

  it("deactivates an unused section", async () => {
    const { user, dialog } = await start("Deactivate section Micro", "Deactivate section Micro");
    await within(dialog).findByText(/Nothing refers to it/);
    await user.type(reason(dialog), "Closed");
    await user.click(within(dialog).getByRole("button", { name: "Deactivate" }));
    await expectSent([
      get("/document-control/config/sections/11/impact"),
      { method: "put", url: "/document-control/config/sections/11", body: { name: "Micro", isActive: false, reason: "Closed", confirmDeactivation: false }, ifMatch: '"3"' },
      list
    ]);
  });

  it("activates an inactive section", async () => {
    const { user, dialog } = await start("Activate section Old", "Activate section Old");
    await user.type(reason(dialog), "Reopened");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await expectSent([
      { method: "put", url: "/document-control/config/sections/12", body: { name: "Old", isActive: true, reason: "Reopened", confirmDeactivation: false }, ifMatch: '"4"' },
      list
    ]);
  });
});
