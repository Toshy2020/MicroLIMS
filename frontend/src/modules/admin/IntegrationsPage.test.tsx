import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { IntegrationsPage } from "./IntegrationsPage";
import { IntegrationsService } from "./services/IntegrationsService";

const auth = { permissions: ["System.ConfigureSettings"] as string[] };
vi.mock("../../contexts/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("./services/IntegrationsService", () => ({
  IntegrationsService: {
    agents: vi.fn(), smtp: vi.fn(), storage: vi.fn(), sendTestEmail: vi.fn(), probeStorage: vi.fn(),
    sendTestAlert: vi.fn(), rotateAgentKey: vi.fn(), revokeAgent: vi.fn()
  }
}));

afterEach(() => { cleanup(); vi.clearAllMocks(); auth.permissions = ["System.ConfigureSettings"]; });

function mockStatus() {
  vi.mocked(IntegrationsService.agents).mockResolvedValue([
    { id: 1, code: "AGT-HPLC1", name: "Lab PC", equipmentId: 4, equipmentCode: "HPLC-01", keyPrefix: "abcd1234", status: "Online",
      lastSeenAt: "2026-10-28T08:00:00Z", createdAt: "2026-10-01T08:00:00Z", revokedAt: null, revokeReason: null,
      linkedEquipmentCodes: ["HPLC-01", "BAL-01"], lateThresholdMinutes: 5 },
    { id: 2, code: "AGT-LATE", name: "Bench PC", equipmentId: 6, equipmentCode: "BAL-02", keyPrefix: "efgh5678", status: "Late",
      lastSeenAt: "2026-10-28T07:52:00Z", createdAt: "2026-10-01T08:00:00Z", revokedAt: null, revokeReason: null,
      linkedEquipmentCodes: ["BAL-02"], lateThresholdMinutes: 5 },
    { id: 3, code: "AGT-OFF", name: "ICP PC", equipmentId: 7, equipmentCode: "ICP-01", keyPrefix: "ijkl9012", status: "Offline",
      lastSeenAt: "2026-10-28T07:30:00Z", createdAt: "2026-10-01T08:00:00Z", revokedAt: null, revokeReason: null,
      linkedEquipmentCodes: ["ICP-01"], lateThresholdMinutes: 5 },
    { id: 4, code: "AGT-NEW", name: "New PC", equipmentId: 8, equipmentCode: "PH-01", keyPrefix: "mnop3456", status: "Never seen",
      lastSeenAt: null, createdAt: "2026-10-28T08:00:00Z", revokedAt: null, revokeReason: null,
      linkedEquipmentCodes: ["PH-01"], lateThresholdMinutes: 5 },
    { id: 5, code: "AGT-HPLC2", name: "Old PC", equipmentId: 5, equipmentCode: "HPLC-02", keyPrefix: "zzzz9999", status: "Revoked",
      lastSeenAt: null, createdAt: "2026-09-01T08:00:00Z", revokedAt: "2026-10-02T08:00:00Z", revokeReason: "retired" }
  ]);
  vi.mocked(IntegrationsService.smtp).mockResolvedValue({
    isConfigured: true, host: "smtp.example.test", port: 587, fromAddress: "no-reply@example.test", enableSsl: true,
    authenticationConfigured: true, password: "********", lastSendAtUtc: null, lastSendOutcome: null, lastSendError: null
  });
  vi.mocked(IntegrationsService.storage).mockResolvedValue({ provider: "Local", location: "/data/storage", freeBytes: 5 * 1024 ** 3, totalBytes: 10 * 1024 ** 3 });
}

const renderPage = () => render(<PinnedLightTheme><IntegrationsPage /></PinnedLightTheme>);

describe("IntegrationsPage", () => {
  it("shows agents with health statuses, linked equipment codes, masked SMTP password and storage free space", async () => {
    mockStatus();
    renderPage();
    expect(await screen.findByText("AGT-HPLC1")).toBeTruthy();
    expect(screen.getByText("HPLC-01, BAL-01")).toBeTruthy();
    expect(screen.getByText("2 instruments")).toBeTruthy();
    expect(screen.getByText("Online")).toBeTruthy();
    expect(screen.getByText("Late")).toBeTruthy();
    expect(screen.getByText("Offline")).toBeTruthy();
    expect(screen.getByText("Never seen")).toBeTruthy();
    expect(screen.getByText("Revoked")).toBeTruthy();
    expect(screen.getByText("smtp.example.test")).toBeTruthy();
    expect(screen.getByText("********")).toBeTruthy();
    expect(screen.getByText("/data/storage")).toBeTruthy();
    expect(screen.getByText("5.0 GB of 10.0 GB")).toBeTruthy();
  });

  it("offers rotate and revoke only to holders of the master data permission, and only for active agents", async () => {
    mockStatus();
    renderPage();
    await screen.findByText("AGT-HPLC1");
    expect(screen.queryByRole("button", { name: "Rotate key of AGT-HPLC1" })).toBeNull();
    cleanup();

    auth.permissions = ["System.ConfigureSettings", "MasterData.Manage"];
    renderPage();
    await screen.findByText("AGT-HPLC1");
    expect(screen.getByRole("button", { name: "Rotate key of AGT-HPLC1" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Rotate key of AGT-HPLC2" })).toBeNull();
  });

  it("sends a test email only with an address and a reason, and shows the outcome", async () => {
    const user = userEvent.setup();
    mockStatus();
    vi.mocked(IntegrationsService.sendTestEmail).mockResolvedValue({
      recipientCount: 1, sent: 1, outcomes: [{ recipient: "ops@example.test", outcome: "Sent", error: null }]
    });
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Send test email" }));
    const send = screen.getAllByRole("button", { name: "Send test email" }).slice(-1)[0] as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    await user.type(screen.getByLabelText(/Send to/), "ops@example.test");
    await user.type(screen.getByLabelText(/Reason/), "Relay change");
    await user.click(send);
    await waitFor(() => expect(IntegrationsService.sendTestEmail).toHaveBeenCalledWith("ops@example.test", "Relay change"));
    expect(await screen.findByText("ops@example.test: Sent")).toBeTruthy();
  });

  it("shows the server's message when the rate limit refuses a probe", async () => {
    const user = userEvent.setup();
    mockStatus();
    vi.mocked(IntegrationsService.probeStorage).mockRejectedValue(
      Object.assign(new Error("x"), { isAxiosError: true, response: { data: { message: "Try again in 40 s." } } }));
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Run storage probe" }));
    await user.type(screen.getByLabelText(/Reason/), "Check");
    await user.click(screen.getByRole("button", { name: "Run probe" }));
    expect(await screen.findByText("Try again in 40 s.")).toBeTruthy();
  });

  it("reports each step of a successful probe", async () => {
    const user = userEvent.setup();
    mockStatus();
    vi.mocked(IntegrationsService.probeStorage).mockResolvedValue({
      succeeded: true, warning: null,
      steps: [{ step: "Write", succeeded: true, elapsedMs: 3, error: null }, { step: "Read back", succeeded: true, elapsedMs: 2, error: null }, { step: "Delete", succeeded: true, elapsedMs: 1, error: null }]
    });
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Run storage probe" }));
    await user.type(screen.getByLabelText(/Reason/), "Check");
    await user.click(screen.getByRole("button", { name: "Run probe" }));
    expect(await screen.findByText("Write, read and delete all succeeded.")).toBeTruthy();
  });

  it("new agent key dialog has Copy, asks on Escape/close while visible, and closes directly on Done", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    auth.permissions = ["System.ConfigureSettings", "MasterData.Manage"];
    mockStatus();
    vi.mocked(IntegrationsService.rotateAgentKey).mockResolvedValue({
      agent: {
        id: 1, code: "AGT-HPLC1", name: "Lab PC", equipmentId: 4, equipmentCode: "HPLC-01", keyPrefix: "newp1234",
        status: "Online", lastSeenAt: "2026-10-28T08:00:00Z", createdAt: "2026-10-01T08:00:00Z", revokedAt: null, revokeReason: null
      },
      plainKey: "AGENT-SECRET-KEY-123"
    });
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Rotate key of AGT-HPLC1" }));
    const dialog = await screen.findByRole("dialog", { name: /New key for AGT-HPLC1/ });
    expect((within(dialog).getByLabelText("New agent key") as HTMLInputElement).value).toBe("AGENT-SECRET-KEY-123");

    await user.click(within(dialog).getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("AGENT-SECRET-KEY-123"));

    await user.keyboard("{Escape}");
    const ask = await screen.findByRole("alertdialog", { name: "Close this window?" });
    await user.click(within(ask).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByRole("dialog", { name: /New key for AGT-HPLC1/ })).toBeTruthy();

    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /New key for AGT-HPLC1/ })).toBeNull());
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("shows PartialOutageBanner with retry when one part fails and keeps the other sections usable", async () => {
    const user = userEvent.setup();
    mockStatus();
    vi.mocked(IntegrationsService.smtp).mockRejectedValueOnce(new Error("smtp down"));
    renderPage();

    expect(await screen.findByText("AGT-HPLC1")).toBeTruthy();
    expect(screen.getByText("/data/storage")).toBeTruthy();
    expect(screen.queryByText("smtp.example.test")).toBeNull();
    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toContain("email (SMTP)");

    await user.click(within(banner).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("smtp.example.test")).toBeTruthy();
  });

  it("shows LoadErrorAlert with retry when all three parts fail", async () => {
    const user = userEvent.setup();
    vi.mocked(IntegrationsService.agents).mockRejectedValueOnce(new Error("a"));
    vi.mocked(IntegrationsService.smtp).mockRejectedValueOnce(new Error("b"));
    vi.mocked(IntegrationsService.storage).mockRejectedValueOnce(new Error("c"));
    renderPage();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Could not load the integrations.");
    mockStatus();
    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("AGT-HPLC1")).toBeTruthy();
  });

  it("renders agent statuses via shared StatusBadge with expected tones and shapes", async () => {
    mockStatus();
    renderPage();
    await screen.findByText("AGT-HPLC1");
    const check = (label: string, tone: string, shape: string) => {
      const pill = screen.getByText(label).closest("[data-status-tone]") as HTMLElement;
      expect(pill.getAttribute("data-status-tone"), label).toBe(tone);
      expect(pill.querySelector("svg")?.getAttribute("data-status-shape"), label).toBe(shape);
    };
    check("Online", "notDetected", "done");
    check("Late", "inconclusive", "warning");
    check("Offline", "detected", "failed");
    check("Never seen", "inconclusive", "waiting");
    check("Revoked", "detected", "ended");
  });
});
