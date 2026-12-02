import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { erpService, type IntegrationClient } from "../../services/erpService";
import { IntegrationClientsCard } from "./IntegrationClientsCard";

vi.mock("../../services/erpService", () => ({
  erpService: { clients: vi.fn(), createClient: vi.fn(), revokeKey: vi.fn() },
}));
afterEach(() => { cleanup(); localStorage.clear(); vi.resetAllMocks(); });

it("copies a newly issued key and removes it from the page", async () => {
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
