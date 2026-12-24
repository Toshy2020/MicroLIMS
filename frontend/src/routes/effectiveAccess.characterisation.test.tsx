import ts from "typescript";
import { describe, expect, it } from "vitest";
import appRoutesSource from "./AppRoutes.tsx?raw";
import { EFFECTIVE_ACCESS_TABLE, type MenuEntryExpectation } from "./effectiveAccessTable";
import { LEGACY_ADMIN_REDIRECTS } from "./legacyAdminRedirects";
import { getGroupedMenu, type MenuGroup, type MenuItem } from "./menuConfig";
import { PERMISSIONS } from "./routes";
import type { Role } from "../modules/authentication/types/authTypes";

function joinRoutePath(parent: string, child: string): string {
  if (!child) return parent || "/";
  if (child === "*") return "*";
  if (child.startsWith("/")) return child;
  const base = parent === "/" ? "" : parent.replace(/\/+$/, "");
  return `${base}/${child}`;
}

function getJsxTagName(tagName: ts.JsxTagNameExpression): string {
  if (ts.isIdentifier(tagName)) return tagName.text;
  if (ts.isPropertyAccessExpression(tagName)) return tagName.name.text;
  return tagName.getText();
}

function getStringAttr(attrs: ts.JsxAttributes, name: string): string | undefined {
  for (const prop of attrs.properties) {
    if (!ts.isJsxAttribute(prop) || !ts.isIdentifier(prop.name) || prop.name.text !== name || !prop.initializer) continue;
    if (ts.isStringLiteral(prop.initializer)) return prop.initializer.text;
    if (ts.isJsxExpression(prop.initializer) && prop.initializer.expression && ts.isStringLiteral(prop.initializer.expression)) {
      return prop.initializer.expression.text;
    }
  }
  return undefined;
}

function hasBooleanAttr(attrs: ts.JsxAttributes, name: string): boolean {
  return attrs.properties.some((prop) => ts.isJsxAttribute(prop) && ts.isIdentifier(prop.name) && prop.name.text === name);
}

/**
 * Walks JSX <Route> declarations in AppRoutes.tsx (including retentionRoutes() and
 * LEGACY_ADMIN_REDIRECTS.map(...)), resolving nested relative paths and index routes.
 */
function extractDeclaredRoutePaths(): string[] {
  const sf = ts.createSourceFile("AppRoutes.tsx", appRoutesSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const paths: string[] = [];

  let appRoutesBody: ts.Node | undefined;
  let retentionRoutesBody: ts.Node | undefined;

  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === "AppRoutes" && stmt.body) {
      appRoutesBody = stmt.body;
    }
    if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === "retentionRoutes" && stmt.body) {
      retentionRoutesBody = stmt.body;
    }
  }

  function visitNode(node: ts.Node, parentPath: string): void {
    if (ts.isJsxElement(node)) {
      const opening = node.openingElement;
      const tag = getJsxTagName(opening.tagName);
      if (tag === "Route") {
        const rawPath = getStringAttr(opening.attributes, "path");
        const isIndex = hasBooleanAttr(opening.attributes, "index");
        const hasElement = opening.attributes.properties.some(
          (p) => ts.isJsxAttribute(p) && ts.isIdentifier(p.name) && p.name.text === "element"
        );
        const nextParent = rawPath !== undefined ? joinRoutePath(parentPath, rawPath) : parentPath;

        if (isIndex) {
          paths.push(parentPath || "/");
        } else if (rawPath !== undefined && node.children.length === 0) {
          paths.push(nextParent);
        } else if (rawPath !== undefined && hasElement && node.children.length > 0) {
          // Layout route with own path (e.g. /admin) only counts via its index/child routes.
        }

        for (const child of node.children) {
          visitNode(child, nextParent);
        }
        return;
      }
    }

    if (ts.isJsxSelfClosingElement(node)) {
      const tag = getJsxTagName(node.tagName);
      if (tag === "Route") {
        const rawPath = getStringAttr(node.attributes, "path");
        const isIndex = hasBooleanAttr(node.attributes, "index");
        if (isIndex) {
          paths.push(parentPath || "/");
        } else if (rawPath !== undefined) {
          paths.push(joinRoutePath(parentPath, rawPath));
        }
        return;
      }
    }

    if (ts.isJsxExpression(node) && node.expression) {
      const exprText = node.expression.getText(sf);
      if (exprText === "retentionRoutes()" && retentionRoutesBody) {
        visitNode(retentionRoutesBody, parentPath);
        return;
      }
      if (exprText.includes("LEGACY_ADMIN_REDIRECTS.map")) {
        for (const legacy of LEGACY_ADMIN_REDIRECTS) {
          paths.push(joinRoutePath(parentPath, legacy.from));
        }
        return;
      }
    }

    ts.forEachChild(node, (child) => visitNode(child, parentPath));
  }

  if (appRoutesBody) {
    visitNode(appRoutesBody, "");
  }
  return paths;
}

interface FlattenedMenuItem {
  item: MenuItem;
  groupName: string;
}

function flattenMenuGroups(groups: MenuGroup[]): FlattenedMenuItem[] {
  const out: FlattenedMenuItem[] = [];
  function walk(items: MenuItem[], groupName: string): void {
    for (const item of items) {
      out.push({ item, groupName });
      if (item.children) walk(item.children, groupName);
    }
  }
  for (const g of groups) {
    walk(g.items, g.groupName);
  }
  return out;
}

function stripQuery(path: string): string {
  const idx = path.indexOf("?");
  return idx === -1 ? path : path.slice(0, idx);
}

function findMenuItemByExactPath(items: FlattenedMenuItem[], exactPath: string): FlattenedMenuItem | undefined {
  return items.find((i) => i.item.path === exactPath);
}

describe("effective-access table completeness", () => {
  it("matches every route path declared in AppRoutes.tsx both ways with no duplicates", () => {
    const declared = extractDeclaredRoutePaths();
    const declaredSet = new Set(declared);
    expect(declared.length).toBe(declaredSet.size);

    const tablePaths = EFFECTIVE_ACCESS_TABLE.map((r) => r.path);
    const tableSet = new Set(tablePaths);
    expect(tablePaths.length).toBe(tableSet.size);

    const missingFromTable = declared.filter((p) => !tableSet.has(p));
    const extraInTable = tablePaths.filter((p) => !declaredSet.has(p));

    expect(missingFromTable, `Routes missing from effectiveAccessTable: ${missingFromTable.join(", ")}`).toEqual([]);
    expect(extraInTable, `Extra routes in effectiveAccessTable not in AppRoutes: ${extraInTable.join(", ")}`).toEqual([]);
  });

  it("accounts for every menu item path in getGroupedMenu both ways", () => {
    const fullMenu = getGroupedMenu({
      role: "SectionHead",
      permissions: Object.values(PERMISSIONS),
      labCodes: ["MICRO", "FP"],
      physchemAreas: ["fp", "rmpm"]
    });
    const menuItems = flattenMenuGroups(fullMenu);
    const menuPaths = new Set(menuItems.map((i) => i.item.path).filter((p): p is string => Boolean(p)));

    const tableMenuPaths = new Set(EFFECTIVE_ACCESS_TABLE.flatMap((r) => r.menuEntries.map((m) => m.path)));

    const unmappedMenu = [...menuPaths].filter((p) => !tableMenuPaths.has(p));
    const staleTableMenu = [...tableMenuPaths].filter((p) => !menuPaths.has(p));

    expect(unmappedMenu, `Menu paths missing from effectiveAccessTable: ${unmappedMenu.join(", ")}`).toEqual([]);
    expect(staleTableMenu, `Menu paths in effectiveAccessTable not produced by getGroupedMenu: ${staleTableMenu.join(", ")}`).toEqual([]);

    // Also verify every leaf menu path (without query) resolves to a declared route in the table.
    const routeSet = new Set(EFFECTIVE_ACCESS_TABLE.map((r) => r.path));
    for (const mp of menuPaths) {
      const base = stripQuery(mp);
      const matches = routeSet.has(base) || base.startsWith("/sections/");
      expect(matches, `Menu path ${mp} does not correspond to any route in effectiveAccessTable`).toBe(true);
    }
  });
});

interface MenuCase {
  entry: MenuEntryExpectation;
  routePath: string;
  siblingLabsForSamePath: ReadonlyArray<"MICRO" | "FP">;
}

const ALL_MENU_CASES: MenuCase[] = EFFECTIVE_ACCESS_TABLE.flatMap((row) =>
  row.menuEntries.map((entry) => ({
    entry,
    routePath: row.path,
    siblingLabsForSamePath: row.menuEntries
      .filter((m) => m.path === entry.path && m.labRequired !== undefined)
      .map((m) => m.labRequired as "MICRO" | "FP")
  }))
);

function buildMenuItems(
  role: Role | null,
  permissions: string[],
  labCodes: string[],
  physchemAreas?: ("fp" | "rmpm")[]
): FlattenedMenuItem[] {
  return flattenMenuGroups(
    getGroupedMenu({ role, permissions, labCodes, physchemAreas })
  );
}

describe("menu visibility per predicate", () => {
  it.each(ALL_MENU_CASES)(
    "$entry.label ($entry.path) is visible with exact grants and hidden when missing required grant/lab",
    ({ entry, siblingLabsForSamePath }) => {
      const requiredLabs = entry.labRequired
        ? [entry.labRequired]
        : entry.labAnyOf && entry.labAnyOf.length > 0
          ? [entry.labAnyOf[0]]
          : [];
      const requiredAreas = entry.physchemArea ? [entry.physchemArea] : entry.labRequired === "FP" ? [] : undefined;

      // Positive case(s): use non-privileged role "Analyst" unless role predicate requires otherwise
      if (entry.roleAnyOf && entry.roleAnyOf.length > 0) {
        for (const allowedRole of entry.roleAnyOf) {
          const items = buildMenuItems(allowedRole, [], requiredLabs, requiredAreas);
          const found = findMenuItemByExactPath(items, entry.path);
          expect(found).toBeDefined();
          expect(found?.groupName).toBe(entry.group);
        }
      }

      if (entry.permissionAllOf && entry.permissionAllOf.length > 0) {
        const items = buildMenuItems("Analyst", [...entry.permissionAllOf], requiredLabs, requiredAreas);
        const found = findMenuItemByExactPath(items, entry.path);
        expect(found, `Expected ${entry.path} visible with all permissions ${entry.permissionAllOf.join(" & ")}`).toBeDefined();
        expect(found?.groupName).toBe(entry.group);
        for (const omitted of entry.permissionAllOf) {
          const partial = entry.permissionAllOf.filter((p) => p !== omitted);
          expect(
            findMenuItemByExactPath(buildMenuItems("Analyst", partial, requiredLabs, requiredAreas), entry.path),
            `Expected ${entry.path} hidden when missing ${omitted}`
          ).toBeUndefined();
        }
      } else if (entry.permissionAnyOf && entry.permissionAnyOf.length > 0) {
        for (const perm of entry.permissionAnyOf) {
          const items = buildMenuItems("Analyst", [perm], requiredLabs, requiredAreas);
          const found = findMenuItemByExactPath(items, entry.path);
          expect(found, `Expected ${entry.path} visible with permission ${perm}`).toBeDefined();
          expect(found?.groupName).toBe(entry.group);
        }
      } else if (entry.childPermissionAnyOf && entry.childPermissionAnyOf.length > 0) {
        for (const childPerm of entry.childPermissionAnyOf) {
          const items = buildMenuItems("Analyst", [childPerm], requiredLabs, requiredAreas);
          const found = findMenuItemByExactPath(items, entry.path);
          expect(found).toBeDefined();
          expect(found?.groupName).toBe(entry.group);
        }
      } else {
        const items = buildMenuItems("Analyst", [], requiredLabs, requiredAreas);
        const found = findMenuItemByExactPath(items, entry.path);
        expect(found).toBeDefined();
        expect(found?.groupName).toBe(entry.group);
      }

      // Negative cases:
      // 1) Missing permission (when item has permissionAnyOf, permissionAllOf, or childPermissionAnyOf)
      if ((entry.permissionAnyOf && entry.permissionAnyOf.length > 0) || (entry.permissionAllOf && entry.permissionAllOf.length > 0)) {
        const items = buildMenuItems("Analyst", [], requiredLabs, requiredAreas);
        expect(
          findMenuItemByExactPath(items, entry.path),
          `Expected ${entry.path} hidden when permissions=[]`
        ).toBeUndefined();
      }
      if (entry.childPermissionAnyOf && entry.childPermissionAnyOf.length > 0) {
        const items = buildMenuItems("Analyst", [], requiredLabs, requiredAreas);
        expect(
          findMenuItemByExactPath(items, entry.path),
          `Expected collapsible section ${entry.path} hidden with no child permissions`
        ).toBeUndefined();
      }

      // 2) Missing lab membership (when labRequired or labAnyOf is set), even when holding all permissions
      const grantedPerms = entry.permissionAllOf
        ? [...entry.permissionAllOf]
        : entry.permissionAnyOf
          ? [...entry.permissionAnyOf]
          : entry.childPermissionAnyOf
            ? [...entry.childPermissionAnyOf]
            : [];
      if (entry.labAnyOf && entry.labAnyOf.length > 0) {
        for (const lab of entry.labAnyOf) {
          expect(findMenuItemByExactPath(buildMenuItems("Analyst", grantedPerms, [lab]), entry.path)).toBeDefined();
        }
        expect(findMenuItemByExactPath(buildMenuItems("Analyst", grantedPerms, []), entry.path)).toBeUndefined();
      } else if (entry.labRequired) {
        const noLabItems = buildMenuItems("Analyst", grantedPerms, []);
        expect(findMenuItemByExactPath(noLabItems, entry.path)).toBeUndefined();
        if (siblingLabsForSamePath.length === 1) {
          const otherLab = entry.labRequired === "MICRO" ? ["FP"] : ["MICRO"];
          const otherLabItems = buildMenuItems("Analyst", grantedPerms, otherLab);
          expect(findMenuItemByExactPath(otherLabItems, entry.path)).toBeUndefined();
        }
      }

      // 3) Missing physchemArea (when physchemArea is set)
      if (entry.physchemArea) {
        const otherArea = entry.physchemArea === "fp" ? ["rmpm" as const] : ["fp" as const];
        expect(findMenuItemByExactPath(buildMenuItems("Analyst", [], ["FP"], []), entry.path)).toBeUndefined();
        expect(findMenuItemByExactPath(buildMenuItems("Analyst", [], ["FP"], otherArea), entry.path)).toBeUndefined();
      }
    }
  );

  it("W5-1.5: Stability dashboard menu item requires BOTH Stability.View AND Stability.Approve", () => {
    expect(findMenuItemByExactPath(buildMenuItems("Analyst", [PERMISSIONS.STABILITY_APPROVE], []), "/stability/dashboard")).toBeUndefined();
    expect(findMenuItemByExactPath(buildMenuItems("Analyst", [PERMISSIONS.STABILITY_VIEW], []), "/stability/dashboard")).toBeUndefined();
    expect(findMenuItemByExactPath(buildMenuItems("Analyst", [PERMISSIONS.STABILITY_VIEW, PERMISSIONS.STABILITY_APPROVE], []), "/stability/dashboard")).toBeDefined();
  });

  it("Document Control Audit Trail menu checks Reviewer OR SectionHead OR Audit.View (matches DocumentAuditRoute)", () => {
    expect(findMenuItemByExactPath(buildMenuItems("Reviewer", [], []), "/document-control/audit")).toBeDefined();
    expect(findMenuItemByExactPath(buildMenuItems("SectionHead", [], []), "/document-control/audit")).toBeDefined();
    expect(findMenuItemByExactPath(buildMenuItems("Analyst", [PERMISSIONS.AUDIT_VIEW], []), "/document-control/audit")).toBeDefined();
    expect(findMenuItemByExactPath(buildMenuItems("Analyst", [], []), "/document-control/audit")).toBeUndefined();
    expect(findMenuItemByExactPath(buildMenuItems("SystemAdministrator", [], []), "/document-control/audit")).toBeUndefined();
    expect(findMenuItemByExactPath(buildMenuItems("QcManager", [], []), "/document-control/audit")).toBeUndefined();
    expect(findMenuItemByExactPath(buildMenuItems("RdManager", [], []), "/document-control/audit")).toBeUndefined();
  });

  it("NEW FINDING: Lab-scoped config, instrument, and stock menu items hide when lab membership is absent even with permission", () => {
    const labScopedRoutes = EFFECTIVE_ACCESS_TABLE.filter((r) => r.finding === "NEW FINDING");
    expect(labScopedRoutes.length).toBeGreaterThan(0);
    for (const row of labScopedRoutes) {
      const perms = row.permissionClauses.flat();
      const items = buildMenuItems("Analyst", perms, []);
      for (const m of row.menuEntries) {
        expect(
          findMenuItemByExactPath(items, m.path),
          `Expected lab-scoped menu ${m.path} hidden with no lab membership`
        ).toBeUndefined();
      }
    }
  });
});
