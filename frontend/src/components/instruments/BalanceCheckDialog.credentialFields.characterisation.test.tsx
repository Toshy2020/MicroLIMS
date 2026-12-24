import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiClient } from "../../services/apiClient";
import { isWebSerialSupported } from "../../services/serialPort";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { pinCredentialField, routeApi } from "../credentialField.testUtils";
import { BalanceCheckDialog } from "./BalanceCheckDialog";

// Only the browser serial-port capability is replaced (jsdom has no Web Serial); data is served at the apiClient adapter.
vi.mock("../../services/serialPort", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/serialPort")>();
  return { ...actual, isWebSerialSupported: vi.fn(), serialPort: { ...actual.serialPort, isWebSerialSupported: vi.fn() } };
});

const originalAdapter = apiClient.defaults.adapter;

beforeEach(() => {
  vi.mocked(isWebSerialSupported).mockReturnValue(false);
  // Data loading at the HTTP boundary; the signature-meaning lookup stays real.
  routeApi({
    "get /balance-checks/11/config": { data: {
      id: 1, version: 2, equipmentId: 11, equipmentCode: "BAL-01", equipmentName: "Analytical Balance 1", dailyCheckEnabled: true,
      minimumWeight: 10, minimumWeightUnit: "mg", updatedByUserId: 1,
      weights: [{ id: 101, nominal: 100, unit: "mg", limitType: "Absolute", limit: 0.5, displayOrder: 1 }],
    } },
    "get /balance-checks/11/records": { data: [] },
    "get /instrument-readings": { data: [] },
    "get /signature-meanings": { data: {} },
  });
});
afterEach(() => { cleanup(); apiClient.defaults.adapter = originalAdapter; vi.clearAllMocks(); });

it("pins the balance check signature password at current-password with paste and copy intact", async () => {
  const user = userEvent.setup();
  render(<PinnedLightTheme><MemoryRouter>
    <BalanceCheckDialog open equipmentId={11} equipmentCode="BAL-01" equipmentName="Analytical Balance 1" onClose={vi.fn()} onPassed={vi.fn()} />
  </MemoryRouter></PinnedLightTheme>);
  const password = await screen.findByLabelText(/^Analyst password \(electronic signature\)/) as HTMLInputElement;
  expect(screen.getByText("Re-enter your password to sign this balance check.")).toBeInstanceOf(HTMLElement);
  await pinCredentialField(user, password, {
    type: "password", autocomplete: "current-password", label: "Analyst password (electronic signature)", name: null, id: null,
    ariaLabel: null, required: true,
  });
});
