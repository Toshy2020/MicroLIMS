import { useMemo, useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Router, useLocation, type Navigator, type To } from "react-router-dom";
import { AppErrorBoundary } from "../components/AppErrorBoundary";
import { AuthProvider } from "../contexts/AuthContext";
import { LiveProvider } from "../contexts/LiveContext";
import { SystemStatusProvider } from "../contexts/SystemStatusContext";
import { resetSharedMyLabsRequests } from "../hooks/useMyLabs";
import { clearCachedLabs } from "../hooks/myLabsCache";
import { resetUiStateCache } from "../hooks/useUiState";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { TOUR_STEPS, tourStateKey, type RoleType } from "../modules/help/tour/tourSteps";
import { WHATS_NEW_STATE_KEY } from "../modules/help/whatsNew/releaseNotes";
import { authenticationService } from "../modules/authentication/services/authenticationService";
import { mfaService } from "../modules/authentication/services/mfaService";
import { ssoService } from "../modules/authentication/services/ssoService";
import type { Role } from "../modules/authentication/types/authTypes";
import { apiClient } from "../services/apiClient";
import { laboratorySectionService, type LaboratorySection } from "../services/laboratorySectionService";
import { SystemStatusService } from "../services/systemStatusService";
import { BenchModeProvider } from "../theme/BenchModeContext";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { ThemeModeProvider } from "../theme/ThemeModeContext";
import { AppRoutes } from "./AppRoutes";
import { PERMISSIONS } from "./routes";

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

vi.mock("../services/apiClient", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn()
  },
  ifMatch: vi.fn((version: number) => ({ headers: { "If-Match": String(version) } }))
}));

vi.mock("../services/laboratorySectionService", () => {
  const getMySections = vi.fn();
  const getSections = vi.fn();
  const getUserMemberships = vi.fn().mockResolvedValue([]);
  const replaceUserMemberships = vi.fn().mockResolvedValue([]);
  return {
    getMySections,
    getSections,
    getUserMemberships,
    replaceUserMemberships,
    laboratorySectionService: {
      getMySections,
      getSections,
      getUserMemberships,
      replaceUserMemberships
    }
  };
});

vi.mock("../modules/authentication/services/authenticationService", () => ({
  authenticationService: {
    login: vi.fn(),
    me: vi.fn(),
    changePassword: vi.fn(),
    setSigningPassword: vi.fn(),
    requestPasswordReset: vi.fn()
  }
}));

vi.mock("../modules/authentication/services/mfaService", () => ({
  mfaService: {
    getStatus: vi.fn(),
    getOptions: vi.fn(),
    startEnrolmentWithToken: vi.fn(),
    confirmEnrolmentWithToken: vi.fn(),
    startEnrolment: vi.fn(),
    confirmEnrolment: vi.fn()
  }
}));

vi.mock("../modules/authentication/services/ssoService", () => ({
  ssoService: {
    getMode: vi.fn(),
    startUrl: vi.fn(() => "/api/auth/sso/start"),
    exchange: vi.fn()
  }
}));

vi.mock("../services/systemStatusService", () => ({
  NO_STATUS: { maintenance: false, message: "", banner: "", severity: "info" },
  SystemStatusService: {
    get: vi.fn()
  }
}));

const ALL_SECTIONS: LaboratorySection[] = [
  { sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology", departmentId: 1, departmentCode: "QC", departmentName: "Quality Control" },
  { sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical", departmentId: 1, departmentCode: "QC", departmentName: "Quality Control", physchemAreas: ["fp", "rmpm"] }
];

const MOCK_SAMPLE_SUMMARY = {
  sampleId: 1,
  referenceNumber: "SMP-TEST-001",
  category: "FinishedProduct",
  displayName: "Test Tablet 10mg",
  productionStage: null,
  causeOfTesting: "Routine",
  batchNumber: "BATCH-01",
  controlNumber: "CTRL-01",
  status: "Approved",
  statusDisplay: "Approved",
  overallStatus: "Approved",
  receivedByName: "Analyst One",
  receivedAt: "2026-12-01T10:00:00Z",
  sampledBy: "Sampler",
  sampleQuantity: "10 units",
  mfgDate: "2026-11-01",
  expDate: "2028-11-01",
  waterSamplingPointCode: null,
  waterSamplingPointLocation: null,
  storageCondition: null,
  storageTimeHours: null,
  reviewedByName: "Reviewer One",
  reviewedAt: "2026-12-02T10:00:00Z",
  approvedByName: "Section Head",
  approvedAt: "2026-12-03T10:00:00Z",
  approvalDecision: "Approve",
  certificateRemarks: null,
  preparation: null,
  testOrders: [],
  timeline: [],
  signatures: [],
  combinedCoaAvailable: true,
  certificate: {
    sample: {
      matrix: null,
      simple: { rows: [] },
      supportingRows: [],
      complies: true,
      conclusionText: "Complies",
      resultDate: "2026-12-02",
      methodDocuments: []
    },
    sections: []
  }
};

const MOCK_MEDIA_SUMMARY = {
  mediaId: 1,
  lotNumber: "MED-TEST-001",
  mediaClass: "Agar",
  materialName: "TSA",
  manufacturerName: "Oxoid",
  manufacturerLot: "OX-1",
  totalWeight: 40,
  totalVolume: "1000 mL",
  autoclaveName: "Auto-1",
  autoclaveProgram: "121C",
  loadType: "Liquid",
  temperature: 121,
  cycleTime: 15,
  cycleNumber: 1,
  ph: 7.3,
  expiryDate: "2027-01-01",
  preparedAt: "2026-12-01T10:00:00Z",
  preparedByName: "Analyst",
  status: "Available",
  approvalStatus: "Approved",
  isReleasedForUse: true,
  approvedByName: "Section Head",
  approvedAt: "2026-12-02T10:00:00Z",
  additives: [],
  evaluation: null,
  timeline: [],
  signatures: []
};

const MOCK_CRYOVIAL_SUMMARY = {
  cryovialId: 1,
  code: "CRYO-TEST-001",
  organismName: "E. coli",
  manufacturerName: "ATCC",
  materialName: "Freeze Medium",
  materialBatchNumber: "FM-1",
  expiryDate: "2027-12-01",
  numberOfVialsPrepared: 10,
  vialsRemaining: 8,
  storageCondition: "-80C",
  physicalCheckConfirmed: true,
  physicalCheckText: "Intact",
  preparedAt: "2026-12-01T10:00:00Z",
  preparedByName: "Analyst",
  approvalStatus: "Approved",
  approvedByName: "Section Head",
  approvedAt: "2026-12-02T10:00:00Z",
  isDestroyed: false,
  identityConfirmations: [],
  unthawedVialsDestruction: null,
  thawHistory: [],
  timeline: [],
  signatures: []
};

function resetTestState() {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  resetUiStateCache();
  resetSharedMyLabsRequests();
  clearCachedLabs();
}

function seedSession(
  role: Role,
  permissions: readonly string[],
  options?: { mustChangePassword?: boolean; signingPasswordRequired?: boolean; signInMethod?: "Local" | "Directory" }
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

interface RecordedNavigation {
  pathname: string;
  search: string;
  mfaToken?: string;
}

const DISMISSED_PROMPTS_UI_STATE: Record<string, string> = {
  ...Object.fromEntries((Object.keys(TOUR_STEPS) as RoleType[]).map((r) => [tourStateKey(r), "completed"])),
  [WHATS_NEW_STATE_KEY]: __APP_VERSION__
};

function LocationRecorder({ steps, limit = 12 }: { steps: RecordedNavigation[]; limit?: number }) {
  const location = useLocation();
  const state = location.state as { mfaToken?: string } | null;
  const last = steps[steps.length - 1];
  const sameAsLast = last && last.pathname === location.pathname && last.search === location.search && last.mfaToken === state?.mfaToken;
  if (!sameAsLast && steps.length < limit) {
    steps.push({ pathname: location.pathname, search: location.search, mfaToken: state?.mfaToken });
  }
  return <output data-testid="location-probe" aria-label="Location">{`${location.pathname}${location.search}`}</output>;
}

function currentLocation(): string {
  return screen.getByTestId("location-probe").textContent ?? "";
}

function renderApp(
  initialEntry: string | { pathname: string; state?: { mfaToken?: string } },
  steps: RecordedNavigation[] = []
) {
  return render(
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
                      <LocationRecorder steps={steps} />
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

function BoundedRouterHarness({ initialPath, maxSteps, onSteps }: { initialPath: string; maxSteps: number; onSteps: (steps: string[]) => void }) {
  const [pathname, setPathname] = useState(initialPath);
  const stepsRef = useRef<string[]>([initialPath]);

  const navigator = useMemo<Navigator>(() => {
    const stepTo = (to: To) => {
      const nextPath = typeof to === "string" ? to : to.pathname ?? "/";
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
    <Router location={pathname} navigator={navigator}>
      <AppRoutes />
    </Router>
  );
}

beforeEach(() => {
  resetTestState();

  vi.mocked(SystemStatusService.get).mockResolvedValue({ maintenance: false, message: "", banner: "", severity: "info" });
  vi.mocked(ssoService.getMode).mockResolvedValue("Off");
  vi.mocked(mfaService.getStatus).mockResolvedValue({
    enrolled: true,
    type: "AuthenticatorApp",
    confirmedAt: "2026-11-10T10:00:00Z",
    recoveryCodesRemaining: 10,
    required: false,
    enrolmentDueAt: null,
    trustedDevices: []
  });
  vi.mocked(mfaService.startEnrolmentWithToken).mockResolvedValue({
    manualKey: "JBSWY3DPEHPK3PXP",
    otpAuthUri: "otpauth://totp/MicroLIMS:test?secret=JBSWY3DPEHPK3PXP",
    qrSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'
  });
  vi.mocked(laboratorySectionService.getMySections).mockResolvedValue(ALL_SECTIONS);
  vi.mocked(laboratorySectionService.getSections).mockResolvedValue(ALL_SECTIONS);
  vi.mocked(apiClient.get).mockImplementation((url: string) => {
    if (url.includes("/me/ui-state")) return Promise.resolve({ data: { data: DISMISSED_PROMPTS_UI_STATE } });
    if (url.includes("/notifications/unread-count")) return Promise.resolve({ data: { data: { unreadCount: 0 } } });
    if (url.includes("/notifications")) return Promise.resolve({ data: { data: [] } });
    if (url.includes("/my-work")) return new Promise(() => {});
    if (/^\/samples\/\d+\/summary/.test(url)) return Promise.resolve({ data: { data: MOCK_SAMPLE_SUMMARY } });
    if (/^\/media\/\d+\/summary/.test(url)) return Promise.resolve({ data: { data: MOCK_MEDIA_SUMMARY } });
    if (/^\/cryovials\/\d+\/summary/.test(url)) return Promise.resolve({ data: { data: MOCK_CRYOVIAL_SUMMARY } });
    if (url === "/archived-records" || url.startsWith("/evidence-photos/sample/") || url === "/oos-investigations") {
      return Promise.resolve({ data: { data: [] } });
    }
    return Promise.reject({ response: { status: 404, data: { message: "Mocked boundary" } } });
  });
});

afterEach(() => {
  resetTestState();
  vi.clearAllMocks();
});

describe("MainLayout password and signing-password redirects", () => {
  it("mustChangePassword=true redirects protected layout URLs to /change-password", async () => {
    seedSession("Analyst", [], { mustChangePassword: true, signingPasswordRequired: false });
    renderApp("/reports");
    await waitFor(() => expect(currentLocation()).toBe("/change-password"), { timeout: 2000 });
    expect(await screen.findByRole("heading", { level: 1, name: "Change Password" })).toBeTruthy();
  });

  it("signingPasswordRequired=true redirects protected layout URLs to /set-signing-password", async () => {
    seedSession("Analyst", [], { mustChangePassword: false, signingPasswordRequired: true, signInMethod: "Directory" });
    renderApp("/reports");
    await waitFor(() => expect(currentLocation()).toBe("/set-signing-password"), { timeout: 2000 });
    expect(await screen.findByRole("heading", { level: 1, name: "Choose your signing password" })).toBeTruthy();
  });

  it("NEW FINDING: with BOTH mustChangePassword and signingPasswordRequired set, MainLayout checks mustChangePassword first and bounces between /change-password and /set-signing-password", async () => {
    let captured: string[] = [];
    seedSession("Analyst", [], { mustChangePassword: true, signingPasswordRequired: true, signInMethod: "Directory" });

    render(
      <AppErrorBoundary>
        <BenchModeProvider>
          <ThemeModeProvider>
            <PinnedLightTheme>
              <SystemStatusProvider>
                <AuthProvider>
                  <LanguageProvider>
                    <LiveProvider>
                      <BoundedRouterHarness initialPath="/dashboard" maxSteps={6} onSteps={(s) => { captured = s; }} />
                    </LiveProvider>
                  </LanguageProvider>
                </AuthProvider>
              </SystemStatusProvider>
            </PinnedLightTheme>
          </ThemeModeProvider>
        </BenchModeProvider>
      </AppErrorBoundary>
    );

    await waitFor(() => expect(captured.length).toBe(6), { timeout: 2000 });
    expect(captured).toEqual([
      "/dashboard",
      "/change-password",
      "/set-signing-password",
      "/change-password",
      "/set-signing-password",
      "/change-password"
    ]);
  });
});

describe("MFA enrolment and grace deadline flows", () => {
  it("forced MFA enrolment starts in LoginPage before full sign-in and passes state.mfaToken to /mfa-enrol", async () => {
    const user = userEvent.setup();
    vi.mocked(authenticationService.login).mockResolvedValue({
      role: "Analyst",
      permissions: [],
      mustChangePassword: false,
      mfaEnrolmentRequired: true,
      mfaToken: "enrol-challenge-99"
    });

    const steps: RecordedNavigation[] = [];
    renderApp("/login", steps);

    await user.type(await screen.findByLabelText(/Username/i), "analyst1");
    await user.type(screen.getByLabelText(/^Password/i), "SecretPass1!");
    await user.click(screen.getByRole("button", { name: /Sign In/i }));

    await waitFor(() => expect(currentLocation()).toBe("/mfa-enrol"), { timeout: 2000 });
    expect(await screen.findByRole("heading", { level: 1, name: "Set up second factor" })).toBeTruthy();
    expect(steps.some((s) => s.pathname === "/mfa-enrol" && s.mfaToken === "enrol-challenge-99")).toBe(true);
    expect(localStorage.getItem("microlims_token")).toBeNull();
    expect(mfaService.startEnrolmentWithToken).toHaveBeenCalledWith("enrol-challenge-99");
  });

  it("/mfa-enrol is reachable with state.mfaToken when signed out", async () => {
    renderApp({ pathname: "/mfa-enrol", state: { mfaToken: "tok-direct-1" } });
    expect(await screen.findByRole("heading", { level: 1, name: "Set up second factor" })).toBeTruthy();
    expect(currentLocation()).toBe("/mfa-enrol");
    expect(mfaService.startEnrolmentWithToken).toHaveBeenCalledWith("tok-direct-1");
  });

  it("/mfa-enrol is reachable when already signed in (authenticated enrolment)", async () => {
    seedSession("Analyst", []);
    renderApp("/mfa-enrol");
    expect(await screen.findByRole("heading", { level: 1, name: "Set up second factor" })).toBeTruthy();
    expect(currentLocation()).toBe("/mfa-enrol");
    expect(await screen.findByLabelText("Password")).toBeTruthy();
  });

  it("/mfa-enrol without token and without challenge state redirects to /login", async () => {
    renderApp("/mfa-enrol");
    await waitFor(() => expect(currentLocation()).toBe("/login"), { timeout: 2000 });
  });

  it("signed-in MFA grace deadline produces a status banner with a link to /mfa-enrol", async () => {
    vi.mocked(mfaService.getStatus).mockResolvedValue({
      enrolled: false,
      type: null,
      confirmedAt: null,
      recoveryCodesRemaining: 0,
      required: true,
      enrolmentDueAt: "2026-12-20T14:30:00Z",
      trustedDevices: []
    });
    seedSession("Analyst", []);
    renderApp("/reports");

    await waitFor(
      () => expect(screen.getAllByRole("status").some((el) => /second factor/i.test(el.textContent ?? ""))).toBe(true)
    );
    const link = screen.getByRole("link", { name: /Set up second factor/i });
    expect(link.getAttribute("href")).toBe("/mfa-enrol");
  });
});

describe("print routes sit outside MainLayout", () => {
  it.each([
    { path: "/samples/1/report", expectedText: /sample summary report/i },
    { path: "/samples/1/coa", expectedText: /^Certificate of Analysis$/i },
    { path: "/media/1/report", expectedText: /media lot record/i },
    { path: "/cryovials/1/report", expectedText: /cryovial batch record/i }
  ])("$path is outside MainLayout and bypasses MainLayout password-change redirects", async ({ path, expectedText }) => {
    seedSession("Analyst", [], { mustChangePassword: true, signingPasswordRequired: true });
    renderApp(path);
    await waitFor(() => {
      const container = document.querySelector(".report-root, .coa-root");
      if (!container) throw new Error("Print container not yet mounted");
      const match = within(container as HTMLElement).queryByText(expectedText);
      if (!match) throw new Error(`Expected print text ${String(expectedText)} not yet rendered`);
    });
    expect(currentLocation()).toBe(path);
    expect(document.getElementById("main-content")).toBeNull();
  });
});

describe("internal dashboard, admin index, and alias redirects", () => {
  it("DashboardPage redirects RdManager to /stability/dashboard when permitted (or bounces to /my-work without grants)", async () => {
    seedSession("RdManager", [PERMISSIONS.STABILITY_VIEW, PERMISSIONS.STABILITY_APPROVE]);
    renderApp("/dashboard");
    await waitFor(() => expect(currentLocation()).toBe("/stability/dashboard"), { timeout: 2000 });
    expect(await screen.findByRole("heading", { level: 1, name: /^Stability dashboard$/i })).toBeTruthy();

    resetTestState();
    seedSession("RdManager", []);
    renderApp("/dashboard");
    await waitFor(() => expect(currentLocation()).toBe("/my-work"), { timeout: 2000 });
  });

  it("DashboardPage redirects NOT_APPLICABLE_TESTS_FINAL_APPROVE without dashboard permissions to /laboratory-configuration/items", async () => {
    seedSession("QcManager", [PERMISSIONS.NOT_APPLICABLE_TESTS_FINAL_APPROVE]);
    renderApp("/dashboard");
    await waitFor(() => expect(currentLocation()).toBe("/laboratory-configuration/items"), { timeout: 2000 });
    expect(await screen.findByRole("heading", { level: 1, name: /^Items$/i })).toBeTruthy();
  });

  it("AdminIndexRedirect lands on first permitted admin tab, or /dashboard when holding none", async () => {
    seedSession("Analyst", [PERMISSIONS.AUDIT_VIEW]);
    renderApp("/admin");
    await waitFor(() => expect(currentLocation()).toBe("/admin/audit"), { timeout: 2000 });
    expect(await screen.findByRole("heading", { level: 1, name: /^Audit Trail$/i })).toBeTruthy();

    resetTestState();
    seedSession("Analyst", []);
    renderApp("/admin");
    await waitFor(() => expect(currentLocation()).toBe("/dashboard"), { timeout: 2000 });
  });

  it("FirstLabWorkspaceRedirect picks MICRO first, else FP area, preserving query string", async () => {
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([
      { sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical", departmentId: 1, departmentCode: "QC", departmentName: "Quality Control", physchemAreas: ["rmpm"] }
    ]);
    seedSession("Analyst", []);
    renderApp("/receiving-testing?sampleId=77");
    await waitFor(() => expect(currentLocation()).toBe("/physicochemical/rm-pm-workspace?sampleId=77"), { timeout: 2000 });
  });

  it("LEGACY_ADMIN_REDIRECTS preserves :id params and query strings", async () => {
    seedSession("SystemAdministrator", [PERMISSIONS.ROLES_MANAGE]);
    renderApp("/roles/42?tab=perms");
    await waitFor(() => expect(currentLocation()).toBe("/admin/roles/42?tab=perms"), { timeout: 2000 });
  });
});
