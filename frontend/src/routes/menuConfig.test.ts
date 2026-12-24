import { describe, expect, it } from "vitest";
import { getGroupedMenu, getLandingSections, MenuItem } from "./menuConfig";
import { findNavTrail } from "./navigation";
import { PERMISSIONS } from "./routes";

function findItemByPath(items: MenuItem[], path: string): MenuItem | undefined {
  for (const item of items) {
    if (item.path === path) return item;
    if (item.children) {
      const found = findItemByPath(item.children, path);
      if (found) return found;
    }
  }
  return undefined;
}

function getGroupItems(groups: ReturnType<typeof getGroupedMenu>, groupName: string): MenuItem[] {
  const group = groups.find((g) => g.groupName === groupName);
  return group ? group.items : [];
}

describe("menuConfig area filtering", () => {
  const allPermissions = [PERMISSIONS.MASTER_DATA_MANAGE, PERMISSIONS.SOLUTIONS_PREPARE, PERMISSIONS.MATERIALS_MANAGE];

  it("shows only FP Workspace when physchemAreas is fp only", () => {
    const groups = getGroupedMenu({
      role: "Analyst",
      permissions: allPermissions,
      labCodes: ["FP"],
      physchemAreas: ["fp"]
    });

    const labItems = getGroupItems(groups, "LABORATORY");
    const configItems = getGroupItems(groups, "LABORATORY CONFIGURATION");
    const fpWorkspace = findItemByPath(labItems, "/physicochemical/workspace");
    const rmpmWorkspace = findItemByPath(labItems, "/physicochemical/rm-pm-workspace");

    expect(fpWorkspace).toBeDefined();
    expect(fpWorkspace?.label).toBe("FP Workspace");
    expect(rmpmWorkspace).toBeUndefined();

    // Configuration retains both Test Masters
    const fpTestMaster = findItemByPath(configItems, "/laboratory-configuration/fp-test-master");
    const rmpmTestMaster = findItemByPath(configItems, "/laboratory-configuration/rm-pm-test-master");
    expect(fpTestMaster).toBeDefined();
    expect(fpTestMaster?.label).toBe("FP Test Master");
    expect(rmpmTestMaster).toBeDefined();
    expect(rmpmTestMaster?.label).toBe("RM & PM Test Master");
  });

  it("shows only RM & PM Workspace when physchemAreas is rmpm only", () => {
    const groups = getGroupedMenu({
      role: "Analyst",
      permissions: allPermissions,
      labCodes: ["FP"],
      physchemAreas: ["rmpm"]
    });

    const labItems = getGroupItems(groups, "LABORATORY");
    const configItems = getGroupItems(groups, "LABORATORY CONFIGURATION");
    const fpWorkspace = findItemByPath(labItems, "/physicochemical/workspace");
    const rmpmWorkspace = findItemByPath(labItems, "/physicochemical/rm-pm-workspace");

    expect(fpWorkspace).toBeUndefined();
    expect(rmpmWorkspace).toBeDefined();
    expect(rmpmWorkspace?.label).toBe("RM & PM Workspace");

    expect(findItemByPath(configItems, "/laboratory-configuration/fp-test-master")).toBeDefined();
    expect(findItemByPath(configItems, "/laboratory-configuration/rm-pm-test-master")).toBeDefined();
  });

  it("shows both FP Workspace and RM & PM Workspace when physchemAreas includes both", () => {
    const groups = getGroupedMenu({
      role: "Analyst",
      permissions: allPermissions,
      labCodes: ["FP"],
      physchemAreas: ["fp", "rmpm"]
    });

    const labItems = getGroupItems(groups, "LABORATORY");
    const configItems = getGroupItems(groups, "LABORATORY CONFIGURATION");
    expect(findItemByPath(labItems, "/physicochemical/workspace")?.label).toBe("FP Workspace");
    expect(findItemByPath(labItems, "/physicochemical/rm-pm-workspace")?.label).toBe("RM & PM Workspace");
    expect(findItemByPath(configItems, "/laboratory-configuration/fp-test-master")).toBeDefined();
    expect(findItemByPath(configItems, "/laboratory-configuration/rm-pm-test-master")).toBeDefined();
  });

  it("omits both workspaces when physchemAreas is empty", () => {
    const groups = getGroupedMenu({
      role: "Analyst",
      permissions: allPermissions,
      labCodes: ["FP"],
      physchemAreas: []
    });

    const labItems = getGroupItems(groups, "LABORATORY");
    expect(findItemByPath(labItems, "/physicochemical/workspace")).toBeUndefined();
    expect(findItemByPath(labItems, "/physicochemical/rm-pm-workspace")).toBeUndefined();
  });

  it("correctly resolves nav trails for distinct workspace and test master routes", () => {
    const groups = getGroupedMenu({
      role: "SystemAdministrator",
      permissions: allPermissions,
      labCodes: ["FP"],
      physchemAreas: ["fp", "rmpm"]
    });

    const fpWorkspaceTrail = findNavTrail(groups, "/physicochemical/workspace", "");
    expect(fpWorkspaceTrail?.item.label).toBe("FP Workspace");
    expect(fpWorkspaceTrail?.exact).toBe(true);

    const rmpmWorkspaceTrail = findNavTrail(groups, "/physicochemical/rm-pm-workspace", "");
    expect(rmpmWorkspaceTrail?.item.label).toBe("RM & PM Workspace");
    expect(rmpmWorkspaceTrail?.exact).toBe(true);

    const fpTestMasterTrail = findNavTrail(groups, "/laboratory-configuration/fp-test-master", "");
    expect(fpTestMasterTrail?.item.label).toBe("FP Test Master");
    expect(fpTestMasterTrail?.exact).toBe(true);

    const rmpmTestMasterTrail = findNavTrail(groups, "/laboratory-configuration/rm-pm-test-master", "");
    expect(rmpmTestMasterTrail?.item.label).toBe("RM & PM Test Master");
    expect(rmpmTestMasterTrail?.exact).toBe(true);
  });

  it("places Water and After Cleaning in Laboratory Configuration > Laboratory Setup and keeps them out of Microbiology Configuration landing page", () => {
    const groups = getGroupedMenu({
      role: "SectionHead",
      permissions: allPermissions,
      labCodes: ["MICRO", "FP"],
      physchemAreas: ["fp", "rmpm"]
    });

    const landing = getLandingSections({
      role: "SectionHead",
      permissions: allPermissions,
      labCodes: ["MICRO", "FP"],
      physchemAreas: ["fp", "rmpm"]
    });
    const microConfig = landing.find((i) => i.path === "/sections/microbiology-configuration");
    expect(microConfig).toBeDefined();
    expect(microConfig?.children?.find((c) => c.path === "/laboratory-configuration/water")).toBeUndefined();
    expect(microConfig?.children?.find((c) => c.path === "/laboratory-configuration/after-cleaning")).toBeUndefined();

    const configItems = getGroupItems(groups, "LABORATORY CONFIGURATION");
    const setup = configItems.find((i) => i.label === "Laboratory Setup");
    expect(setup).toBeDefined();

    const water = setup?.children?.find((i) => i.path === "/laboratory-configuration/water");
    expect(water?.label).toBe("Water");
    expect(water?.description).toBe("Water systems, sampling points and each lab's tests and limits.");
    expect(water?.permission).toBe(PERMISSIONS.MASTER_DATA_MANAGE);

    const afterCleaning = setup?.children?.find((i) => i.path === "/laboratory-configuration/after-cleaning");
    expect(afterCleaning?.label).toBe("After Cleaning");
    expect(afterCleaning?.description).toBe("Machines, parts and each lab's after-cleaning tests and limits.");
    expect(afterCleaning?.permission).toBe(PERMISSIONS.MASTER_DATA_MANAGE);
  });
});

describe("Items menu entry", () => {
  const itemsFor = (permissions: string[]) =>
    findItemByPath(getGroupedMenu({ role: "QcManager", permissions, labCodes: [] }).flatMap((g) => g.items), "/laboratory-configuration/items");

  it("is shown to a user who can only give the final approval", () => {
    expect(itemsFor([PERMISSIONS.NOT_APPLICABLE_TESTS_FINAL_APPROVE])).toBeDefined();
  });

  it("is shown to an item manager and hidden from everyone else", () => {
    expect(itemsFor([PERMISSIONS.ITEMS_MANAGE])).toBeDefined();
    expect(itemsFor([])).toBeUndefined();
  });
});

describe("menuConfig document audit link", () => {
  const hasAuditLink = (role: "Analyst" | "Reviewer" | "SectionHead" | "SystemAdministrator", permissions: string[]) => {
    const groups = getGroupedMenu({ role, permissions, labCodes: [] });
    return findItemByPath(groups.flatMap((g) => g.items), "/document-control/audit") !== undefined;
  };

  // Mirrors the server rule: Reviewers and Section Heads by role, anyone else only with Audit.View.
  it("is offered to Reviewers, Section Heads and Audit.View holders, and to nobody else", () => {
    expect(hasAuditLink("Reviewer", [])).toBe(true);
    expect(hasAuditLink("SectionHead", [])).toBe(true);
    expect(hasAuditLink("Analyst", [PERMISSIONS.AUDIT_VIEW])).toBe(true);
    expect(hasAuditLink("SystemAdministrator", [PERMISSIONS.AUDIT_VIEW])).toBe(true);
    expect(hasAuditLink("Analyst", [])).toBe(false);
    expect(hasAuditLink("SystemAdministrator", [])).toBe(false);
  });
});

describe("menuConfig Administration group", () => {
  const adminPaths = (permissions: string[]) => {
    const items = getGroupItems(getGroupedMenu({ role: "Analyst", permissions, labCodes: [] }), "ADMINISTRATION");
    const out: string[] = [];
    const walk = (list: MenuItem[]) => {
      for (const i of list) {
        if (i.path) out.push(i.path);
        if (i.children) walk(i.children);
      }
    };
    walk(items);
    return out;
  };

  it("offers each admin page only to the permission that guards it", () => {
    expect(adminPaths([])).toEqual([]);
    expect(adminPaths([PERMISSIONS.USERS_MANAGE])).toEqual(["/admin/users", "/admin/company-sign-in"]);
    expect(adminPaths([PERMISSIONS.SYSTEM_CONFIGURE_SETTINGS])).toEqual(["/admin/settings", "/admin/integrations"]);
    expect(adminPaths([PERMISSIONS.ROLES_MANAGE])).toEqual(["/admin/roles"]);
    expect(adminPaths([PERMISSIONS.AUDIT_VIEW])).toEqual(["/admin/audit"]);
    expect(adminPaths([PERMISSIONS.SYSTEM_VIEW_ERROR_LOG])).toEqual(["/admin/error-log", "/admin/overview"]);
  });

  it("lists all admin pages under People & Access, System, Integrations, and System Audit Trail for a full administrator", () => {
    expect(
      adminPaths([
        PERMISSIONS.USERS_MANAGE,
        PERMISSIONS.ROLES_MANAGE,
        PERMISSIONS.AUDIT_VIEW,
        PERMISSIONS.SYSTEM_VIEW_ERROR_LOG,
        PERMISSIONS.SYSTEM_CONFIGURE_SETTINGS
      ])
    ).toEqual([
      "/admin/users",
      "/admin/roles",
      "/admin/company-sign-in",
      "/admin/settings",
      "/admin/error-log",
      "/admin/overview",
      "/admin/integrations",
      "/admin/audit"
    ]);
  });

  it("no longer scatters admin entries under the old groups or paths", () => {
    const groups = getGroupedMenu({
      role: "SystemAdministrator",
      permissions: [PERMISSIONS.USERS_MANAGE, PERMISSIONS.ROLES_MANAGE, PERMISSIONS.AUDIT_VIEW, PERMISSIONS.SYSTEM_VIEW_ERROR_LOG, PERMISSIONS.OOS_MANAGE],
      labCodes: []
    });
    const all = groups.flatMap((g) => g.items);
    for (const old of ["/users", "/roles", "/audit-search", "/error-monitoring"]) expect(findItemByPath(all, old)).toBeUndefined();
    expect(groups.find((g) => g.groupName === "SYSTEM")).toBeUndefined();
  });
});

describe("Master Testing Materials and Organisms menu entries", () => {
  const labels = (groups: ReturnType<typeof getGroupedMenu>) => {
    const out: string[] = [];
    const walk = (items: MenuItem[]) => items.forEach((i) => { out.push(i.label); if (i.children) walk(i.children); });
    groups.forEach((g) => walk(g.items));
    return out;
  };

  it("keeps Master Testing Materials as one shared entry and exposes Organisms under Master Data", () => {
    const groups = getGroupedMenu({ role: "Analyst", permissions: [PERMISSIONS.MASTER_DATA_MANAGE], labCodes: ["MICRO", "FP"] });
    const all = labels(groups);
    expect(all.filter((l) => l === "Master Testing Materials")).toHaveLength(1);
    expect(all).not.toContain("Reagents & Standards");
    expect(all).not.toContain("Media Configurations");
    expect(all).toContain("Organisms");
    const shared = groups.find((g) => g.groupName === "LABORATORY CONFIGURATION");
    expect(findItemByPath(shared?.items ?? [], "/laboratory-configuration/master-testing-materials")).toBeDefined();
    expect(findItemByPath(shared?.items ?? [], "/laboratory-configuration/organisms")).toBeDefined();
  });

  it("is shown to either lab alone, and only with the master data permission", () => {
    for (const lab of ["MICRO", "FP"]) {
      const withPerm = getGroupedMenu({ role: "Analyst", permissions: [PERMISSIONS.MASTER_DATA_MANAGE], labCodes: [lab] });
      expect(labels(withPerm)).toContain("Master Testing Materials");
    }
    const without = getGroupedMenu({ role: "Analyst", permissions: [], labCodes: ["MICRO"] });
    expect(labels(without)).not.toContain("Master Testing Materials");
  });
});

describe("Consolidated Solutions menu entries", () => {
  it("offers one bare Solution Preparation entry in LABORATORY for MICRO or FP", () => {
    for (const lab of ["MICRO", "FP"]) {
      const groups = getGroupedMenu({ role: "Analyst", permissions: [PERMISSIONS.SOLUTIONS_PREPARE], labCodes: [lab] });
      const entry = findItemByPath(getGroupItems(groups, "LABORATORY"), "/preparation");
      expect(entry?.label).toBe("Solution Preparation");
      expect(entry?.permission).toBe(PERMISSIONS.SOLUTIONS_PREPARE);
    }
    expect(findItemByPath(getGroupedMenu({ role: "Analyst", permissions: [], labCodes: ["MICRO"] }).flatMap((g) => g.items), "/preparation")).toBeUndefined();
    expect(findItemByPath(getGroupedMenu({ role: "Analyst", permissions: [PERMISSIONS.SOLUTIONS_PREPARE], labCodes: [] }).flatMap((g) => g.items), "/preparation")).toBeUndefined();
  });

  it("offers one bare Solutions entry in LABORATORY CONFIGURATION for MICRO or FP", () => {
    for (const lab of ["MICRO", "FP"]) {
      const groups = getGroupedMenu({ role: "Analyst", permissions: [PERMISSIONS.MASTER_DATA_MANAGE], labCodes: [lab] });
      expect(findItemByPath(getGroupItems(groups, "LABORATORY CONFIGURATION"), "/laboratory-configuration/solution-master")?.label).toBe("Solutions");
    }
    const both = getGroupedMenu({ role: "Analyst", permissions: [PERMISSIONS.MASTER_DATA_MANAGE], labCodes: ["MICRO", "FP"] });
    expect(findNavTrail(both, "/preparation", "?lab=MICRO")).toBeNull();
    expect(findNavTrail(both, "/laboratory-configuration/solution-master", "?lab=MICRO")?.item.label).toBe("Solutions");
    expect(findNavTrail(both, "/laboratory-configuration/solution-master", "")?.item.label).toBe("Solutions");
  });

  it("consolidates OOS Tracking, Monitoring Plan and Audit Trail Reviews under REVIEW & QUALITY", () => {
    const groups = getGroupedMenu({
      role: "SectionHead",
      permissions: [PERMISSIONS.OOS_VIEW, PERMISSIONS.MONITORING_PLAN_VIEW, PERMISSIONS.AUDIT_VIEW],
      labCodes: []
    });
    const reviewGroup = groups.find((g) => g.groupName === "REVIEW & QUALITY");
    expect(reviewGroup?.items.map((i) => i.label)).toEqual([
      "OOS Tracking",
      "OOS Trends",
      "Audit Trail Reviews",
      "Monitoring Plan"
    ]);
  });
});

describe("Quality Events menu entry", () => {
  const reviewGroupFor = (permissions: string[]) =>
    getGroupedMenu({ role: "SectionHead", permissions, labCodes: [] }).find((g) => g.groupName === "REVIEW & QUALITY");

  it("is shown in REVIEW & QUALITY, after OOS Trends, to anyone holding Quality.View", () => {
    const labels = reviewGroupFor([PERMISSIONS.OOS_VIEW, PERMISSIONS.QUALITY_VIEW])?.items.map((i) => i.label);

    expect(labels).toEqual(["OOS Tracking", "OOS Trends", "Quality Events", "Quality Trends"]);
    const item = reviewGroupFor([PERMISSIONS.QUALITY_VIEW])?.items.find((i) => i.label === "Quality Events");
    expect(item?.path).toBe("/quality");
  });

  it("is hidden without Quality.View, even with the other quality permissions", () => {
    const group = reviewGroupFor([PERMISSIONS.QUALITY_RAISE, PERMISSIONS.QUALITY_APPROVE]);

    expect(group?.items.map((i) => i.label) ?? []).not.toContain("Quality Events");
  });
});

describe("Label Formats menu entry", () => {
  it("is offered once under LABORATORY CONFIGURATION for MICRO or FP only with Labels.Configure", () => {
    for (const lab of ["MICRO", "FP"]) {
      const groups = getGroupedMenu({
        role: "Analyst",
        permissions: [PERMISSIONS.LABELS_CONFIGURE],
        labCodes: [lab],
        physchemAreas: ["fp", "rmpm"]
      });
      const configItems = getGroupItems(groups, "LABORATORY CONFIGURATION");
      expect(findItemByPath(configItems, "/laboratory-configuration/label-formats")?.label).toBe("Label Formats");
    }

    const masterDataOnly = getGroupedMenu({
      role: "Analyst",
      permissions: [PERMISSIONS.MASTER_DATA_MANAGE],
      labCodes: ["MICRO", "FP"],
      physchemAreas: ["fp", "rmpm"]
    });
    expect(findItemByPath(masterDataOnly.flatMap((g) => g.items), "/laboratory-configuration/label-formats")).toBeUndefined();
  });
});

describe("Working Hours menu entry", () => {
  it("is offered under Laboratory Configuration > Rules only with Notifications.Configure", () => {
    const withPerm = getGroupedMenu({
      role: "SectionHead",
      permissions: [PERMISSIONS.NOTIFICATIONS_CONFIGURE],
      labCodes: []
    });
    const configGroup = withPerm.find((g) => g.groupName === "LABORATORY CONFIGURATION");
    const item = findItemByPath(configGroup?.items ?? [], "/laboratory-configuration/working-hours");
    expect(item?.label).toBe("Working Hours");
    expect(item?.permission).toBe(PERMISSIONS.NOTIFICATIONS_CONFIGURE);
    expect(findNavTrail(withPerm, "/laboratory-configuration/working-hours", "")?.item.label).toBe("Working Hours");

    const withoutPerm = getGroupedMenu({
      role: "Analyst",
      permissions: [PERMISSIONS.MASTER_DATA_MANAGE],
      labCodes: ["MICRO"]
    });
    expect(findItemByPath(withoutPerm.flatMap((g) => g.items), "/laboratory-configuration/working-hours")).toBeUndefined();
  });
});

describe("Escalation Rules menu entry", () => {
  it("is offered under Laboratory Configuration > Rules only with Notifications.Configure", () => {
    const withPerm = getGroupedMenu({
      role: "SectionHead",
      permissions: [PERMISSIONS.NOTIFICATIONS_CONFIGURE],
      labCodes: []
    });
    const configGroup = withPerm.find((g) => g.groupName === "LABORATORY CONFIGURATION");
    const item = findItemByPath(configGroup?.items ?? [], "/laboratory-configuration/escalation-rules");
    expect(item?.label).toBe("Escalation Rules");
    expect(item?.permission).toBe(PERMISSIONS.NOTIFICATIONS_CONFIGURE);
    expect(findNavTrail(withPerm, "/laboratory-configuration/escalation-rules", "")?.item.label).toBe("Escalation Rules");

    const withoutPerm = getGroupedMenu({
      role: "Analyst",
      permissions: [PERMISSIONS.MASTER_DATA_MANAGE],
      labCodes: ["MICRO"]
    });
    expect(findItemByPath(withoutPerm.flatMap((g) => g.items), "/laboratory-configuration/escalation-rules")).toBeUndefined();
  });
});
