import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { AuthProvider } from "../contexts/AuthContext";
import { MenuGroupsProvider } from "../modules/navigation/MenuGroupsContext";
import { AppBreadcrumbs } from "../components/AppBreadcrumbs";
import { sectionCountersService } from "../services/sectionCountersService";
import { laboratorySectionService } from "../services/laboratorySectionService";
import { uiStateService } from "../services/uiStateService";
import { resetUiStateCache } from "../hooks/useUiState";
import { PERMISSIONS } from "../routes/routes";
import { getGroupedMenu, getLandingSections, type MenuItem } from "../routes/menuConfig";
import { detachedLandingTrail, findNavTrail, groupPath } from "../routes/navigation";
import { SectionPage } from "./Section";

vi.mock("../services/sectionCountersService", () => ({ sectionCountersService: { get: vi.fn() } }));
vi.mock("../services/laboratorySectionService", () => ({
  laboratorySectionService: {
    getMySections: vi.fn()
  }
}));
vi.mock("../services/uiStateService", () => ({
  uiStateService: { getAll: vi.fn(), set: vi.fn(), remove: vi.fn() }
}));

beforeEach(() => {
  vi.mocked(sectionCountersService.get).mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  resetUiStateCache();
  vi.mocked(sectionCountersService.get).mockReset();
  vi.mocked(laboratorySectionService.getMySections).mockReset();
  vi.mocked(uiStateService.getAll).mockReset();
});

const MICRO_LAB = { sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology", departmentId: 1, departmentCode: "QC", departmentName: "QC", physchemAreas: [] as ("fp" | "rmpm")[] };
const FP_LAB = { sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical", departmentId: 1, departmentCode: "QC", departmentName: "QC", physchemAreas: ["fp", "rmpm"] as ("fp" | "rmpm")[] };

function renderAt(
  path: string,
  permissions: string[] = [PERMISSIONS.CRYOVIALS_MANAGE, PERMISSIONS.MASTER_DATA_MANAGE],
  labs = [MICRO_LAB],
  role = "SectionHead"
) {
  localStorage.setItem("microlims_user_id", "1");
  localStorage.setItem("microlims_role", role);
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
  vi.mocked(laboratorySectionService.getMySections).mockResolvedValue(labs);
  vi.mocked(uiStateService.getAll).mockResolvedValue({});
  const groups = getGroupedMenu({
    role: role as "SectionHead",
    permissions,
    labCodes: labs.map((l) => l.sectionCode),
    physchemAreas: labs.flatMap((l) => l.physchemAreas)
  });
  const landingSections = getLandingSections({
    role: role as "SectionHead",
    permissions,
    labCodes: labs.map((l) => l.sectionCode),
    physchemAreas: labs.flatMap((l) => l.physchemAreas)
  });
  const activeTrail = findNavTrail(groups, path, "") ?? detachedLandingTrail(landingSections, path);
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MenuGroupsProvider groups={groups} landingSections={landingSections}>
          <MemoryRouter initialEntries={[path]}>
            <AppBreadcrumbs trail={activeTrail} groups={groups} />
            <Routes>
              <Route path="/sections/:slug" element={<SectionPage />} />
              <Route path="/groups/:slug" element={<SectionPage />} />
            </Routes>
          </MemoryRouter>
        </MenuGroupsProvider>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

function collectLeafPaths(items: MenuItem[]): string[] {
  const out: string[] = [];
  for (const item of items) {
    if (item.children) {
      out.push(...collectLeafPaths(item.children));
    } else if (item.path) {
      out.push(item.path);
    }
  }
  return out;
}

describe("SectionPage live counters and legacy group redirects", () => {
  it("shows a laboratory's figures on the card they belong to", async () => {
    vi.mocked(sectionCountersService.get).mockResolvedValue([
      { card: "workspace", counters: [{ label: "overdue", value: 4, tone: "detected" }, { label: "awaiting review", value: 0, tone: "pending" }] }
    ]);
    renderAt("/sections/microbiology-laboratory");

    const workspace = (await screen.findByText("overdue")).closest("a")!;
    expect(sectionCountersService.get).toHaveBeenCalledWith("MICRO");
    expect(workspace.textContent).toContain("Microbiology Workspace");
    expect(workspace.textContent).toContain("4 overdue");
    expect(workspace.textContent).toContain("0 awaiting review");
    const waste = screen.getByText("Biological Waste Destruction").closest("a")!;
    expect(waste.textContent).not.toMatch(/overdue/);
  });

  it("still lists the pages when the figures cannot be loaded", async () => {
    vi.mocked(sectionCountersService.get).mockRejectedValue(new Error("down"));
    renderAt("/sections/microbiology-laboratory");

    await waitFor(() => expect(sectionCountersService.get).toHaveBeenCalled());
    expect(await screen.findByText("Microbiology Workspace")).toBeTruthy();
    expect(screen.queryByText("overdue")).toBeNull();
  });

  it("shows the reading list figures on the Document Control detached landing page", async () => {
    vi.mocked(sectionCountersService.get).mockResolvedValue([
      { card: "reading-list", counters: [{ label: "to read", value: 3, tone: "info" }, { label: "overdue", value: 1, tone: "detected" }] }
    ]);
    renderAt("/sections/document-control");

    const card = (await screen.findByText("to read")).closest("a")!;
    expect(sectionCountersService.get).toHaveBeenCalledWith("document-control");
    expect(card.textContent).toContain("My Reading List");
    expect(card.textContent).toContain("3 to read");
    expect(card.textContent).toContain("1 overdue");
  });

  it("asks for no figures on a detached configuration landing page without a counter source", async () => {
    renderAt("/sections/microbiology-configuration");

    expect(await screen.findByText("Test masters")).toBeTruthy();
    expect(sectionCountersService.get).not.toHaveBeenCalled();
  });

  it("redirects legacy /groups/overview to /groups/home", async () => {
    renderAt("/groups/overview");

    expect(await screen.findByRole("heading", { level: 1, name: "Home" })).toBeTruthy();
  });

  it("redirects legacy /groups/receiving to /groups/samples for a user who can receive", async () => {
    renderAt("/groups/receiving", [PERMISSIONS.SAMPLES_RECEIVE]);

    expect(await screen.findByRole("heading", { level: 1, name: "Samples" })).toBeTruthy();
  });

  it("renders no dead cards on any group page, shows parents as h2 headings, and counts real pages", async () => {
    const allPerms = Object.values(PERMISSIONS);
    const groups = getGroupedMenu({
      role: "SectionHead",
      permissions: allPerms,
      labCodes: ["MICRO", "FP"],
      physchemAreas: ["fp", "rmpm"]
    });
    const overviewExpected: Record<string, string[]> = {
      DOCUMENTS: ["/sections/document-control"],
      "LABORATORY CONFIGURATION": [
        "/sections/microbiology-configuration",
        "/sections/physicochemical-configuration"
      ]
    };

    for (const group of groups) {
      const url = groupPath(group.groupName);
      renderAt(url, allPerms, [MICRO_LAB, FP_LAB], "SectionHead");
      await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toBeTruthy());

      // Collect links inside the main page content (exclude breadcrumb links inside <nav>).
      const pageLinks = screen
        .getAllByRole("link")
        .filter((a) => !a.closest("nav"));
      const hrefs = pageLinks.map((a) => a.getAttribute("href") ?? "");

      // A4: No card links to the current page.
      for (const href of hrefs) {
        expect(href, `Dead self-link on ${url}`).not.toBe(url);
        expect(href.length, `Empty href on ${url}`).toBeGreaterThan(0);
      }

      // A4 + B: Hrefs match visible menu leaf paths (plus expected detached overview pages).
      const expectedMenuPaths = collectLeafPaths(group.items);
      const expectedOverview = overviewExpected[group.groupName] ?? [];
      expect(new Set(hrefs), `Card hrefs mismatch on ${url}`).toEqual(
        new Set([...expectedMenuPaths, ...expectedOverview])
      );

      // A1: Every pathless parent is rendered as an h2 heading (not a card link).
      for (const item of group.items) {
        if (item.children && !item.path) {
          expect(
            screen.getByRole("heading", { level: 2, name: item.label }),
            `Expected h2 heading for parent "${item.label}" on ${url}`
          ).toBeTruthy();
        }
      }

      // A2: Subtitle counts real menu pages (not pathless parents).
      const countText = expectedMenuPaths.length === 1
        ? "1 page you can open here"
        : `${expectedMenuPaths.length} pages you can open here`;
      expect(screen.getByText(countText), `Expected page count "${countText}" on ${url}`).toBeTruthy();

      // B: Overview pages heading appears only when detached landing cards exist.
      if (expectedOverview.length > 0) {
        expect(screen.getByRole("heading", { level: 2, name: "Overview pages" })).toBeTruthy();
      }

      cleanup();
      resetUiStateCache();
    }
  });

  it("redirects /groups/retention and /groups/stability to Samples where Retention and Stability pages are reachable", async () => {
    const perms = [PERMISSIONS.RETENTION_VIEW, PERMISSIONS.STABILITY_VIEW, PERMISSIONS.STABILITY_APPROVE];

    renderAt("/groups/retention", perms, [MICRO_LAB]);
    expect(await screen.findByRole("heading", { level: 1, name: "Samples" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Retention" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Retained samples/i }).getAttribute("href")).toBe("/retention/samples");
    expect(screen.getByRole("link", { name: /Storage locations/i }).getAttribute("href")).toBe("/retention/locations");
    expect(screen.getByRole("link", { name: /Disposal/i }).getAttribute("href")).toBe("/retention/disposal");
    cleanup();
    resetUiStateCache();

    renderAt("/groups/stability", perms, [MICRO_LAB]);
    expect(await screen.findByRole("heading", { level: 1, name: "Samples" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Stability" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Stability studies/i }).getAttribute("href")).toBe("/stability/studies");
    expect(screen.getByRole("link", { name: /Stability dashboard/i }).getAttribute("href")).toBe("/stability/dashboard");
    expect(screen.getByRole("link", { name: /Storage conditions/i }).getAttribute("href")).toBe("/stability/conditions");
  });

  it("hides detached laboratory configuration cards when user lacks that lab", async () => {
    renderAt("/groups/laboratory-configuration", [PERMISSIONS.MASTER_DATA_MANAGE], [MICRO_LAB]);
    expect(await screen.findByRole("heading", { level: 2, name: "Overview pages" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Microbiology Configuration/i }).getAttribute("href")).toBe("/sections/microbiology-configuration");
    expect(screen.queryByRole("link", { name: /Physicochemical Configuration/i })).toBeNull();
  });

  it("gives detached landing pages their favourite star and breadcrumb group (B, N8)", async () => {
    renderAt("/sections/document-control", [], [MICRO_LAB]);
    expect(await screen.findByRole("button", { name: "Add Document Control to favourites" })).toBeTruthy();
    const docNav = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(docNav.textContent).toContain("Documents");
    expect(docNav.textContent).toContain("Document Control");
    cleanup();
    resetUiStateCache();

    renderAt("/sections/microbiology-configuration", [PERMISSIONS.MASTER_DATA_MANAGE], [MICRO_LAB]);
    expect(await screen.findByRole("button", { name: "Add Microbiology Configuration to favourites" })).toBeTruthy();
    const microNav = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(microNav.textContent).toContain("Laboratory Configuration");
    expect(microNav.textContent).toContain("Microbiology Configuration");
  });
});
