import { describe, expect, it } from "vitest";
import legacyFixture from "./__fixtures__/legacyMenu.json";
import { BASE_ROLE_PERMISSIONS, LAB_SCENARIOS } from "./__fixtures__/baseRolePermissions";
import { getGroupedMenu, getLandingSections, type MenuGroup, type MenuItem } from "./menuConfig";
import { findNavTrail, resolveLegacyGroupSlug } from "./navigation";
import { EFFECTIVE_ACCESS_TABLE } from "./effectiveAccessTable";
import { chapterForPath } from "../modules/help/content/helpMap";
import { PERMISSIONS } from "./routes";
import type { Role } from "../modules/authentication/types/authTypes";
import { resolveFavourite, menuPages, type Favourite } from "../modules/navigation/favourites";

interface FrozenItem {
  label: string;
  path?: string;
  children?: FrozenItem[];
}

interface FrozenGroup {
  groupName: string;
  items: FrozenItem[];
}

function stripQuery(path: string): string {
  const idx = path.indexOf("?");
  return idx === -1 ? path : path.slice(0, idx);
}

function collectItems(groups: MenuGroup[]): MenuItem[] {
  const out: MenuItem[] = [];
  const walk = (item: MenuItem) => {
    out.push(item);
    item.children?.forEach(walk);
  };
  groups.forEach((g) => g.items.forEach(walk));
  return out;
}

function collectBasePaths(groups: MenuGroup[]): Set<string> {
  const out = new Set<string>();
  for (const item of collectItems(groups)) {
    if (item.path) out.add(stripQuery(item.path));
  }
  return out;
}

function collectFrozenBasePaths(groups: FrozenGroup[]): Set<string> {
  const out = new Set<string>();
  const walk = (item: FrozenItem) => {
    if (item.path) out.add(stripQuery(item.path));
    item.children?.forEach(walk);
  };
  groups.forEach((g) => g.items.forEach(walk));
  return out;
}

function collectGroupLeafPaths(groups: { groupName: string; items: { path?: string; children?: FrozenItem[] }[] }[], groupName: string): Set<string> {
  const out = new Set<string>();
  const group = groups.find((g) => g.groupName === groupName);
  if (!group) return out;
  const walk = (item: { path?: string; children?: FrozenItem[] }) => {
    if (item.path && !item.children) out.add(stripQuery(item.path));
    item.children?.forEach(walk);
  };
  group.items.forEach(walk);
  return out;
}

// Section landing pages that remain live routes via SectionPage even though their
// children are now direct entries in DOCUMENTS / LABORATORY CONFIGURATION.
const DETACHED_LANDING_PAGES = new Set([
  "/sections/document-control",
  "/sections/microbiology-configuration",
  "/sections/physicochemical-configuration"
]);

const EXPECTED_GROUPS = [
  "HOME",
  "SAMPLES",
  "LABORATORY",
  "REVIEW & QUALITY",
  "DOCUMENTS",
  "INVENTORY",
  "REPORTS & ANALYTICS",
  "LABORATORY CONFIGURATION",
  "ADMINISTRATION"
];

describe("W5-1.5 menu restructure (superset & invariants)", () => {
  it("defines the 9 expected top-level groups in order and separates lab config from administration", () => {
    const groups = getGroupedMenu({
      role: "SectionHead",
      permissions: Object.values(PERMISSIONS),
      labCodes: ["MICRO", "FP"],
      physchemAreas: ["fp", "rmpm"]
    });
    expect(groups.map((g) => g.groupName)).toEqual(EXPECTED_GROUPS);
    expect(groups.find((g) => g.groupName === "LABORATORY CONFIGURATION")).toBeDefined();
    expect(groups.find((g) => g.groupName === "ADMINISTRATION")).toBeDefined();
  });

  it("preserves every base-role page from today's frozen menu (rule 1 superset)", () => {
    for (const [key, frozen] of Object.entries(legacyFixture.baseRoleCases)) {
      const scenario = LAB_SCENARIOS.find((s) => s.name === frozen.labScenario)!;
      const role = frozen.role as Role;
      const rolePermissions = BASE_ROLE_PERMISSIONS[role];
      const next = getGroupedMenu({
        role,
        permissions: [...rolePermissions],
        labCodes: scenario.labCodes,
        physchemAreas: scenario.physchemAreas
      });
      // Columns now requires Equipment.Manage (matching the server write endpoints).
      // Physicochemical Instruments (/laboratory-configuration/fp-instruments) merged into Equipment settings.
      const movedFromMasterData = !rolePermissions.includes(PERMISSIONS.EQUIPMENT_MANAGE)
        ? new Set(["/laboratory-configuration/columns"])
        : new Set<string>();
      const mergedPaths: Record<string, string> = {
        "/laboratory-configuration/fp-instruments": "/laboratory-configuration/equipment",
        "/laboratory-configuration/fp-test-master": "/laboratory-configuration/test-master",
        "/laboratory-configuration/rm-pm-test-master": "/laboratory-configuration/test-master"
      };
      const oldBase = new Set(
        frozen.paths
          .map(stripQuery)
          .filter((p) => !DETACHED_LANDING_PAGES.has(p) && !movedFromMasterData.has(p))
          .map((p) => mergedPaths[p] ?? p)
      );
      const newBase = collectBasePaths(next);
      const missing = [...oldBase].filter((p) => !newBase.has(p));
      expect(missing, `Missing pages for base role case ${key}`).toEqual([]);
    }
  });

  it("preserves every single-permission custom-role page from today's frozen menu (rule 1 superset)", () => {
    for (const [key, frozen] of Object.entries(legacyFixture.singlePermissionCases)) {
      const scenario = LAB_SCENARIOS.find((s) => s.name === frozen.labScenario)!;
      const next = getGroupedMenu({
        role: "Analyst",
        permissions: [frozen.permission],
        labCodes: scenario.labCodes,
        physchemAreas: scenario.physchemAreas
      });
      // Stability.Approve without Stability.View is refused by AppRoutes (/stability/dashboard);
      // W5-1.5 fixes that known mismatch (04 §4) so the menu no longer advertises a refused route.
      // Columns now requires Equipment.Manage instead of MasterData.Manage (matches server write endpoints).
      const refusedByRoute =
        frozen.permission === PERMISSIONS.STABILITY_APPROVE
          ? new Set(["/stability/dashboard"])
          : frozen.permission === PERMISSIONS.MASTER_DATA_MANAGE
            ? new Set(["/laboratory-configuration/columns"])
            : new Set<string>();
      const mergedPaths: Record<string, string> = {
        "/laboratory-configuration/fp-instruments": "/laboratory-configuration/equipment",
        "/laboratory-configuration/fp-test-master": "/laboratory-configuration/test-master",
        "/laboratory-configuration/rm-pm-test-master": "/laboratory-configuration/test-master"
      };
      const oldBase = new Set(
        frozen.paths
          .map(stripQuery)
          .filter((p) => !DETACHED_LANDING_PAGES.has(p) && !refusedByRoute.has(p))
          .map((p) => mergedPaths[p] ?? p)
      );
      const newBase = collectBasePaths(next);
      const missing = [...oldBase].filter((p) => !newBase.has(p));
      expect(missing, `Missing pages for custom role case ${key}`).toEqual([]);
    }
  });

  it("never gives Section Head a new ADMINISTRATION entry they did not see today", () => {
    for (const scenario of LAB_SCENARIOS) {
      const key = `SectionHead|${scenario.name}`;
      const frozen = legacyFixture.baseRoleCases[key as keyof typeof legacyFixture.baseRoleCases];
      const next = getGroupedMenu({
        role: "SectionHead",
        permissions: [...BASE_ROLE_PERMISSIONS.SectionHead],
        labCodes: scenario.labCodes,
        physchemAreas: scenario.physchemAreas
      });
      const oldAdmin = collectGroupLeafPaths(frozen.groups, "ADMINISTRATION");
      const newAdmin = collectGroupLeafPaths(next, "ADMINISTRATION");
      const added = [...newAdmin].filter((p) => !oldAdmin.has(p));
      expect(added, `Unexpected new ADMINISTRATION entries for SectionHead (${scenario.name})`).toEqual([]);
    }
  });

  it("gives System Administrator no unexpected new LABORATORY CONFIGURATION entry (documents Organisms conflict)", () => {
    for (const scenario of LAB_SCENARIOS) {
      const key = `SystemAdministrator|${scenario.name}`;
      const frozen = legacyFixture.baseRoleCases[key as keyof typeof legacyFixture.baseRoleCases];
      const next = getGroupedMenu({
        role: "SystemAdministrator",
        permissions: [...BASE_ROLE_PERMISSIONS.SystemAdministrator],
        labCodes: scenario.labCodes,
        physchemAreas: scenario.physchemAreas
      });
      const oldAll = collectFrozenBasePaths(frozen.groups);
      const newLabConfig = collectGroupLeafPaths(next, "LABORATORY CONFIGURATION");
      const added = [...newLabConfig].filter((p) => !oldAll.has(p));
      // Organisms (/laboratory-configuration/organisms) is explicitly requested in the brief under
      // Master Data with route guard MasterData.Manage (which SystemAdministrator holds).
      // Physicochemical Instruments merged into Equipment settings (/laboratory-configuration/equipment).
      // FP and RM & PM Test Master merged into Test masters (/laboratory-configuration/test-master).
      const expectedMerged = new Set<string>(["/laboratory-configuration/organisms"]);
      if (oldAll.has("/laboratory-configuration/fp-instruments")) expectedMerged.add("/laboratory-configuration/equipment");
      if (oldAll.has("/laboratory-configuration/fp-test-master") || oldAll.has("/laboratory-configuration/rm-pm-test-master")) {
        expectedMerged.add("/laboratory-configuration/test-master");
      }
      expect(added.filter((p) => !expectedMerged.has(p)), `Unexpected new LAB CONFIG entries for SA (${scenario.name})`).toEqual([]);
    }
  });

  it("requires BOTH Stability.View AND Stability.Approve for Stability dashboard", () => {
    const viewOnly = getGroupedMenu({ role: "Analyst", permissions: [PERMISSIONS.STABILITY_VIEW], labCodes: [] });
    const approveOnly = getGroupedMenu({ role: "Analyst", permissions: [PERMISSIONS.STABILITY_APPROVE], labCodes: [] });
    const both = getGroupedMenu({ role: "Analyst", permissions: [PERMISSIONS.STABILITY_VIEW, PERMISSIONS.STABILITY_APPROVE], labCodes: [] });

    expect(collectBasePaths(viewOnly).has("/stability/dashboard")).toBe(false);
    expect(collectBasePaths(approveOnly).has("/stability/dashboard")).toBe(false);
    expect(collectBasePaths(both).has("/stability/dashboard")).toBe(true);
  });

  it("promotes a single visible child directly and hides empty parents", () => {
    const retentionManageOnly = getGroupedMenu({ role: "Analyst", permissions: [PERMISSIONS.RETENTION_MANAGE], labCodes: [] });
    expect(retentionManageOnly.find((g) => g.groupName === "SAMPLES")).toBeUndefined();
    const labConfig = retentionManageOnly.find((g) => g.groupName === "LABORATORY CONFIGURATION");
    const directRetentionRules = labConfig?.items.find((i) => i.path === "/retention/rules");
    expect(directRetentionRules?.label).toBe("Retention rules");
    expect(directRetentionRules?.children).toBeUndefined();

    const stabilityViewOnly = getGroupedMenu({ role: "Analyst", permissions: [PERMISSIONS.STABILITY_VIEW], labCodes: [] });
    const samples = stabilityViewOnly.find((g) => g.groupName === "SAMPLES");
    const stabilityParent = samples?.items.find((i) => i.label === "Stability");
    expect(stabilityParent?.children?.map((c) => c.path)).toEqual(["/stability/studies", "/stability/conditions"]);

    const receiveOnly = getGroupedMenu({ role: "Analyst", permissions: [PERMISSIONS.SAMPLES_RECEIVE], labCodes: [] });
    expect(receiveOnly.find((g) => g.groupName === "SAMPLES")?.items.map((i) => i.label)).toEqual(["Receive Sample"]);
  });

  it("exposes three distinctly named audit entries each pointing to its own route", () => {
    const groups = getGroupedMenu({
      role: "SectionHead",
      permissions: Object.values(PERMISSIONS),
      labCodes: ["MICRO", "FP"],
      physchemAreas: ["fp", "rmpm"]
    });
    const items = collectItems(groups);
    const systemAudit = items.find((i) => i.path === "/admin/audit");
    const docAudit = items.find((i) => i.path === "/document-control/audit");
    const auditReviews = items.find((i) => i.path === "/audit-trail-reviews");

    expect(systemAudit?.label).toBe("System Audit Trail");
    expect(docAudit?.label).toBe("Document Audit Trail");
    expect(auditReviews?.label).toBe("Audit Trail Reviews");
    expect(new Set([systemAudit?.label, docAudit?.label, auditReviews?.label]).size).toBe(3);
  });

  it("maps every old group slug to a useful new group for the user", () => {
    const fullGroups = getGroupedMenu({
      role: "SectionHead",
      permissions: Object.values(PERMISSIONS),
      labCodes: ["MICRO", "FP"],
      physchemAreas: ["fp", "rmpm"]
    });
    const expected: Record<string, string> = {
      overview: "/groups/home",
      receiving: "/groups/samples",
      laboratories: "/groups/laboratory",
      "general-laboratory-configuration": "/groups/laboratory-configuration",
      "quality-compliance": "/groups/review-quality",
      stability: "/groups/samples",
      retention: "/groups/samples",
      administration: "/groups/administration"
    };
    for (const [slug, target] of Object.entries(expected)) {
      expect(resolveLegacyGroupSlug(slug, fullGroups), slug).toBe(target);
    }

    // A user with only document control permissions opening /groups/quality-compliance lands on /groups/documents.
    const docOnly = getGroupedMenu({ role: "Analyst", permissions: [], labCodes: [] });
    expect(resolveLegacyGroupSlug("quality-compliance", docOnly)).toBe("/groups/documents");
  });

  it("resolves old favourites with ?lab=, landing pages, and renamed entries, keeping lab variants distinguishable", () => {
    const groups = getGroupedMenu({
      role: "SectionHead",
      permissions: Object.values(PERMISSIONS),
      labCodes: ["MICRO", "FP"],
      physchemAreas: ["fp", "rmpm"]
    });
    const pages = menuPages(groups);
    const microMat: Favourite = { t: "p", path: "/inventory/materials?lab=MICRO" };
    const fpMat: Favourite = { t: "p", path: "/inventory/materials?lab=FP" };
    const renamed: Favourite = { t: "p", path: "/admin/audit" };
    const landing: Favourite = { t: "p", path: "/sections/document-control" };

    const rMicro = resolveFavourite(microMat, pages);
    const rFp = resolveFavourite(fpMat, pages);
    expect(rMicro.available).toBe(true);
    expect(rMicro.to).toBe("/inventory/materials?lab=MICRO");
    expect(rFp.available).toBe(true);
    expect(rFp.to).toBe("/inventory/materials?lab=FP");
    expect(rMicro.label).not.toBe(rFp.label);
    expect(rMicro.label).toContain("Materials Stock");
    expect(rFp.label).toContain("Materials Stock");

    const rRenamed = resolveFavourite(renamed, pages);
    expect(rRenamed.available).toBe(true);
    expect(rRenamed.label).toBe("System Audit Trail");

    const rLanding = resolveFavourite(landing, pages, [
      { label: "Document Control", path: "/sections/document-control" }
    ]);
    expect(rLanding.available).toBe(true);
    expect(rLanding.label).toBe("Document Control");
    expect(rLanding.to).toBe("/sections/document-control");
  });

  it("resolves breadcrumbs/nav trails for bare paths, ?lab= paths, and nested record pages", () => {
    const groups = getGroupedMenu({
      role: "SectionHead",
      permissions: Object.values(PERMISSIONS),
      labCodes: ["MICRO", "FP"],
      physchemAreas: ["fp", "rmpm"]
    });
    expect(findNavTrail(groups, "/inventory/materials", "?lab=MICRO")?.item.label).toBe("Materials Stock");
    expect(findNavTrail(groups, "/inventory/materials", "")?.item.label).toBe("Materials Stock");
    expect(findNavTrail(groups, "/preparation/42/edit", "")?.item.label).toBe("Solution Preparation");
    expect(findNavTrail(groups, "/microbiology/workspace", "")?.item.label).toBe("Microbiology Workspace");
    expect(findNavTrail(groups, "/document-control/configuration", "")?.item.label).toBe("Document Control Configuration");
    expect(findNavTrail(groups, "/sections/microbiology-laboratory", "")?.item.label).toBe("Microbiology Laboratory");
  });

  // --- Round 2 additions ---
  it("E: gates Media Evaluation on lab=MICRO just like Media Preparation & Evaluation", () => {
    const micro = getGroupedMenu({ role: "Analyst", permissions: [PERMISSIONS.TEST_WORKFLOW_EXECUTE], labCodes: ["MICRO"] });
    const fp = getGroupedMenu({ role: "Analyst", permissions: [PERMISSIONS.TEST_WORKFLOW_EXECUTE], labCodes: ["FP"] });
    const none = getGroupedMenu({ role: "Analyst", permissions: [PERMISSIONS.TEST_WORKFLOW_EXECUTE], labCodes: [] });

    expect(collectBasePaths(micro).has("/laboratory-configuration/media-evaluation")).toBe(true);
    expect(collectBasePaths(fp).has("/laboratory-configuration/media-evaluation")).toBe(false);
    expect(collectBasePaths(none).has("/laboratory-configuration/media-evaluation")).toBe(false);
  });

  it("F1: every visible menu and landing entry satisfies its route row's permissionClauses across scenarios", () => {
    const rowByPath = new Map(EFFECTIVE_ACCESS_TABLE.map((r) => [r.path, r]));
    const checkClauses = (path: string, role: Role, permissions: string[], contextLabel: string) => {
      const base = stripQuery(path);
      if (base.startsWith("/sections/")) return;
      const row = rowByPath.get(base);
      expect(row, `No route row for ${base} (${contextLabel})`).toBeDefined();
      for (const clause of row!.permissionClauses) {
        if (clause.length === 0) continue;
        // DocumentAuditRoute allows Reviewer or SectionHead regardless of Audit.View.
        if (base === "/document-control/audit" && (role === "Reviewer" || role === "SectionHead")) {
          continue;
        }
        const satisfied = clause.some((p) => permissions.includes(p));
        expect(
          satisfied,
          `${contextLabel}: ${path} shown without satisfying clause [${clause.join(" | ")}]`
        ).toBe(true);
      }
    };

    const scenarios: { role: Role; permissions: string[]; labCodes: string[]; physchemAreas: ("fp" | "rmpm")[]; label: string }[] = [];
    for (const role of Object.keys(BASE_ROLE_PERMISSIONS) as Role[]) {
      for (const lab of LAB_SCENARIOS) {
        scenarios.push({
          role,
          permissions: [...BASE_ROLE_PERMISSIONS[role]],
          labCodes: lab.labCodes,
          physchemAreas: lab.physchemAreas ?? ["fp", "rmpm"],
          label: `base:${role}:${lab.name}`
        });
      }
    }
    for (const role of ["Analyst", "Reviewer", "SectionHead"] as Role[]) {
      for (const perm of Object.values(PERMISSIONS)) {
        scenarios.push({
          role,
          permissions: [perm],
          labCodes: ["MICRO", "FP"],
          physchemAreas: ["fp", "rmpm"],
          label: `custom:${role}:${perm}`
        });
      }
    }

    for (const s of scenarios) {
      const groups = getGroupedMenu({ role: s.role, permissions: s.permissions, labCodes: s.labCodes, physchemAreas: s.physchemAreas });
      for (const item of collectItems(groups)) {
        if (item.path) checkClauses(item.path, s.role, s.permissions, `menu:${s.label}`);
      }
      const landing = getLandingSections({ role: s.role, permissions: s.permissions, labCodes: s.labCodes, physchemAreas: s.physchemAreas });
      for (const sec of landing) {
        for (const child of sec.children ?? []) {
          if (child.path) checkClauses(child.path, s.role, s.permissions, `landing:${s.label}`);
        }
      }
    }
  });

  it("F2: getLandingSections cards match the frozen fixture (paths incl. query, labels apart from approved renames)", () => {
    const approvedRenames: Record<string, string> = {
      Workspace: "Microbiology Workspace",
      Dashboard: "Document control dashboard",
      "Document Library": "Document library",
      "Audit Trail": "Document Audit Trail",
      Configuration: "Document Control Configuration",
      Equipment: "Equipment settings",
      "Test Master": "Test masters"
    };
    const frozenSections: FrozenItem[] = [];
    for (const g of legacyFixture.fullSectionHead) {
      for (const i of g.items) {
        if (i.path?.startsWith("/sections/")) frozenSections.push(i);
      }
    }
    const currentSections = getLandingSections({
      role: "SectionHead",
      permissions: Object.values(PERMISSIONS),
      labCodes: ["MICRO", "FP"],
      physchemAreas: ["fp", "rmpm"]
    });
    expect(currentSections.map((s) => s.path).sort()).toEqual(frozenSections.map((s) => s.path).sort());
    for (const frozen of frozenSections) {
      const curr = currentSections.find((s) => s.path === frozen.path)!;
      const seenPaths = new Set<string>();
      const expectedChildren = (frozen.children ?? [])
        .map((c) =>
          c.path === "/laboratory-configuration/fp-instruments"
            ? { path: "/laboratory-configuration/equipment", label: "Equipment settings" }
            : c.path === "/laboratory-configuration/fp-test-master" || c.path === "/laboratory-configuration/rm-pm-test-master"
              ? { path: "/laboratory-configuration/test-master", label: "Test masters" }
              : { path: c.path, label: approvedRenames[c.label] ?? c.label }
        )
        .filter((c): c is { path: string; label: string } => {
          if (!c.path || seenPaths.has(c.path)) return false;
          seenPaths.add(c.path);
          return true;
        });
      const actualChildren = (curr.children ?? []).map((c) => ({
        path: c.path,
        label: c.label
      }));
      expect(actualChildren, `Landing section ${frozen.path} children`).toEqual(expectedChildren);
      // Featured flags on daily sample workspaces and counter keys stay intact.
      if (frozen.path === "/sections/microbiology-laboratory") {
        expect(curr.counterSource).toBe("MICRO");
        expect(curr.children?.find((c) => c.path === "/microbiology/workspace")?.featured).toBe(true);
        expect(curr.children?.find((c) => c.path === "/microbiology/workspace")?.counterKey).toBe("workspace");
      }
      if (frozen.path === "/sections/physicochemical-laboratory") {
        expect(curr.counterSource).toBe("FP");
        expect(curr.children?.find((c) => c.path === "/physicochemical/workspace")?.featured).toBe(true);
        expect(curr.children?.find((c) => c.path === "/physicochemical/rm-pm-workspace")?.featured).toBe(true);
      }
      if (frozen.path === "/sections/document-control") {
        expect(curr.counterSource).toBe("document-control");
        expect(curr.children?.find((c) => c.path === "/document-control/my-reading-list")?.counterKey).toBe("reading-list");
        expect(curr.children?.find((c) => c.path === "/document-control/reassignments")?.counterKey).toBe("reassignments");
      }
    }
  });

  it("landing pages keep every live counter and featured card they had before the restructure", () => {
    // Written out from the menu as it was before W5-1.5.
    const before = {
      "/sections/microbiology-laboratory": {
        source: "MICRO",
        featured: ["/microbiology/workspace"],
        counters: {
          "/microbiology/workspace": "workspace",
          "/laboratory-configuration/media": "media",
          "/laboratory-configuration/cryovials": "cryovials",
          "/inventory/materials?lab=MICRO": "materials",
          "/inventory/equipment?lab=MICRO": "equipment"
        }
      },
      "/sections/physicochemical-laboratory": {
        source: "FP",
        featured: ["/physicochemical/workspace", "/physicochemical/rm-pm-workspace"],
        counters: {
          "/physicochemical/workspace": "fp-workspace",
          "/physicochemical/rm-pm-workspace": "rmpm-workspace",
          "/preparation": "solutions",
          "/working-standards": "working-standards",
          "/hplc-workspace": "hplc",
          "/gc-workspace": "gc",
          "/icp-workspace": "icp",
          "/inventory/materials?lab=FP": "materials",
          "/inventory/equipment?lab=FP": "equipment"
        }
      },
      "/sections/document-control": {
        source: "document-control",
        featured: [],
        counters: {
          "/document-control/my-reading-list": "reading-list",
          "/document-control/reassignments": "reassignments"
        }
      }
    };
    const sections = getLandingSections({
      role: "SectionHead",
      permissions: Object.values(PERMISSIONS),
      labCodes: ["MICRO", "FP"],
      physchemAreas: ["fp", "rmpm"]
    });
    for (const [path, expected] of Object.entries(before)) {
      const section = sections.find((s) => s.path === path);
      const children = section?.children ?? [];
      expect(section?.counterSource, path).toBe(expected.source);
      expect(children.filter((c) => c.featured).map((c) => c.path), path).toEqual(expected.featured);
      expect(Object.fromEntries(children.filter((c) => c.counterKey).map((c) => [c.path, c.counterKey])), path).toEqual(expected.counters);
    }
  });

  it("F3: explicit consolidated ?lab= entries are covered by their bare entry for the same users", () => {
    const consolidated: Record<string, string> = {
      "/inventory/materials?lab=MICRO": "/inventory/materials",
      "/inventory/materials?lab=FP": "/inventory/materials",
      "/inventory/equipment?lab=MICRO": "/inventory/equipment",
      "/inventory/equipment?lab=FP": "/inventory/equipment",
      "/preparation?lab=MICRO": "/preparation",
      "/laboratory-configuration/solution-master?lab=MICRO": "/laboratory-configuration/solution-master",
      "/laboratory-configuration/fp-instruments": "/laboratory-configuration/equipment",
      "/laboratory-configuration/fp-test-master": "/laboratory-configuration/test-master",
      "/laboratory-configuration/rm-pm-test-master": "/laboratory-configuration/test-master"
    };
    const collectExactPaths = (groups: MenuGroup[]) => new Set(collectItems(groups).map((i) => i.path).filter((p): p is string => Boolean(p)));

    for (const [key, frozen] of Object.entries(legacyFixture.singlePermissionCases)) {
      const scenario = LAB_SCENARIOS.find((s) => s.name === frozen.labScenario)!;
      const next = getGroupedMenu({
        role: "Analyst",
        permissions: [frozen.permission],
        labCodes: scenario.labCodes,
        physchemAreas: scenario.physchemAreas
      });
      const exactNext = collectExactPaths(next);
      for (const oldPath of frozen.paths) {
        if (DETACHED_LANDING_PAGES.has(oldPath)) continue;
        if (frozen.permission === PERMISSIONS.STABILITY_APPROVE && oldPath === "/stability/dashboard") continue;
        if (frozen.permission === PERMISSIONS.MASTER_DATA_MANAGE && oldPath === "/laboratory-configuration/columns") continue;
        const mapped = consolidated[oldPath] ?? oldPath;
        expect(exactNext.has(mapped), `Case ${key}: old path "${oldPath}" -> "${mapped}" missing`).toBe(true);
      }
    }
    for (const [key, frozen] of Object.entries(legacyFixture.baseRoleCases)) {
      const scenario = LAB_SCENARIOS.find((s) => s.name === frozen.labScenario)!;
      const role = frozen.role as Role;
      const rolePermissions = BASE_ROLE_PERMISSIONS[role];
      const exactNext = collectExactPaths(getGroupedMenu({
        role,
        permissions: [...rolePermissions],
        labCodes: scenario.labCodes,
        physchemAreas: scenario.physchemAreas
      }));
      const movedFromMasterData = !rolePermissions.includes(PERMISSIONS.EQUIPMENT_MANAGE)
        ? new Set(["/laboratory-configuration/columns"])
        : new Set<string>();
      const missing = frozen.paths
        .filter((p) => !DETACHED_LANDING_PAGES.has(p) && !movedFromMasterData.has(p))
        .map((p) => consolidated[p] ?? p)
        .filter((p) => !exactNext.has(p));
      expect(missing, `Base role case ${key}`).toEqual([]);
    }
  });

  it("F4: preserves custom-role access with role Reviewer and role SectionHead", () => {
    for (const role of ["Reviewer", "SectionHead"] as Role[]) {
      const groups = getGroupedMenu({ role, permissions: [], labCodes: [] });
      const paths = collectBasePaths(groups);
      expect(paths.has("/document-control/audit"), `${role} must see Document Audit Trail`).toBe(true);
      expect(paths.has("/admin/audit"), `${role} without Audit.View must not see System Audit Trail`).toBe(false);
    }
    const analyst = getGroupedMenu({ role: "Analyst", permissions: [], labCodes: [] });
    expect(collectBasePaths(analyst).has("/document-control/audit")).toBe(false);
  });

  it("N2: every old group slug redirects to a non-empty group page in every scenario where the old group existed", () => {
    const oldSlugFromName = (name: string) =>
      name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

    // Map every old path -> old group name from fullSectionHead so singlePermissionCases
    // can also determine which old groups existed.
    const oldGroupByPath = new Map<string, string>();
    for (const g of legacyFixture.fullSectionHead) {
      const walk = (item: FrozenItem) => {
        if (item.path) oldGroupByPath.set(item.path, g.groupName);
        item.children?.forEach(walk);
      };
      g.items.forEach(walk);
    }

    const cases: { label: string; role: Role; permissions: string[]; labCodes: string[]; physchemAreas: ("fp" | "rmpm")[]; oldGroupNames: string[] }[] = [];
    for (const [key, frozen] of Object.entries(legacyFixture.baseRoleCases)) {
      const scenario = LAB_SCENARIOS.find((s) => s.name === frozen.labScenario)!;
      cases.push({
        label: `base:${key}`,
        role: frozen.role as Role,
        permissions: [...BASE_ROLE_PERMISSIONS[frozen.role as Role]],
        labCodes: scenario.labCodes,
        physchemAreas: scenario.physchemAreas ?? ["fp", "rmpm"],
        oldGroupNames: frozen.groups.map((g) => g.groupName)
      });
    }
    for (const [key, frozen] of Object.entries(legacyFixture.singlePermissionCases)) {
      const scenario = LAB_SCENARIOS.find((s) => s.name === frozen.labScenario)!;
      const inferredGroups = new Set<string>();
      for (const p of frozen.paths) {
        const gName = oldGroupByPath.get(p);
        if (gName) inferredGroups.add(gName);
      }
      cases.push({
        label: `single:${key}`,
        role: "Analyst",
        permissions: [frozen.permission],
        labCodes: scenario.labCodes,
        physchemAreas: scenario.physchemAreas ?? ["fp", "rmpm"],
        oldGroupNames: [...inferredGroups]
      });
    }

    for (const c of cases) {
      const next = getGroupedMenu({ role: c.role, permissions: c.permissions, labCodes: c.labCodes, physchemAreas: c.physchemAreas });
      for (const groupName of c.oldGroupNames) {
        // Known mismatch fixed in W5-1.5 (04 §4): Stability.Approve alone previously
        // exposed STABILITY > Stability dashboard even though its route refuses it.
        if (
          groupName === "STABILITY" &&
          c.permissions.length === 1 &&
          c.permissions[0] === PERMISSIONS.STABILITY_APPROVE
        ) {
          continue;
        }
        const slug = oldSlugFromName(groupName);
        const target = resolveLegacyGroupSlug(slug, next);
        expect(target, `${c.label}: /groups/${slug} returned null`).not.toBeNull();
        const targetGroup = next.find((g) => `/groups/${oldSlugFromName(g.groupName)}` === target);
        expect(targetGroup?.items.length ?? 0, `${c.label}: /groups/${slug} -> ${target} has 0 items`).toBeGreaterThan(0);
      }
    }

    // Explicit edge cases noted in N2:
    const retentionManageOnly = getGroupedMenu({ role: "Analyst", permissions: [PERMISSIONS.RETENTION_MANAGE], labCodes: [] });
    expect(resolveLegacyGroupSlug("retention", retentionManageOnly)).toBe("/groups/laboratory-configuration");
    const docConfigOnly = getGroupedMenu({ role: "Analyst", permissions: [PERMISSIONS.DOCUMENTS_CONFIG_MANAGE], labCodes: [] });
    expect(resolveLegacyGroupSlug("quality-compliance", docConfigOnly)).toBe("/groups/documents");
    // When only LABORATORY CONFIGURATION or ADMINISTRATION is available, quality-compliance falls back there.
    expect(resolveLegacyGroupSlug("quality-compliance", [{ groupName: "LABORATORY CONFIGURATION", items: [] }])).toBe("/groups/laboratory-configuration");
    expect(resolveLegacyGroupSlug("quality-compliance", [{ groupName: "ADMINISTRATION", items: [] }])).toBe("/groups/administration");
    expect(resolveLegacyGroupSlug("overview", [{ groupName: "REPORTS & ANALYTICS", items: [] }])).toBe("/groups/reports-analytics");
  });

  it("N10: Label Formats appears once for a two-lab user and not at all with no lab", () => {
    const twoLabs = getGroupedMenu({ role: "Analyst", permissions: [PERMISSIONS.LABELS_CONFIGURE], labCodes: ["MICRO", "FP"] });
    const noLab = getGroupedMenu({ role: "Analyst", permissions: [PERMISSIONS.LABELS_CONFIGURE], labCodes: [] });
    expect(collectItems(twoLabs).filter((i) => i.path === "/laboratory-configuration/label-formats")).toHaveLength(1);
    expect(collectItems(noLab).filter((i) => i.path === "/laboratory-configuration/label-formats")).toHaveLength(0);
  });

  it("N11: maps /groups/* to chapter 07-navigation in helpMap", () => {
    expect(chapterForPath("/groups/home", "").chapterId).toBe("07-navigation");
    expect(chapterForPath("/groups/laboratory-configuration", "").chapterId).toBe("07-navigation");
  });
});
