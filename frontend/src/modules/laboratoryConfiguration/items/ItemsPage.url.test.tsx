import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { resetUiStateCache } from "../../../hooks/useUiState";
import { uiStateService } from "../../../services/uiStateService";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { ItemPreparationConfigurationService } from "../../testPreparation/services/ItemPreparationConfigurationService";
import { ItemsPage } from "./ItemsPage";
import { ItemRecordPage } from "./record/ItemRecordPage";
import { ItemDocumentService } from "./services/ItemDocumentService";
import { ItemService, type Item } from "./services/ItemService";

vi.mock("../../../services/uiStateService", () => ({
  uiStateService: { getAll: vi.fn(), set: vi.fn(), remove: vi.fn() }
}));

vi.mock("./services/ItemService", () => ({
  ItemService: { getAll: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), freeze: vi.fn(), unfreeze: vi.fn() }
}));

vi.mock("./services/ItemDocumentService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./services/ItemDocumentService")>();
  return { ...actual, ItemDocumentService: { getDocumentsForItem: vi.fn() } };
});

vi.mock("../../testPreparation/services/ItemPreparationConfigurationService", () => ({
  ItemPreparationConfigurationService: { get: vi.fn(), getUnmapped: vi.fn() }
}));

vi.mock("./services/NotApplicableTestService", () => ({
  NotApplicableTestService: { listForItem: vi.fn().mockResolvedValue([]) }
}));

vi.mock("../../../services/masterDataOptions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../services/masterDataOptions")>();
  return {
    ...actual,
    masterDataOptions: new Proxy(actual.masterDataOptions, {
      get: (target, prop) => (typeof prop === "string" && prop.startsWith("get") ? vi.fn().mockResolvedValue([]) : Reflect.get(target, prop))
    })
  };
});

const makeItem = (id: number, name: string, code: string): Item => ({
  id,
  version: 1,
  name,
  code,
  category: "RawMaterial",
  sopNumber: "",
  isActive: true,
  assignedTests: [],
  specifications: [],
  minSampleQuantity: null,
  minRetestSampleQuantity: null,
  minSampleQuantityUnit: null
});

const riboflavin = makeItem(1, "Riboflavin", "RM-1");
const zinc = makeItem(2, "Zinc Oxide", "RM-2");

function seedToken(permissions: string[]) {
  const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, "");
  const token = `${b64({ alg: "none" })}.${b64({ role: "SectionHead", permission: permissions })}.x`;
  localStorage.setItem("microlims_token", token);
}

function LocProbe() {
  const loc = useLocation();
  const from = (loc.state as { from?: string } | null)?.from ?? "";
  return (
    <>
      <div data-testid="loc">{loc.pathname + loc.search}</div>
      <div data-testid="from">{from}</div>
    </>
  );
}

function renderAt(url: string) {
  const router = createMemoryRouter(
    [
      { path: "/laboratory-configuration/items", element: <><ItemsPage /><LocProbe /></> },
      { path: "/laboratory-configuration/items/:id", element: <><ItemRecordPage /><LocProbe /></> }
    ],
    { initialEntries: [url] }
  );
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </PinnedLightTheme>
  );
}

describe("ItemsPage redirects and ItemRecordPage URL tabs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    resetUiStateCache();
    vi.mocked(uiStateService.getAll).mockResolvedValue({});
    vi.mocked(uiStateService.set).mockResolvedValue(undefined);
    seedToken(["Items.Manage", "MasterData.Manage"]);
    vi.mocked(ItemService.getAll).mockResolvedValue([riboflavin, zinc]);
    vi.mocked(ItemDocumentService.getDocumentsForItem).mockResolvedValue([]);
    vi.mocked(ItemPreparationConfigurationService.get).mockResolvedValue(null);
    vi.mocked(ItemPreparationConfigurationService.getUnmapped).mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    resetUiStateCache();
    localStorage.clear();
  });

  it("navigates to /laboratory-configuration/items/:id when an item code link is clicked", async () => {
    const user = userEvent.setup();
    renderAt("/laboratory-configuration/items?status=active");
    await user.click(await screen.findByRole("link", { name: "RM-1" }));
    await waitFor(() => expect(screen.getByTestId("loc").textContent).toBe("/laboratory-configuration/items/1"));
    expect(screen.getByTestId("from").textContent).toBe("/laboratory-configuration/items?status=active");
  });

  it("redirects legacy ?item=<id>&tab=<tab> preserving remaining query params in state.from", async () => {
    renderAt("/laboratory-configuration/items?item=2&tab=specifications&foo=1");
    await waitFor(() =>
      expect(screen.getByTestId("loc").textContent).toBe("/laboratory-configuration/items/2?tab=specifications")
    );
    expect(screen.getByTestId("from").textContent).toBe("/laboratory-configuration/items?foo=1");
    expect(await screen.findByRole("heading", { name: "RM-2 · Zinc Oxide", level: 1 })).toBeTruthy();
  });

  it("maps legacy ?tab=audit and ?tab=history to the History tab, and falls back to Overview for unknown tab", async () => {
    renderAt("/laboratory-configuration/items/1?tab=audit");
    expect(await screen.findByRole("tab", { name: /^History$/ })).toHaveProperty("ariaSelected", "true");
    cleanup();

    renderAt("/laboratory-configuration/items/1?tab=nonsense");
    expect(await screen.findByRole("tab", { name: /^Overview/i })).toHaveProperty("ariaSelected", "true");
  });

  it("shows AccessNotAvailable for an unknown item id", async () => {
    renderAt("/laboratory-configuration/items/999");
    expect(await screen.findByRole("heading", { name: /Access not available/i })).toBeTruthy();
  });
});
