import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { AuthProvider } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import { laboratorySectionService } from "../../services/laboratorySectionService";
import { uiStateService } from "../../services/uiStateService";
import { resetUiStateCache } from "../../hooks/useUiState";
import { resetSharedMyLabsRequests } from "../../hooks/useMyLabs";
import { clearCachedLabs, startNewLabsSession } from "../../hooks/myLabsCache";
import { DashboardService } from "./services/DashboardService";
import { qualityDashboardService } from "../../services/qualityDashboardService";
import { DashboardPage } from "./DashboardPage";
import { renderInArabic, resetLanguage } from "../../i18n/testUtils";
import type { SectionHeadDashboard } from "./types/dashboard";

vi.mock("../../services/laboratorySectionService", () => ({
  laboratorySectionService: {
    getMySections: vi.fn(),
    getSections: vi.fn()
  }
}));
vi.mock("../../services/uiStateService", () => ({
  uiStateService: {
    getAll: vi.fn(),
    set: vi.fn(),
    remove: vi.fn()
  }
}));
vi.mock("./services/DashboardService", () => ({
  DashboardService: {
    getSummary: vi.fn(),
    getSectionHeadDashboard: vi.fn(),
    getReviewerDashboard: vi.fn(),
    getKpiDeltas: vi.fn(),
    getMonthlyTrend: vi.fn(),
    getStatusDistribution: vi.fn(),
    getCategoryDistribution: vi.fn(),
    getNotifications: vi.fn(),
    markNotificationRead: vi.fn(),
    getIncubationOverview: vi.fn(),
    getMediaExpiry: vi.fn(),
    getAnalystMetrics: vi.fn()
  }
}));
vi.mock("../../services/qualityDashboardService", () => ({
  qualityDashboardService: {
    getDashboard: vi.fn()
  }
}));

const MICRO = {
  sectionId: 1,
  sectionCode: "MICRO",
  sectionName: "Microbiology Unit A",
  departmentId: 1,
  departmentCode: "QC",
  departmentName: "QC"
};
const FP = {
  sectionId: 2,
  sectionCode: "FP",
  sectionName: "Physicochemical Unit B",
  departmentId: 1,
  departmentCode: "QC",
  departmentName: "QC",
  physchemAreas: ["fp", "rmpm"] as ("fp" | "rmpm")[]
};
const STAB = {
  sectionId: 3,
  sectionCode: "STAB",
  sectionName: "Stability Lab",
  departmentId: 2,
  departmentCode: "RD",
  departmentName: "RD"
};

const EMPTY_SECTION_HEAD: SectionHeadDashboard = {
  activeTests: 0,
  incubating: 0,
  readyToRead: 0,
  pendingReview: 0,
  pendingApproval: 0,
  overdue: 0,
  attentionCount: 0,
  testingBottleneck: 0,
  incubationBottleneck: 0,
  readyToReadBottleneck: 0,
  reviewBottleneck: 0,
  approvalBottleneck: 0,
  attentionItems: [],
  reviewQueueCount: 0,
  reviewQueueOverdueCount: 0,
  reviewQueueOldestHours: 0,
  reviewQueueItems: [],
  approvalQueueCount: 0,
  approvalQueueOverdueCount: 0,
  approvalQueueOldestHours: 0,
  approvalQueueItems: [],
  incubationSummary: [],
  analystWorkloads: []
};

function seedAuth(role = "SectionHead", permissions: string[] = [PERMISSIONS.DASHBOARDS_LAB_OVERVIEW]) {
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  localStorage.setItem("microlims_token", `${b64({ alg: "none" })}.${b64({ role, permission: permissions })}.x`);
  localStorage.setItem("microlims_username", "dash.user");
  localStorage.setItem("microlims_user_id", "21");
  localStorage.setItem("microlims_role", role);
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
}

function renderAt(url = "/dashboard") {
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="/dashboard" element={<DashboardPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  clearCachedLabs();
  resetSharedMyLabsRequests();
  resetUiStateCache();
  startNewLabsSession();
  seedAuth();
  vi.mocked(uiStateService.getAll).mockResolvedValue({});
  vi.mocked(uiStateService.set).mockResolvedValue(undefined);
  vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);
  vi.mocked(DashboardService.getSectionHeadDashboard).mockResolvedValue(EMPTY_SECTION_HEAD);
  vi.mocked(DashboardService.getMonthlyTrend).mockResolvedValue([]);
  vi.mocked(DashboardService.getStatusDistribution).mockResolvedValue([]);
  vi.mocked(qualityDashboardService.getDashboard).mockResolvedValue({
    waitingForMyDecision: [],
    myOpenRecords: [],
    myOpenActions: [],
    overdueRecords: [],
    overdueActions: [],
    effectivenessChecksDue: [],
    waitingForMyDecisionTotalCount: 0,
    myOpenRecordsTotalCount: 0,
    myOpenActionsTotalCount: 0,
    overdueRecordsTotalCount: 0,
    overdueActionsTotalCount: 0,
    effectivenessChecksDueTotalCount: 0,
    laboratoryOpenRecords: null,
    laboratoryOpenRecordsTotalCount: 0,
    laboratoryOpenActions: null,
    laboratoryOpenActionsTotalCount: 0
  });
});

afterEach(async () => {
  cleanup();
  await resetLanguage();
  localStorage.clear();
  clearCachedLabs();
  resetUiStateCache();
});

describe("DashboardPage visible scope safety", () => {
  it("shows unavailable scope notice for unknown ?lab= without fetching dashboard data, and switches + focuses h1 when clicking Open <lab> (items 9, 21)", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO]);
    renderAt("/dashboard?lab=NOPE");

    expect(await screen.findByText(/NOPE/)).toBeTruthy();
    const openBtn = screen.getByRole("button", { name: /Open Microbiology Unit A/i });
    expect(DashboardService.getSectionHeadDashboard).not.toHaveBeenCalled();

    await user.click(openBtn);

    const heading = await screen.findByRole("heading", { name: /Section Head Command Center/i });
    expect(DashboardService.getSectionHeadDashboard).toHaveBeenCalledWith("MICRO");
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it("uses identical neutral wording for unknown and unauthorised ?lab= codes", async () => {
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO]);
    renderAt("/dashboard?lab=FP");

    const unauth = await screen.findByRole("alert");
    const unauthText = (unauth.textContent ?? "").replace("FP", "CODE");
    cleanup();
    resetSharedMyLabsRequests();
    clearCachedLabs();

    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO]);
    renderAt("/dashboard?lab=ZZZ");

    const unknown = await screen.findByRole("alert");
    const unknownText = (unknown.textContent ?? "").replace("ZZZ", "CODE");
    expect(unauthText).toBe(unknownText);
    expect(DashboardService.getSectionHeadDashboard).not.toHaveBeenCalled();
  });

  it("distinguishes failed lookup (with Retry) from no sections and shows the empty notice above the base dashboard with h1 focused on Retry (r2 item 7)", async () => {
    const user = userEvent.setup();
    seedAuth("CustomNoDash", []);
    vi.mocked(laboratorySectionService.getMySections).mockRejectedValueOnce(new Error("500"));
    renderAt("/dashboard");

    const retry = await screen.findByRole("button", { name: /retry/i });
    expect(DashboardService.getSectionHeadDashboard).not.toHaveBeenCalled();

    vi.mocked(laboratorySectionService.getMySections).mockResolvedValueOnce([]);
    await user.click(retry);

    await waitFor(() => expect(laboratorySectionService.getMySections).toHaveBeenCalledTimes(2));
    const dashHeading = await screen.findByRole("heading", { level: 1, name: /Section Head Command Center/i });
    expect(screen.getByRole("heading", { level: 2, name: /No laboratory sections assigned/i })).toBeTruthy();
    expect(screen.getByRole("status")).toBeTruthy();
    expect(DashboardService.getSectionHeadDashboard).toHaveBeenCalledWith(null);
    await waitFor(() => expect(document.activeElement).toBe(dashHeading));
  });

  it("keeps the base dashboard view (code = null) for a STAB-only user (item 1)", async () => {
    seedAuth("SectionHead", [PERMISSIONS.DASHBOARDS_LAB_OVERVIEW]);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([STAB]);
    renderAt("/dashboard");

    expect(await screen.findByRole("heading", { name: /Section Head Command Center/i })).toBeTruthy();
    expect(screen.queryByText(/No laboratory sections assigned/i)).toBeNull();
    expect(DashboardService.getSectionHeadDashboard).toHaveBeenCalledWith(null);
  });

  it("keeps the base dashboard view (code = null) for a user with no membership who holds a dashboard permission (item 1)", async () => {
    seedAuth("CustomDash", [PERMISSIONS.DASHBOARDS_LAB_OVERVIEW]);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([]);
    renderAt("/dashboard");

    expect(await screen.findByRole("heading", { name: /Section Head Command Center/i })).toBeTruthy();
    expect(screen.queryByText(/No laboratory sections assigned/i)).toBeNull();
    expect(DashboardService.getSectionHeadDashboard).toHaveBeenCalledWith(null);
  });

  it("keeps the base dashboard view for QcManager with no membership (item 1)", async () => {
    seedAuth("QcManager", []);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([]);
    renderAt("/dashboard");

    expect(await screen.findByRole("heading", { name: /Section Head Command Center/i })).toBeTruthy();
    expect(screen.queryByText(/No laboratory sections assigned/i)).toBeNull();
  });

  it("shows the server section name as text even when the user has only one laboratory", async () => {
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO]);
    renderAt("/dashboard");

    expect(await screen.findByText(/Microbiology Unit A/)).toBeTruthy();
  });

  it("works for a custom role with Sections.ViewAll and shows both server laboratories", async () => {
    seedAuth("CustomViewer", [PERMISSIONS.DASHBOARDS_LAB_OVERVIEW, PERMISSIONS.SECTIONS_VIEW_ALL]);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    renderAt("/dashboard?lab=FP");

    expect(await screen.findByText(/Laboratory:\s*Physicochemical Unit B/i)).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Microbiology Unit A/i })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Physicochemical Unit B/i })).toBeTruthy();
  });

  it("renders scope indicator with isolated LTR code in Arabic/RTL (item 21)", async () => {
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO]);
    const { container } = await renderInArabic(
      <AuthProvider>
        <MemoryRouter initialEntries={["/dashboard"]}>
          <Routes>
            <Route path="/dashboard" element={<DashboardPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
      ["common", "dashboard"]
    );

    expect(await screen.findByText(/Microbiology Unit A/)).toBeTruthy();
    expect(document.documentElement.dir).toBe("rtl");
    const bdis = Array.from(container.querySelectorAll('bdi[dir="ltr"]')).map((el) => el.textContent);
    expect(bdis).toContain("MICRO");
  });
});
