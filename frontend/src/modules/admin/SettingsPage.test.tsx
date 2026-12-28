import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../contexts/AuthContext";
import { apiClient } from "../../services/apiClient";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { SettingsPage } from "./SettingsPage";
import { SettingsService, SystemSetting } from "./services/SettingsService";
import { IntegrationsService } from "./services/IntegrationsService";

vi.mock("./services/SettingsService", () => ({ SettingsService: { getAll: vi.fn(), update: vi.fn(), history: vi.fn() } }));
vi.mock("./services/IntegrationsService", () => ({ IntegrationsService: { sendTestAlert: vi.fn() } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

beforeEach(() => { startNewLabsSession(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks(); vi.unstubAllEnvs(); });

function renderPage() {
  return render(<MemoryRouter><AuthProvider><PinnedLightTheme><SettingsPage /></PinnedLightTheme></AuthProvider></MemoryRouter>);
}

const base: SystemSetting = {
  key: "security.lockout.maxFailedAttempts", category: "Security", description: "Failed sign-ins before the account is locked.",
  valueType: "Integer", value: "5", defaultValue: "5", source: "Default", unit: "attempts", min: 3, max: 20, allowedValues: null,
  isGxpRelevant: true, requiresSignature: true, version: 0, lastChangedAt: null, lastChangedByUserId: null, lastChangedByName: null
};
const plain: SystemSetting = {
  ...base, key: "retention.sessionTokens.retentionDays", category: "Retention", description: "Token retention.",
  value: "30", defaultValue: "30", unit: "days", min: 1, max: 365, isGxpRelevant: false, requiresSignature: false
};

function mockOverview() {
  vi.mocked(SettingsService.getAll).mockResolvedValue({
    settings: [base, plain],
    fixedItems: [{ key: "secrets", label: "Secrets", value: "********", source: "Environment", note: "Never stored.", editLocation: null }]
  });
}

describe("SettingsPage", () => {
  it("lists settings with value, source and the masked secrets row", async () => {
    mockOverview();
    renderPage();
    expect(await screen.findByText("security.lockout.maxFailedAttempts")).toBeTruthy();
    expect(screen.getByText(/5 attempts/)).toBeTruthy();
    expect(screen.getByText("********")).toBeTruthy();
    expect(screen.getByText("Signature")).toBeTruthy();
  });

  it("requires a reason and saves a non-GxP key without a password", async () => {
    const user = userEvent.setup();
    mockOverview();
    vi.mocked(SettingsService.update).mockResolvedValue({ ...plain, value: "60", version: 1 });
    renderPage();
    await user.click(await screen.findByLabelText("Edit retention.sessionTokens.retentionDays"));
    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    const value = screen.getByLabelText(/^Value/);
    await user.clear(value);
    await user.type(value, "60");
    await user.type(screen.getByLabelText(/Reason for change/), "Align with policy");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(SettingsService.update).toHaveBeenCalledWith("retention.sessionTokens.retentionDays", "60", "Align with policy", undefined));
  });

  it("asks for the signature on a GxP-relevant key and sends the password", async () => {
    const user = userEvent.setup();
    mockOverview();
    vi.spyOn(apiClient, "get").mockResolvedValue({ data: { data: { SystemSettingChanged: "System setting changed" } } });
    vi.mocked(SettingsService.update).mockResolvedValue({ ...base, value: "6", version: 1 });
    renderPage();
    await user.click(await screen.findByLabelText("Edit security.lockout.maxFailedAttempts"));
    const value = screen.getByLabelText(/^Value/);
    await user.clear(value);
    await user.type(value, "6");
    await user.type(screen.getByLabelText(/Reason for change/), "Tighten lockout");
    await user.click(screen.getByRole("button", { name: "Continue to sign" }));
    const sigDialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Change security\.lockout\.maxFailedAttempts$/ });
    expect(await within(sigDialog).findByText("System setting changed")).toBeTruthy();
    expect(within(sigDialog).getByText("Signature meaning").parentElement?.textContent).toBe("Signature meaningSystem setting changed");
    expect(within(sigDialog).getByText("security.lockout.maxFailedAttempts")).toBeTruthy();
    expect(within(sigDialog).getByText("5 attempts → 6 attempts")).toBeTruthy();
    expect(within(sigDialog).getByText("Tighten lockout")).toBeTruthy();
    expect(within(sigDialog).queryByText(/I am changing the system setting/)).toBeNull();
    expect(SettingsService.update).not.toHaveBeenCalled();
    await user.type(within(sigDialog).getByLabelText(/^Password/), "Secret#1");
    await user.click(within(sigDialog).getByRole("button", { name: "Sign and save setting" }));
    await waitFor(() => expect(SettingsService.update).toHaveBeenCalledWith("security.lockout.maxFailedAttempts", "6", "Tighten lockout", "Secret#1"));
  });

  it("blocks signing when the catalogue fails, including submitting with Enter", async () => {
    const user = userEvent.setup();
    mockOverview();
    vi.spyOn(apiClient, "get").mockRejectedValue(new Error("Unavailable"));
    renderPage();
    await user.click(await screen.findByLabelText("Edit security.lockout.maxFailedAttempts"));
    const value = screen.getByLabelText(/^Value/);
    await user.clear(value);
    await user.type(value, "6");
    await user.type(screen.getByLabelText(/Reason for change/), "Tighten lockout");
    await user.click(screen.getByRole("button", { name: "Continue to sign" }));
    expect(await screen.findByText(/recorded signature statement is unavailable/i)).toBeTruthy();
    await user.type(screen.getByLabelText(/^Password/), "Secret#1{Enter}");
    expect((screen.getByRole("button", { name: "Sign and save setting" }) as HTMLButtonElement).disabled).toBe(true);
    expect(SettingsService.update).not.toHaveBeenCalled();
  });

  it("shows the history of a setting in UTC", async () => {
    vi.stubEnv("TZ", "America/New_York");
    const user = userEvent.setup();
    mockOverview();
    vi.mocked(SettingsService.history).mockResolvedValue([
      { version: 1, value: "6", previousValue: "5", changedByUserId: 1, changedByName: "Ada Admin", changedAt: "2026-10-27T10:00:00Z", reason: "Tighten lockout", electronicSignatureId: 9 }
    ]);
    renderPage();
    await user.click(await screen.findByLabelText("History of security.lockout.maxFailedAttempts"));
    expect(await screen.findByText("Reason: Tighten lockout")).toBeTruthy();
    expect(screen.getByText(/\(e-signed\)/)).toBeTruthy();
    expect(screen.getByText(/27 Oct 2026, 10:00 UTC/)).toBeTruthy();
  });

  it("says so when the settings cannot be loaded", async () => {
    vi.mocked(SettingsService.getAll).mockRejectedValue(new Error("403"));
    renderPage();
    expect(await screen.findByText(/Could not load the settings/)).toBeTruthy();
  });

  const recipients: SystemSetting = {
    ...plain, key: "Alerts.CriticalRecipients", category: "Alerts", description: "Who is emailed.", valueType: "EmailList",
    value: "a@example.test,b@example.test", defaultValue: "", unit: "addresses", min: null, max: 20
  };

  it("edits the recipient list one per line, allows clearing it, and sends the text as typed", async () => {
    const user = userEvent.setup();
    vi.mocked(SettingsService.getAll).mockResolvedValue({ settings: [recipients], fixedItems: [] });
    vi.mocked(SettingsService.update).mockResolvedValue({ ...recipients, value: "" });
    renderPage();
    expect(await screen.findByText("a@example.test, b@example.test")).toBeTruthy();
    await user.click(screen.getByLabelText("Edit Alerts.CriticalRecipients"));
    const value = screen.getByLabelText(/^Value/) as HTMLTextAreaElement;
    expect(value.value).toBe("a@example.test\nb@example.test");
    await user.clear(value);
    await user.type(screen.getByLabelText(/Reason for change/), "Stand down");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(SettingsService.update).toHaveBeenCalledWith("Alerts.CriticalRecipients", "", "Stand down", undefined));
  });

  it("sends a test alert with a reason and shows each recipient's outcome", async () => {
    const user = userEvent.setup();
    vi.mocked(SettingsService.getAll).mockResolvedValue({ settings: [recipients], fixedItems: [] });
    vi.mocked(IntegrationsService.sendTestAlert).mockResolvedValue({
      recipientCount: 2, sent: 1,
      outcomes: [{ recipient: "a@example.test", outcome: "Sent", error: null }, { recipient: "b@example.test", outcome: "Failed", error: "mailbox unavailable" }]
    });
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Send test alert" }));
    const send = screen.getAllByRole("button", { name: "Send test alert" }).slice(-1)[0] as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    await user.type(screen.getByLabelText(/Reason/), "Drill");
    await user.click(send);
    await waitFor(() => expect(IntegrationsService.sendTestAlert).toHaveBeenCalledWith("Drill"));
    expect(await screen.findByText("b@example.test: Failed - mailbox unavailable")).toBeTruthy();
  });
});
