import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { erpService, type IntegrationClient } from "../../services/erpService";
import { IntegrationClientsCard } from "./IntegrationClientsCard";

vi.mock("../../services/erpService", () => ({
  erpService: { clients: vi.fn(), createClient: vi.fn(), revokeKey: vi.fn() },
}));
afterEach(() => { cleanup(); localStorage.clear(); vi.resetAllMocks(); });

it("confirms the copy, keeps the key window open and closes it directly afterwards", async () => {
  const user = userEvent.setup();
  const client: IntegrationClient = {
    id: 12, version: 4, code: "SAP-QM", name: "SAP QA", kind: "Erp", isActive: true, createdAtUtc: "2026-12-02T08:00:00Z",
    createdByUserId: 1, revokedAtUtc: null, revokedByUserId: null, revokeReason: null, lastSeenAtUtc: null, keys: [],
  };
  vi.mocked(erpService.clients).mockResolvedValueOnce([]).mockResolvedValue([client]);
  vi.mocked(erpService.createClient).mockResolvedValue({ client, plainKey: "once-only-key" });
  render(<PinnedLightTheme><MemoryRouter><IntegrationClientsCard /></MemoryRouter></PinnedLightTheme>);
  await user.click(screen.getByRole("button", { name: "Create ERP client" }));
  const form = within(await screen.findByRole("dialog", { name: "Create ERP client" }));
  await user.type(form.getByLabelText(/Code/), client.code);
  await user.type(form.getByLabelText(/Name/), client.name);
  await user.click(form.getByRole("button", { name: "Create ERP client" }));
  const issued = within(await screen.findByRole("dialog", { name: "New ERP client key" }));
  expect(issued.getByText("once-only-key")).toBeTruthy();
  await user.click(issued.getByRole("button", { name: "Copy key" }));
  expect(await navigator.clipboard.readText()).toBe("once-only-key");
  expect(await issued.findByText(/^Copied\./)).toBeTruthy();
  expect(issued.getByText("once-only-key")).toBeTruthy();
  await user.click(issued.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await waitFor(() => expect(screen.queryByText("once-only-key")).toBeNull());
  expect(await screen.findByText("SAP QA")).toBeTruthy();
  expect(erpService.createClient).toHaveBeenCalledWith("SAP-QM", "SAP QA");
});

it("confirms revoking a specific key with its prefix and submits the reason", async () => {
  const user = userEvent.setup();
  const client: IntegrationClient = {
    id: 12, version: 4, code: "SAP-QM", name: "SAP QA", kind: "Erp", isActive: true, createdAtUtc: "2026-12-02T08:00:00Z",
    createdByUserId: 1, revokedAtUtc: null, revokedByUserId: null, revokeReason: null, lastSeenAtUtc: null,
    keys: [{
      id: 77, keyPrefix: "ml_live_abc", createdAtUtc: "2026-12-02T08:00:00Z", createdByUserId: 1,
      expiresAtUtc: null, validUntilUtc: null, revokedAtUtc: null, revokedByUserId: null, revokeReason: null,
    }],
  };
  vi.mocked(erpService.clients).mockResolvedValue([client]);
  vi.mocked(erpService.revokeKey).mockResolvedValue(undefined);
  render(<PinnedLightTheme><MemoryRouter><IntegrationClientsCard /></MemoryRouter></PinnedLightTheme>);
  await user.click(await screen.findByRole("button", { name: "Row actions for 12" }));
  await user.click(screen.getByRole("menuitem", { name: "Revoke key ml_live_abc" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Revoke key ml_live_abc" }));
  await user.type(dialog.getByLabelText(/Reason/), "Rotated host");
  await user.click(dialog.getByRole("button", { name: "Revoke key ml_live_abc" }));
  await waitFor(() => expect(erpService.revokeKey).toHaveBeenCalledWith(12, 77, "Rotated host"));
});

it("asks before closing a key that was not copied, and shows last seen and expiry", async () => {
  const user = userEvent.setup();
  const client: IntegrationClient = {
    id: 12, version: 4, code: "SAP-QM", name: "SAP QA", kind: "Erp", isActive: true, createdAtUtc: "2026-12-02T08:00:00Z",
    createdByUserId: 1, revokedAtUtc: null, revokedByUserId: null, revokeReason: null, lastSeenAtUtc: "2026-12-20T15:15:00Z",
    keys: [{
      id: 77, keyPrefix: "ml_live_abc", createdAtUtc: "2026-12-02T08:00:00Z", createdByUserId: 1,
      expiresAtUtc: "2027-12-20T15:15:00Z", validUntilUtc: null, revokedAtUtc: null, revokedByUserId: null, revokeReason: null,
    }],
  };
  vi.mocked(erpService.clients).mockResolvedValue([client]);
  vi.mocked(erpService.createClient).mockResolvedValue({ client, plainKey: "once-only-key" });
  render(<PinnedLightTheme><MemoryRouter><IntegrationClientsCard /></MemoryRouter></PinnedLightTheme>);
  expect(await screen.findByText("20 Dec 2026, 15:15 UTC")).toBeTruthy();
  expect(screen.getByText("Expires 20 Dec 2027, 15:15 UTC")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Create ERP client" }));
  const form = within(await screen.findByRole("dialog", { name: "Create ERP client" }));
  await user.type(form.getByLabelText(/Code/), "SAP-2");
  await user.type(form.getByLabelText(/Name/), "Second");
  await user.click(form.getByRole("button", { name: "Create ERP client" }));
  const issued = within(await screen.findByRole("dialog", { name: "New ERP client key" }));
  await user.keyboard("{Escape}");
  const ask = within(await screen.findByRole("alertdialog", { name: "Close without copying?" }));
  await user.click(ask.getByRole("button", { name: "Cancel" }));
  expect(issued.getByText("once-only-key")).toBeTruthy();
  await user.click(await issued.findByRole("button", { name: "Close" }));
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Close without copying" }));
  await waitFor(() => expect(screen.queryByText("once-only-key")).toBeNull());
});

it("holds navigation and page unload while a new key is not copied", async () => {
  const user = userEvent.setup();
  const client: IntegrationClient = {
    id: 12, version: 4, code: "SAP-QM", name: "SAP QA", kind: "Erp", isActive: true, createdAtUtc: "2026-12-02T08:00:00Z",
    createdByUserId: 1, revokedAtUtc: null, revokedByUserId: null, revokeReason: null, lastSeenAtUtc: null, keys: [],
  };
  vi.mocked(erpService.clients).mockResolvedValue([]);
  vi.mocked(erpService.createClient).mockResolvedValue({ client, plainKey: "once-only-key" });
  const router = createMemoryRouter([
    { path: "/", element: <p>Previous page</p> },
    { path: "/admin/integrations", element: <PinnedLightTheme><IntegrationClientsCard /></PinnedLightTheme> },
  ], { initialEntries: ["/", "/admin/integrations"], initialIndex: 1 });
  render(<RouterProvider router={router} />);
  const unload = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  await user.click(screen.getByRole("button", { name: "Create ERP client" }));
  const form = within(await screen.findByRole("dialog", { name: "Create ERP client" }));
  await user.type(form.getByLabelText(/Code/), "SAP-QM");
  await user.type(form.getByLabelText(/Name/), "SAP QA");
  await user.click(form.getByRole("button", { name: "Create ERP client" }));
  const issued = within(await screen.findByRole("dialog", { name: "New ERP client key" }));
  expect(unload()).toBe(true);
  await act(async () => { await router.navigate(-1); });
  const ask = within(await screen.findByRole("alertdialog", { name: "Close without copying?" }));
  await user.click(ask.getByRole("button", { name: "Cancel" }));
  expect(issued.getByText("once-only-key")).toBeTruthy();
  await user.click(await issued.findByRole("button", { name: "Copy key" }));
  expect(await issued.findByText(/^Copied\./)).toBeTruthy();
  expect(unload()).toBe(false);
  await act(async () => { await router.navigate(-1); });
  expect(await screen.findByText("Previous page")).toBeTruthy();
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it("says when the key could not be copied and keeps it", async () => {
  const user = userEvent.setup();
  const client = { id: 12, version: 4, code: "SAP-QM", name: "SAP QA", kind: "Erp", isActive: true, keys: [] } as unknown as IntegrationClient;
  vi.mocked(erpService.clients).mockResolvedValue([]);
  vi.mocked(erpService.createClient).mockResolvedValue({ client, plainKey: "once-only-key" });
  render(<PinnedLightTheme><MemoryRouter><IntegrationClientsCard /></MemoryRouter></PinnedLightTheme>);
  await user.click(screen.getByRole("button", { name: "Create ERP client" }));
  const form = within(await screen.findByRole("dialog", { name: "Create ERP client" }));
  await user.type(form.getByLabelText(/Code/), "SAP-QM");
  await user.type(form.getByLabelText(/Name/), "SAP QA");
  await user.click(form.getByRole("button", { name: "Create ERP client" }));
  const issued = within(await screen.findByRole("dialog", { name: "New ERP client key" }));
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("blocked")) } });
  await user.click(issued.getByRole("button", { name: "Copy key" }));
  expect(await issued.findByText("Could not copy the key.")).toBeTruthy();
  expect(issued.queryByText(/Copied/)).toBeNull();
  expect(issued.getByText("once-only-key")).toBeTruthy();
});

function mountOnRouter() {
  const router = createMemoryRouter([
    { path: "/", element: <p>Previous page</p> },
    { path: "/admin/integrations", element: <PinnedLightTheme><IntegrationClientsCard /></PinnedLightTheme> },
  ], { initialEntries: ["/", "/admin/integrations"], initialIndex: 1 });
  render(<RouterProvider router={router} />);
  return router;
}
async function createKey(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Create ERP client" }));
  const form = within(await screen.findByRole("dialog", { name: "Create ERP client" }));
  await user.type(form.getByLabelText(/Code/), "SAP-QM");
  await user.type(form.getByLabelText(/Name/), "SAP QA");
  await user.click(form.getByRole("button", { name: "Create ERP client" }));
}

it("leaves once leaving without the key is confirmed", async () => {
  const user = userEvent.setup();
  vi.mocked(erpService.clients).mockResolvedValue([]);
  vi.mocked(erpService.createClient).mockResolvedValue({ client: { id: 12, keys: [] } as unknown as IntegrationClient, plainKey: "once-only-key" });
  const router = mountOnRouter();
  await createKey(user);
  await screen.findByRole("dialog", { name: "New ERP client key" });
  await act(async () => { await router.navigate(-1); });
  const ask = within(await screen.findByRole("alertdialog", { name: "Close without copying?" }));
  await user.click(ask.getByRole("button", { name: "Close without copying" }));
  expect(await screen.findByText("Previous page")).toBeTruthy();
});

it("holds navigation and page unload while the key is being issued", async () => {
  const user = userEvent.setup();
  vi.mocked(erpService.clients).mockResolvedValue([]);
  vi.mocked(erpService.createClient).mockReturnValue(new Promise(() => {}));
  const router = mountOnRouter();
  await createKey(user);
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  await act(async () => { await router.navigate(-1); });
  const ask = within(await screen.findByRole("alertdialog", { name: "Leave while the key is being issued?" }));
  await user.click(ask.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByText("Previous page")).toBeNull();
});
