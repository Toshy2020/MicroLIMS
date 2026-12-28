import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, useLocation } from "react-router-dom";
import { AuthProvider } from "../contexts/AuthContext";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { ItemService } from "../modules/laboratoryConfiguration/items/services/ItemService";
import { laboratorySectionService } from "../services/laboratorySectionService";
import { retentionService } from "../services/retentionService";
import { retentionRoutes } from "./AppRoutes";
import { getGroupedMenu } from "./menuConfig";
import { PERMISSIONS } from "./routes";

function Where() {
  const { pathname } = useLocation();
  return <div data-testid="where">{pathname}</div>;
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

function renderRealRetentionRoutes(path: string, permissions: string[]) {
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
  localStorage.setItem("microlims_user_id", "12");
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            {retentionRoutes()}
          </Routes>
          <Where />
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

describe("retention route guards match menu permissions", () => {
  it("guards every retention route in AppRoutes by its menu permission, including Retention.Manage-only access to /retention/rules", async () => {
    vi.spyOn(retentionService, "listRules").mockResolvedValue([]);
    vi.spyOn(retentionService, "listSamples").mockResolvedValue({ items: [], totalCount: 0, page: 1, pageSize: 25 });
    vi.spyOn(retentionService, "listLocations").mockResolvedValue([]);
    vi.spyOn(retentionService, "dueForDisposal").mockResolvedValue([]);
    vi.spyOn(retentionService, "listDisposalRequests").mockResolvedValue({ items: [], totalCount: 0, page: 1, pageSize: 25 });
    vi.spyOn(laboratorySectionService, "getMySections").mockResolvedValue([]);
    vi.spyOn(laboratorySectionService, "getSections").mockResolvedValue([]);
    vi.spyOn(ItemService, "getAll").mockResolvedValue([]);

    const groups = getGroupedMenu({
      role: "SectionHead",
      permissions: Object.values(PERMISSIONS),
      labCodes: []
    });
    const byPath = new Map<string, string | string[] | undefined>();
    const walk = (items: typeof groups[number]["items"]) => {
      for (const item of items) {
        if (item.path) byPath.set(item.path, item.permission);
        if (item.children) walk(item.children);
      }
    };
    groups.forEach((g) => walk(g.items));
    expect(byPath.get("/retention/samples")).toBe(PERMISSIONS.RETENTION_VIEW);
    expect(byPath.get("/retention/locations")).toBe(PERMISSIONS.RETENTION_VIEW);
    expect(byPath.get("/retention/disposal")).toBe(PERMISSIONS.RETENTION_VIEW);
    expect(byPath.get("/retention/rules")).toBe(PERMISSIONS.RETENTION_MANAGE);

    // Retention.Manage without Retention.View reaches /retention/rules and is denied the View-guarded pages
    renderRealRetentionRoutes("/retention/rules", [PERMISSIONS.RETENTION_MANAGE]);
    expect(await screen.findByRole("heading", { level: 1, name: "Retention rules" })).toBeTruthy();
    cleanup();

    renderRealRetentionRoutes("/retention/samples", [PERMISSIONS.RETENTION_MANAGE]);
    expect(await screen.findByRole("heading", { level: 1, name: "Access not available" })).toBeTruthy();
    expect(screen.getByTestId("where").textContent).toBe("/retention/samples");
    cleanup();

    // Retention.View without Retention.Manage reaches View pages and is denied /retention/rules
    renderRealRetentionRoutes("/retention/samples", [PERMISSIONS.RETENTION_VIEW]);
    expect(await screen.findByRole("heading", { level: 1, name: "Retained samples" })).toBeTruthy();
    cleanup();

    renderRealRetentionRoutes("/retention/locations", [PERMISSIONS.RETENTION_VIEW]);
    expect(await screen.findByRole("heading", { level: 1, name: "Storage locations" })).toBeTruthy();
    cleanup();

    renderRealRetentionRoutes("/retention/disposal", [PERMISSIONS.RETENTION_VIEW]);
    expect(await screen.findByRole("heading", { level: 1, name: "Retained sample disposal" })).toBeTruthy();
    cleanup();

    // The record pages carry the same guard as their lists
    vi.spyOn(retentionService, "getSample").mockReturnValue(new Promise(() => {}));
    vi.spyOn(retentionService, "getDisposalRequest").mockReturnValue(new Promise(() => {}));
    for (const [path, name] of [["/retention/samples/12", "Retained sample"], ["/retention/disposal/30", "Disposal request"]]) {
      renderRealRetentionRoutes(path, [PERMISSIONS.RETENTION_VIEW]);
      expect(await screen.findByRole("heading", { level: 1, name })).toBeTruthy();
      cleanup();

      renderRealRetentionRoutes(path, [PERMISSIONS.RETENTION_MANAGE]);
      expect(await screen.findByRole("heading", { level: 1, name: "Access not available" })).toBeTruthy();
      cleanup();
    }

    for (const [from, to] of [["/retention/samples?id=12", "/retention/samples/12"], ["/retention/disposal?requestId=30", "/retention/disposal/30"]]) {
      renderRealRetentionRoutes(from, [PERMISSIONS.RETENTION_VIEW]);
      await waitFor(() => expect(screen.getByTestId("where").textContent).toBe(to));
      cleanup();
    }

    renderRealRetentionRoutes("/retention/rules", [PERMISSIONS.RETENTION_VIEW]);
    expect(await screen.findByRole("heading", { level: 1, name: "Access not available" })).toBeTruthy();
    expect(screen.getByTestId("where").textContent).toBe("/retention/rules");
  });
});
