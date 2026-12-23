import { lazy, Suspense, useMemo, useRef, useState } from "react";
import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from "axios";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Router, Routes, useLocation, type Navigator, type To } from "react-router-dom";
import { AppErrorBoundary } from "../components/AppErrorBoundary";
import { AuthProvider, useAuth } from "../contexts/AuthContext";
import { LiveProvider } from "../contexts/LiveContext";
import { SystemStatusProvider } from "../contexts/SystemStatusContext";
import { clearCachedLabs } from "../hooks/myLabsCache";
import { resetSharedMyLabsRequests } from "../hooks/useMyLabs";
import { resetUiStateCache } from "../hooks/useUiState";
import { LanguageProvider } from "../i18n/LanguageProvider";
import type { Role } from "../modules/authentication/types/authTypes";
import { TOUR_STEPS, tourStateKey, type RoleType } from "../modules/help/tour/tourSteps";
import { WHATS_NEW_STATE_KEY } from "../modules/help/whatsNew/releaseNotes";
import { labWorkspaceLazyLoaders } from "../modules/receivingTesting/LabWorkspaceRoute";
import labWorkspaceRouteSource from "../modules/receivingTesting/LabWorkspaceRoute.tsx?raw";
import { apiClient } from "../services/apiClient";
import type { LaboratorySection } from "../services/laboratorySectionService";
import { BenchModeProvider } from "../theme/BenchModeContext";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { ThemeModeProvider } from "../theme/ThemeModeContext";
import { AppRoutes } from "./AppRoutes";
import { DocumentAuditRoute } from "./DocumentAuditRoute";
import { PermissionRoute } from "./PermissionRoute";
import { PERMISSIONS } from "./routes";

// Third-party WebSocket package cannot open connections in jsdom.
vi.mock("@microsoft/signalr", () => {
  class FakeHubConnection {
    start = vi.fn().mockResolvedValue(undefined);
    stop = vi.fn().mockResolvedValue(undefined);
    on = vi.fn();
    off = vi.fn();
    invoke = vi.fn().mockResolvedValue(undefined);
    onreconnecting = vi.fn();
    onreconnected = vi.fn();
    onclose = vi.fn();
  }
  class FakeHubConnectionBuilder {
    withUrl() { return this; }
    withAutomaticReconnect() { return this; }
    configureLogging() { return this; }
    build() { return new FakeHubConnection(); }
  }
  return {
    HubConnectionBuilder: FakeHubConnectionBuilder,
    LogLevel: { Warning: 3 }
  };
});

const defaultAdapter = apiClient.defaults.adapter;

const MICRO_SECTION: LaboratorySection = {
  sectionId: 1,
  sectionCode: "MICRO",
  sectionName: "Microbiology",
  departmentId: 1,
  departmentCode: "QC",
  departmentName: "Quality Control"
};

const fpSection = (physchemAreas: ("fp" | "rmpm")[]): LaboratorySection => ({
  sectionId: 2,
  sectionCode: "FP",
  sectionName: "Physicochemical",
  departmentId: 1,
  departmentCode: "QC",
  departmentName: "Quality Control",
  physchemAreas
});

const ALL_SECTIONS: LaboratorySection[] = [MICRO_SECTION, fpSection(["fp", "rmpm"])];

const DISMISSED_PROMPTS_UI_STATE: Record<string, string> = {
  ...Object.fromEntries((Object.keys(TOUR_STEPS) as RoleType[]).map((r) => [tourStateKey(r), "completed"])),
  [WHATS_NEW_STATE_KEY]: __APP_VERSION__
};

interface RecordedRequest {
  method: string;
  url: string;
}

interface AdapterOptions {
  mySections?: LaboratorySection[];
  sections?: LaboratorySection[];
  sectionsStatus?: number;
  meResponse?: {
    mustChangePassword: boolean;
    signingPasswordSet: boolean;
    signInMethod: "Local" | "Directory";
  };
  customHandler?: (config: InternalAxiosRequestConfig) => { status: number; data: object } | undefined;
}

function installAdapter(options: AdapterOptions = {}): RecordedRequest[] {
  const requests: RecordedRequest[] = [];
  const mySections = options.mySections ?? ALL_SECTIONS;
  const sections = options.sections ?? ALL_SECTIONS;

  apiClient.defaults.adapter = async (config) => {
    const method = (config.method ?? "get").toLowerCase();
    const rawUrl = config.url ?? "";
    const queryString = config.params
      ? `?${new URLSearchParams(
          Object.entries(config.params as Record<string, unknown>)
            .filter(([, v]) => v !== undefined && v !== null)
            .map(([k, v]) => [k, String(v)])
        ).toString()}`
      : "";
    const fullUrl = rawUrl.includes("?") || queryString === "?" ? rawUrl : `${rawUrl}${queryString}`;
    requests.push({ method, url: fullUrl });

    const reply = (status: number, data: object) => {
      const response = {
        config,
        status,
        data,
        statusText: String(status),
        headers: new AxiosHeaders()
      };
      if (status >= 400) {
        throw new AxiosError("Request failed", undefined, config, undefined, response);
      }
      return response;
    };

    const custom = options.customHandler?.(config);
    if (custom) {
      return reply(custom.status, custom.data);
    }

    if (rawUrl.startsWith("/status") || rawUrl === "/system-status") {
      return reply(200, { data: { maintenance: false, message: "", banner: "", severity: "info" } });
    }
    if (rawUrl.startsWith("/auth/mfa/status") || rawUrl.startsWith("/mfa/status")) {
      return reply(200, {
        data: {
          enrolled: true,
          type: "AuthenticatorApp",
          confirmedAt: "2026-11-10T10:00:00Z",
          recoveryCodesRemaining: 10,
          required: false,
          enrolmentDueAt: null,
          trustedDevices: []
        }
      });
    }
    if (rawUrl.startsWith("/auth/me")) {
      const me = options.meResponse ?? {
        mustChangePassword: false,
        signingPasswordSet: true,
        signInMethod: "Local" as const
      };
      return reply(200, {
        data: {
          userId: 42,
          username: "test.user",
          fullName: "Test User",
          role: "Analyst",
          roleName: "Analyst",
          mustChangePassword: me.mustChangePassword,
          signingPasswordSet: me.signingPasswordSet,
          signInMethod: me.signInMethod,
          lastLoginAt: null,
          passwordChangedAt: null
        }
      });
    }
    if (rawUrl.startsWith("/org/my-sections")) {
      return reply(200, { data: mySections });
    }
    if (rawUrl.startsWith("/org/sections")) {
      if ((options.sectionsStatus ?? 200) >= 400) {
        return reply(options.sectionsStatus ?? 500, { message: "Sections unavailable" });
      }
      return reply(200, { data: sections });
    }
    if (rawUrl.includes("/me/ui-state")) {
      return reply(200, { data: DISMISSED_PROMPTS_UI_STATE });
    }
    if (rawUrl.includes("/notifications/unread-count")) {
      return reply(200, { data: { unreadCount: 0 } });
    }
    if (rawUrl.includes("/notifications")) {
      return reply(200, { data: [] });
    }
    if (rawUrl.startsWith("/my-work")) {
      return reply(200, { data: { items: [], counts: {} } });
    }
    if (rawUrl.startsWith("/document-control/library")) {
      return reply(200, { data: { items: [], totalCount: 0, page: 1, pageSize: 100, totalPages: 0 } });
    }
    if (rawUrl.startsWith("/document-control/audit")) {
      return reply(200, { data: { items: [], totalCount: 0, page: 1, pageSize: 20, totalPages: 0 } });
    }
    if (rawUrl.startsWith("/working-standards/lots")) {
      return reply(200, { data: [] });
    }
    if (rawUrl.startsWith("/working-standards/qualifications")) {
      return reply(200, { data: [] });
    }
    if (rawUrl.startsWith("/hplc-workspace/instruments")) {
      return reply(200, { data: [] });
    }
    if (rawUrl.startsWith("/icp-workspace/instruments")) {
      return reply(200, { data: [] });
    }
    if (rawUrl.startsWith("/hplc-workspace/runs/")) {
      return reply(403, { message: "You do not have access to this run." });
    }
    if (rawUrl.startsWith("/testorders/page")) {
      return reply(200, { data: { items: [], totalCount: 0, page: 1, pageSize: 25 } });
    }
    if (rawUrl.startsWith("/testorders/counts")) {
      return reply(200, {
        data: { all: 0, needsPreparation: 0, readyToRead: 0, awaitingReview: 0, overdue: 0, mine: 0, unassigned: 0 }
      });
    }
    if (/^\/testorders\/\d+/.test(rawUrl) && (config.params as { area?: string } | undefined)?.area === "fp") {
      return reply(404, { message: "Sample not found in area" });
    }
    if (/^\/testorders\/\d+/.test(rawUrl)) {
      return reply(200, { data: { sampleId: 12, referenceNumber: "SMP-12", testOrders: [] } });
    }
    if (rawUrl.startsWith("/section-counters")) {
      return reply(200, { data: {} });
    }
    if (rawUrl.startsWith("/samples")) {
      return reply(200, { data: { items: [], totalCount: 0, page: 1, pageSize: 25 } });
    }
    return reply(200, { data: [] });
  };

  return requests;
}

function seedSession(
  role: Role,
  permissions: readonly string[],
  options?: {
    mustChangePassword?: boolean;
    signingPasswordRequired?: boolean;
    signInMethod?: "Local" | "Directory";
  }
) {
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  const token = `${b64({ alg: "none" })}.${b64({
    "http://schemas.microsoft.com/ws/2008/06/identity/claims/role": role,
    permission: permissions
  })}.sig`;
  localStorage.setItem("microlims_token", token);
  localStorage.setItem("microlims_username", "test.user");
  localStorage.setItem("microlims_full_name", "Test User");
  localStorage.setItem("microlims_user_id", "42");
  localStorage.setItem("microlims_role", role);
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
  if (options?.mustChangePassword !== undefined) {
    localStorage.setItem("microlims_must_change_password", String(options.mustChangePassword));
  }
  if (options?.signingPasswordRequired !== undefined) {
    localStorage.setItem("microlims_signing_password_required", String(options.signingPasswordRequired));
  }
  if (options?.signInMethod) {
    localStorage.setItem("microlims_sign_in_method", options.signInMethod);
  }
}

function resetState() {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  resetUiStateCache();
  resetSharedMyLabsRequests();
  clearCachedLabs();
  apiClient.defaults.adapter = defaultAdapter;
  document.title = "";
}

function LocationProbe() {
  const location = useLocation();
  return (
    <output data-testid="full-location">
      {`${location.pathname}${location.search}${location.hash}`}
    </output>
  );
}

function currentFullLocation(): string {
  return screen.getByTestId("full-location").textContent ?? "";
}

function AppShell({ initialEntry, extraControls }: { initialEntry: string; extraControls?: React.ReactNode }) {
  return (
    <AppErrorBoundary>
      <BenchModeProvider>
        <ThemeModeProvider>
          <PinnedLightTheme>
            <SystemStatusProvider>
              <AuthProvider>
                <LanguageProvider>
                  <LiveProvider>
                    <MemoryRouter initialEntries={[initialEntry]}>
                      <AppRoutes />
                      {extraControls}
                      <LocationProbe />
                    </MemoryRouter>
                  </LiveProvider>
                </LanguageProvider>
              </AuthProvider>
            </SystemStatusProvider>
          </PinnedLightTheme>
        </ThemeModeProvider>
      </BenchModeProvider>
    </AppErrorBoundary>
  );
}

function RefreshTrigger() {
  const { refresh } = useAuth();
  return (
    <button type="button" onClick={() => void refresh()}>
      Refresh session
    </button>
  );
}

function BoundedRouterHarness({
  initialEntry,
  maxSteps,
  onSteps
}: {
  initialEntry: string;
  maxSteps: number;
  onSteps: (steps: string[]) => void;
}) {
  const [pathname, setPathname] = useState(initialEntry);
  const stepsRef = useRef<string[]>([initialEntry]);

  const navigator = useMemo<Navigator>(() => {
    const stepTo = (to: To) => {
      const nextPath = typeof to === "string" ? to : `${to.pathname ?? "/"}${to.search ?? ""}${to.hash ?? ""}`;
      if (stepsRef.current.length >= maxSteps) return;
      stepsRef.current = [...stepsRef.current, nextPath];
      onSteps(stepsRef.current);
      setPathname(nextPath);
    };
    return {
      createHref: (to) => (typeof to === "string" ? to : to.pathname ?? "/"),
      go: () => {},
      push: (to) => stepTo(to),
      replace: (to) => stepTo(to)
    };
  }, [maxSteps, onSteps]);

  return (
    <AppErrorBoundary>
      <BenchModeProvider>
        <ThemeModeProvider>
          <PinnedLightTheme>
            <SystemStatusProvider>
              <AuthProvider>
                <LanguageProvider>
                  <LiveProvider>
                    <Router location={pathname} navigator={navigator}>
                      <AppRoutes />
                      <RefreshTrigger />
                      <LocationProbe />
                    </Router>
                  </LiveProvider>
                </LanguageProvider>
              </AuthProvider>
            </SystemStatusProvider>
          </PinnedLightTheme>
        </ThemeModeProvider>
      </BenchModeProvider>
    </AppErrorBoundary>
  );
}

async function assertGenericAccessPageNoLeaks(forbiddenPatterns: RegExp[]) {
  const mainEl = document.getElementById("main-content");
  expect(mainEl).not.toBeNull();
  const headings = within(mainEl!).getAllByRole("heading", { level: 1 });
  expect(headings).toHaveLength(1);
  expect(headings[0].textContent).toBe("Access not available");
  expect(mainEl!.querySelectorAll("h2, h3, h4, h5, h6")).toHaveLength(0);
  expect(within(mainEl!).getByText("You do not have access to this page")).toBeTruthy();
  expect(
    within(mainEl!).getByText("Your role or permissions do not include this page. Ask a System Administrator or Section Head if you need access.")
  ).toBeTruthy();
  const myWorkLink = within(mainEl!).getByRole("link", { name: "Go to My work" });
  expect(myWorkLink.getAttribute("href")).toBe("/my-work");
  expect(within(mainEl!).queryAllByRole("button", { name: /favourit/i })).toEqual([]);

  await waitFor(() => {
    expect(document.title).toBe("Access not available · MicroLIMS");
  });

  const breadcrumbNav = document.querySelector('nav[aria-label="Breadcrumb"]');
  expect(breadcrumbNav).not.toBeNull();
  expect(breadcrumbNav?.textContent?.trim()).toBe("Access not available");

  const collectAccessibleNames = (root: Element | null): string[] => {
    if (!root) return [];
    const values: string[] = [];
    for (const el of [root, ...Array.from(root.querySelectorAll("*"))]) {
      const aria = el.getAttribute("aria-label");
      const title = el.getAttribute("title");
      if (aria) values.push(aria);
      if (title) values.push(title);
    }
    return values;
  };

  const surfaces = [
    mainEl?.textContent ?? "",
    breadcrumbNav?.textContent ?? "",
    document.title,
    ...collectAccessibleNames(mainEl),
    ...collectAccessibleNames(breadcrumbNav)
  ];
  const allForbidden = [
    /Receiving & Testing Workspace/i,
    /Laboratories/i,
    /Stability dashboard/i,
    ...forbiddenPatterns
  ];
  for (const pattern of allForbidden) {
    for (const surface of surfaces) {
      expect(surface).not.toMatch(pattern);
    }
  }
}

beforeEach(() => {
  resetState();
});

afterEach(() => {
  resetState();
  vi.restoreAllMocks();
});

describe("lazy loader isolation (1.3-A6)", () => {
  it("LabWorkspaceRoute.tsx has no runtime static import of ReceivingTestingWorkspacePage", () => {
    const sf = ts.createSourceFile(
      "LabWorkspaceRoute.tsx",
      labWorkspaceRouteSource,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX
    );
    const runtimeStaticImports: string[] = [];
    for (const stmt of sf.statements) {
      if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
        if (stmt.moduleSpecifier.text.includes("ReceivingTestingWorkspacePage") && !stmt.importClause?.isTypeOnly) {
          runtimeStaticImports.push(stmt.getText(sf));
        }
      }
    }
    expect(runtimeStaticImports).toEqual([]);
  });

  it("denied lab route and no-lab /receiving-testing never invoke the workspace page lazy loader", async () => {
    const loaderSpy = vi.spyOn(labWorkspaceLazyLoaders, "page");
    installAdapter({ mySections: [fpSection(["fp"])] });
    seedSession("Analyst", []);

    render(<AppShell initialEntry="/microbiology/workspace?sampleId=77#row" />);
    expect(await screen.findByRole("heading", { level: 1, name: "Access not available" })).toBeTruthy();
    expect(currentFullLocation()).toBe("/microbiology/workspace?sampleId=77#row");
    expect(loaderSpy).not.toHaveBeenCalled();

    resetState();
    const loaderSpy2 = vi.spyOn(labWorkspaceLazyLoaders, "page");
    installAdapter({ mySections: [] });
    seedSession("Analyst", []);

    render(<AppShell initialEntry="/receiving-testing?sampleId=99#top" />);
    expect(await screen.findByRole("heading", { level: 1, name: "Access not available" })).toBeTruthy();
    expect(currentFullLocation()).toBe("/receiving-testing?sampleId=99#top");
    expect(loaderSpy2).not.toHaveBeenCalled();

    resetState();
    const loaderSpy3 = vi.spyOn(labWorkspaceLazyLoaders, "page");
    installAdapter({ mySections: [fpSection(["fp"])] });
    seedSession("Analyst", []);

    render(<AppShell initialEntry="/physicochemical/rm-pm-workspace?sampleId=88#row" />);
    expect(await screen.findByRole("heading", { level: 1, name: "Access not available" })).toBeTruthy();
    expect(currentFullLocation()).toBe("/physicochemical/rm-pm-workspace?sampleId=88#row");
    expect(loaderSpy3).not.toHaveBeenCalled();

    // Positive control (must run after denied cases because React.lazy caches the resolved module).
    resetState();
    const allowedLoaderSpy = vi.spyOn(labWorkspaceLazyLoaders, "page");
    installAdapter({ mySections: [MICRO_SECTION] });
    seedSession("Analyst", []);

    render(<AppShell initialEntry="/microbiology/workspace" />);
    expect(await screen.findByRole("heading", { level: 1, name: "Microbiology Workspace" }, { timeout: 10000 })).toBeTruthy();
    expect(allowedLoaderSpy).toHaveBeenCalledTimes(1);
  });

  it("PermissionRoute never invokes child lazy loader when denied and invokes it when allowed (any-of)", async () => {
    const deniedLoader = vi.fn(async () => ({ default: () => <h1>Secret page</h1> }));
    const DeniedLazy = lazy(deniedLoader);

    seedSession("Analyst", []);
    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/secret"]}>
            <Routes>
              <Route element={<PermissionRoute code={[PERMISSIONS.SAMPLES_RECEIVE, PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB]} />}>
                <Route path="/secret" element={<Suspense fallback={null}><DeniedLazy /></Suspense>} />
              </Route>
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Access not available" })).toBeTruthy();
    expect(deniedLoader).not.toHaveBeenCalled();

    resetState();
    const allowedLoader = vi.fn(async () => ({ default: () => <h1>Secret page</h1> }));
    const AllowedLazy = lazy(allowedLoader);
    seedSession("Analyst", [PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB]);
    render(
      <PinnedLightTheme>
        <AuthProvider>
          <MemoryRouter initialEntries={["/secret"]}>
            <Routes>
              <Route element={<PermissionRoute code={[PERMISSIONS.SAMPLES_RECEIVE, PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB]} />}>
                <Route path="/secret" element={<Suspense fallback={null}><AllowedLazy /></Suspense>} />
              </Route>
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </PinnedLightTheme>
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Secret page" })).toBeTruthy();
    expect(allowedLoader).toHaveBeenCalledTimes(1);
  });

  it("DocumentAuditRoute denies Analyst, SystemAdministrator without Audit.View, and unresolved role without invoking lazy loader", async () => {
    const cases: { role: Role | null; perms: string[]; label: string }[] = [
      { role: "Analyst", perms: [], label: "Analyst without Audit.View" },
      { role: "SystemAdministrator", perms: [], label: "SystemAdministrator without Audit.View" },
      { role: null, perms: [PERMISSIONS.AUDIT_VIEW], label: "unresolved role even with Audit.View" }
    ];

    for (const c of cases) {
      resetState();
      if (c.role !== null) {
        seedSession(c.role, c.perms);
      } else {
        localStorage.setItem("microlims_permissions", JSON.stringify(c.perms));
      }
      const loader = vi.fn(async () => ({ default: () => <h1>Audit page</h1> }));
      const LazyAudit = lazy(loader);
      render(
        <PinnedLightTheme>
          <AuthProvider>
            <MemoryRouter initialEntries={["/document-control/audit"]}>
              <Routes>
                <Route element={<DocumentAuditRoute />}>
                  <Route path="/document-control/audit" element={<Suspense fallback={null}><LazyAudit /></Suspense>} />
                </Route>
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </PinnedLightTheme>
      );
      expect(await screen.findByRole("heading", { level: 1, name: "Access not available" }), c.label).toBeTruthy();
      expect(loader, c.label).not.toHaveBeenCalled();
    }
  });

  it("DocumentAuditRoute invokes child lazy loader for Reviewer, SectionHead, and Analyst with Audit.View", async () => {
    const allowedCases: { role: Role; perms: string[]; label: string }[] = [
      { role: "Reviewer", perms: [], label: "Reviewer role" },
      { role: "SectionHead", perms: [], label: "SectionHead role" },
      { role: "Analyst", perms: [PERMISSIONS.AUDIT_VIEW], label: "Analyst with Audit.View" }
    ];

    for (const c of allowedCases) {
      resetState();
      seedSession(c.role, c.perms);
      const loader = vi.fn(async () => ({ default: () => <h1>Audit page</h1> }));
      const LazyAudit = lazy(loader);
      render(
        <PinnedLightTheme>
          <AuthProvider>
            <MemoryRouter initialEntries={["/document-control/audit"]}>
              <Routes>
                <Route element={<DocumentAuditRoute />}>
                  <Route path="/document-control/audit" element={<Suspense fallback={null}><LazyAudit /></Suspense>} />
                </Route>
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </PinnedLightTheme>
      );
      expect(await screen.findByRole("heading", { level: 1, name: "Audit page" }), c.label).toBeTruthy();
      expect(loader, c.label).toHaveBeenCalledTimes(1);
    }
  });
});

describe("Access not available page across guard types (1.3-A5, 1.3-A7)", () => {
  it.each([
    {
      name: "PermissionRoute single permission",
      url: "/admin/users?tab=active#top",
      role: "Analyst" as Role,
      perms: [] as string[],
      mySections: ALL_SECTIONS,
      blockedPrefixes: ["/users"],
      forbiddenPatterns: [/Users\.Manage/i, /\bactive\b/i, /\bUsers\b/]
    },
    {
      name: "PermissionRoute OR array",
      url: "/receiving?sampleId=42#form",
      role: "Analyst" as Role,
      perms: [] as string[],
      mySections: ALL_SECTIONS,
      blockedPrefixes: ["/samples", "/receiving"],
      forbiddenPatterns: [/Samples\.Receive/i, /42/]
    },
    {
      name: "PermissionRoute nested AND",
      url: "/stability/dashboard?window=90#chart",
      role: "Analyst" as Role,
      perms: [PERMISSIONS.STABILITY_APPROVE],
      mySections: ALL_SECTIONS,
      blockedPrefixes: ["/stability"],
      forbiddenPatterns: [/Stability\.View/i, /Stability\.Approve/i, /\b90\b/]
    },
    {
      name: "DocumentAuditRoute Analyst denied",
      url: "/document-control/audit?search=SOP-77#filters",
      role: "Analyst" as Role,
      perms: [] as string[],
      mySections: ALL_SECTIONS,
      blockedPrefixes: ["/document-control/audit"],
      forbiddenPatterns: [/Audit\.View/i, /Reviewer/, /SOP-77/]
    },
    {
      name: "DocumentAuditRoute SystemAdministrator without Audit.View denied",
      url: "/document-control/audit?search=DOC-99#filters",
      role: "SystemAdministrator" as Role,
      perms: [] as string[],
      mySections: ALL_SECTIONS,
      blockedPrefixes: ["/document-control/audit"],
      forbiddenPatterns: [/Audit\.View/i, /Reviewer/, /DOC-99/]
    },
    {
      name: "LabWorkspaceRoute wrong lab",
      url: "/microbiology/workspace?sampleId=77#row",
      role: "Analyst" as Role,
      perms: [] as string[],
      mySections: [fpSection(["fp"])],
      blockedPrefixes: ["/samples", "/testorders", "/testing-workspace"],
      forbiddenPatterns: [/Microbiology/i, /Not a member/i, /77/]
    },
    {
      name: "LabWorkspaceRoute wrong FP area",
      url: "/physicochemical/rm-pm-workspace?sampleId=88#row",
      role: "Analyst" as Role,
      perms: [] as string[],
      mySections: [fpSection(["fp"])],
      blockedPrefixes: ["/samples", "/testorders", "/testing-workspace"],
      forbiddenPatterns: [/RM & PM/i, /Not a member/i, /88/]
    },
    {
      name: "FirstLabWorkspaceRedirect no lab",
      url: "/receiving-testing?sampleId=99#row",
      role: "Analyst" as Role,
      perms: [] as string[],
      mySections: [],
      blockedPrefixes: ["/samples", "/testorders", "/testing-workspace"],
      forbiddenPatterns: [/Not a member/i, /laboratory workspace/i, /99/]
    }
  ])("$name keeps URL, shows generic access page without leaks, and sends zero protected requests", async ({
    url,
    role,
    perms,
    mySections,
    blockedPrefixes,
    forbiddenPatterns
  }) => {
    const requests = installAdapter({ mySections });
    seedSession(role, perms);

    render(<AppShell initialEntry={url} />);

    expect(await screen.findByRole("heading", { level: 1, name: "Access not available" })).toBeTruthy();
    expect(currentFullLocation()).toBe(url);
    await assertGenericAccessPageNoLeaks(forbiddenPatterns);

    const leakedRequests = requests.filter((r) =>
      blockedPrefixes.some((prefix) => r.url.startsWith(prefix))
    );
    expect(leakedRequests).toEqual([]);
  });

  it("Go to My work link navigates to /my-work", async () => {
    const user = userEvent.setup();
    installAdapter();
    seedSession("Analyst", []);

    render(<AppShell initialEntry="/admin/users" />);
    const link = await screen.findByRole("link", { name: "Go to My work" });
    await user.click(link);
    expect(await screen.findByRole("heading", { level: 1, name: "My Work" })).toBeTruthy();
    expect(currentFullLocation()).toBe("/my-work");
  });
});

describe("G16 accurate server-aligned rules (1.3-A1..A4)", () => {
  it.each([
    { label: "Reviewer role", role: "Reviewer" as Role, perms: [] as string[] },
    { label: "SectionHead role", role: "SectionHead" as Role, perms: [] as string[] },
    { label: "Analyst with Audit.View", role: "Analyst" as Role, perms: [PERMISSIONS.AUDIT_VIEW] }
  ])("/document-control/audit allows $label and fetches audit logs", async ({ role, perms }) => {
    const requests = installAdapter();
    seedSession(role, perms);

    render(<AppShell initialEntry="/document-control/audit" />);
    expect(await screen.findByRole("heading", { level: 1, name: "Document Audit Trail" })).toBeTruthy();
    expect(currentFullLocation()).toBe("/document-control/audit");
    await waitFor(() => {
      expect(requests.some((r) => r.url.startsWith("/document-control/audit"))).toBe(true);
    });
  });

  it("DocumentControlDashboardPage hides 'All Events' button for Analyst without Audit.View", async () => {
    installAdapter();
    seedSession("Analyst", []);

    render(<AppShell initialEntry="/document-control" />);
    expect(await screen.findByRole("heading", { level: 1, name: "Document Control Dashboard" })).toBeTruthy();
    expect(await screen.findByText("Recent audit activity is shown to reviewers, section heads and users with audit access.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "All Events" })).toBeNull();
  });

  it("DocumentControlDashboardPage shows 'All Events' button for Reviewer and navigates to /document-control/audit", async () => {
    const user = userEvent.setup();
    installAdapter();
    seedSession("Reviewer", []);

    render(<AppShell initialEntry="/document-control" />);
    expect(await screen.findByRole("heading", { level: 1, name: "Document Control Dashboard" })).toBeTruthy();
    const button = await screen.findByRole("button", { name: "All Events" });
    await user.click(button);
    expect(await screen.findByRole("heading", { level: 1, name: "Document Audit Trail" })).toBeTruthy();
    expect(currentFullLocation()).toBe("/document-control/audit");
  });

  it.each([
    { path: "/working-standards", heading: "Working Standards", expectedUrls: ["/working-standards/lots", "/working-standards/qualifications"] },
    { path: "/hplc-workspace", heading: "HPLC Workspace", expectedUrls: ["/hplc-workspace/instruments"] },
    { path: "/gc-workspace", heading: "GC Workspace", expectedUrls: ["/hplc-workspace/instruments"] },
    { path: "/icp-workspace", heading: "ICP-OES Workspace", expectedUrls: ["/icp-workspace/instruments"] }
  ])("$path stays authenticated-only for non-FP user and renders empty scoped list", async ({ path, heading, expectedUrls }) => {
    const requests = installAdapter({ mySections: [] });
    seedSession("Analyst", []);

    render(<AppShell initialEntry={path} />);
    expect(await screen.findByRole("heading", { level: 1, name: heading })).toBeTruthy();
    expect(currentFullLocation()).toBe(path);
    await waitFor(() => {
      for (const expected of expectedUrls) {
        expect(requests.some((r) => r.url.startsWith(expected))).toBe(true);
      }
    });
  });

  it.each([
    {
      path: "/working-standards",
      heading: "Working Standards",
      expectedText: "Ibuprofen WS",
      urlMatch: "/working-standards/lots",
      payload: [
        {
          materialId: 10,
          code: "WS-FP-101",
          materialName: "Ibuprofen WS",
          batchNumber: "B-2026-1",
          masterEntryCode: "MAT-IBU",
          potencyPercent: 99.8,
          moisturePercent: 0.2,
          quantityRemaining: 5.5,
          expiryDate: "2028-01-01T00:00:00Z",
          status: "Valid",
          openQualificationId: null
        }
      ]
    },
    {
      path: "/hplc-workspace",
      heading: "HPLC Workspace",
      expectedText: "Agilent 1260",
      urlMatch: "/hplc-workspace/instruments",
      payload: [{ equipmentId: 11, code: "HPLC-01", name: "Agilent 1260", state: "Available", activeRun: null }]
    },
    {
      path: "/gc-workspace",
      heading: "GC Workspace",
      expectedText: "Shimadzu GC-2010",
      urlMatch: "/hplc-workspace/instruments",
      payload: [{ equipmentId: 12, code: "GC-01", name: "Shimadzu GC-2010", state: "Available", activeRun: null }]
    },
    {
      path: "/icp-workspace",
      heading: "ICP-OES Workspace",
      expectedText: "PerkinElmer Avio 200",
      urlMatch: "/icp-workspace/instruments",
      payload: [{ equipmentId: 13, code: "ICP-01", name: "PerkinElmer Avio 200", state: "Available", activeRun: null }]
    }
  ])("$path renders non-empty scoped records for an authorized reader", async ({ path, heading, expectedText, urlMatch, payload }) => {
    installAdapter({
      mySections: [fpSection(["fp"])],
      customHandler: (config) => {
        if ((config.url ?? "").startsWith(urlMatch)) {
          return { status: 200, data: { data: payload } };
        }
        return undefined;
      }
    });
    seedSession("Analyst", []);

    render(<AppShell initialEntry={path} />);
    expect(await screen.findByRole("heading", { level: 1, name: heading })).toBeTruthy();
    expect(await screen.findByText(expectedText)).toBeTruthy();
    expect(currentFullLocation()).toBe(path);
  });

  it("GMP RISK (pinned): deep-link HPLC run keeps server-side 403 path without blanket route block (UI masks 403 as 'Run not found or closed.')", async () => {
    const requests = installAdapter({ mySections: [] });
    seedSession("Analyst", []);

    render(<AppShell initialEntry="/hplc-workspace/9/run/99" />);
    expect(await screen.findByText("Run not found or closed.")).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 1, name: "Access not available" })).toBeNull();
    expect(requests.some((r) => r.url === "/hplc-workspace/runs/99")).toBe(true);
    expect(currentFullLocation()).toBe("/hplc-workspace/9/run/99");
  });
});

describe("LabWorkspaceRoute preserved behaviours (1.3-A5)", () => {
  it("section-load error still shows load-failed alert instead of Access not available", async () => {
    installAdapter({ mySections: [MICRO_SECTION], sectionsStatus: 500 });
    seedSession("Analyst", []);

    render(<AppShell initialEntry="/microbiology/workspace" />);
    expect(await screen.findByText("Unable to load laboratory details. Please refresh the page.")).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 1, name: "Access not available" })).toBeNull();
  });

  it("OtherAreaSampleGuard redirects to alternate FP area on 404 preserving query string", async () => {
    const requests = installAdapter({ mySections: [fpSection(["fp", "rmpm"])] });
    seedSession("Analyst", []);

    render(<AppShell initialEntry="/physicochemical/workspace?sampleId=12" />);
    await waitFor(() => {
      expect(currentFullLocation()).toBe("/physicochemical/rm-pm-workspace?sampleId=12");
    });
    expect(requests.some((r) => r.url.startsWith("/testorders/12"))).toBe(true);
  });
});

describe("W5-1.2 route focus lands on Access not available h1 (1.3-A7)", () => {
  it.each([
    { target: "/admin/users", label: "Open Users", mySections: ALL_SECTIONS },
    { target: "/document-control/audit", label: "Open Document Audit", mySections: ALL_SECTIONS },
    { target: "/microbiology/workspace", label: "Open Micro", mySections: [fpSection(["fp"])] }
  ])("client-side navigation to $target focuses the Access not available h1", async ({ target, label, mySections }) => {
    const user = userEvent.setup();
    installAdapter({ mySections });
    seedSession("Analyst", []);

    render(
      <AppShell
        initialEntry="/my-work"
        extraControls={<Link to={target}>{label}</Link>}
      />
    );
    expect(await screen.findByRole("heading", { level: 1, name: "My Work" })).toBeTruthy();

    await user.click(screen.getByRole("link", { name: label }));
    const heading = await screen.findByRole("heading", { level: 1, name: "Access not available" });
    await waitFor(() => {
      expect(document.activeElement).toBe(heading);
    });
    expect(currentFullLocation()).toBe(target);
  });
});

describe("G15 two-flag password redirect fix (1.3-A8)", () => {
  it.each([
    { start: "/dashboard", expectedSteps: ["/dashboard", "/change-password"] },
    { start: "/set-signing-password", expectedSteps: ["/set-signing-password", "/change-password"] },
    { start: "/change-password", expectedSteps: ["/change-password"] }
  ])("with both flags set, $start lands on /change-password with no loop", async ({ start, expectedSteps }) => {
    installAdapter();
    let captured: string[] = [start];
    seedSession("Analyst", [], {
      mustChangePassword: true,
      signingPasswordRequired: true,
      signInMethod: "Directory"
    });

    render(
      <BoundedRouterHarness
        initialEntry={start}
        maxSteps={6}
        onSteps={(steps) => {
          captured = steps;
        }}
      />
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Change Signing Password" })).toBeTruthy();
    expect(captured).toEqual(expectedSteps);
  });

  it("after refresh with mustChangePassword=false and signingPasswordSet=false, redirects to /set-signing-password", async () => {
    const user = userEvent.setup();
    installAdapter({
      meResponse: {
        mustChangePassword: false,
        signingPasswordSet: false,
        signInMethod: "Directory"
      }
    });
    seedSession("Analyst", [], {
      mustChangePassword: true,
      signingPasswordRequired: true,
      signInMethod: "Directory"
    });

    render(<BoundedRouterHarness initialEntry="/dashboard" maxSteps={6} onSteps={() => {}} />);
    expect(await screen.findByRole("heading", { level: 1, name: "Change Signing Password" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Refresh session" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Choose your signing password" })).toBeTruthy();
    expect(currentFullLocation()).toBe("/set-signing-password");
  });

  it("after refresh with mustChangePassword=false and signingPasswordSet=true, does not prompt /set-signing-password", async () => {
    const user = userEvent.setup();
    installAdapter({
      meResponse: {
        mustChangePassword: false,
        signingPasswordSet: true,
        signInMethod: "Directory"
      }
    });
    seedSession("Analyst", [], {
      mustChangePassword: true,
      signingPasswordRequired: true,
      signInMethod: "Directory"
    });

    render(<BoundedRouterHarness initialEntry="/change-password" maxSteps={6} onSteps={() => {}} />);
    expect(await screen.findByRole("heading", { level: 1, name: "Change Signing Password" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Refresh session" }));
    await waitFor(() => {
      expect(localStorage.getItem("microlims_must_change_password")).toBe("false");
      expect(localStorage.getItem("microlims_signing_password_required")).toBe("false");
    });
    expect(screen.queryByRole("heading", { level: 1, name: "Choose your signing password" })).toBeNull();
    expect(currentFullLocation()).toBe("/change-password");
  });
});
