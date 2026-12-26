import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { publicApiService, type Account, type Delivery, type WebhookSubscription } from "../../services/publicApiService";
import { AccessLogPage } from "./AccessLogPage";
import { KeysDialog } from "./KeysDialog";
import { ScopesEditor } from "./ScopesEditor";
import { WebhooksPage } from "./WebhooksPage";
import { CustomersPage } from "../customers/CustomersPage";

vi.mock("../../services/publicApiService", async importOriginal => {
  const original = await importOriginal<typeof import("../../services/publicApiService")>();
  return { ...original, publicApiService: {
    accounts: vi.fn(), issueKey: vi.fn(), accessLog: vi.fn(), exportAccessLogCsv: vi.fn(), subscriptions: vi.fn(), deliveries: vi.fn(),
    createSubscription: vi.fn(), resume: vi.fn(), resend: vi.fn(), customers: vi.fn(), updateCustomer: vi.fn(),
  } };
});

const account: Account = {
  id: 7, code: "REPORTS", name: "Reporting", version: 1, accountType: "Internal", owner: "Team",
  purpose: "Reports", contact: "team@example.invalid", customerId: null, requestsPerMinute: null,
  isActive: true, createdAtUtc: "2026-01-01T00:00:00Z", createdByUserId: 1, revokedAtUtc: null,
  revokedByUserId: null, revokeReason: null, scopes: [], keys: [],
};
const subscription: WebhookSubscription = {
  id: 3, accountId: 7, url: "https://receiver.example.invalid", events: ["sample.approved"], isActive: true,
  pausedAtUtc: "2026-01-02T00:00:00Z", consecutiveFailuresSinceUtc: "2026-01-01T00:00:00Z",
};
const delivery: Delivery = {
  id: 9, deliveryId: "00000000-0000-0000-0000-000000000009", event: "sample.approved", status: "Failed",
  attempts: 5, createdAtUtc: "2026-01-01T00:00:00Z", deliveredAtUtc: null, lastError: "HTTP 503",
};

function mount(node: ReactNode) {
  render(<PinnedLightTheme><MemoryRouter>{node}</MemoryRouter></PinnedLightTheme>);
}

async function selectAccount(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("combobox", { name: "Service account" }));
  await user.click(await screen.findByRole("option", { name: /Reporting/ }));
}

beforeEach(() => {
  vi.mocked(publicApiService.accounts).mockResolvedValue([account]);
  vi.mocked(publicApiService.subscriptions).mockResolvedValue([subscription]);
  vi.mocked(publicApiService.deliveries).mockResolvedValue([delivery]);
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("shows an issued key once, copies it and clears it on masking", async () => {
  const user = userEvent.setup();
  const secret = "lims_client_TEST_ONLY";
  vi.mocked(publicApiService.issueKey).mockResolvedValue({ account, keyId: 22, plainKey: secret });
  mount(<KeysDialog account={account} onClose={vi.fn()} onChange={vi.fn()} />);
  await user.click(screen.getByRole("button", { name: "Issue key" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findByRole<HTMLInputElement>("textbox", { name: "API key" })).value).toBe(secret);
  await user.click(screen.getByRole("button", { name: "Copy" }));
  expect(await navigator.clipboard.readText()).toBe(secret);
  await user.click(screen.getByRole("button", { name: "Mask" }));
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "API key" }).value).toBe("••••••••");
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Copy" }).disabled).toBe(true);
  await user.click(screen.getByRole("button", { name: "Done" }));
  expect(screen.queryByRole("textbox", { name: "API key" })).toBeNull();
});

it("only offers the five customer resources, including an explicit document file scope", async () => {
  const user = userEvent.setup();
  const change = vi.fn();
  mount(<ScopesEditor accountType="Customer" value={[{ resource: "Samples", sectionId: null }]}
    sections={[]} onChange={change} />);
  await user.click(screen.getByRole("combobox", { name: "Resource" }));
  expect(screen.queryByRole("option", { name: "Quality records" })).toBeNull();
  expect(screen.queryByRole("option", { name: "Document listings" })).toBeNull();
  expect(screen.queryByRole("option", { name: "KPIs" })).toBeNull();
  expect(screen.getAllByRole("option")).toHaveLength(5);
  await user.click(screen.getByRole("option", { name: "Document files" }));
  expect(change).toHaveBeenCalledWith([{ resource: "DocumentFiles", sectionId: null }]);
});

it("applies and clears the access-log account filter", async () => {
  const user = userEvent.setup();
  vi.mocked(publicApiService.accessLog).mockResolvedValue([]);
  mount(<AccessLogPage />);
  await screen.findByText("No records found");
  const input = screen.getByRole("spinbutton", { name: "Account ID" });
  await user.type(input, "7");
  await user.click(screen.getByRole("button", { name: "Apply filters" }));
  await waitFor(() => expect(publicApiService.accessLog).toHaveBeenLastCalledWith(7, 0, expect.any(AbortSignal)));
  await user.clear(input);
  await user.click(screen.getByRole("button", { name: "Apply filters" }));
  await waitFor(() => expect(publicApiService.accessLog).toHaveBeenLastCalledWith(undefined, 0, expect.any(AbortSignal)));
});

it("exports the applied access-log filter and reports download failure", async () => {
  const user = userEvent.setup();
  const toastError = vi.spyOn(toast, "error");
  vi.mocked(publicApiService.accessLog).mockResolvedValue([]);
  vi.mocked(publicApiService.exportAccessLogCsv).mockRejectedValueOnce(new Error("offline"));
  try {
    mount(<AccessLogPage />);
    await screen.findByText("No records found");
    await user.type(screen.getByRole("spinbutton", { name: "Account ID" }), "7");
    await user.click(screen.getByRole("button", { name: "Apply filters" }));
    const button = screen.getByRole<HTMLButtonElement>("button", { name: "Export CSV" });
    await waitFor(() => expect(button.disabled).toBe(false));
    await user.click(button);
    expect(publicApiService.exportAccessLogCsv).toHaveBeenCalledExactlyOnceWith(7);
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Could not export CSV."));
  } finally {
    toastError.mockRestore();
  }
});

it("displays a webhook secret once and prevents redisplay after masking", async () => {
  const user = userEvent.setup();
  vi.mocked(publicApiService.createSubscription).mockResolvedValue({ subscription, secret: "test-only-secret" });
  mount(<WebhooksPage />);
  await selectAccount(user);
  await user.click(screen.getByRole("button", { name: "Create subscription" }));
  const form = within(screen.getByRole("dialog", { name: "Create subscription" }));
  await user.type(form.getByRole("textbox", { name: /Endpoint URL/ }), "https://receiver.example.invalid");
  await user.click(form.getByRole("checkbox", { name: "Sample approved" }));
  await user.click(form.getByRole("button", { name: "Save" }));
  expect((await screen.findByRole<HTMLInputElement>("textbox", { name: "Webhook signing secret" })).value).toBe("test-only-secret");
  await user.click(screen.getByRole("button", { name: "Mask" }));
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Webhook signing secret" }).value).toBe("••••••••");
  await user.click(screen.getByRole("button", { name: "Done" }));
  expect(screen.queryByRole("textbox", { name: "Webhook signing secret" })).toBeNull();
});

it("resumes a paused subscription and resends a failed delivery after confirmation", async () => {
  const user = userEvent.setup();
  vi.mocked(publicApiService.resume).mockImplementation(async () => {
    const resumed = { ...subscription, pausedAtUtc: null, consecutiveFailuresSinceUtc: null };
    vi.mocked(publicApiService.subscriptions).mockResolvedValue([resumed]);
    return resumed;
  });
  mount(<WebhooksPage />);
  await selectAccount(user);
  await user.click(await screen.findByRole("button", { name: `Resume: ${subscription.url}` }));
  await user.click(within(screen.getByRole("dialog", { name: `Resume subscription: ${subscription.url}` })).getByRole("button", { name: "Resume" }));
  await waitFor(() => expect(publicApiService.resume).toHaveBeenCalledWith(3));
  await user.click(await screen.findByRole("button", { name: `Resend: ${delivery.deliveryId}` }));
  await user.click(within(screen.getByRole("dialog", { name: `Resend delivery: ${delivery.deliveryId}` })).getByRole("button", { name: "Resend" }));
  await waitFor(() => expect(publicApiService.resend).toHaveBeenCalledWith(9));
});

it("auto-focuses Cancel on destructive customer deactivation and submits deactivation on confirmation", async () => {
  const user = userEvent.setup();
  const acme = { id: 4, code: "ACME", name: "Acme Pharma", isActive: true, version: 7 };
  vi.mocked(publicApiService.customers).mockResolvedValue([acme]);
  vi.mocked(publicApiService.updateCustomer).mockResolvedValue({ ...acme, isActive: false });
  mount(<CustomersPage />);
  await user.click(await screen.findByRole("button", { name: "Deactivate: ACME" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Deactivate customer: ACME" }));
  await waitFor(() => expect(document.activeElement).toBe(dialog.getByRole("button", { name: "Cancel" })));
  await user.type(dialog.getByRole("textbox", { name: /^Reason/ }), "Contract ended");
  await user.click(dialog.getByRole("button", { name: "Deactivate" }));
  await waitFor(() => expect(publicApiService.updateCustomer).toHaveBeenCalledWith(acme, {
    code: "ACME", name: "Acme Pharma", isActive: false,
  }, "Contract ended"));
});
